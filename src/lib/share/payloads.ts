/**
 * @file payloads.ts
 * @description Pure builders that turn app data into share card payloads and share text.
 */

import { achievementDefinitions, type AchievementDefinition } from "../achievements";
import { unlocksForLevel } from "../progression";
import type {
  AnalyticsSummary,
  AppSettings,
  BookRecord,
  KeyAccuracy,
  KeyboardLayoutDefinition,
  SessionSummaryResponse,
  ThemeName,
  UnlockState,
  VersusRaceResult,
  WpmSample,
} from "../../types";

export const SHARE_SITE_URL = "typeread-iota.vercel.app";
export const SHARE_SITE_HREF = `https://${SHARE_SITE_URL}`;

/** Minimum words for a session to count toward lifetime "best" stats (matches AchievementsView). */
const MIN_COUNTED_WORDS = 5;

export interface SessionSharePayload {
  kind: "session";
  /** "book" | "type-test" | "versus" */
  source: "book" | "type-test" | "versus";
  title: string | null;
  wpm: number;
  accuracy: number;
  words: number;
  seconds: number;
  xp: number;
  /** New level reached in this session, if any. */
  levelUp: number | null;
  achievements: string[];
  curve: WpmSample[];
  versus: VersusRaceResult | null;
  date: string;
}

export interface BookSharePayload {
  kind: "book";
  title: string;
  author: string | null;
  words: number;
  avgWpm: number;
  totalSeconds: number;
  sessions: number;
  coverUrl: string | null;
  date: string;
}

export interface AchievementSharePayload {
  kind: "achievement";
  name: string;
  description: string;
  category: AchievementDefinition["category"];
  earnedAt: string | null;
  earnedCount: number;
  totalCount: number;
  /** True when sharing overall trophy progress rather than a single badge. */
  isProgress: boolean;
}

export interface PassportSharePayload {
  kind: "passport";
  username: string;
  bio: string;
  level: number;
  title: string;
  streakDays: number;
  totalWords: number;
  avgWpm: number;
  bestWpm: number;
  sessions: number;
  totalSeconds: number;
  achievementsEarned: number;
  achievementsTotal: number;
  heatmap: KeyAccuracy[];
  layout: KeyboardLayoutDefinition | null;
}

export type ShareCardPayload =
  | SessionSharePayload
  | BookSharePayload
  | AchievementSharePayload
  | PassportSharePayload;

export type ShareCardKind = ShareCardPayload["kind"];

export interface ShareOptions {
  ratio: "landscape" | "square";
  /** Hides book titles (session/book cards) for privacy. */
  hideTitle: boolean;
  /** Shows the WPM curve on session cards. */
  showChart: boolean;
  /** Shows the bio on the passport card. */
  showBio: boolean;
  /** Shows the keyboard accuracy heatmap on the passport card. */
  showHeatmap: boolean;
}

export const defaultShareOptions: ShareOptions = {
  ratio: "landscape",
  hideTitle: false,
  showChart: true,
  showBio: true,
  showHeatmap: true,
};

function finite(value: number | null | undefined, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * Builds a session share payload from the end-of-session summary.
 */
export function sessionPayload(
  summary: SessionSummaryResponse,
  versus?: VersusRaceResult | null,
): SessionSharePayload {
  const point = summary.sessionPoint;
  const defMap = new Map(achievementDefinitions.map((d) => [d.key, d.name]));
  const source = versus ? "versus" : point.source === "type-test" ? "type-test" : point.source === "versus" ? "versus" : "book";
  const curve = summary.deepAnalytics?.macroWpm ?? [];
  return {
    kind: "session",
    source,
    title: source === "type-test" ? null : point.title?.trim() || null,
    wpm: finite(point.wpm),
    accuracy: finite(point.accuracy),
    words: finite(point.wordsTyped),
    seconds: finite(summary.deepAnalytics?.activeTypingSeconds) || finite(point.durationSeconds),
    xp: finite(summary.xpGained),
    levelUp: summary.levelAfter > summary.levelBefore ? summary.levelAfter : null,
    achievements: (summary.newlyEarnedAchievements ?? []).map((a) => defMap.get(a.key) ?? a.key),
    curve,
    versus: versus ?? null,
    date: point.endTime || new Date().toISOString(),
  };
}

/**
 * Builds a book completion payload, aggregating stats from the session history for that book.
 */
export function bookPayload(
  book: BookRecord,
  analytics: AnalyticsSummary | null,
  coverUrl: string | null = null,
): BookSharePayload {
  let words = 0;
  let seconds = 0;
  let sessionCount = 0;
  let avgWpm = finite(book.averageWpm);

  if (typeof book.typedWords === "number" && book.typedWords > 0) {
    words = finite(book.typedWords);
    seconds = finite(book.typedSeconds);
    sessionCount = finite(book.sessionCount);
  } else {
    const sessions = (analytics?.sessionPoints ?? []).filter(
      (s) => s.bookId === book.id && s.source !== "type-test",
    );
    let weightedWpm = 0;
    for (const s of sessions) {
      words += finite(s.wordsTyped);
      seconds += finite(s.durationSeconds);
      weightedWpm += finite(s.wpm) * finite(s.durationSeconds);
    }
    sessionCount = sessions.length;
    avgWpm = seconds > 0 ? weightedWpm / seconds : finite(book.averageWpm);
  }

  if (words === 0 && book.totalChars > 0) {
    // Fall back to an estimate (5 chars per word) when history was cleared.
    words = Math.round(book.totalChars / 5);
  }
  return {
    kind: "book",
    title: book.title,
    author: book.author,
    words,
    avgWpm,
    totalSeconds: seconds,
    sessions: sessionCount,
    coverUrl,
    date: new Date().toISOString(),
  };
}

/**
 * Builds a payload for a single earned achievement.
 */
export function achievementPayload(
  def: AchievementDefinition,
  earnedAt: string | null,
  earnedCount: number,
  totalCount = achievementDefinitions.length,
): AchievementSharePayload {
  return {
    kind: "achievement",
    name: def.name,
    description: def.description,
    category: def.category,
    earnedAt,
    earnedCount,
    totalCount,
    isProgress: false,
  };
}

/**
 * Builds a payload summarizing overall trophy-case progress, featuring the most recent award.
 */
export function achievementProgressPayload(
  earned: { key: string; earnedAt: string }[],
): AchievementSharePayload {
  const latest = [...earned].sort((a, b) => b.earnedAt.localeCompare(a.earnedAt))[0];
  const def = latest ? achievementDefinitions.find((d) => d.key === latest.key) : undefined;
  return {
    kind: "achievement",
    name: `${earned.length} / ${achievementDefinitions.length} Milestones`,
    description: def ? `Latest: ${def.name}` : "Just getting started.",
    category: def?.category ?? "speed",
    earnedAt: latest?.earnedAt ?? null,
    earnedCount: earned.length,
    totalCount: achievementDefinitions.length,
    isProgress: true,
  };
}

/**
 * Builds the Typing Passport payload from lifetime analytics and profile settings.
 */
export function passportPayload(
  analytics: AnalyticsSummary | null,
  settings: Pick<AppSettings, "username" | "profileBio">,
  layout: KeyboardLayoutDefinition | null,
): PassportSharePayload {
  const counted = (analytics?.sessionPoints ?? []).filter((s) => finite(s.wordsTyped) >= MIN_COUNTED_WORDS);
  const countedBest = counted.reduce((best, s) => Math.max(best, finite(s.wpm)), 0);
  const bestWpm =
    typeof analytics?.bestWpm === "number" ? Math.max(finite(analytics.bestWpm), countedBest) : countedBest;
  const profile = analytics?.profile;
  return {
    kind: "passport",
    username: settings.username?.trim() ?? "",
    bio: settings.profileBio?.trim() ?? "",
    level: profile?.level ?? 1,
    title: profile?.title ?? "Initiate",
    streakDays: profile?.streakDays ?? 0,
    totalWords: finite(analytics?.totalWordsTyped),
    avgWpm: finite(analytics?.averageWpm),
    bestWpm,
    sessions: finite(analytics?.sessions),
    totalSeconds: finite(analytics?.totalTimeSeconds),
    achievementsEarned: analytics?.achievements?.length ?? 0,
    achievementsTotal: achievementDefinitions.length,
    heatmap: analytics?.keyAccuracies ?? [],
    layout,
  };
}

/** Formats a duration compactly for cards ("12 min", "3.4 hrs", "120 hrs"). */
export function formatHours(seconds: number): string {
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < 36_000) return `${(seconds / 3600).toFixed(1)} hrs`;
  return `${Math.round(seconds / 3600).toLocaleString("en-US")} hrs`;
}

/**
 * Produces a plain-text summary suitable for pasting into a post.
 */
export function shareText(payload: ShareCardPayload, opts: Pick<ShareOptions, "hideTitle"> = defaultShareOptions): string {
  const suffix = ` · TypeRead → ${SHARE_SITE_HREF}`;
  switch (payload.kind) {
    case "session": {
      const stats = `${payload.wpm.toFixed(1)} WPM at ${payload.accuracy.toFixed(1)}% accuracy`;
      if (payload.versus) {
        const outcome = payload.versus.won ? "Beat" : payload.versus.tied ? "Tied" : "Raced";
        return `${outcome} the ${payload.versus.botWpm} WPM pace bot with ${stats}${suffix}`;
      }
      if (payload.source === "type-test") {
        return `Practice session: ${stats}${suffix}`;
      }
      const title = !opts.hideTitle && payload.title ? ` "${payload.title}"` : " a book";
      return `Typed${title} at ${stats} (${payload.words.toLocaleString("en-US")} words)${suffix}`;
    }
    case "book": {
      const title = opts.hideTitle ? "a whole book" : `"${payload.title}"${payload.author ? ` by ${payload.author}` : ""}`;
      return `I just finished typing ${title}: ${payload.words.toLocaleString("en-US")} words at ${payload.avgWpm.toFixed(0)} WPM avg${suffix}`;
    }
    case "achievement":
      return payload.isProgress
        ? `${payload.earnedCount} of ${payload.totalCount} typing milestones unlocked${suffix}`
        : `Unlocked "${payload.name}": ${payload.description}${suffix}`;
    case "passport": {
      const who = payload.username ? `${payload.username} · ` : "";
      return `${who}Level ${payload.level} ${payload.title}: ${payload.totalWords.toLocaleString("en-US")} words typed, ${payload.avgWpm.toFixed(0)} WPM avg, ${payload.streakDays}-day streak${suffix}`;
    }
  }
}

/**
 * Suggested PNG file name for a payload.
 */
export function shareFileName(payload: ShareCardPayload, now = new Date()): string {
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return `typeread-${payload.kind}-${date}.png`;
}

/**
 * Whether a theme is available to the user (mirrors the unlock gating in SettingsView / progression).
 * Falls back to level-1 unlocks while analytics are still loading.
 */
export function isThemeUnlocked(theme: ThemeName, unlocks: UnlockState | null | undefined): boolean {
  const flag = LOCKABLE_THEMES[theme];
  if (!flag) return true;
  return Boolean((unlocks ?? unlocksForLevel(1))[flag]);
}

const LOCKABLE_THEMES: Partial<Record<ThemeName, keyof UnlockState>> = {
  dracula: "draculaTheme",
  nord: "nordTheme",
  rosewood: "rosewoodTheme",
  "mocha-blush": "mochaBlushTheme",
  "nebula-drift": "nebulaDriftTheme",
  "rainy-window": "rainyWindowTheme",
  "satin-heart": "satinHeartTheme",
  "everfrost-silence": "everfrostSilenceTheme",
};
