use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result};
use chrono::{DateTime, Local, NaiveDate, Utc};
use rusqlite::{backup::Backup, params, Connection, OptionalExtension};

use crate::analytics::{group_transition_stats, FinalizedAnalytics};
use crate::models::{
    AchievementAward, AnalyticsSummary, AppSettings, BookRecord, ConfusionPair, DeepAnalytics,
    ProfileProgress, SessionContext, SessionPoint, SessionSummaryResponse, TransitionStat,
    TypingSessionInput, UnlockState,
};
use crate::models::{clamp_profile_text, PROFILE_BIO_MAX_CHARS, USERNAME_MAX_CHARS};

/// Manages the local SQLite database for the application.
#[derive(Clone)]
pub struct Database {
    path: PathBuf,
}

#[cfg(target_os = "windows")]
pub(crate) fn is_windows_11_or_newer() -> bool {
    #[repr(C)]
    struct OsVersionInfoW {
        dw_os_version_info_size: u32,
        dw_major_version: u32,
        dw_minor_version: u32,
        dw_build_number: u32,
        dw_platform_id: u32,
        sz_csd_version: [u16; 128],
    }

    #[link(name = "ntdll")]
    extern "system" {
        fn RtlGetVersion(lp_version_information: *mut OsVersionInfoW) -> i32;
    }

    let mut info = OsVersionInfoW {
        dw_os_version_info_size: std::mem::size_of::<OsVersionInfoW>() as u32,
        dw_major_version: 0,
        dw_minor_version: 0,
        dw_build_number: 0,
        dw_platform_id: 0,
        sz_csd_version: [0; 128],
    };
    let status = unsafe { RtlGetVersion(&mut info) };
    status == 0 && info.dw_major_version >= 10 && info.dw_build_number >= 22000
}

pub(crate) fn os_supports_native_vibrancy() -> bool {
    #[cfg(target_os = "macos")]
    {
        true
    }
    #[cfg(target_os = "windows")]
    {
        is_windows_11_or_newer()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        false
    }
}

pub(crate) const fn default_theme_for_vibrancy_support(supports_vibrancy: bool) -> &'static str {
    if supports_vibrancy {
        "frosted-glass"
    } else {
        "e-paper"
    }
}

pub(crate) fn default_theme_for_current_os() -> &'static str {
    default_theme_for_vibrancy_support(os_supports_native_vibrancy())
}


#[derive(Default)]
struct StoredProfile {
    total_xp: i64,
    streak_days: i64,
    last_active_day: Option<String>,
    rested_words_available: i64,
}

#[derive(Default)]
struct TransitionAggregate {
    count: i64,
    mean: f64,
    m2: f64,
    error_count: i64,
}

impl TransitionAggregate {
    fn merge_stat(&mut self, stat: &TransitionStat) {
        if stat.samples <= 0 {
            let err_delta = stat.error_count.unwrap_or_else(|| {
                if stat.error_rate.is_finite() && stat.error_rate > 0.0 {
                    1
                } else {
                    0
                }
            });
            self.error_count += err_delta.max(0);
            return;
        }

        let avg_ms = sanitize_float(stat.average_ms, 0.0);
        let dev_ms = sanitize_float(stat.deviation_ms, 0.0);
        let stat_errors = stat.error_count.unwrap_or_else(|| {
            let clamped_rate = if stat.error_rate.is_finite() {
                stat.error_rate.clamp(0.0, 0.999_999)
            } else {
                0.0
            };
            let total_attempts = (stat.samples as f64 / (1.0 - clamped_rate)).round() as i64;
            (total_attempts - stat.samples).max(0)
        }).max(0);

        let stat_variance = dev_ms * dev_ms;
        let stat_m2 = stat_variance * (stat.samples as f64 - 1.0).max(0.0);
        if self.count == 0 {
            self.count = stat.samples;
            self.mean = avg_ms;
            self.m2 = stat_m2;
            self.error_count += stat_errors;
            return;
        }

        let combined_count = self.count + stat.samples;
        let delta = avg_ms - self.mean;
        self.mean += delta * stat.samples as f64 / combined_count as f64;
        self.m2 += stat_m2
            + delta * delta * self.count as f64 * stat.samples as f64 / combined_count as f64;
        self.error_count += stat_errors;
        self.count = combined_count;
    }

    fn to_stat(&self, combo: String) -> TransitionStat {
        let variance = if self.count > 1 {
            self.m2 / (self.count as f64 - 1.0)
        } else {
            0.0
        };
        let total_attempts = self.count + self.error_count;

        TransitionStat {
            combo,
            samples: self.count,
            average_ms: self.mean,
            deviation_ms: variance.max(0.0).sqrt(),
            error_rate: if total_attempts <= 0 {
                0.0
            } else {
                self.error_count as f64 / total_attempts as f64
            },
            error_count: Some(self.error_count),
        }
    }
}

impl Database {
    pub fn new(path: impl AsRef<Path>) -> Result<Self> {
        let database = Self {
            path: path.as_ref().to_path_buf(),
        };
        database.init()?;
        Ok(database)
    }

    pub fn connection(&self) -> Result<Connection> {
        let conn = Connection::open(&self.path)
            .with_context(|| format!("failed to open database at {}", self.path.display()))?;
        conn.busy_timeout(std::time::Duration::from_secs(5))
            .context("failed to set sqlite busy timeout")?;
        conn.execute_batch(
            "PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -8000;",
        )
        .context("failed to configure sqlite pragmas")?;
        Ok(conn)
    }

    fn init(&self) -> Result<()> {
        self.init_with_default_theme(default_theme_for_current_os())
    }

    pub(crate) fn init_with_default_theme(&self, default_theme: &str) -> Result<()> {
        let mut conn = self.connection()?;
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;

            CREATE TABLE IF NOT EXISTS books (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                author TEXT,
                path TEXT NOT NULL UNIQUE,
                format TEXT NOT NULL,
                cover_path TEXT,
                current_index INTEGER NOT NULL DEFAULT 0,
                current_chapter INTEGER NOT NULL DEFAULT 0,
                read_index INTEGER NOT NULL DEFAULT 0,
                read_chapter INTEGER NOT NULL DEFAULT 0,
                type_progress REAL NOT NULL DEFAULT 0,
                read_progress REAL NOT NULL DEFAULT 0,
                total_chars INTEGER NOT NULL DEFAULT 0,
                pinned INTEGER NOT NULL DEFAULT 0,
                added_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS typing_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                book_id INTEGER,
                source TEXT NOT NULL DEFAULT 'book',
                source_label TEXT NOT NULL DEFAULT '',
                start_time TEXT NOT NULL,
                end_time TEXT NOT NULL,
                words_typed INTEGER NOT NULL DEFAULT 0,
                chars_typed INTEGER NOT NULL DEFAULT 0,
                errors INTEGER NOT NULL DEFAULT 0,
                wpm REAL NOT NULL DEFAULT 0,
                accuracy REAL NOT NULL DEFAULT 0,
                duration_seconds INTEGER NOT NULL DEFAULT 0,
                xp_gained INTEGER NOT NULL DEFAULT 0,
                rhythm_score REAL NOT NULL DEFAULT 0,
                focus_score REAL NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS session_analytics (
                session_id INTEGER PRIMARY KEY,
                keyboard_layout_id TEXT NOT NULL DEFAULT 'qwerty-us',
                keyboard_layout_name TEXT NOT NULL DEFAULT 'QWERTY (US)',
                keyboard_layout_rows_json TEXT NOT NULL DEFAULT '[]',
                macro_wpm_json TEXT NOT NULL DEFAULT '[]',
                macro_accuracy_json TEXT NOT NULL DEFAULT '[]',
                recent_wpm_json TEXT NOT NULL DEFAULT '[]',
                confusion_json TEXT NOT NULL DEFAULT '[]',
                transition_stats_json TEXT NOT NULL DEFAULT '[]',
                cadence_cv REAL NOT NULL DEFAULT 0,
                active_typing_seconds INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(session_id) REFERENCES typing_sessions(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS profile_progress (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                total_xp INTEGER NOT NULL DEFAULT 0,
                streak_days INTEGER NOT NULL DEFAULT 0,
                last_active_day TEXT,
                rested_words_available INTEGER NOT NULL DEFAULT 100
            );

            CREATE TABLE IF NOT EXISTS achievements (
                achievement_key TEXT PRIMARY KEY,
                earned_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                theme TEXT NOT NULL,
                type_font TEXT NOT NULL,
                read_font TEXT NOT NULL DEFAULT 'inter',
                reader_mode TEXT NOT NULL,
                interaction_mode TEXT NOT NULL,
                base_font_size INTEGER NOT NULL DEFAULT 18,
                line_height REAL NOT NULL DEFAULT 1.7,
                tab_to_skip INTEGER NOT NULL DEFAULT 1,
                ignore_quotation_marks INTEGER NOT NULL DEFAULT 0,
                ignored_characters TEXT NOT NULL DEFAULT '',
                focus_mode INTEGER NOT NULL DEFAULT 1,
                keyboard_layout TEXT NOT NULL DEFAULT 'qwerty-us',
                custom_keyboard_layout TEXT NOT NULL DEFAULT '',
                smooth_caret INTEGER NOT NULL DEFAULT 0,
                type_test_duration INTEGER NOT NULL DEFAULT 60,
                versus_bot_cpm INTEGER NOT NULL DEFAULT 300,
                practice_word_bank_type TEXT NOT NULL DEFAULT 'easy',
                error_color TEXT NOT NULL DEFAULT '#ed8796',
                success_color TEXT NOT NULL DEFAULT '#a6da95',
                effects_intensity TEXT NOT NULL DEFAULT 'full',
                frosted_default_migrated INTEGER NOT NULL DEFAULT 0
            );

            CREATE INDEX IF NOT EXISTS idx_typing_sessions_qualifying
                ON typing_sessions(book_id, words_typed, source);

            CREATE TABLE IF NOT EXISTS lifetime_key_stats (
                layout_id TEXT NOT NULL,
                key TEXT NOT NULL,
                correct INTEGER NOT NULL DEFAULT 0,
                total INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (layout_id, key)
            );

            CREATE TABLE IF NOT EXISTS lifetime_confusions (
                layout_id TEXT NOT NULL,
                expected TEXT NOT NULL,
                typed TEXT NOT NULL,
                count INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (layout_id, expected, typed)
            );

            CREATE TABLE IF NOT EXISTS lifetime_transitions (
                layout_id TEXT NOT NULL,
                combo TEXT NOT NULL,
                count INTEGER NOT NULL DEFAULT 0,
                mean REAL NOT NULL DEFAULT 0,
                m2 REAL NOT NULL DEFAULT 0,
                error_count INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (layout_id, combo)
            );
            "#,
        )
        .context("failed to initialize database schema")?;

        self.ensure_columns(&mut conn)?;
        conn.execute_batch(
            r#"
            CREATE INDEX IF NOT EXISTS idx_typing_sessions_book_id ON typing_sessions(book_id);
            CREATE INDEX IF NOT EXISTS idx_typing_sessions_start_time ON typing_sessions(start_time DESC);
            "#,
        )
        .context("failed to ensure database indexes")?;
        self.cleanup_corrupted_data(&mut conn)?;

        conn.execute(
            r#"
            INSERT INTO settings (
                id,
                theme,
                type_font,
                read_font,
                reader_mode,
                interaction_mode,
                base_font_size,
                line_height,
                tab_to_skip,
                ignore_quotation_marks,
                ignored_characters,
                focus_mode,
                keyboard_layout,
                custom_keyboard_layout,
                smooth_caret,
                type_test_duration,
                versus_bot_cpm,
                practice_word_bank_type,
                error_color,
                success_color,
                effects_intensity,
                frosted_default_migrated
            )
            VALUES (
                1,
                ?1,
                'jetbrains-mono',
                'inter',
                'spread',
                'type',
                18,
                1.7,
                1,
                0,
                '',
                1,
                'qwerty-us',
                '',
                0,
                60,
                300,
                'easy',
                '#ed8796',
                '#a6da95',
                'full',
                1
            )
            ON CONFLICT(id) DO NOTHING;
            "#,
            params![default_theme],
        )
        .context("failed to insert default settings")?;

        conn.execute(
            r#"
            UPDATE settings
            SET theme = CASE WHEN theme = 'catppuccin-macchiato' THEN ?1 ELSE theme END,
                frosted_default_migrated = 1
            WHERE id = 1 AND frosted_default_migrated = 0;
            "#,
            params![default_theme],
        )
        .context("failed to migrate default theme")?;

        conn.execute(
            r#"
            INSERT INTO profile_progress (id, total_xp, streak_days, last_active_day, rested_words_available)
            VALUES (1, 0, 0, NULL, 100)
            ON CONFLICT(id) DO NOTHING;
            "#,
            [],
        )
        .context("failed to insert default profile progress")?;

        Ok(())
    }

    fn ensure_columns(&self, conn: &mut Connection) -> Result<()> {
        ensure_column(conn, "books", "pinned", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(conn, "books", "read_index", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(conn, "books", "read_chapter", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(conn, "books", "type_progress", "REAL NOT NULL DEFAULT 0")?;
        ensure_column(conn, "books", "read_progress", "REAL NOT NULL DEFAULT 0")?;
        ensure_column(
            conn,
            "session_analytics",
            "key_accuracy_json",
            "TEXT NOT NULL DEFAULT '[]'",
        )?;

        ensure_column(
            conn,
            "settings",
            "theme",
            "TEXT NOT NULL DEFAULT 'frosted-glass'",
        )?;
        ensure_column(
            conn,
            "settings",
            "type_font",
            "TEXT NOT NULL DEFAULT 'jetbrains-mono'",
        )?;
        ensure_column(
            conn,
            "settings",
            "reader_mode",
            "TEXT NOT NULL DEFAULT 'spread'",
        )?;
        ensure_column(
            conn,
            "settings",
            "interaction_mode",
            "TEXT NOT NULL DEFAULT 'type'",
        )?;
        ensure_column(
            conn,
            "settings",
            "base_font_size",
            "INTEGER NOT NULL DEFAULT 18",
        )?;
        ensure_column(conn, "settings", "line_height", "REAL NOT NULL DEFAULT 1.7")?;
        ensure_column(
            conn,
            "settings",
            "tab_to_skip",
            "INTEGER NOT NULL DEFAULT 1",
        )?;
        ensure_column(
            conn,
            "settings",
            "ignore_quotation_marks",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "settings",
            "ignored_characters",
            "TEXT NOT NULL DEFAULT ''",
        )?;
        ensure_column(
            conn,
            "settings",
            "keyboard_sound",
            "TEXT NOT NULL DEFAULT 'off'",
        )?;
        ensure_column(conn, "settings", "focus_mode", "INTEGER NOT NULL DEFAULT 1")?;
        ensure_column(
            conn,
            "settings",
            "keyboard_layout",
            "TEXT NOT NULL DEFAULT 'qwerty-us'",
        )?;
        ensure_column(
            conn,
            "settings",
            "custom_keyboard_layout",
            "TEXT NOT NULL DEFAULT ''",
        )?;
        ensure_column(
            conn,
            "settings",
            "smooth_caret",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "settings",
            "type_test_duration",
            "INTEGER NOT NULL DEFAULT 60",
        )?;
        ensure_column(
            conn,
            "settings",
            "versus_bot_cpm",
            "INTEGER NOT NULL DEFAULT 300",
        )?;
        ensure_column(
            conn,
            "settings",
            "practice_word_bank_type",
            "TEXT NOT NULL DEFAULT 'easy'",
        )?;
        ensure_column(
            conn,
            "settings",
            "error_color",
            "TEXT NOT NULL DEFAULT '#ed8796'",
        )?;
        ensure_column(
            conn,
            "settings",
            "success_color",
            "TEXT NOT NULL DEFAULT '#a6da95'",
        )?;
        ensure_column(
            conn,
            "settings",
            "frosted_default_migrated",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "settings",
            "effects_intensity",
            "TEXT NOT NULL DEFAULT 'full'",
        )?;
        ensure_column(conn, "settings", "username", "TEXT NOT NULL DEFAULT ''")?;
        ensure_column(conn, "settings", "profile_bio", "TEXT NOT NULL DEFAULT ''")?;

        // Migration: Rename enter_to_skip to tab_to_skip if it exists
        let has_enter_to_skip = {
            let mut stmt = conn.prepare("PRAGMA table_info(settings)")?;
            let mut rows = stmt.query([])?;
            let mut found = false;
            while let Some(row) = rows.next()? {
                let name: String = row.get(1)?;
                if name == "enter_to_skip" {
                    found = true;
                    break;
                }
            }
            found
        };
        if has_enter_to_skip {
            conn.execute_batch(
                r#"
                UPDATE settings SET tab_to_skip = enter_to_skip;
                ALTER TABLE settings DROP COLUMN enter_to_skip;
                "#,
            )?;
        }

        ensure_column(
            conn,
            "session_analytics",
            "keyboard_layout_id",
            "TEXT NOT NULL DEFAULT 'qwerty-us'",
        )?;
        ensure_column(
            conn,
            "session_analytics",
            "keyboard_layout_name",
            "TEXT NOT NULL DEFAULT 'QWERTY (US)'",
        )?;
        ensure_column(
            conn,
            "session_analytics",
            "keyboard_layout_rows_json",
            "TEXT NOT NULL DEFAULT '[]'",
        )?;
        ensure_column(
            conn,
            "session_analytics",
            "macro_wpm_json",
            "TEXT NOT NULL DEFAULT '[]'",
        )?;
        ensure_column(
            conn,
            "session_analytics",
            "macro_accuracy_json",
            "TEXT NOT NULL DEFAULT '[]'",
        )?;
        ensure_column(
            conn,
            "session_analytics",
            "recent_wpm_json",
            "TEXT NOT NULL DEFAULT '[]'",
        )?;
        ensure_column(
            conn,
            "session_analytics",
            "confusion_json",
            "TEXT NOT NULL DEFAULT '[]'",
        )?;
        ensure_column(
            conn,
            "session_analytics",
            "transition_stats_json",
            "TEXT NOT NULL DEFAULT '[]'",
        )?;
        ensure_column(
            conn,
            "session_analytics",
            "cadence_cv",
            "REAL NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "session_analytics",
            "active_typing_seconds",
            "INTEGER NOT NULL DEFAULT 0",
        )?;

        ensure_column(
            conn,
            "settings",
            "read_font",
            "TEXT NOT NULL DEFAULT 'inter'",
        )?;

        ensure_column(
            conn,
            "typing_sessions",
            "source",
            "TEXT NOT NULL DEFAULT 'book'",
        )?;
        ensure_column(
            conn,
            "typing_sessions",
            "source_label",
            "TEXT NOT NULL DEFAULT ''",
        )?;
        ensure_column(
            conn,
            "typing_sessions",
            "start_time",
            "TEXT NOT NULL DEFAULT ''",
        )?;
        ensure_column(
            conn,
            "typing_sessions",
            "end_time",
            "TEXT NOT NULL DEFAULT ''",
        )?;
        ensure_column(
            conn,
            "typing_sessions",
            "words_typed",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "typing_sessions",
            "chars_typed",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "typing_sessions",
            "errors",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(conn, "typing_sessions", "wpm", "REAL NOT NULL DEFAULT 0")?;
        ensure_column(
            conn,
            "typing_sessions",
            "accuracy",
            "REAL NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "typing_sessions",
            "duration_seconds",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "typing_sessions",
            "xp_gained",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "typing_sessions",
            "rhythm_score",
            "REAL NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "typing_sessions",
            "focus_score",
            "REAL NOT NULL DEFAULT 0",
        )?;

        // Migration: Make book_id nullable and remove FK constraint if it exists
        let is_book_id_nullable = {
            let mut stmt = conn.prepare("PRAGMA table_info(typing_sessions)")?;
            let mut rows = stmt.query([])?;
            let mut nullable = true;
            while let Some(row) = rows.next()? {
                let name: String = row.get(1)?;
                if name == "book_id" {
                    let notnull: i32 = row.get(3)?;
                    nullable = notnull == 0;
                    break;
                }
            }
            nullable
        };

        let version: i32 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version < 2 || !is_book_id_nullable {
            conn.execute("PRAGMA foreign_keys = OFF", [])?;
            conn.execute_batch(
                r#"
                CREATE TABLE typing_sessions_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    book_id INTEGER,
                    source TEXT NOT NULL DEFAULT 'book',
                    source_label TEXT NOT NULL DEFAULT '',
                    start_time TEXT NOT NULL,
                    end_time TEXT NOT NULL,
                    words_typed INTEGER NOT NULL DEFAULT 0,
                    chars_typed INTEGER NOT NULL DEFAULT 0,
                    errors INTEGER NOT NULL DEFAULT 0,
                    wpm REAL NOT NULL DEFAULT 0,
                    accuracy REAL NOT NULL DEFAULT 0,
                    duration_seconds INTEGER NOT NULL DEFAULT 0,
                    xp_gained INTEGER NOT NULL DEFAULT 0,
                    rhythm_score REAL NOT NULL DEFAULT 0,
                    focus_score REAL NOT NULL DEFAULT 0
                );
                INSERT INTO typing_sessions_new (id, book_id, source, source_label, start_time, end_time, words_typed, chars_typed, errors, wpm, accuracy, duration_seconds, xp_gained, rhythm_score, focus_score)
                SELECT 
                    id, 
                    CASE WHEN book_id = -1 THEN NULL ELSE CAST(book_id AS INTEGER) END, 
                    source, 
                    source_label, 
                    start_time, 
                    end_time, 
                    CAST(words_typed AS INTEGER), 
                    CAST(chars_typed AS INTEGER), 
                    CAST(errors AS INTEGER), 
                    CAST(wpm AS REAL), 
                    CAST(accuracy AS REAL), 
                    CAST(duration_seconds AS INTEGER), 
                    CAST(xp_gained AS INTEGER), 
                    CAST(rhythm_score AS REAL), 
                    CAST(focus_score AS REAL) 
                FROM typing_sessions;
                DROP TABLE typing_sessions;
                ALTER TABLE typing_sessions_new RENAME TO typing_sessions;
                "#,
            )?;
            conn.execute("PRAGMA foreign_keys = ON", [])?;
            conn.execute("PRAGMA user_version = 2", [])?;
        }

        ensure_column(
            conn,
            "profile_progress",
            "total_xp",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(
            conn,
            "profile_progress",
            "streak_days",
            "INTEGER NOT NULL DEFAULT 0",
        )?;
        ensure_column(conn, "profile_progress", "last_active_day", "TEXT")?;
        ensure_column(
            conn,
            "profile_progress",
            "rested_words_available",
            "INTEGER NOT NULL DEFAULT 100",
        )?;

        self.ensure_rollups_populated(conn)?;

        Ok(())
    }

    fn ensure_rollups_populated(&self, conn: &mut Connection) -> Result<()> {
        let has_qualifying_sessions: i64 = conn
            .query_row(
                r#"
                SELECT COUNT(*) FROM session_analytics
                INNER JOIN typing_sessions ON typing_sessions.id = session_analytics.session_id
                WHERE typing_sessions.words_typed >= 5 AND typing_sessions.source NOT IN ('read', 'reader')
                "#,
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);
        if has_qualifying_sessions == 0 {
            return Ok(());
        }
        let has_rollups: i64 = conn
            .query_row(
                "SELECT (SELECT COUNT(*) FROM lifetime_key_stats) + (SELECT COUNT(*) FROM lifetime_confusions) + (SELECT COUNT(*) FROM lifetime_transitions)",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);
        if has_rollups > 0 {
            return Ok(());
        }
        self.rebuild_rollups(conn)
    }

    fn rebuild_rollups(&self, conn: &mut Connection) -> Result<()> {
        let mut stmt = conn.prepare(
            r#"
            SELECT
                COALESCE(NULLIF(session_analytics.keyboard_layout_id, ''), 'qwerty-us'),
                session_analytics.confusion_json,
                session_analytics.transition_stats_json,
                session_analytics.key_accuracy_json
            FROM session_analytics
            INNER JOIN typing_sessions ON typing_sessions.id = session_analytics.session_id
            WHERE typing_sessions.words_typed >= 5 AND typing_sessions.source NOT IN ('read', 'reader')
            "#,
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                ))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        drop(stmt);

        let mut key_map: HashMap<(String, String), (i64, i64)> = HashMap::new();
        let mut conf_map: HashMap<(String, String, String), i64> = HashMap::new();
        let mut trans_map: HashMap<(String, String), TransitionAggregate> = HashMap::new();

        for (layout_id, confusion_json, transition_json, key_accuracy_json) in rows {
            for pair in
                serde_json::from_str::<Vec<ConfusionPair>>(&confusion_json).unwrap_or_default()
            {
                *conf_map
                    .entry((layout_id.clone(), pair.expected, pair.typed))
                    .or_default() += pair.count;
            }
            for stat in
                serde_json::from_str::<Vec<TransitionStat>>(&transition_json).unwrap_or_default()
            {
                trans_map
                    .entry((layout_id.clone(), stat.combo.clone()))
                    .or_default()
                    .merge_stat(&stat);
            }
            if let Some(ka_json) = key_accuracy_json {
                for acc in serde_json::from_str::<Vec<crate::models::KeyAccuracy>>(&ka_json)
                    .unwrap_or_default()
                {
                    let entry = key_map.entry((layout_id.clone(), acc.key)).or_insert((0, 0));
                    entry.0 += acc.correct;
                    entry.1 += acc.total;
                }
            }
        }

        let tx = conn.transaction()?;
        tx.execute("DELETE FROM lifetime_key_stats", [])?;
        tx.execute("DELETE FROM lifetime_confusions", [])?;
        tx.execute("DELETE FROM lifetime_transitions", [])?;
        for ((layout_id, key), (correct, total)) in key_map {
            tx.execute(
                "INSERT INTO lifetime_key_stats (layout_id, key, correct, total) VALUES (?1, ?2, ?3, ?4)",
                params![layout_id, key, correct, total],
            )?;
        }
        for ((layout_id, expected, typed), count) in conf_map {
            tx.execute(
                "INSERT INTO lifetime_confusions (layout_id, expected, typed, count) VALUES (?1, ?2, ?3, ?4)",
                params![layout_id, expected, typed, count],
            )?;
        }
        for ((layout_id, combo), agg) in trans_map {
            tx.execute(
                "INSERT INTO lifetime_transitions (layout_id, combo, count, mean, m2, error_count) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![layout_id, combo, agg.count, agg.mean, agg.m2, agg.error_count],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    fn cleanup_corrupted_data(&self, conn: &mut Connection) -> Result<()> {
        // Fix for "shifted columns" bug where timestamps leaked into source/label columns
        // and numbers leaked into start_time. We identify these by checking the length
        // of start_time (ISO strings are ~24 chars, corrupted ones are small integers).
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM typing_sessions WHERE length(start_time) < 10",
            [],
            |r| r.get(0),
        )?;

        if count > 0 {
            println!("Cleaning up {} corrupted typing sessions...", count);
            let tx = conn.transaction()?;
            // Historical connections did not enforce the FK, so cleanup must
            // explicitly remove dependent analytics rows before the sessions.
            tx.execute(
                r#"
                DELETE FROM session_analytics
                WHERE session_id IN (
                    SELECT id FROM typing_sessions WHERE length(start_time) < 10
                )
                "#,
                [],
            )?;
            tx.execute(
                "DELETE FROM typing_sessions WHERE length(start_time) < 10",
                [],
            )?;
            tx.commit()?;
        }

        Ok(())
    }

    pub fn upsert_book(
        &self,
        title: &str,
        author: Option<&str>,
        path: &str,
        format: &str,
        cover_path: Option<&str>,
        total_chars: i64,
    ) -> Result<BookRecord> {
        let conn = self.connection()?;
        let now = Utc::now().to_rfc3339();

        conn.execute(
            r#"
            INSERT INTO books (title, author, path, format, cover_path, total_chars, added_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(path) DO UPDATE SET
                title = excluded.title,
                author = excluded.author,
                format = excluded.format,
                cover_path = excluded.cover_path,
                total_chars = excluded.total_chars
            "#,
            params![title, author, path, format, cover_path, total_chars, now],
        )
        .context("failed to upsert imported book")?;

        self.get_book_by_path(path)?
            .context("failed to load imported book row")
    }

    pub fn list_books(&self) -> Result<Vec<BookRecord>> {
        let conn = self.connection()?;
        let mut stmt = conn.prepare(
            r#"
            SELECT
                books.id,
                books.title,
                books.author,
                books.path,
                books.format,
                books.cover_path,
                books.current_index,
                books.current_chapter,
                books.read_index,
                books.read_chapter,
                books.total_chars,
                books.pinned,
                COALESCE(book_sessions.average_wpm, 0.0),
                books.added_at,
                books.type_progress,
                books.read_progress,
                COALESCE(book_sessions.typed_words, 0),
                COALESCE(book_sessions.typed_seconds, 0),
                COALESCE(book_sessions.session_count, 0)
            FROM books
            LEFT JOIN (
                SELECT
                    book_id,
                    SUM(wpm * MAX(duration_seconds, 1)) / NULLIF(SUM(MAX(duration_seconds, 1)), 0) AS average_wpm,
                    CAST(COALESCE(SUM(words_typed), 0) AS INTEGER) AS typed_words,
                    CAST(COALESCE(SUM(duration_seconds), 0) AS INTEGER) AS typed_seconds,
                    COUNT(*) AS session_count
                FROM typing_sessions
                WHERE book_id > 0 AND words_typed >= 5 AND source NOT IN ('read', 'reader')
                GROUP BY book_id
            ) AS book_sessions ON book_sessions.book_id = books.id
            ORDER BY books.pinned DESC, books.added_at DESC
            "#,
        )?;
        let rows = stmt.query_map([], map_book_row)?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .context("failed to list library books")
    }

    pub fn get_book(&self, id: i64) -> Result<Option<BookRecord>> {
        let conn = self.connection()?;
        let mut stmt = conn.prepare(
            r#"
            SELECT
                books.id,
                books.title,
                books.author,
                books.path,
                books.format,
                books.cover_path,
                books.current_index,
                books.current_chapter,
                books.read_index,
                books.read_chapter,
                books.total_chars,
                books.pinned,
                COALESCE(book_sessions.average_wpm, 0.0),
                books.added_at,
                books.type_progress,
                books.read_progress,
                COALESCE(book_sessions.typed_words, 0),
                COALESCE(book_sessions.typed_seconds, 0),
                COALESCE(book_sessions.session_count, 0)
            FROM books
            LEFT JOIN (
                SELECT
                    book_id,
                    SUM(wpm * MAX(duration_seconds, 1)) / NULLIF(SUM(MAX(duration_seconds, 1)), 0) AS average_wpm,
                    CAST(COALESCE(SUM(words_typed), 0) AS INTEGER) AS typed_words,
                    CAST(COALESCE(SUM(duration_seconds), 0) AS INTEGER) AS typed_seconds,
                    COUNT(*) AS session_count
                FROM typing_sessions
                WHERE book_id > 0 AND words_typed >= 5 AND source NOT IN ('read', 'reader')
                GROUP BY book_id
            ) AS book_sessions ON book_sessions.book_id = books.id
            WHERE books.id = ?1
            "#,
        )?;
        let mut rows = stmt.query(params![id])?;
        if let Some(row) = rows.next()? {
            Ok(Some(map_book(row)?))
        } else {
            Ok(None)
        }
    }

    pub fn update_progress(
        &self,
        book_id: i64,
        current_index: i64,
        current_chapter: i64,
        progress: Option<f64>,
    ) -> Result<()> {
        let conn = self.connection()?;
        if let Some(p) = progress {
            conn.execute(
                "UPDATE books SET current_index = ?2, current_chapter = ?3, type_progress = ?4 WHERE id = ?1",
                params![book_id, current_index, current_chapter, sanitize_progress(p)],
            )
            .context("failed to update typing progress")?;
        } else {
            conn.execute(
                "UPDATE books SET current_index = ?2, current_chapter = ?3 WHERE id = ?1",
                params![book_id, current_index, current_chapter],
            )
            .context("failed to update typing progress")?;
        }
        Ok(())
    }

    pub fn update_read_progress(
        &self,
        book_id: i64,
        read_index: i64,
        read_chapter: i64,
        progress: Option<f64>,
    ) -> Result<()> {
        let conn = self.connection()?;
        if let Some(p) = progress {
            conn.execute(
                "UPDATE books SET read_index = ?2, read_chapter = ?3, read_progress = ?4 WHERE id = ?1",
                params![book_id, read_index, read_chapter, sanitize_progress(p)],
            )
            .context("failed to update reading progress")?;
        } else {
            conn.execute(
                "UPDATE books SET read_index = ?2, read_chapter = ?3 WHERE id = ?1",
                params![book_id, read_index, read_chapter],
            )
            .context("failed to update reading progress")?;
        }
        Ok(())
    }

    pub fn rename_book(&self, book_id: i64, title: &str) -> Result<()> {
        let conn = self.connection()?;
        conn.execute(
            "UPDATE books SET title = ?2 WHERE id = ?1",
            params![book_id, title.trim()],
        )?;
        Ok(())
    }

    pub fn update_book_cover(&self, book_id: i64, cover_path: Option<&str>) -> Result<()> {
        let conn = self.connection()?;
        let old_cover: Option<String> = conn
            .query_row(
                "SELECT cover_path FROM books WHERE id = ?1",
                params![book_id],
                |row| row.get::<_, Option<String>>(0),
            )
            .optional()?
            .flatten();

        conn.execute(
            "UPDATE books SET cover_path = ?2 WHERE id = ?1",
            params![book_id, cover_path],
        )?;

        if let Some(previous) = old_cover {
            if cover_path != Some(previous.as_str()) {
                let remaining_refs: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM books WHERE cover_path = ?1",
                        params![previous],
                        |row| row.get(0),
                    )
                    .unwrap_or(0);
                if remaining_refs == 0 {
                    remove_file_if_within_app_subdir(&self.path, "covers", &previous);
                }
            }
        }

        Ok(())
    }

    pub fn set_book_pinned(&self, book_id: i64, pinned: bool) -> Result<()> {
        let conn = self.connection()?;
        conn.execute(
            "UPDATE books SET pinned = ?2 WHERE id = ?1",
            params![book_id, if pinned { 1 } else { 0 }],
        )?;
        Ok(())
    }

    pub fn delete_book(&self, book_id: i64) -> Result<()> {
        let mut conn = self.connection()?;
        let tx = conn.transaction()?;
        let (cover_path, book_path): (Option<String>, Option<String>) = tx
            .query_row(
                "SELECT cover_path, path FROM books WHERE id = ?1",
                params![book_id],
                |row| Ok((row.get::<_, Option<String>>(0)?, row.get::<_, Option<String>>(1)?)),
            )
            .optional()
            .context("failed to read book path and cover before deletion")?
            .unwrap_or((None, None));

        tx.execute(
            "UPDATE typing_sessions SET book_id = NULL WHERE book_id = ?1",
            params![book_id],
        )?;
        tx.execute("DELETE FROM books WHERE id = ?1", params![book_id])?;
        tx.commit()?;

        if let Some(path) = cover_path {
            let remaining_refs: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM books WHERE cover_path = ?1",
                    params![path],
                    |row| row.get(0),
                )
                .unwrap_or(0);
            if remaining_refs == 0 {
                remove_file_if_within_app_subdir(&self.path, "covers", &path);
            }
        }

        if let Some(path) = book_path {
            remove_file_if_within_app_subdir(&self.path, "extracted_books", &path);
        }

        Ok(())
    }

    pub fn clear_session_history(&self) -> Result<()> {
        let mut conn = self.connection()?;
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM session_analytics", [])?;
        tx.execute("DELETE FROM typing_sessions", [])?;
        tx.execute("DELETE FROM lifetime_key_stats", [])?;
        tx.execute("DELETE FROM lifetime_confusions", [])?;
        tx.execute("DELETE FROM lifetime_transitions", [])?;
        tx.execute(
            "UPDATE profile_progress SET total_xp = 0, streak_days = 0, last_active_day = NULL, rested_words_available = 100 WHERE id = 1",
            [],
        )?;
        tx.execute("DELETE FROM achievements", [])?;
        tx.commit()?;
        Ok(())
    }

    pub fn gain_one_level(&self) -> Result<()> {
        let conn = self.connection()?;
        let current_xp: i64 = conn.query_row(
            "SELECT total_xp FROM profile_progress WHERE id = 1",
            [],
            |row| row.get(0),
        )?;

        let current_level = level_from_xp(current_xp).max(1);
        let next_level = current_level + 1;
        let next_xp = xp_threshold_for_level(next_level);

        conn.execute(
            "UPDATE profile_progress SET total_xp = ? WHERE id = 1",
            [next_xp],
        )?;
        Ok(())
    }

    pub fn delete_library(&self) -> Result<()> {
        let mut conn = self.connection()?;
        let tx = conn.transaction()?;
        let mut cover_stmt =
            tx.prepare("SELECT cover_path FROM books WHERE cover_path IS NOT NULL")?;
        let cover_paths = cover_stmt
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        drop(cover_stmt);

        let mut book_path_stmt = tx.prepare("SELECT path FROM books")?;
        let book_paths = book_path_stmt
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        drop(book_path_stmt);

        tx.execute("DELETE FROM session_analytics", [])?;
        tx.execute("DELETE FROM typing_sessions", [])?;
        tx.execute("DELETE FROM lifetime_key_stats", [])?;
        tx.execute("DELETE FROM lifetime_confusions", [])?;
        tx.execute("DELETE FROM lifetime_transitions", [])?;
        tx.execute("DELETE FROM books", [])?;
        tx.execute(
            "UPDATE profile_progress SET total_xp = 0, streak_days = 0, last_active_day = NULL, rested_words_available = 100 WHERE id = 1",
            [],
        )?;
        tx.execute("DELETE FROM achievements", [])?;
        tx.commit()?;

        for path in cover_paths {
            remove_file_if_within_app_subdir(&self.path, "covers", &path);
        }

        for path in book_paths {
            remove_file_if_within_app_subdir(&self.path, "extracted_books", &path);
        }

        Ok(())
    }

    pub fn finalize_session(
        &self,
        session: &TypingSessionInput,
        context: &SessionContext,
        finalized: &FinalizedAnalytics,
    ) -> Result<SessionSummaryResponse> {
        let mut conn = self.connection()?;
        let tx = conn.transaction()?;

        let before =
            load_profile(&tx).context("failed to load profile during session finalization")?;
        let day = local_day_from_timestamp(&session.end_time);
        let (streak_days, rested_words_available, next_last_active_day) =
            if session.words_typed < 5 {
                (
                    before.streak_days,
                    before.rested_words_available,
                    before.last_active_day.clone(),
                )
            } else {
                let same_day = before.last_active_day.as_deref() == Some(day.as_str());
                let next_streak = if same_day {
                    before.streak_days.max(1)
                } else {
                    next_streak_days(before.last_active_day.as_deref(), &day, before.streak_days)
                };
                let next_rested = if same_day {
                    before.rested_words_available
                } else {
                    100
                };
                (next_streak, next_rested, Some(day))
            };

        let safe_wpm = sanitize_float(session.wpm, 0.0).max(0.0);
        let safe_accuracy = sanitize_float(session.accuracy, 0.0).clamp(0.0, 100.0);
        let safe_rhythm = sanitize_float(finalized.deep_analytics.rhythm_score, 0.0).clamp(0.0, 100.0);
        let safe_focus = sanitize_float(finalized.deep_analytics.focus_score, 0.0).clamp(0.0, 100.0);
        let safe_cadence_cv = sanitize_float(finalized.deep_analytics.cadence_cv, 0.0).max(0.0);

        let accuracy_multiplier = accuracy_multiplier(safe_accuracy);
        let cadence_multiplier = if safe_rhythm >= 90.0 { 1.15 } else { 1.0 };
        let endurance_multiplier = 1.0 + finalized.endurance_segments as f64 * 0.05;
        let base_xp = (session.words_typed.max(0) as f64
            * accuracy_multiplier
            * cadence_multiplier
            * endurance_multiplier)
            .round() as i64;
        let is_short_session = session.words_typed < 5;
        let is_practice_session =
            session.source == "test" || session.source == "practice" || session.book_id.is_none();
        let rested_words_consumed = if is_short_session {
            0
        } else {
            rested_words_available.min(session.words_typed.max(0))
        };
        let rested_bonus_xp = if is_practice_session {
            0
        } else {
            (rested_words_consumed as f64
                * accuracy_multiplier
                * cadence_multiplier
                * endurance_multiplier)
                .round() as i64
        };
        let xp_gained = if is_practice_session {
            0
        } else {
            base_xp + rested_bonus_xp
        };
        let total_xp = before.total_xp + xp_gained;
        let level_before = level_from_xp(before.total_xp);
        let level_after = level_from_xp(total_xp);
        let remaining_rested_words = if is_practice_session || is_short_session {
            rested_words_available
        } else {
            (rested_words_available - rested_words_consumed).max(0)
        };

        tx.execute(
            r#"
            UPDATE profile_progress
            SET total_xp = ?1,
                streak_days = ?2,
                last_active_day = ?3,
                rested_words_available = ?4
            WHERE id = 1
            "#,
            params![
                total_xp,
                streak_days,
                next_last_active_day,
                remaining_rested_words
            ],
        )?;

        tx.execute(
            r#"
            INSERT INTO typing_sessions
            (
                book_id,
                source,
                source_label,
                start_time,
                end_time,
                words_typed,
                chars_typed,
                errors,
                wpm,
                accuracy,
                duration_seconds,
                xp_gained,
                rhythm_score,
                focus_score
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
            "#,
            params![
                if is_practice_session {
                    None
                } else {
                    session.book_id
                },
                session.source,
                session.source_label,
                session.start_time,
                session.end_time,
                session.words_typed,
                session.chars_typed,
                session.errors,
                safe_wpm,
                safe_accuracy,
                session.duration_seconds,
                xp_gained,
                safe_rhythm,
                safe_focus
            ],
        )
        .context("failed to persist typing session")?;
        let session_id = tx.last_insert_rowid();

        let layout_rows_json = serde_json::to_string(&context.keyboard_layout.rows)
            .context("failed to serialize layout rows")?;
        let macro_wpm_json = serde_json::to_string(&finalized.deep_analytics.macro_wpm)
            .context("failed to serialize macro wpm")?;
        let macro_accuracy_json = serde_json::to_string(&finalized.deep_analytics.macro_accuracy)
            .context("failed to serialize macro accuracy")?;
        let recent_wpm_json = "[]".to_string();
        let confusion_json = serde_json::to_string(&finalized.deep_analytics.confusion_pairs)
            .context("failed to serialize confusion pairs")?;
        let transition_stats_json = serde_json::to_string(&finalized.transition_stats)
            .context("failed to serialize transition stats")?;
        let key_accuracy_json = serde_json::to_string(&finalized.deep_analytics.key_accuracies)
            .context("failed to serialize key accuracies")?;


        tx.execute(
            r#"
            INSERT INTO session_analytics
            (
                session_id,
                keyboard_layout_id,
                keyboard_layout_name,
                keyboard_layout_rows_json,
                macro_wpm_json,
                macro_accuracy_json,
                recent_wpm_json,
                confusion_json,
                transition_stats_json,
                cadence_cv,
                active_typing_seconds,
                key_accuracy_json
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            "#,
            params![
                session_id,
                context.keyboard_layout.id,
                context.keyboard_layout.name,
                layout_rows_json,
                macro_wpm_json,
                macro_accuracy_json,
                recent_wpm_json,
                confusion_json,
                transition_stats_json,
                safe_cadence_cv,
                finalized.deep_analytics.active_typing_seconds,
                key_accuracy_json
            ],
        )
        .context("failed to persist session analytics")?;

        if session.words_typed >= 5 && session.source != "read" && session.source != "reader" {
            let layout_id = if context.keyboard_layout.id.trim().is_empty() {
                "qwerty-us"
            } else {
                context.keyboard_layout.id.as_str()
            };
            for acc in &finalized.deep_analytics.key_accuracies {
                tx.execute(
                    r#"
                    INSERT INTO lifetime_key_stats (layout_id, key, correct, total)
                    VALUES (?1, ?2, ?3, ?4)
                    ON CONFLICT(layout_id, key) DO UPDATE SET
                        correct = correct + excluded.correct,
                        total = total + excluded.total
                    "#,
                    params![layout_id, acc.key, acc.correct, acc.total],
                )?;
            }
            for pair in &finalized.deep_analytics.confusion_pairs {
                tx.execute(
                    r#"
                    INSERT INTO lifetime_confusions (layout_id, expected, typed, count)
                    VALUES (?1, ?2, ?3, ?4)
                    ON CONFLICT(layout_id, expected, typed) DO UPDATE SET
                        count = count + excluded.count
                    "#,
                    params![layout_id, pair.expected, pair.typed, pair.count],
                )?;
            }
            for stat in &finalized.transition_stats {
                let existing: Option<(i64, f64, f64, i64)> = tx
                    .query_row(
                        "SELECT count, mean, m2, error_count FROM lifetime_transitions WHERE layout_id = ?1 AND combo = ?2",
                        params![layout_id, stat.combo],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                    )
                    .optional()?;
                let mut agg = match existing {
                    Some((count, mean, m2, error_count)) => TransitionAggregate {
                        count,
                        mean,
                        m2,
                        error_count,
                    },
                    None => TransitionAggregate::default(),
                };
                agg.merge_stat(stat);
                tx.execute(
                    r#"
                    INSERT INTO lifetime_transitions (layout_id, combo, count, mean, m2, error_count)
                    VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                    ON CONFLICT(layout_id, combo) DO UPDATE SET
                        count = excluded.count,
                        mean = excluded.mean,
                        m2 = excluded.m2,
                        error_count = excluded.error_count
                    "#,
                    params![layout_id, stat.combo, agg.count, agg.mean, agg.m2, agg.error_count],
                )?;
            }
        }


        let total_words_after: i64 = tx.query_row(
            "SELECT CAST(COALESCE(SUM(words_typed), 0) AS INTEGER) FROM typing_sessions WHERE words_typed >= 5 AND source NOT IN ('read', 'reader')",
            [],
            |row| row.get(0),
        )?;
        let existing_achievements = load_achievement_keys(&tx)?;
        let newly_earned_achievements = build_new_achievements(
            session,
            safe_wpm,
            safe_accuracy,
            total_words_after,
            &existing_achievements,
            &session.end_time,
        );
        for award in &newly_earned_achievements {
            tx.execute(
                "INSERT OR IGNORE INTO achievements (achievement_key, earned_at) VALUES (?1, ?2)",
                params![award.key, award.earned_at],
            )?;
        }

        tx.commit()?;

        let mut deep_analytics = finalized.deep_analytics.clone();
        deep_analytics.rhythm_score = safe_rhythm;
        deep_analytics.focus_score = safe_focus;
        deep_analytics.cadence_cv = safe_cadence_cv;

        let profile = build_profile_progress(total_xp, streak_days, remaining_rested_words);
        Ok(SessionSummaryResponse {
            session_id,
            xp_gained,
            rested_bonus_xp,
            accuracy_multiplier,
            cadence_multiplier,
            endurance_multiplier,
            level_before,
            level_after,
            unlocked_rewards: reward_messages(level_before, level_after),
            newly_earned_achievements,
            profile,
            deep_analytics,
            session_point: SessionPoint {
                id: session_id,
                book_id: session.book_id,
                title: session.source_label.clone(),
                source: session.source.clone(),
                start_time: session.start_time.clone(),
                end_time: session.end_time.clone(),
                duration_seconds: session.duration_seconds,
                words_typed: session.words_typed,
                chars_typed: session.chars_typed,
                wpm: safe_wpm,
                accuracy: safe_accuracy,
                xp_gained,
                rhythm_score: safe_rhythm,
                focus_score: safe_focus,
            },
        })
    }

    pub fn analytics(&self) -> Result<AnalyticsSummary> {
        let conn = self.connection()?;
        let (
            total_words_typed,
            total_chars_typed,
            total_time_seconds,
            average_wpm,
            average_accuracy,
            sessions,
            best_wpm,
            best_accuracy,
            longest_session_seconds,
        ) = conn.query_row(
            r#"
            SELECT
                CAST(COALESCE(SUM(words_typed), 0) AS INTEGER),
                CAST(COALESCE(SUM(chars_typed), 0) AS INTEGER),
                CAST(COALESCE(SUM(duration_seconds), 0) AS INTEGER),
                COALESCE(SUM(wpm * MAX(duration_seconds, 1)) / NULLIF(SUM(MAX(duration_seconds, 1)), 0), 0.0),
                COALESCE(SUM(accuracy * MAX(chars_typed, 1)) / NULLIF(SUM(MAX(chars_typed, 1)), 0), 100.0),
                COUNT(*),
                COALESCE(MAX(wpm), 0.0),
                COALESCE(MAX(accuracy), 0.0),
                CAST(COALESCE(MAX(duration_seconds), 0) AS INTEGER)
            FROM typing_sessions
            WHERE words_typed >= 5 AND source NOT IN ('read', 'reader')
            "#,
            [],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                    sanitize_float(row.get::<_, f64>(3)?, 0.0).max(0.0),
                    sanitize_float(row.get::<_, f64>(4)?, 100.0).clamp(0.0, 100.0),
                    row.get::<_, i64>(5)?,
                    sanitize_float(row.get::<_, f64>(6)?, 0.0).max(0.0),
                    sanitize_float(row.get::<_, f64>(7)?, 0.0).clamp(0.0, 100.0),
                    row.get::<_, i64>(8)?,
                ))
            },
        )?;

        let mut history_stmt = conn.prepare(
            r#"
            SELECT
                end_time,
                wpm,
                accuracy,
                words_typed,
                duration_seconds,
                chars_typed
            FROM typing_sessions
            WHERE words_typed >= 5 AND source NOT IN ('read', 'reader')
            "#,
        )?;
        // (weighted_wpm_sum, duration_weight, weighted_acc_sum, chars_weight, count, words_typed)
        let mut history_buckets: BTreeMap<String, (f64, i64, f64, i64, i64, i64)> = BTreeMap::new();
        let history_rows = history_stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, f64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, i64>(5)?,
            ))
        })?;
        for row in history_rows {
            let (end_time, wpm, accuracy, words_typed, duration_seconds, chars_typed) = row?;
            let day = local_day_from_timestamp(&end_time);
            let dur_w = duration_seconds.max(1);
            let char_w = chars_typed.max(1);
            let entry = history_buckets.entry(day).or_insert((0.0, 0, 0.0, 0, 0, 0));
            entry.0 += sanitize_float(wpm, 0.0) * dur_w as f64;
            entry.1 += dur_w;
            entry.2 += sanitize_float(accuracy, 0.0) * char_w as f64;
            entry.3 += char_w;
            entry.4 += 1;
            entry.5 += words_typed;
        }
        let history = history_buckets
            .into_iter()
            .map(
                |(day, (wpm_sum, dur_w, acc_sum, char_w, count, words_typed))| {
                    crate::models::DailyMetric {
                        day,
                        wpm: if dur_w > 0 {
                            wpm_sum / dur_w as f64
                        } else {
                            0.0
                        },
                        accuracy: if char_w > 0 {
                            acc_sum / char_w as f64
                        } else {
                            100.0
                        },
                        sessions: count,
                        words_typed,
                    }
                },
            )
            .collect::<Vec<_>>();

        let mut session_stmt = conn.prepare(
            r#"
            SELECT
                typing_sessions.id,
                CASE WHEN typing_sessions.book_id > 0 THEN CAST(typing_sessions.book_id AS INTEGER) ELSE NULL END,
                CASE
                    WHEN typing_sessions.source = 'book' THEN COALESCE(books.title, typing_sessions.source_label)
                    ELSE typing_sessions.source_label
                END AS title,
                typing_sessions.source,
                typing_sessions.start_time,
                typing_sessions.end_time,
                CAST(typing_sessions.duration_seconds AS INTEGER),
                CAST(typing_sessions.words_typed AS INTEGER),
                CAST(typing_sessions.chars_typed AS INTEGER),
                CAST(typing_sessions.wpm AS REAL),
                CAST(typing_sessions.accuracy AS REAL),
                CAST(typing_sessions.xp_gained AS INTEGER),
                CAST(typing_sessions.rhythm_score AS REAL),
                CAST(typing_sessions.focus_score AS REAL)
            FROM typing_sessions
            LEFT JOIN books ON books.id = typing_sessions.book_id
            WHERE typing_sessions.words_typed >= 5 AND typing_sessions.source NOT IN ('read', 'reader')
            ORDER BY typing_sessions.start_time DESC
            LIMIT 100
            "#,
        )?;
        let session_points = session_stmt
            .query_map([], |row| {
                Ok(SessionPoint {
                    id: row.get(0)?,
                    book_id: row.get(1)?,
                    title: row.get(2)?,
                    source: row.get(3)?,
                    start_time: row.get(4)?,
                    end_time: row.get(5)?,
                    duration_seconds: row.get(6)?,
                    words_typed: row.get(7)?,
                    chars_typed: row.get(8)?,
                    wpm: sanitize_float(row.get::<_, f64>(9)?, 0.0).max(0.0),
                    accuracy: sanitize_float(row.get::<_, f64>(10)?, 0.0).clamp(0.0, 100.0),
                    xp_gained: row.get(11)?,
                    rhythm_score: sanitize_float(row.get::<_, f64>(12)?, 0.0).clamp(0.0, 100.0),
                    focus_score: sanitize_float(row.get::<_, f64>(13)?, 0.0).clamp(0.0, 100.0),
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        let profile_row = load_profile(&conn)?;
        let today_local = Local::now().format("%Y-%m-%d").to_string();
        let (effective_streak, effective_rested) =
            effective_profile_for_day(&profile_row, &today_local);
        let profile = build_profile_progress(
            profile_row.total_xp,
            effective_streak,
            effective_rested,
        );

        let mut achievement_stmt = conn.prepare(
            "SELECT achievement_key, earned_at FROM achievements ORDER BY earned_at ASC",
        )?;
        let achievements = achievement_stmt
            .query_map([], |row| {
                Ok(AchievementAward {
                    key: row.get(0)?,
                    earned_at: row.get(1)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        let active_layout_id: String = conn
            .query_row(
                "SELECT keyboard_layout FROM settings WHERE id = 1",
                [],
                |row| row.get::<_, String>(0),
            )
            .unwrap_or_else(|_| "qwerty-us".to_string());
        let latest_deep_analytics = self.latest_deep_analytics(&conn)?;
        let (aggregate_confusions, aggregate_transitions, key_accuracies) =
            self.aggregate_deep_analytics(&conn, &active_layout_id)?;


        Ok(AnalyticsSummary {
            total_words_typed,
            total_chars_typed,
            total_time_seconds,
            average_wpm,
            average_accuracy,
            sessions,
            best_wpm,
            best_accuracy,
            longest_session_seconds,
            history,
            session_points,
            profile,
            achievements,
            latest_deep_analytics,
            aggregate_confusions,
            aggregate_transitions,
            key_accuracies,
        })
    }

    pub fn get_settings(&self) -> Result<AppSettings> {
        let conn = self.connection()?;
        conn.query_row(
            r#"
            SELECT
                theme,
                type_font,
                read_font,
                reader_mode,
                interaction_mode,
                base_font_size,
                line_height,
                tab_to_skip,
                ignore_quotation_marks,
                ignored_characters,
                focus_mode,
                keyboard_layout,
                custom_keyboard_layout,
                smooth_caret,
                type_test_duration,
                versus_bot_cpm,
                practice_word_bank_type,
                error_color,
                success_color,
                effects_intensity,
                username,
                profile_bio,
                keyboard_sound
            FROM settings
            WHERE id = 1
            "#,
            [],
            |row| {
                let raw_font_size: i64 = row.get(5)?;
                let raw_line_height = sanitize_float(row.get::<_, f64>(6)?, 1.7);
                let raw_error_color: String = row.get(17)?;
                let raw_success_color: String = row.get(18)?;
                Ok(AppSettings {
                    theme: row.get(0)?,
                    font: row.get(1)?,
                    read_font: row.get(2)?,
                    reader_mode: row.get(3)?,
                    interaction_mode: row.get(4)?,
                    base_font_size: raw_font_size.clamp(12, 36),
                    line_height: raw_line_height.clamp(1.1, 2.4),
                    tab_to_skip: row.get::<_, i64>(7)? == 1,
                    ignore_quotation_marks: row.get::<_, i64>(8)? == 1,
                    ignored_characters: row.get(9)?,
                    focus_mode: row.get::<_, i64>(10)? == 1,
                    keyboard_layout: row.get(11)?,
                    custom_keyboard_layout: row.get(12)?,
                    smooth_caret: row.get::<_, i64>(13)? == 1,
                    type_test_duration: row.get(14)?,
                    versus_bot_cpm: row.get(15)?,
                    practice_word_bank_type: row.get(16)?,
                    error_color: sanitize_hex_color(&raw_error_color, "#ed8796"),
                    success_color: sanitize_hex_color(&raw_success_color, "#a6da95"),
                    effects_intensity: row.get(19)?,
                    username: row.get(20)?,
                    profile_bio: row.get(21)?,
                    keyboard_sound: row.get(22)?,
                })
            },
        )
        .context("failed to load settings")
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<AppSettings> {
        let conn = self.connection()?;
        conn.execute(
            r#"
            UPDATE settings
            SET theme = ?1,
                type_font = ?2,
                read_font = ?3,
                reader_mode = ?4,
                interaction_mode = ?5,
                base_font_size = ?6,
                line_height = ?7,
                tab_to_skip = ?8,
                ignore_quotation_marks = ?9,
                ignored_characters = ?10,
                focus_mode = ?11,
                keyboard_layout = ?12,
                custom_keyboard_layout = ?13,
                smooth_caret = ?14,
                type_test_duration = ?15,
                versus_bot_cpm = ?16,
                practice_word_bank_type = ?17,
                error_color = ?18,
                success_color = ?19,
                effects_intensity = ?20,
                username = ?21,
                profile_bio = ?22,
                keyboard_sound = ?23
            WHERE id = 1
            "#,
            params![
                settings.theme,
                settings.font,
                settings.read_font,
                settings.reader_mode,
                settings.interaction_mode,
                settings.base_font_size,
                sanitize_float(settings.line_height, 1.7),
                if settings.tab_to_skip { 1 } else { 0 },
                if settings.ignore_quotation_marks {
                    1
                } else {
                    0
                },
                settings.ignored_characters,
                if settings.focus_mode { 1 } else { 0 },
                settings.keyboard_layout,
                settings.custom_keyboard_layout,
                if settings.smooth_caret { 1 } else { 0 },
                settings.type_test_duration,
                settings.versus_bot_cpm,
                settings.practice_word_bank_type.clone(),
                settings.error_color.clone(),
                settings.success_color.clone(),
                settings.effects_intensity.clone(),
                clamp_profile_text(&settings.username, USERNAME_MAX_CHARS),
                clamp_profile_text(&settings.profile_bio, PROFILE_BIO_MAX_CHARS),
                settings.keyboard_sound
            ],
        )
        .context("failed to save settings")?;
        self.get_settings()
    }

    pub fn export_to(&self, destination: &Path) -> Result<()> {
        let self_canon = canonicalize_for_compare(&self.path);
        let dest_canon = canonicalize_for_compare(destination);
        if self_canon == dest_canon {
            anyhow::bail!("cannot export database over the active database file");
        }

        if let Some(parent) = destination.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).with_context(|| {
                    format!("failed to create export directory {}", parent.display())
                })?;
            }
        }

        let temp_path = unique_sibling_temp_path(destination, "export-tmp");
        struct TempFileGuard(PathBuf);
        impl Drop for TempFileGuard {
            fn drop(&mut self) {
                let _ = fs::remove_file(&self.0);
            }
        }
        let guard = TempFileGuard(temp_path.clone());

        let conn = self.connection()?;
        let temp_path_str = temp_path
            .to_str()
            .context("export destination path must be valid UTF-8")?;
        conn.execute("VACUUM INTO ?1", params![temp_path_str])
            .with_context(|| format!("failed to export database to {}", destination.display()))?;
        drop(conn);

        #[cfg(target_os = "windows")]
        {
            let prev_backup = if destination.exists() {
                let bak = unique_sibling_temp_path(destination, "export-bak");
                fs::rename(destination, &bak)
                    .with_context(|| format!("failed to replace {}", destination.display()))?;
                Some(bak)
            } else {
                None
            };
            if let Err(err) = fs::rename(&temp_path, destination) {
                if let Some(bak) = prev_backup {
                    let _ = fs::rename(&bak, destination);
                }
                return Err(err).with_context(|| {
                    format!("failed to finalize export to {}", destination.display())
                });
            }
            if let Some(bak) = prev_backup {
                let _ = fs::remove_file(&bak);
            }
        }

        #[cfg(not(target_os = "windows"))]
        fs::rename(&temp_path, destination)
            .with_context(|| format!("failed to finalize export to {}", destination.display()))?;
        std::mem::forget(guard);
        Ok(())
    }

    pub fn import_from(&self, source: &Path) -> Result<()> {
        if !source.exists() {
            anyhow::bail!("database import source does not exist");
        }

        let stage_dir = StageTempDir::new("db-import")?;
        let staged_source = stage_dir.path.join("staged.sqlite");
        fs::copy(source, &staged_source).with_context(|| {
            format!("failed to stage database import from {}", source.display())
        })?;

        let source_wal = sibling_path_with_suffix(source, "-wal");
        let has_wal = source_wal.exists();
        if has_wal {
            fs::copy(&source_wal, stage_dir.path.join("staged.sqlite-wal")).with_context(|| {
                format!(
                    "failed to stage WAL sidecar from {}",
                    source_wal.display()
                )
            })?;
        }

        let metadata = fs::metadata(&staged_source)
            .with_context(|| format!("failed to validate database at {}", source.display()))?;
        if metadata.len() == 0 {
            anyhow::bail!(
                "failed to validate database at {}: database file is empty",
                source.display()
            );
        }
        if metadata.len() > 256 * 1024 * 1024 {
            anyhow::bail!(
                "failed to validate database at {}: database exceeds maximum allowed size (256 MB)",
                source.display()
            );
        }

        {
            let staged_conn = Connection::open(&staged_source)
                .with_context(|| format!("failed to validate database at {}", source.display()))?;
            let _ = staged_conn.set_db_config(
                rusqlite::config::DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA,
                false,
            );
            let _ = staged_conn.set_db_config(
                rusqlite::config::DbConfig::SQLITE_DBCONFIG_DEFENSIVE,
                true,
            );
            if has_wal {
                staged_conn
                    .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
                    .with_context(|| {
                        format!("failed to validate database at {}", source.display())
                    })?;
            }
            validate_open_connection(&staged_conn, source)?;
            sanitize_imported_book_paths(&staged_conn, &self.path)?;
        }

        let staged_db = Database {
            path: staged_source.clone(),
        };
        staged_db
            .init()
            .context("failed to initialize imported database schema")?;
        staged_db
            .list_books()
            .context("failed to verify imported books table")?;
        staged_db
            .get_settings()
            .context("failed to verify imported settings table")?;
        staged_db
            .analytics()
            .context("failed to verify imported analytics")?;

        let clean_staged = stage_dir.path.join("clean.sqlite");
        staged_db
            .export_to(&clean_staged)
            .context("failed to compact staged import database")?;

        let backup_path = sibling_path_with_suffix(&self.path, ".import-backup");
        let had_existing_database = self.path.exists();
        if had_existing_database {
            self.export_to(&backup_path)
                .context("failed to back up current database before import")?;
        }

        let import_result = (|| -> Result<()> {
            replace_database_online(&clean_staged, &self.path).with_context(|| {
                format!("failed to import database from {}", source.display())
            })?;
            self.init()
        })();

        if let Err(import_error) = import_result {
            if had_existing_database {
                replace_database_online(&backup_path, &self.path).with_context(|| {
                    format!(
                        "database import failed and backup restore also failed after: {import_error:#}"
                    )
                })?;
                self.init()
                    .context("failed to restore the database after an import failure")?;
            }
            let _ = fs::remove_file(&backup_path);
            return Err(import_error);
        }

        let _ = fs::remove_file(&backup_path);
        Ok(())
    }

    pub fn get_book_by_path(&self, book_path: &str) -> Result<Option<BookRecord>> {
        let conn = self.connection()?;
        let mut stmt = conn.prepare(
            r#"
            SELECT
                books.id,
                books.title,
                books.author,
                books.path,
                books.format,
                books.cover_path,
                books.current_index,
                books.current_chapter,
                books.read_index,
                books.read_chapter,
                books.total_chars,
                books.pinned,
                COALESCE(book_sessions.average_wpm, 0.0),
                books.added_at,
                books.type_progress,
                books.read_progress,
                COALESCE(book_sessions.typed_words, 0),
                COALESCE(book_sessions.typed_seconds, 0),
                COALESCE(book_sessions.session_count, 0)
            FROM books
            LEFT JOIN (
                SELECT
                    book_id,
                    SUM(wpm * MAX(duration_seconds, 1)) / NULLIF(SUM(MAX(duration_seconds, 1)), 0) AS average_wpm,
                    CAST(COALESCE(SUM(words_typed), 0) AS INTEGER) AS typed_words,
                    CAST(COALESCE(SUM(duration_seconds), 0) AS INTEGER) AS typed_seconds,
                    COUNT(*) AS session_count
                FROM typing_sessions
                WHERE book_id > 0 AND words_typed >= 5 AND source NOT IN ('read', 'reader')
                GROUP BY book_id
            ) AS book_sessions ON book_sessions.book_id = books.id
            WHERE books.path = ?1
            "#,
        )?;
        let mut rows = stmt.query(params![book_path])?;
        if let Some(row) = rows.next()? {
            Ok(Some(map_book(row)?))
        } else {
            Ok(None)
        }
    }

    fn latest_deep_analytics(&self, conn: &Connection) -> Result<Option<DeepAnalytics>> {
        let row = conn
            .query_row(
                r#"
                SELECT
                    session_analytics.macro_wpm_json,
                    session_analytics.macro_accuracy_json,
                    session_analytics.recent_wpm_json,
                    session_analytics.confusion_json,
                    session_analytics.transition_stats_json,
                    typing_sessions.rhythm_score,
                    session_analytics.cadence_cv,
                    typing_sessions.focus_score,
                    session_analytics.active_typing_seconds,
                    session_analytics.key_accuracy_json
                FROM session_analytics
                INNER JOIN typing_sessions ON typing_sessions.id = session_analytics.session_id
                WHERE typing_sessions.words_typed >= 5 AND typing_sessions.source NOT IN ('read', 'reader')
                ORDER BY typing_sessions.start_time DESC
                LIMIT 1
                "#,
                [],
                |row| {
                    Ok(DeepAnalytics {
                        macro_wpm: serde_json::from_str::<Vec<crate::models::WpmSample>>(
                            &row.get::<_, String>(0)?,
                        )
                        .unwrap_or_default(),
                        macro_accuracy: serde_json::from_str::<Vec<crate::models::WpmSample>>(
                            &row.get::<_, String>(1)?,
                        )
                        .unwrap_or_default(),
                        recent_wpm: serde_json::from_str::<Vec<crate::models::WpmSample>>(
                            &row.get::<_, String>(2)?,
                        )
                        .unwrap_or_default(),
                        confusion_pairs: serde_json::from_str::<Vec<ConfusionPair>>(
                            &row.get::<_, String>(3)?,
                        )
                        .unwrap_or_default(),
                        transitions: group_transition_stats(
                            &serde_json::from_str::<Vec<TransitionStat>>(&row.get::<_, String>(4)?)
                                .unwrap_or_default(),
                        ),
                        rhythm_score: sanitize_float(row.get::<_, f64>(5)?, 0.0).clamp(0.0, 100.0),
                        cadence_cv: sanitize_float(row.get::<_, f64>(6)?, 0.0).max(0.0),
                        focus_score: sanitize_float(row.get::<_, f64>(7)?, 0.0).clamp(0.0, 100.0),
                        active_typing_seconds: row.get(8)?,
                        key_accuracies: serde_json::from_str::<Vec<crate::models::KeyAccuracy>>(
                            &row.get::<_, String>(9)?,
                        )
                        .unwrap_or_default(),
                    })

                },
            )
            .optional()?;
        Ok(row)
    }

    fn aggregate_deep_analytics(
        &self,
        conn: &Connection,
        active_layout_id: &str,
    ) -> Result<(
        Vec<ConfusionPair>,
        crate::models::TransitionGroups,
        Vec<crate::models::KeyAccuracy>,
    )> {
        let mut layout_has_rows: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM lifetime_key_stats WHERE layout_id = ?1",
                params![active_layout_id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let filter_by_layout = layout_has_rows > 0;
        if !filter_by_layout {
            layout_has_rows = conn
                .query_row("SELECT COUNT(*) FROM lifetime_key_stats", [], |r| r.get(0))
                .unwrap_or(0);
        }

        let mut conf_map = HashMap::<(String, String), i64>::new();
        {
            let sql = if filter_by_layout {
                "SELECT expected, typed, SUM(count) FROM lifetime_confusions WHERE layout_id = ?1 GROUP BY expected, typed"
            } else {
                "SELECT expected, typed, SUM(count) FROM lifetime_confusions GROUP BY expected, typed"
            };
            let mut stmt = conn.prepare(sql)?;
            let rows = if filter_by_layout {
                stmt.query_map(params![active_layout_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?))
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?
            } else {
                stmt.query_map([], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?))
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?
            };
            for (expected, typed, count) in rows {
                *conf_map.entry((expected, typed)).or_default() += count;
            }
        }

        let mut trans_map = HashMap::<String, TransitionAggregate>::new();
        {
            let sql = if filter_by_layout {
                "SELECT combo, count, mean, m2, error_count FROM lifetime_transitions WHERE layout_id = ?1"
            } else {
                "SELECT combo, count, mean, m2, error_count FROM lifetime_transitions"
            };
            let mut stmt = conn.prepare(sql)?;
            let rows = if filter_by_layout {
                stmt.query_map(params![active_layout_id], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, f64>(2)?,
                        r.get::<_, f64>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?
            } else {
                stmt.query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, f64>(2)?,
                        r.get::<_, f64>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?
            };
            for (combo, count, mean, m2, error_count) in rows {
                let agg = TransitionAggregate {
                    count,
                    mean,
                    m2,
                    error_count,
                };
                trans_map
                    .entry(combo.clone())
                    .or_default()
                    .merge_stat(&agg.to_stat(combo));
            }
        }

        let mut acc_map = HashMap::<String, (i64, i64)>::new();
        if layout_has_rows > 0 {
            let sql = if filter_by_layout {
                "SELECT key, SUM(correct), SUM(total) FROM lifetime_key_stats WHERE layout_id = ?1 GROUP BY key"
            } else {
                "SELECT key, SUM(correct), SUM(total) FROM lifetime_key_stats GROUP BY key"
            };
            let mut stmt = conn.prepare(sql)?;
            let rows = if filter_by_layout {
                stmt.query_map(params![active_layout_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?
            } else {
                stmt.query_map([], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?
            };
            for (key, correct, total) in rows {
                let entry = acc_map.entry(key).or_insert((0, 0));
                entry.0 += correct;
                entry.1 += total;
            }
        }

        let mut confusions = conf_map
            .into_iter()
            .map(|((expected, typed), count)| ConfusionPair {
                expected,
                typed,
                count,
            })
            .collect::<Vec<_>>();
        confusions.sort_by(|left, right| {
            right
                .count
                .cmp(&left.count)
                .then_with(|| left.expected.cmp(&right.expected))
                .then_with(|| left.typed.cmp(&right.typed))
        });

        let transition_stats = trans_map
            .into_iter()
            .map(|(combo, aggregate)| aggregate.to_stat(combo))
            .collect::<Vec<_>>();

        let key_accuracies = acc_map
            .into_iter()
            .map(|(key, (correct, total))| crate::models::KeyAccuracy {
                key,
                correct,
                total,
            })
            .collect::<Vec<_>>();

        Ok((
            confusions,
            group_transition_stats(&transition_stats),
            key_accuracies,
        ))
    }

}

fn ensure_column(conn: &Connection, table: &str, column: &str, definition: &str) -> Result<()> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let columns = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<std::result::Result<Vec<_>, _>>()?;

    if columns.iter().any(|existing| existing == column) {
        return Ok(());
    }

    conn.execute_batch(&format!(
        "ALTER TABLE {table} ADD COLUMN {column} {definition}"
    ))
    .with_context(|| format!("failed to add {column} to {table}"))?;
    Ok(())
}

fn map_book_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BookRecord> {
    map_book(row)
}

fn map_book(row: &rusqlite::Row<'_>) -> rusqlite::Result<BookRecord> {
    let current_index: i64 = row.get(6)?;
    let current_chapter: i64 = row.get(7)?;
    let read_index: i64 = row.get(8)?;
    let read_chapter: i64 = row.get(9)?;
    let total_chars: i64 = row.get(10)?;
    let average_wpm = sanitize_float(row.get(12)?, 0.0);
    let raw_type_progress = sanitize_float(row.get(14).unwrap_or(0.0), 0.0);
    let raw_read_progress = sanitize_float(row.get(15).unwrap_or(0.0), 0.0);

    let type_progress = if raw_type_progress > 0.0 {
        raw_type_progress.clamp(0.0, 1.0)
    } else if total_chars > 0 && current_chapter > 0 {
        ((current_index.max(0) as f64 / total_chars as f64).max(0.01)).clamp(0.0, 1.0)
    } else if total_chars > 0 && current_index > 0 {
        (current_index as f64 / total_chars as f64).clamp(0.0, 1.0)
    } else {
        0.0
    };

    let read_progress = if raw_read_progress > 0.0 {
        raw_read_progress.clamp(0.0, 1.0)
    } else if total_chars > 0 && read_chapter > 0 {
        ((read_index.max(0) as f64 / total_chars as f64).max(0.01)).clamp(0.0, 1.0)
    } else if total_chars > 0 && read_index > 0 {
        (read_index as f64 / total_chars as f64).clamp(0.0, 1.0)
    } else {
        0.0
    };

    Ok(BookRecord {
        id: row.get(0)?,
        title: row.get(1)?,
        author: row.get(2)?,
        path: row.get(3)?,
        format: row.get(4)?,
        cover_path: row.get(5)?,
        current_index,
        current_chapter,
        read_index,
        read_chapter,
        type_progress,
        read_progress,
        total_chars,
        pinned: row.get::<_, i64>(11)? == 1,
        average_wpm,
        typed_words: row.get::<_, i64>(16).unwrap_or(0),
        typed_seconds: row.get::<_, i64>(17).unwrap_or(0),
        session_count: row.get::<_, i64>(18).unwrap_or(0),
        added_at: row.get(13)?,
    })
}

fn load_profile(conn: &Connection) -> Result<StoredProfile> {
    conn.query_row(
        "SELECT total_xp, streak_days, last_active_day, rested_words_available FROM profile_progress WHERE id = 1",
        [],
        |row| {
            Ok(StoredProfile {
                total_xp: row.get(0)?,
                streak_days: row.get(1)?,
                last_active_day: row.get(2)?,
                rested_words_available: row.get(3)?,
            })
        },
    )
    .context("failed to load profile progress")
}

fn load_achievement_keys(conn: &Connection) -> Result<HashSet<String>> {
    let mut stmt = conn.prepare("SELECT achievement_key FROM achievements")?;
    let keys = stmt
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<std::result::Result<HashSet<_>, _>>()?;
    Ok(keys)
}

fn build_new_achievements(
    session: &TypingSessionInput,
    safe_wpm: f64,
    safe_accuracy: f64,
    total_words_after: i64,
    existing: &HashSet<String>,
    earned_at: &str,
) -> Vec<AchievementAward> {
    if session.words_typed < 5 {
        return Vec::new();
    }

    let speed_thresholds = [30, 50, 70, 100, 130, 160, 200];
    let duration_thresholds = [1, 2, 5, 10, 15, 20, 30, 45, 60];
    let total_word_thresholds = [100, 500, 1000, 5000, 10_000, 50_000, 100_000];

    let mut keys = Vec::<String>::new();
    for threshold in speed_thresholds {
        if safe_wpm >= threshold as f64 {
            keys.push(format!("speed-{threshold}"));
        }
    }
    for minutes in duration_thresholds {
        if session.duration_seconds >= minutes * 60 {
            keys.push(format!("duration-{minutes}"));
        }
    }
    for threshold in total_word_thresholds {
        if total_words_after >= threshold {
            keys.push(format!("words-{threshold}"));
        }
    }
    if (safe_accuracy - 100.0).abs() <= f64::EPSILON {
        keys.push("accuracy-100".to_string());
    }

    keys.into_iter()
        .filter(|key| !existing.contains(key))
        .map(|key| AchievementAward {
            key,
            earned_at: earned_at.to_string(),
        })
        .collect()
}

fn next_streak_days(previous_day: Option<&str>, current_day: &str, current_streak: i64) -> i64 {
    let Some(previous_day) = previous_day else {
        return 1;
    };
    let Ok(previous) = NaiveDate::parse_from_str(previous_day, "%Y-%m-%d") else {
        return 1;
    };
    let Ok(current) = NaiveDate::parse_from_str(current_day, "%Y-%m-%d") else {
        return 1;
    };

    match current.signed_duration_since(previous).num_days() {
        0 => current_streak.max(1),
        1 => current_streak.max(1) + 1,
        _ => 1,
    }
}

fn effective_profile_for_day(profile: &StoredProfile, today: &str) -> (i64, i64) {
    let Some(last_day) = profile.last_active_day.as_deref() else {
        return (profile.streak_days, profile.rested_words_available);
    };
    if last_day == today {
        return (profile.streak_days, profile.rested_words_available);
    }
    let streak = match (
        NaiveDate::parse_from_str(last_day, "%Y-%m-%d"),
        NaiveDate::parse_from_str(today, "%Y-%m-%d"),
    ) {
        (Ok(prev), Ok(curr)) if curr.signed_duration_since(prev).num_days() <= 1 && curr >= prev => {
            profile.streak_days
        }
        _ => 0,
    };
    (streak, 100)
}

fn accuracy_multiplier(accuracy: f64) -> f64 {
    if (accuracy - 100.0).abs() <= f64::EPSILON {
        2.0
    } else if accuracy >= 98.0 {
        1.5
    } else if accuracy >= 95.0 {
        1.2
    } else if accuracy >= 85.0 {
        1.0
    } else if accuracy >= 50.0 {
        (accuracy - 50.0) / 35.0
    } else {
        0.0
    }
}

fn build_profile_progress(
    total_xp: i64,
    streak_days: i64,
    rested_words_available: i64,
) -> ProfileProgress {
    let level = level_from_xp(total_xp);
    let current_level_xp = xp_threshold_for_level(level);
    let next_level_xp = xp_threshold_for_level(level + 1);
    ProfileProgress {
        total_xp,
        level,
        title: title_for_level(level),
        current_level_xp,
        next_level_xp,
        progress_to_next_level: if next_level_xp <= current_level_xp {
            1.0
        } else {
            ((total_xp - current_level_xp) as f64 / (next_level_xp - current_level_xp) as f64)
                .clamp(0.0, 1.0)
        },
        streak_days,
        rested_words_available,
        unlocks: unlocks_for_level(level),
    }
}

fn level_from_xp(total_xp: i64) -> i64 {
    let mut level = 1_i64;
    while level < 10_000 && xp_threshold_for_level(level + 1) <= total_xp {
        level += 1;
    }
    level
}

fn xp_threshold_for_level(level: i64) -> i64 {
    if level <= 1 {
        0
    } else {
        (1000.0 * (level as f64).powf(1.5)).round() as i64
    }
}

fn title_for_level(level: i64) -> String {
    if level >= 100 {
        "Grandmaster".to_string()
    } else if level >= 50 {
        "Lexicon".to_string()
    } else if level >= 25 {
        "Archivist".to_string()
    } else if level >= 10 {
        "Scribe".to_string()
    } else {
        "Initiate".to_string()
    }
}

fn unlocks_for_level(level: i64) -> UnlockState {
    UnlockState {
        custom_success_colors: level >= 2,
        smooth_caret: level >= 5,
        dracula_theme: level >= 10,
        rosewood_theme: level >= 10,
        custom_error_colors: level >= 10,
        nord_theme: level >= 15,
        mocha_blush_theme: level >= 15,
        premium_typography: level >= 15,
        nebula_drift_theme: true,
        rainy_window_theme: true,
        satin_heart_theme: true,
        everfrost_silence_theme: true,
    }
}

fn reward_messages(level_before: i64, level_after: i64) -> Vec<String> {
    let rewards = [
        (2, "Custom correct colors unlocked"),
        (5, "Smooth caret unlocked"),
        (10, "Dracula and Rosewood themes unlocked"),
        (10, "Custom error colors unlocked"),
        (15, "Nord and Mocha Blush themes unlocked"),
        (15, "Fira Code font unlocked"),
    ];

    rewards
        .into_iter()
        .filter(|(level, _)| *level > level_before && *level <= level_after)
        .map(|(_, label)| label.to_string())
        .collect()
}

fn sanitize_float(value: f64, fallback: f64) -> f64 {
    if value.is_finite() {
        value
    } else {
        fallback
    }
}

fn sanitize_progress(value: f64) -> f64 {
    if value.is_finite() {
        value.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

fn local_day_from_timestamp(timestamp: &str) -> String {
    if let Ok(dt) = DateTime::parse_from_rfc3339(timestamp) {
        return dt.with_timezone(&Local).format("%Y-%m-%d").to_string();
    }
    timestamp.get(..10).unwrap_or("").to_string()
}

fn canonicalize_for_compare(path: &Path) -> PathBuf {
    if let Ok(canon) = fs::canonicalize(path) {
        return canon;
    }
    if let (Some(parent), Some(name)) = (path.parent(), path.file_name()) {
        let resolved_parent = if parent.as_os_str().is_empty() {
            Path::new(".")
        } else {
            parent
        };
        if let Ok(canon_parent) = fs::canonicalize(resolved_parent) {
            return canon_parent.join(name);
        }
    }
    path.to_path_buf()
}

fn unique_sibling_temp_path(path: &Path, label: &str) -> PathBuf {
    static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);
    let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    sibling_path_with_suffix(path, &format!(".{label}-{}-{nanos}-{seq}", std::process::id()))
}

struct StageTempDir {
    path: PathBuf,
}

impl StageTempDir {
    fn new(label: &str) -> Result<Self> {
        static STAGE_COUNTER: AtomicU64 = AtomicU64::new(0);
        let seq = STAGE_COUNTER.fetch_add(1, Ordering::Relaxed);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let path = std::env::temp_dir().join(format!(
            "typeread-{label}-{}-{nanos}-{seq}",
            std::process::id()
        ));
        fs::create_dir_all(&path)
            .with_context(|| format!("failed to create staging directory {}", path.display()))?;
        Ok(Self { path })
    }
}

impl Drop for StageTempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn sanitize_hex_color(value: &str, fallback: &str) -> String {
    let trimmed = value.trim();
    if trimmed.len() == 7
        && trimmed.starts_with('#')
        && trimmed[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        trimmed.to_string()
    } else {
        fallback.to_string()
    }
}

fn is_unc_or_network_path(path: &str) -> bool {
    let trimmed = path.trim();
    trimmed.starts_with(r"\\") || trimmed.starts_with("//")
}

fn sanitize_imported_book_paths(conn: &Connection, active_db_path: &Path) -> Result<()> {
    let Some(app_data_dir) = active_db_path.parent() else {
        return Ok(());
    };
    let covers_dir = app_data_dir.join("covers");
    let extracted_dir = app_data_dir.join("extracted_books");
    let mut stmt = conn.prepare("SELECT id, path, cover_path FROM books")?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
            ))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    drop(stmt);

    for (id, raw_path, raw_cover) in rows {
        let mut next_path = raw_path.clone();
        if is_unc_or_network_path(&raw_path) {
            next_path = String::new();
        } else if !Path::new(&raw_path).exists() {
            if let Some(file_name) = Path::new(&raw_path).file_name() {
                let reanchored = extracted_dir.join(file_name);
                if reanchored.exists() {
                    next_path = reanchored.to_string_lossy().to_string();
                }
            }
        }

        let next_cover = match raw_cover {
            Some(c) if !c.trim().is_empty() && !is_unc_or_network_path(&c) => {
                let candidate = Path::new(&c);
                let canon_covers = covers_dir.canonicalize().ok();
                let is_inside = match (canon_covers, candidate.canonicalize().ok()) {
                    (Some(cc), Some(ct)) => ct.starts_with(&cc),
                    _ => false,
                };
                if is_inside {
                    Some(c)
                } else if let Some(file_name) = candidate.file_name() {
                    let reanchored = covers_dir.join(file_name);
                    if reanchored.exists() {
                        Some(reanchored.to_string_lossy().to_string())
                    } else {
                        None
                    }
                } else {
                    None
                }
            }
            _ => None,
        };

        conn.execute(
            "UPDATE books SET path = ?2, cover_path = ?3 WHERE id = ?1",
            params![id, next_path, next_cover],
        )?;
    }
    Ok(())
}

fn validate_open_connection(conn: &Connection, source_label: &Path) -> Result<()> {
    let quick_check: String = conn
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .with_context(|| format!("failed to validate database at {}", source_label.display()))?;
    if !quick_check.eq_ignore_ascii_case("ok") {
        anyhow::bail!(
            "failed to validate database at {}: integrity check returned {}",
            source_label.display(),
            quick_check
        );
    }

    let unsafe_objects: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type NOT IN ('table', 'index') OR UPPER(COALESCE(sql, '')) LIKE '%VIRTUAL TABLE%'",
            [],
            |row| row.get(0),
        )
        .with_context(|| format!("failed to validate database at {}", source_label.display()))?;
    if unsafe_objects > 0 {
        anyhow::bail!(
            "failed to validate database at {}: unsupported database objects (triggers, views, or virtual tables) are not allowed",
            source_label.display()
        );
    }

    let mut table_stmt = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .with_context(|| format!("failed to validate database at {}", source_label.display()))?;
    let tables: HashSet<String> = table_stmt
        .query_map([], |row| row.get::<_, String>(0))
        .with_context(|| format!("failed to validate database at {}", source_label.display()))?
        .collect::<std::result::Result<HashSet<_>, _>>()
        .with_context(|| format!("failed to validate database at {}", source_label.display()))?;

    let required_schema: &[(&str, &[&str])] = &[
        ("books", &["id", "title", "path", "format", "added_at"]),
        ("typing_sessions", &["id", "words_typed", "wpm", "accuracy"]),
        ("settings", &["id", "theme"]),
        ("profile_progress", &["id", "total_xp"]),
    ];

    for (table, required_cols) in required_schema {
        if !tables.contains(*table) {
            anyhow::bail!(
                "failed to validate database at {}: missing required table '{}'",
                source_label.display(),
                table
            );
        }
        let mut col_stmt = conn
            .prepare(&format!("PRAGMA table_info({table})"))
            .with_context(|| {
                format!("failed to validate database at {}", source_label.display())
            })?;
        let cols: HashSet<String> = col_stmt
            .query_map([], |row| row.get::<_, String>(1))
            .with_context(|| {
                format!("failed to validate database at {}", source_label.display())
            })?
            .collect::<std::result::Result<HashSet<_>, _>>()
            .with_context(|| {
                format!("failed to validate database at {}", source_label.display())
            })?;
        for col in *required_cols {
            if !cols.contains(*col) {
                anyhow::bail!(
                    "failed to validate database at {}: table '{}' is missing required column '{}'",
                    source_label.display(),
                    table,
                    col
                );
            }
        }
    }

    Ok(())
}

fn remove_file_if_within_app_subdir(db_path: &Path, subdir: &str, target: &str) {
    let Some(base_dir) = db_path.parent() else {
        return;
    };
    let Ok(allowed_dir) = base_dir.join(subdir).canonicalize() else {
        return;
    };
    let Ok(canonical_target) = Path::new(target).canonicalize() else {
        return;
    };
    if canonical_target.starts_with(&allowed_dir) && canonical_target.is_file() {
        let _ = fs::remove_file(&canonical_target);
    }
}

fn replace_database_online(source: &Path, target: &Path) -> Result<()> {
    let src_conn = Connection::open(source)
        .with_context(|| format!("failed to open source database {}", source.display()))?;
    let mut dst_conn = Connection::open(target)
        .with_context(|| format!("failed to open target database {}", target.display()))?;
    dst_conn.busy_timeout(std::time::Duration::from_secs(5))?;
    {
        let backup = Backup::new(&src_conn, &mut dst_conn)
            .with_context(|| format!("failed to initialize SQLite backup into {}", target.display()))?;
        backup
            .run_to_completion(100, std::time::Duration::from_millis(10), None)
            .with_context(|| format!("failed to copy database pages into {}", target.display()))?;
    }
    let _ = dst_conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    Ok(())
}

fn sibling_path_with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let file_name = path
        .file_name()
        .map(|name| {
            let mut name = name.to_os_string();
            name.push(suffix);
            name
        })
        .unwrap_or_default();
    path.with_file_name(file_name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TestDir {
        path: PathBuf,
    }

    impl TestDir {
        fn new(label: &str) -> Result<Self> {
            static COUNTER: AtomicU64 = AtomicU64::new(0);

            let unique_id = COUNTER.fetch_add(1, Ordering::Relaxed);
            let timestamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .context("system clock is before unix epoch")?
                .as_nanos();
            let path =
                std::env::temp_dir().join(format!("typeread-{label}-{timestamp}-{unique_id}"));
            fs::create_dir_all(&path)
                .with_context(|| format!("failed to create test directory {}", path.display()))?;
            Ok(Self { path })
        }

        fn db_path(&self, file_name: &str) -> PathBuf {
            self.path.join(file_name)
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn cleanup_corrupted_data_removes_related_analytics() -> Result<()> {
        let temp = TestDir::new("cleanup-corruption")?;
        let db = Database::new(temp.db_path("typeread.sqlite"))?;
        let mut conn = db.connection()?;

        conn.execute(
            r#"
            INSERT INTO typing_sessions (
                book_id, source, source_label, start_time, end_time, words_typed, chars_typed,
                errors, wpm, accuracy, duration_seconds, xp_gained, rhythm_score, focus_score
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
            "#,
            params![
                Option::<i64>::None,
                "type-test",
                "Broken Session",
                "7",
                "2026-04-26T12:00:00Z",
                20_i64,
                100_i64,
                0_i64,
                60.0_f64,
                98.0_f64,
                60_i64,
                0_i64,
                0.0_f64,
                100.0_f64
            ],
        )?;
        let session_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO session_analytics (session_id) VALUES (?1)",
            params![session_id],
        )?;

        db.cleanup_corrupted_data(&mut conn)?;

        let remaining_sessions: i64 = conn.query_row(
            "SELECT COUNT(*) FROM typing_sessions WHERE id = ?1",
            params![session_id],
            |row| row.get(0),
        )?;
        let remaining_analytics: i64 = conn.query_row(
            "SELECT COUNT(*) FROM session_analytics WHERE session_id = ?1",
            params![session_id],
            |row| row.get(0),
        )?;

        assert_eq!(remaining_sessions, 0);
        assert_eq!(remaining_analytics, 0);
        Ok(())
    }

    #[test]
    fn import_from_preserves_existing_database_when_source_is_invalid() -> Result<()> {
        let temp = TestDir::new("invalid-import")?;
        let db = Database::new(temp.db_path("typeread.sqlite"))?;
        db.upsert_book(
            "Original Book",
            Some("Author"),
            "/tmp/original.epub",
            "epub",
            None,
            123,
        )?;

        let invalid_source = temp.db_path("invalid.sqlite");
        fs::write(&invalid_source, "this is not a sqlite database")
            .with_context(|| format!("failed to write {}", invalid_source.display()))?;

        let import_error = db
            .import_from(&invalid_source)
            .expect_err("invalid import should fail");
        assert!(import_error
            .to_string()
            .contains("failed to validate database"));

        let books = db.list_books()?;
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].title, "Original Book");
        Ok(())
    }

    #[test]
    fn import_from_replaces_database_with_valid_backup() -> Result<()> {
        let source_temp = TestDir::new("source-db")?;
        let source_db = Database::new(source_temp.db_path("source.sqlite"))?;
        source_db.upsert_book(
            "Imported Book",
            None,
            "/tmp/imported.epub",
            "epub",
            None,
            456,
        )?;
        let backup_path = source_temp.db_path("backup.sqlite");
        source_db.export_to(&backup_path)?;

        let target_temp = TestDir::new("target-db")?;
        let target_db = Database::new(target_temp.db_path("target.sqlite"))?;
        target_db.upsert_book("Current Book", None, "/tmp/current.epub", "epub", None, 111)?;

        target_db.import_from(&backup_path)?;

        let books = target_db.list_books()?;
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].title, "Imported Book");
        Ok(())
    }

    #[test]
    fn transition_aggregate_preserves_total_attempt_error_rates() {
        let mut aggregate = TransitionAggregate::default();
        // 2 successes, 1 error -> error_rate = 1/3
        aggregate.merge_stat(&TransitionStat {
            combo: "th".to_string(),
            samples: 2,
            average_ms: 110.0,
            deviation_ms: 10.0,
            error_rate: 1.0 / 3.0,
            error_count: None,
        });
        let single = aggregate.to_stat("th".to_string());
        assert!((single.error_rate - (1.0 / 3.0)).abs() < 1e-6);

        // Merge another session: 1 success, 3 errors -> error_rate = 0.75
        aggregate.merge_stat(&TransitionStat {
            combo: "th".to_string(),
            samples: 1,
            average_ms: 140.0,
            deviation_ms: 0.0,
            error_rate: 0.75,
            error_count: None,
        });
        let combined = aggregate.to_stat("th".to_string());
        // Total: 3 successes, 4 errors -> 4/7
        assert_eq!(combined.samples, 3);
        assert!((combined.error_rate - (4.0 / 7.0)).abs() < 1e-6);
    }

    #[test]
    fn unlocks_for_level_matches_frontend_progression_tiers() {
        let lvl1 = unlocks_for_level(1);
        assert!(!lvl1.custom_success_colors);
        assert!(!lvl1.smooth_caret);
        assert!(!lvl1.dracula_theme);
        assert!(lvl1.nebula_drift_theme);
        assert!(lvl1.everfrost_silence_theme);

        let lvl10 = unlocks_for_level(10);
        assert!(lvl10.custom_success_colors);
        assert!(lvl10.smooth_caret);
        assert!(lvl10.dracula_theme);
        assert!(lvl10.rosewood_theme);
        assert!(lvl10.custom_error_colors);
        assert!(!lvl10.nord_theme);
        assert!(!lvl10.mocha_blush_theme);

        let lvl15 = unlocks_for_level(15);
        assert!(lvl15.nord_theme);
        assert!(lvl15.mocha_blush_theme);
        assert!(lvl15.premium_typography);
    }

    #[test]
    fn default_settings_use_frosted_glass_and_migrate_legacy_default_once() -> Result<()> {
        let temp = TestDir::new("frosted-default-migration")?;
        let db_path = temp.db_path("typeread.sqlite");
        let expected_default = default_theme_for_current_os();

        // 1. Fresh install defaults to OS-appropriate default theme
        let fresh_db = Database::new(&db_path)?;
        assert_eq!(fresh_db.get_settings()?.theme, expected_default);

        // 2. Explicit user selection of catppuccin-macchiato persists across restarts
        let mut explicit_catppuccin = fresh_db.get_settings()?;
        explicit_catppuccin.theme = "catppuccin-macchiato".to_string();
        fresh_db.save_settings(&explicit_catppuccin)?;
        let reopened_db = Database::new(&db_path)?;
        assert_eq!(reopened_db.get_settings()?.theme, "catppuccin-macchiato");

        // 3. Simulate legacy database before migration (frosted_default_migrated = 0)
        reopened_db.connection()?.execute(
            "UPDATE settings SET theme = 'catppuccin-macchiato', frosted_default_migrated = 0 WHERE id = 1",
            [],
        )?;
        let migrated_db = Database::new(&db_path)?;
        assert_eq!(migrated_db.get_settings()?.theme, expected_default);

        // 4. Simulate legacy database where user had already picked another theme
        migrated_db.connection()?.execute(
            "UPDATE settings SET theme = 'dracula', frosted_default_migrated = 0 WHERE id = 1",
            [],
        )?;
        let preserved_db = Database::new(&db_path)?;
        assert_eq!(preserved_db.get_settings()?.theme, "dracula");

        Ok(())
    }

    #[test]
    fn default_theme_uses_e_paper_without_vibrancy_and_preserves_existing_frosted_choice() -> Result<()> {
        let temp = TestDir::new("default-theme-vibrancy-matrix")?;

        // Fresh install without native vibrancy (Windows 10 / Linux) defaults to e-paper
        let no_vib_path = temp.db_path("win10.sqlite");
        let no_vib_db = Database {
            path: no_vib_path.clone(),
        };
        no_vib_db.init_with_default_theme(default_theme_for_vibrancy_support(false))?;
        assert_eq!(no_vib_db.get_settings()?.theme, "e-paper");

        // Fresh install with native vibrancy (macOS / Windows 11) defaults to frosted-glass
        let vib_path = temp.db_path("win11.sqlite");
        let vib_db = Database {
            path: vib_path.clone(),
        };
        vib_db.init_with_default_theme(default_theme_for_vibrancy_support(true))?;
        assert_eq!(vib_db.get_settings()?.theme, "frosted-glass");

        // Reopening an existing frosted-glass install with default "e-paper" preserves user's saved theme
        let existing_db = Database { path: vib_path };
        existing_db.init_with_default_theme(default_theme_for_vibrancy_support(false))?;
        assert_eq!(existing_db.get_settings()?.theme, "frosted-glass");

        Ok(())
    }

    #[test]
    fn profile_fields_default_empty_persist_and_clamp() -> Result<()> {
        let temp = TestDir::new("profile-fields-settings")?;
        let db_path = temp.db_path("typeread.sqlite");

        let db = Database::new(&db_path)?;
        let mut settings = db.get_settings()?;
        assert_eq!(settings.username, "");
        assert_eq!(settings.profile_bio, "");

        settings.username = format!("  {}  ", "u".repeat(50));
        settings.profile_bio = "\u{201C}So it goes.\u{201D} \u{2014} Vonnegut".to_string();
        let saved = db.save_settings(&settings)?;
        assert_eq!(saved.username.chars().count(), crate::models::USERNAME_MAX_CHARS);

        let reopened = Database::new(&db_path)?;
        let reloaded = reopened.get_settings()?;
        assert_eq!(reloaded.username, "u".repeat(crate::models::USERNAME_MAX_CHARS));
        assert_eq!(reloaded.profile_bio, "\u{201C}So it goes.\u{201D} \u{2014} Vonnegut");

        settings.profile_bio = "\u{00E9}".repeat(400);
        let clamped = db.save_settings(&settings)?;
        assert_eq!(clamped.profile_bio.chars().count(), crate::models::PROFILE_BIO_MAX_CHARS);
        Ok(())
    }

    #[test]
    fn effects_intensity_defaults_to_full_and_persists_across_reloads() -> Result<()> {
        let temp = TestDir::new("effects-intensity-settings")?;
        let db_path = temp.db_path("typeread.sqlite");

        let db = Database::new(&db_path)?;
        let mut settings = db.get_settings()?;
        assert_eq!(settings.effects_intensity, "full");

        settings.effects_intensity = "subtle".to_string();
        db.save_settings(&settings)?;

        let reopened = Database::new(&db_path)?;
        assert_eq!(reopened.get_settings()?.effects_intensity, "subtle");
        Ok(())
    }

    #[test]
    fn legacy_v1_schema_upgrades_preserving_books_settings_and_sessions() -> Result<()> {
        let temp = TestDir::new("legacy-v1-upgrade")?;
        let db_path = temp.db_path("typeread.sqlite");

        {
            let conn = Connection::open(&db_path)?;
            conn.execute_batch(
                r#"
                PRAGMA foreign_keys = OFF;
                PRAGMA user_version = 0;

                CREATE TABLE books (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    author TEXT,
                    path TEXT NOT NULL UNIQUE,
                    format TEXT NOT NULL,
                    cover_path TEXT,
                    current_index INTEGER NOT NULL DEFAULT 0,
                    current_chapter INTEGER NOT NULL DEFAULT 0,
                    total_chars INTEGER NOT NULL DEFAULT 0,
                    added_at TEXT NOT NULL
                );

                CREATE TABLE typing_sessions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    book_id INTEGER NOT NULL REFERENCES books(id),
                    source TEXT NOT NULL DEFAULT 'book',
                    source_label TEXT NOT NULL DEFAULT '',
                    start_time TEXT NOT NULL,
                    end_time TEXT NOT NULL,
                    words_typed INTEGER NOT NULL DEFAULT 0,
                    chars_typed INTEGER NOT NULL DEFAULT 0,
                    errors INTEGER NOT NULL DEFAULT 0,
                    wpm REAL NOT NULL DEFAULT 0,
                    accuracy REAL NOT NULL DEFAULT 0,
                    duration_seconds INTEGER NOT NULL DEFAULT 0,
                    xp_gained INTEGER NOT NULL DEFAULT 0,
                    rhythm_score REAL NOT NULL DEFAULT 0,
                    focus_score REAL NOT NULL DEFAULT 0
                );

                CREATE TABLE session_analytics (
                    session_id INTEGER PRIMARY KEY,
                    macro_wpm_json TEXT NOT NULL DEFAULT '[]'
                );

                CREATE TABLE profile_progress (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    total_xp INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE achievements (
                    achievement_key TEXT PRIMARY KEY,
                    earned_at TEXT NOT NULL
                );

                CREATE TABLE settings (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    theme TEXT NOT NULL,
                    type_font TEXT NOT NULL,
                    reader_mode TEXT NOT NULL,
                    interaction_mode TEXT NOT NULL,
                    enter_to_skip INTEGER NOT NULL DEFAULT 0
                );

                INSERT INTO books (id, title, author, path, format, current_index, current_chapter, total_chars, added_at)
                VALUES (1, 'Legacy Novel', 'Ada', '/tmp/legacy.epub', 'epub', 250, 0, 1000, '2025-01-01T00:00:00Z');

                INSERT INTO typing_sessions (id, book_id, source, source_label, start_time, end_time, words_typed, chars_typed, errors, wpm, accuracy, duration_seconds, xp_gained, rhythm_score, focus_score)
                VALUES
                    (1, 1, 'book', 'Legacy Novel', '2025-01-02T10:00:00Z', '2025-01-02T10:02:00Z', 120, 600, 2, 60.0, 99.6, 120, 180, 92.0, 98.0),
                    (2, -1, 'type-test', 'Quick Test', '2025-01-03T10:00:00Z', '2025-01-03T10:01:00Z', 50, 250, 1, 50.0, 99.0, 60, 0, 88.0, 100.0);

                INSERT INTO session_analytics (session_id, macro_wpm_json) VALUES (1, '[]');
                INSERT INTO profile_progress (id, total_xp) VALUES (1, 1500);
                INSERT INTO settings (id, theme, type_font, reader_mode, interaction_mode, enter_to_skip)
                VALUES (1, 'catppuccin-macchiato', 'fira-code', 'scroll', 'read', 0);
                "#,
            )?;
        }

        let db = Database::new(&db_path)?;
        let books = db.list_books()?;
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].title, "Legacy Novel");
        assert!(!books[0].pinned);
        assert_eq!(books[0].read_index, 0);
        assert_eq!(books[0].read_chapter, 0);
        assert!((books[0].type_progress - 0.25).abs() < 1e-6);

        let settings = db.get_settings()?;
        assert_eq!(settings.theme, default_theme_for_current_os());
        assert_eq!(settings.font, "fira-code");
        assert_eq!(settings.read_font, "inter");
        assert!(!settings.tab_to_skip);
        assert_eq!(settings.effects_intensity, "full");

        let conn = db.connection()?;
        let version: i32 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        assert_eq!(version, 2);

        let migrated_null_book_id: Option<i64> = conn.query_row(
            "SELECT book_id FROM typing_sessions WHERE id = 2",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(migrated_null_book_id, None);

        let has_enter_to_skip: i64 = conn.query_row(
            "SELECT COUNT(*) FROM pragma_table_info('settings') WHERE name = 'enter_to_skip'",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(has_enter_to_skip, 0);

        let summary = db.analytics()?;
        assert_eq!(summary.sessions, 2);
        assert_eq!(summary.total_words_typed, 170);
        assert_eq!(summary.profile.total_xp, 1500);
        Ok(())
    }

    #[test]
    fn saves_accessible_font_choices_across_reopen() -> Result<()> {
        let temp = TestDir::new("font-settings")?;
        let path = temp.db_path("typeread.sqlite");
        {
            let db = Database::new(&path)?;
            let mut settings = db.get_settings()?;
            settings.font = "atkinson-mono".to_string();
            settings.read_font = "open-dyslexic".to_string();
            db.save_settings(&settings)?;
        }
        let saved = Database::new(&path)?.get_settings()?;
        assert_eq!(saved.font, "atkinson-mono");
        assert_eq!(saved.read_font, "open-dyslexic");
        Ok(())
    }

    #[test]
    fn saves_e_paper_theme_and_georgia_across_reopen() -> Result<()> {
        let temp = TestDir::new("e-paper-settings")?;
        let path = temp.db_path("typeread.sqlite");
        {
            let db = Database::new(&path)?;
            let mut settings = db.get_settings()?;
            assert_eq!(settings.theme, default_theme_for_current_os());
            settings.theme = "e-paper".to_string();
            settings.read_font = "georgia".to_string();
            assert_eq!(settings.keyboard_sound, "off");
            settings.keyboard_sound = "mchose-k99".to_string();
            db.save_settings(&settings)?;
        }
        let saved = Database::new(&path)?.get_settings()?;
        assert_eq!(saved.theme, "e-paper");
        assert_eq!(saved.read_font, "georgia");
        assert_eq!(saved.keyboard_sound, "mchose-k99");
        Ok(())
    }

    #[test]
    fn app_settings_json_deserializes_legacy_payload_without_effects_intensity() {
        let legacy_json = r##"{
            "theme": "dracula",
            "font": "jetbrains-mono",
            "readFont": "inter",
            "readerMode": "spread",
            "interactionMode": "type",
            "baseFontSize": 18,
            "lineHeight": 1.7,
            "tabToSkip": true,
            "ignoreQuotationMarks": false,
            "ignoredCharacters": "",
            "focusMode": true,
            "keyboardLayout": "qwerty-us",
            "customKeyboardLayout": "",
            "smoothCaret": false,
            "typeTestDuration": 60,
            "versusBotCpm": 300,
            "practiceWordBankType": "easy",
            "errorColor": "#ed8796",
            "successColor": "#a6da95"
        }"##;

        let parsed: AppSettings =
            serde_json::from_str(legacy_json).expect("legacy AppSettings JSON should deserialize");
        assert_eq!(parsed.theme, "dracula");
        assert_eq!(parsed.effects_intensity, "full");
    }

    #[test]
    fn clear_session_history_and_delete_library_preserve_settings_and_clean_files() -> Result<()> {
        let temp = TestDir::new("clear-and-delete")?;
        let db = Database::new(temp.db_path("typeread.sqlite"))?;

        let mut custom_settings = db.get_settings()?;
        custom_settings.theme = "nord".to_string();
        db.save_settings(&custom_settings)?;

        let covers_dir = temp.path.join("covers");
        fs::create_dir_all(&covers_dir)?;
        let shared_cover = covers_dir.join("shared_cover.png");
        let unique_cover = covers_dir.join("unique_cover.png");
        let outside_file = temp.db_path("outside_secret.png");
        fs::write(&shared_cover, b"png1")?;
        fs::write(&unique_cover, b"png2")?;
        fs::write(&outside_file, b"keep")?;

        let b1 = db.upsert_book(
            "Book One",
            None,
            "/tmp/b1.epub",
            "epub",
            Some(&shared_cover.to_string_lossy()),
            500,
        )?;
        let b2 = db.upsert_book(
            "Book Two",
            None,
            "/tmp/b2.epub",
            "epub",
            Some(&shared_cover.to_string_lossy()),
            500,
        )?;
        let b3 = db.upsert_book(
            "Book Three",
            None,
            "/tmp/b3.epub",
            "epub",
            Some(&unique_cover.to_string_lossy()),
            500,
        )?;

        let context = SessionContext {
            book_id: Some(b1.id),
            source: "book".to_string(),
            source_label: "Book One".to_string(),
            keyboard_layout: crate::models::KeyboardLayoutDefinition {
                id: "qwerty-us".to_string(),
                name: "QWERTY".to_string(),
                rows: vec![],
            },
        };
        let finalized = FinalizedAnalytics {
            deep_analytics: DeepAnalytics {
                macro_wpm: vec![],
                macro_accuracy: vec![],
                recent_wpm: vec![],
                confusion_pairs: vec![],
                transitions: crate::models::TransitionGroups::default(),
                rhythm_score: 95.0,
                cadence_cv: 0.05,
                focus_score: 100.0,
                active_typing_seconds: 60,
                key_accuracies: vec![],
            },
            transition_stats: vec![],
            endurance_segments: 0,
        };
        let session = TypingSessionInput {
            book_id: Some(b1.id),
            source: "book".to_string(),
            source_label: "Book One".to_string(),
            start_time: "2026-04-26T10:00:00Z".to_string(),
            end_time: "2026-04-26T10:01:00Z".to_string(),
            words_typed: 100,
            chars_typed: 500,
            errors: 0,
            wpm: 100.0,
            accuracy: 100.0,
            duration_seconds: 60,
        };
        db.finalize_session(&session, &context, &finalized)?;

        // Delete b1: shared cover must remain because b2 still references it
        db.delete_book(b1.id)?;
        assert!(shared_cover.exists());
        assert_eq!(db.list_books()?.len(), 2);

        // Delete b3: unique cover must be removed
        db.delete_book(b3.id)?;
        assert!(!unique_cover.exists());

        // Clear session history: books & settings stay, XP/sessions/achievements reset
        db.clear_session_history()?;
        let analytics = db.analytics()?;
        assert_eq!(analytics.sessions, 0);
        assert_eq!(analytics.profile.total_xp, 0);
        assert_eq!(analytics.profile.streak_days, 0);
        assert_eq!(analytics.profile.rested_words_available, 100);
        assert!(analytics.achievements.is_empty());
        assert_eq!(db.list_books()?.len(), 1);
        assert_eq!(db.get_settings()?.theme, "nord");

        // Also verify out-of-scope cover paths cannot be deleted
        let b_outside = db.upsert_book(
            "Outside Book",
            None,
            "/tmp/outside.epub",
            "epub",
            Some(&outside_file.to_string_lossy()),
            100,
        )?;
        db.delete_book(b_outside.id)?;
        assert!(outside_file.exists(), "files outside covers_dir must never be deleted");

        // Re-seed session & delete library: removes b2 & shared_cover, preserves settings
        let b2_check = db.get_book(b2.id)?.expect("b2 exists");
        assert_eq!(b2_check.title, "Book Two");
        db.delete_library()?;
        assert!(db.list_books()?.is_empty());
        assert!(!shared_cover.exists());
        assert_eq!(db.get_settings()?.theme, "nord");
        Ok(())
    }

    #[test]
    fn gain_one_level_and_xp_progression_match_frontend_formulas() -> Result<()> {
        let temp = TestDir::new("gain-level")?;
        let db = Database::new(temp.db_path("typeread.sqlite"))?;

        for expected_level in 2..=16 {
            db.gain_one_level()?;
            let profile = db.analytics()?.profile;
            assert_eq!(profile.level, expected_level);
            assert_eq!(profile.total_xp, xp_threshold_for_level(expected_level));
        }

        // Verify exact formula parity with src/lib/progression.ts for levels 1..=150
        for lvl in 1..=150 {
            let expected_xp = if lvl <= 1 {
                0
            } else {
                (1000.0 * (lvl as f64).powf(1.5)).round() as i64
            };
            assert_eq!(xp_threshold_for_level(lvl), expected_xp);
            assert_eq!(level_from_xp(expected_xp), lvl);
            if expected_xp > 0 {
                assert_eq!(level_from_xp(expected_xp - 1), lvl - 1);
            }
        }

        assert_eq!(title_for_level(1), "Initiate");
        assert_eq!(title_for_level(10), "Scribe");
        assert_eq!(title_for_level(25), "Archivist");
        assert_eq!(title_for_level(50), "Lexicon");
        assert_eq!(title_for_level(100), "Grandmaster");
        assert_eq!(reward_messages(1, 2), vec!["Custom correct colors unlocked"]);
        assert_eq!(reward_messages(9, 10).len(), 2);
        Ok(())
    }

    #[test]
    fn finalize_session_computes_xp_rested_words_streaks_and_achievements() -> Result<()> {
        let temp = TestDir::new("session-math")?;
        let db = Database::new(temp.db_path("typeread.sqlite"))?;
        let book = db.upsert_book("Test Book", None, "/tmp/test.txt", "txt", None, 2000)?;

        let context = SessionContext {
            book_id: Some(book.id),
            source: "book".to_string(),
            source_label: "Test Book".to_string(),
            keyboard_layout: crate::models::KeyboardLayoutDefinition {
                id: "qwerty-us".to_string(),
                name: "QWERTY".to_string(),
                rows: vec![],
            },
        };
        let high_rhythm_finalized = FinalizedAnalytics {
            deep_analytics: DeepAnalytics {
                macro_wpm: vec![],
                macro_accuracy: vec![],
                recent_wpm: vec![],
                confusion_pairs: vec![],
                transitions: crate::models::TransitionGroups::default(),
                rhythm_score: 92.0,
                cadence_cv: 0.08,
                focus_score: 100.0,
                active_typing_seconds: 60,
                key_accuracies: vec![],
            },
            transition_stats: vec![],
            endurance_segments: 1,
        };

        // Anchor timestamps to local noon so the test is deterministic in every timezone
        let local_offset = *Local::now().offset();
        let day1_start = NaiveDate::from_ymd_opt(2026, 4, 26)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
            .and_local_timezone(local_offset)
            .single()
            .unwrap()
            .to_rfc3339();
        let day1_end = NaiveDate::from_ymd_opt(2026, 4, 26)
            .unwrap()
            .and_hms_opt(12, 1, 0)
            .unwrap()
            .and_local_timezone(local_offset)
            .single()
            .unwrap()
            .to_rfc3339();
        let day1_p_start = NaiveDate::from_ymd_opt(2026, 4, 26)
            .unwrap()
            .and_hms_opt(13, 0, 0)
            .unwrap()
            .and_local_timezone(local_offset)
            .single()
            .unwrap()
            .to_rfc3339();
        let day1_p_end = NaiveDate::from_ymd_opt(2026, 4, 26)
            .unwrap()
            .and_hms_opt(13, 1, 0)
            .unwrap()
            .and_local_timezone(local_offset)
            .single()
            .unwrap()
            .to_rfc3339();
        let day2_start = NaiveDate::from_ymd_opt(2026, 4, 27)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
            .and_local_timezone(local_offset)
            .single()
            .unwrap()
            .to_rfc3339();
        let day2_end = NaiveDate::from_ymd_opt(2026, 4, 27)
            .unwrap()
            .and_hms_opt(12, 1, 0)
            .unwrap()
            .and_local_timezone(local_offset)
            .single()
            .unwrap()
            .to_rfc3339();

        // Day 1: 40 words, 100% acc (2.0), cadence >=90 (1.15), endurance 1 (1.05) -> mult = 2.415
        // base_xp = round(40 * 2.415) = 97, rested_bonus = 97 -> 194 XP, rested left = 60
        let s1 = TypingSessionInput {
            book_id: Some(book.id),
            source: "book".to_string(),
            source_label: "Test Book".to_string(),
            start_time: day1_start,
            end_time: day1_end,
            words_typed: 40,
            chars_typed: 200,
            errors: 0,
            wpm: 75.0,
            accuracy: 100.0,
            duration_seconds: 60,
        };
        let r1 = db.finalize_session(&s1, &context, &high_rhythm_finalized)?;
        assert_eq!(r1.xp_gained, 194);
        assert_eq!(r1.rested_bonus_xp, 97);
        assert_eq!(r1.profile.streak_days, 1);
        assert_eq!(r1.profile.rested_words_available, 60);
        let keys1: HashSet<_> = r1
            .newly_earned_achievements
            .iter()
            .map(|a| a.key.as_str())
            .collect();
        assert!(keys1.contains("speed-30"));
        assert!(keys1.contains("speed-50"));
        assert!(keys1.contains("speed-70"));
        assert!(keys1.contains("duration-1"));
        assert!(keys1.contains("accuracy-100"));

        // Practice session (book_id: None) grants 0 XP and preserves rested words
        let practice = TypingSessionInput {
            book_id: None,
            source: "type-test".to_string(),
            source_label: "Type Test".to_string(),
            start_time: day1_p_start,
            end_time: day1_p_end,
            words_typed: 60,
            chars_typed: 300,
            errors: 3,
            wpm: 60.0,
            accuracy: 98.0,
            duration_seconds: 60,
        };
        let rp = db.finalize_session(&practice, &context, &high_rhythm_finalized)?;
        assert_eq!(rp.xp_gained, 0);
        assert_eq!(rp.profile.rested_words_available, 60);
        assert_eq!(rp.profile.streak_days, 1);

        // Next consecutive day refills rested words to 100 and increments streak to 2
        let s2 = TypingSessionInput {
            book_id: Some(book.id),
            source: "book".to_string(),
            source_label: "Test Book".to_string(),
            start_time: day2_start,
            end_time: day2_end,
            words_typed: 10,
            chars_typed: 50,
            errors: 2,
            wpm: 40.0,
            accuracy: 95.0,
            duration_seconds: 60,
        };
        let r2 = db.finalize_session(&s2, &context, &high_rhythm_finalized)?;
        assert_eq!(r2.profile.streak_days, 2);
        assert_eq!(r2.profile.rested_words_available, 90);

        // Streak boundary helper checks
        assert_eq!(next_streak_days(None, "2026-04-26", 0), 1);
        assert_eq!(next_streak_days(Some("2026-04-26"), "2026-04-26", 4), 4);
        assert_eq!(next_streak_days(Some("2026-04-26"), "2026-04-27", 4), 5);
        assert_eq!(next_streak_days(Some("2026-04-26"), "2026-04-28", 4), 1);
        assert_eq!(next_streak_days(Some("2026-04-26"), "2026-04-25", 4), 1);
        assert_eq!(next_streak_days(Some("2026-04-26"), "bad-date", 4), 1);
        Ok(())
    }

    #[test]
    fn export_to_overwrites_existing_destination_cleanly() -> Result<()> {
        let temp = TestDir::new("export-overwrite")?;
        let db = Database::new(temp.db_path("main.sqlite"))?;
        db.upsert_book("Exported", None, "/tmp/e.txt", "txt", None, 42)?;

        let dest = temp.db_path("backup.sqlite");
        fs::write(&dest, b"stale garbage")?;
        db.export_to(&dest)?;

        let reimported = Database::new(&dest)?;
        let books = reimported.list_books()?;
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].title, "Exported");
        Ok(())
    }

    #[test]
    fn import_from_rejects_zero_byte_unrelated_and_incompatible_databases() -> Result<()> {
        let temp = TestDir::new("import-validation")?;
        let db = Database::new(temp.db_path("app.sqlite"))?;
        db.upsert_book("Keep Me", None, "/tmp/keep.txt", "txt", None, 10)?;

        // 1. 0-byte file
        let zero_db = temp.db_path("zero.sqlite");
        fs::write(&zero_db, b"")?;
        let err_zero = db.import_from(&zero_db).expect_err("0-byte file must fail");
        assert!(err_zero.to_string().contains("failed to validate database"));
        assert_eq!(db.list_books()?.len(), 1);
        assert_eq!(db.list_books()?[0].title, "Keep Me");

        // 2. Unrelated SQLite DB
        let unrelated_db = temp.db_path("unrelated.sqlite");
        {
            let conn = Connection::open(&unrelated_db)?;
            conn.execute_batch("CREATE TABLE unrelated (id INTEGER PRIMARY KEY);")?;
        }
        let err_unrelated = db
            .import_from(&unrelated_db)
            .expect_err("unrelated sqlite db must fail");
        assert!(err_unrelated
            .to_string()
            .contains("failed to validate database"));
        assert_eq!(db.list_books()?[0].title, "Keep Me");

        // 3. Incompatible books schema
        let bad_schema_db = temp.db_path("bad_schema.sqlite");
        {
            let conn = Connection::open(&bad_schema_db)?;
            conn.execute_batch(
                r#"
                CREATE TABLE books (wrong_col TEXT);
                CREATE TABLE typing_sessions (id INTEGER);
                CREATE TABLE settings (id INTEGER);
                CREATE TABLE profile_progress (id INTEGER);
                "#,
            )?;
        }
        let err_schema = db
            .import_from(&bad_schema_db)
            .expect_err("incompatible books schema must fail");
        assert!(err_schema
            .to_string()
            .contains("failed to validate database"));
        assert_eq!(db.list_books()?[0].title, "Keep Me");
        Ok(())
    }

    #[test]
    fn import_from_preserves_uncheckpointed_wal_data() -> Result<()> {
        let src_dir = TestDir::new("wal-source")?;
        let src_path = src_dir.db_path("wal_src.sqlite");
        let src_db = Database::new(&src_path)?;
        src_db.upsert_book("Committed Book", None, "/tmp/c.txt", "txt", None, 50)?;

        // Keep an active connection open and disable auto-checkpoint so new data stays in -wal
        let conn = src_db.connection()?;
        conn.execute_batch("PRAGMA wal_autocheckpoint = 0;")?;
        conn.execute(
            "INSERT INTO books (title, author, path, format, total_chars, added_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params!["Uncheckpointed WAL Book", Option::<String>::None, "/tmp/wal.txt", "txt", 99_i64, "2026-04-26T00:00:00Z"],
        )?;
        assert!(sibling_path_with_suffix(&src_path, "-wal").exists());

        let dst_dir = TestDir::new("wal-target")?;
        let dst_db = Database::new(dst_dir.db_path("target.sqlite"))?;
        dst_db.import_from(&src_path)?;

        let titles: Vec<String> = dst_db
            .list_books()?
            .into_iter()
            .map(|b| b.title)
            .collect();
        assert!(titles.contains(&"Committed Book".to_string()));
        assert!(titles.contains(&"Uncheckpointed WAL Book".to_string()));
        drop(conn);
        Ok(())
    }

    #[test]
    fn export_to_rejects_self_path_without_destroying_database() -> Result<()> {
        let temp = TestDir::new("self-export")?;
        let db_path = temp.db_path("self.sqlite");
        let db = Database::new(&db_path)?;
        db.upsert_book("Important Book", None, "/tmp/imp.txt", "txt", None, 10)?;

        let err = db
            .export_to(&db_path)
            .expect_err("exporting over self.path must fail");
        assert!(err.to_string().contains("active database"));
        let books = db.list_books()?;
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].title, "Important Book");
        Ok(())
    }

    #[test]
    fn float_sanitization_and_chapter_progress_fallback() -> Result<()> {
        let temp = TestDir::new("float-sanitize")?;
        let db = Database::new(temp.db_path("typeread.sqlite"))?;
        let book = db.upsert_book("Float Book", None, "/tmp/float.txt", "txt", None, 1000)?;

        db.update_progress(book.id, 0, 0, Some(f64::NAN))?;
        db.update_read_progress(book.id, 0, 0, Some(f64::INFINITY))?;
        let loaded = db.get_book(book.id)?.expect("book exists");
        assert_eq!(loaded.type_progress, 0.0);
        assert_eq!(loaded.read_progress, 0.0);

        db.update_progress(book.id, 10, 0, Some(f64::NAN))?;
        db.update_read_progress(book.id, 10, 0, Some(f64::INFINITY))?;
        let loaded_fallback = db.get_book(book.id)?.expect("book exists");
        assert!((loaded_fallback.type_progress - 0.01).abs() < 1e-6);
        assert!((loaded_fallback.read_progress - 0.01).abs() < 1e-6);

        // Chapter > 0 with 0.0 stored progress falls back to non-zero progress
        db.update_progress(book.id, 0, 2, Some(0.0))?;
        db.update_read_progress(book.id, 0, 1, Some(0.0))?;
        let loaded_ch = db.get_book(book.id)?.expect("book exists");
        assert!(loaded_ch.type_progress > 0.0);
        assert!(loaded_ch.read_progress > 0.0);

        let context = SessionContext {
            book_id: Some(book.id),
            source: "book".to_string(),
            source_label: "Float Book".to_string(),
            keyboard_layout: crate::models::KeyboardLayoutDefinition {
                id: "qwerty-us".to_string(),
                name: "QWERTY".to_string(),
                rows: vec![],
            },
        };
        let finalized = FinalizedAnalytics {
            deep_analytics: DeepAnalytics {
                macro_wpm: vec![],
                macro_accuracy: vec![],
                recent_wpm: vec![],
                confusion_pairs: vec![],
                transitions: crate::models::TransitionGroups::default(),
                rhythm_score: f64::NAN,
                cadence_cv: f64::NAN,
                focus_score: f64::NEG_INFINITY,
                active_typing_seconds: 10,
                key_accuracies: vec![],
            },
            transition_stats: vec![],
            endurance_segments: 0,
        };
        let session = TypingSessionInput {
            book_id: Some(book.id),
            source: "book".to_string(),
            source_label: "Float Book".to_string(),
            start_time: "2026-04-26T10:00:00Z".to_string(),
            end_time: "2026-04-26T10:01:00Z".to_string(),
            words_typed: 10,
            chars_typed: 50,
            errors: 0,
            wpm: f64::NAN,
            accuracy: f64::INFINITY,
            duration_seconds: 60,
        };
        let res = db.finalize_session(&session, &context, &finalized)?;
        assert_eq!(res.session_point.wpm, 0.0);
        assert_eq!(res.session_point.accuracy, 0.0);
        assert_eq!(res.deep_analytics.rhythm_score, 0.0);
        assert_eq!(res.deep_analytics.focus_score, 0.0);
        assert_eq!(res.deep_analytics.cadence_cv, 0.0);

        // Infinite WPM must never unlock speed achievements
        let inf_session = TypingSessionInput {
            wpm: f64::INFINITY,
            accuracy: f64::NAN,
            ..session
        };
        let inf_res = db.finalize_session(&inf_session, &context, &finalized)?;
        assert_eq!(inf_res.session_point.wpm, 0.0);
        assert!(
            !inf_res
                .newly_earned_achievements
                .iter()
                .any(|a| a.key.starts_with("speed-")),
            "f64::INFINITY wpm must not unlock speed achievements"
        );
        Ok(())
    }

    #[test]
    fn local_day_short_sessions_achievements_and_level_cap() -> Result<()> {
        let temp = TestDir::new("short-session-and-local")?;
        let db = Database::new(temp.db_path("typeread.sqlite"))?;
        let book = db.upsert_book("Streak Book", None, "/tmp/streak.txt", "txt", None, 1000)?;

        // Verify local_day_from_timestamp matches chrono::Local and falls back cleanly
        let sample_ts = "2026-04-26T23:30:00Z";
        let expected_local = DateTime::parse_from_rfc3339(sample_ts)
            .unwrap()
            .with_timezone(&Local)
            .format("%Y-%m-%d")
            .to_string();
        assert_eq!(local_day_from_timestamp(sample_ts), expected_local);
        assert_eq!(local_day_from_timestamp("2026-04-26-custom"), "2026-04-26");

        let context = SessionContext {
            book_id: Some(book.id),
            source: "book".to_string(),
            source_label: "Streak Book".to_string(),
            keyboard_layout: crate::models::KeyboardLayoutDefinition {
                id: "qwerty-us".to_string(),
                name: "QWERTY".to_string(),
                rows: vec![],
            },
        };
        let finalized = FinalizedAnalytics {
            deep_analytics: DeepAnalytics {
                macro_wpm: vec![],
                macro_accuracy: vec![],
                recent_wpm: vec![],
                confusion_pairs: vec![],
                transitions: crate::models::TransitionGroups::default(),
                rhythm_score: 85.0,
                cadence_cv: 0.15,
                focus_score: 100.0,
                active_typing_seconds: 10,
                key_accuracies: vec![],
            },
            transition_stats: vec![],
            endurance_segments: 0,
        };

        // 1. < 5 word session must NOT mutate streak_days or last_active_day
        let short_session = TypingSessionInput {
            book_id: Some(book.id),
            source: "book".to_string(),
            source_label: "Streak Book".to_string(),
            start_time: "2026-04-26T10:00:00Z".to_string(),
            end_time: "2026-04-26T10:00:10Z".to_string(),
            words_typed: 4,
            chars_typed: 20,
            errors: 0,
            wpm: 40.0,
            accuracy: 100.0,
            duration_seconds: 10,
        };
        let r_short = db.finalize_session(&short_session, &context, &finalized)?;
        assert_eq!(r_short.profile.streak_days, 0);
        assert!(r_short.newly_earned_achievements.is_empty());

        // 2. 96-word session -> total qualifying words = 96 (4-word session excluded), so words-100 must NOT unlock
        let s96 = TypingSessionInput {
            words_typed: 96,
            chars_typed: 480,
            start_time: "2026-04-26T11:00:00Z".to_string(),
            end_time: "2026-04-26T11:02:00Z".to_string(),
            duration_seconds: 120,
            ..short_session.clone()
        };
        let r96 = db.finalize_session(&s96, &context, &finalized)?;
        assert_eq!(r96.profile.streak_days, 1);
        assert!(!r96
            .newly_earned_achievements
            .iter()
            .any(|a| a.key == "words-100"));
        assert_eq!(db.analytics()?.total_words_typed, 96);

        // 3. Another qualifying 5-word session -> total qualifying = 101 -> words-100 unlocks
        let s5 = TypingSessionInput {
            words_typed: 5,
            chars_typed: 25,
            start_time: "2026-04-26T12:00:00Z".to_string(),
            end_time: "2026-04-26T12:00:10Z".to_string(),
            duration_seconds: 10,
            ..short_session
        };
        let r5 = db.finalize_session(&s5, &context, &finalized)?;
        assert!(r5
            .newly_earned_achievements
            .iter()
            .any(|a| a.key == "words-100"));

        // 4. level_from_xp respects 10000 upper guard matching src/lib/progression.ts
        assert_eq!(level_from_xp(i64::MAX), 10_000);
        Ok(())
    }

    #[test]
    fn transition_aggregate_retains_error_only_records() {
        let mut agg = TransitionAggregate::default();
        agg.merge_stat(&TransitionStat {
            combo: "xy".to_string(),
            samples: 0,
            average_ms: 0.0,
            deviation_ms: 0.0,
            error_rate: 1.0,
            error_count: None,
        });
        let stat_only_err = agg.to_stat("xy".to_string());
        assert_eq!(stat_only_err.samples, 0);
        assert!((stat_only_err.error_rate - 1.0).abs() < f64::EPSILON);

        agg.merge_stat(&TransitionStat {
            combo: "xy".to_string(),
            samples: 1,
            average_ms: 100.0,
            deviation_ms: 0.0,
            error_rate: 0.0,
            error_count: None,
        });
        let combined = agg.to_stat("xy".to_string());
        assert_eq!(combined.samples, 1);
        assert!((combined.error_rate - 0.5).abs() < f64::EPSILON);
    }

    #[test]
    fn effective_profile_refreshes_rested_words_and_expires_old_streak() {
        let row = StoredProfile {
            total_xp: 500,
            streak_days: 14,
            last_active_day: Some("2026-04-20".to_string()),
            rested_words_available: 0,
        };
        assert_eq!(effective_profile_for_day(&row, "2026-04-20"), (14, 0));
        assert_eq!(effective_profile_for_day(&row, "2026-04-21"), (14, 100));
        assert_eq!(effective_profile_for_day(&row, "2026-04-22"), (0, 100));
    }

    #[test]
    fn delete_book_preserves_lifetime_typing_sessions() -> Result<()> {
        let temp = TestDir::new("preserve-sessions")?;
        let db = Database::new(temp.db_path("typeread.sqlite"))?;
        let book = db.upsert_book("Keep Stats", None, "/tmp/keep-stats.txt", "txt", None, 1000)?;
        let context = SessionContext {
            book_id: Some(book.id),
            source: "book".to_string(),
            source_label: "Keep Stats".to_string(),
            keyboard_layout: crate::models::KeyboardLayoutDefinition {
                id: "qwerty-us".to_string(),
                name: "QWERTY".to_string(),
                rows: vec![],
            },
        };
        let finalized = FinalizedAnalytics {
            deep_analytics: DeepAnalytics {
                macro_wpm: vec![],
                macro_accuracy: vec![],
                recent_wpm: vec![],
                confusion_pairs: vec![],
                transitions: crate::models::TransitionGroups::default(),
                rhythm_score: 80.0,
                cadence_cv: 0.2,
                focus_score: 95.0,
                active_typing_seconds: 60,
                key_accuracies: vec![],
            },
            transition_stats: vec![],
            endurance_segments: 0,
        };
        let session = TypingSessionInput {
            book_id: Some(book.id),
            source: "book".to_string(),
            source_label: "Keep Stats".to_string(),
            start_time: "2026-04-26T10:00:00Z".to_string(),
            end_time: "2026-04-26T10:01:00Z".to_string(),
            words_typed: 75,
            chars_typed: 375,
            errors: 2,
            wpm: 75.0,
            accuracy: 98.0,
            duration_seconds: 60,
        };
        db.finalize_session(&session, &context, &finalized)?;
        assert_eq!(db.analytics()?.total_words_typed, 75);
        db.delete_book(book.id)?;
        let after = db.analytics()?;
        assert_eq!(after.total_words_typed, 75);
        assert_eq!(after.sessions, 1);
        assert_eq!(after.session_points[0].book_id, None);
        assert_eq!(after.session_points[0].title, "Keep Stats");
        Ok(())
    }

    #[test]
    fn import_from_rejects_database_with_trigger_or_view() -> Result<()> {
        let temp = TestDir::new("reject-trigger")?;
        let db = Database::new(temp.db_path("app.sqlite"))?;
        let bad = temp.db_path("bad-trigger.sqlite");
        let src = Database::new(&bad)?;
        src.connection()?.execute_batch(
            "CREATE TRIGGER evil AFTER INSERT ON books BEGIN UPDATE profile_progress SET total_xp = 999999; END;",
        )?;
        let err = db.import_from(&bad).expect_err("trigger database must be rejected");
        assert!(
            err.to_string().contains("triggers, views, or virtual tables"),
            "unexpected error: {err:#}"
        );
        let bad_view = temp.db_path("bad-view.sqlite");
        let src_view = Database::new(&bad_view)?;
        src_view
            .connection()?
            .execute_batch("CREATE VIEW v_books AS SELECT * FROM books;")?;
        let view_err = db
            .import_from(&bad_view)
            .expect_err("view database must be rejected");
        assert!(
            view_err.to_string().contains("triggers, views, or virtual tables"),
            "unexpected error: {view_err:#}"
        );
        Ok(())
    }
}
