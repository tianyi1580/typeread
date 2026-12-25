import { useEffect, useId, useMemo, useState } from "react";
import { keyboardLayoutPresets, resolveKeyboardLayout } from "../lib/keyboard-layouts";
import { LEVEL_REWARDS, buildProfileProgress } from "../lib/progression";
import { formatDuration, cn } from "../lib/utils";
import type {
  ActiveTab,
  AnalyticsSummary,
  AppSettings,
  ConfusionPair,
  KeyAccuracy,
  KeyboardLayoutDefinition,
  TransitionStat,
} from "../types";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { InfoTooltip, InfoIcon } from "./ui/InfoTooltip";
import { BookOpenIcon, CheckIcon, KeyboardIcon, PencilIcon, ShareIcon, ShiftIcon, TargetIcon, TrophyIcon } from "./ui/icons";

const SECTION_DESCRIPTIONS = {
  profile: "Your current rank, level, XP progress, and daily 2x Rested bonus.",
  graph: "Your speed and accuracy over time. Hover any point to inspect exact values.",
  quality: "Measures your focus and rhythm consistency during sessions.",
  heatmap: "Lifetime totals from typing sessions with at least five words. Older sessions may contain only their most frequent substitutions. Arrows show direction on the displayed layout.",
  lifetime: "Aggregate statistics across your entire typing history.",
  transitions: "Breakdown of your fastest, slowest, and most error-prone character bigrams.",
  recent: "A chronological log of your completed typing sessions.",

  fastest: "Your most fluid character transitions.",
  slowest: "Transitions where your muscle memory hesitates most.",
  drills: "Character pairings with the highest error rates. Practice them directly in Weak-Key Drill.",
};

const METRIC_DESCRIPTIONS: Record<string, string> = {
  "Total XP": "Experience earned by typing books and racing the pace bot. Practice tracks speed and key accuracy without awarding XP.",
  Streak: "Consecutive days with at least one completed session.",
  "Rested Buffer": "Your first 100 words each day grant 2x XP.",
  Sessions: "Total typing sessions completed.",
  "Rhythm Score": "A measure of how steady your typing cadence is.",
  "Focus Score": "Your ability to maintain speed without sudden pauses.",
  Consistency: "Coefficient of Variation (lower values indicate steadier rhythm).",
  "Active Typing": "Actual time spent with fingers actively pressing keys.",
  "Average WPM": "Mean Words Per Minute across all completed sessions.",
  "Average Accuracy": "Lifetime percentage of correct first-attempt characters.",
  "Words Typed": "Total words typed across books and practice sessions.",
  "Time Typed": "Cumulative active typing time.",
};

const SOURCE_LABELS: Record<string, string> = {
  book: "Library",
  "type-test": "Practice",
  versus: "Versus Race",
  reader: "Library",
  read: "Library",
};

const SHIFT_MAP: Record<string, string> = {
  "`": "~", "1": "!", "2": "@", "3": "#", "4": "$", "5": "%", "6": "^", "7": "&", "8": "*", "9": "(", "0": ")", "-": "_", "=": "+",
  q: "Q", w: "W", e: "E", r: "R", t: "T", y: "Y", u: "U", i: "I", o: "O", p: "P", "[": "{", "]": "}", "\\": "|",
  a: "A", s: "S", d: "D", f: "F", g: "G", h: "H", j: "J", k: "K", l: "L", ";": ":", "'": "\"",
  z: "Z", x: "X", c: "C", v: "V", b: "B", n: "N", m: "M", ",": "<", ".": ">", "/": "?",
};

const SHIFTED_CHARS = new Set(Object.values(SHIFT_MAP));

const UNSHIFT_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(SHIFT_MAP).map(([base, shifted]) => [shifted, base]),
);

function resolveBaseKey(key: string): string {
  return UNSHIFT_MAP[key] ?? key.toLowerCase();
}

function resolveShiftedKey(key: string): string {
  return SHIFT_MAP[key] ?? key.toUpperCase();
}

const bands = {
  strong: { label: "≥97%", color: "color-mix(in srgb, var(--success) 32%, var(--panel))" },
  moderate: { label: "92 to <97%", color: "color-mix(in srgb, #e5ae28 38%, var(--panel))" },
  weak: { label: "<92%", color: "color-mix(in srgb, var(--danger) 38%, var(--panel))" },
  unknown: { label: "No data", color: "transparent" },
};

function formatKeyAccuracy(value: number) {
  // Rounding just below a boundary must not contradict the color or imply perfection.
  const rounded = Number(value.toFixed(1));
  if (rounded > value && [92, 97, 100].includes(rounded)) return "<" + rounded + "%";
  return rounded.toFixed(1) + "%";
}

function keyLabel(key: string) {
  if (key === " ") return "Space";
  if (/^\r?\n$|^\r$/.test(key)) return "Enter";
  return key === "\t" ? "Tab" : key;
}

interface ChartPointInput {
  at: number;
  value: number;
  label?: string;
}

interface AnalyticsViewProps {
  analytics: AnalyticsSummary | null;
  settings: AppSettings | null;
  onOpenTab?: (tab: ActiveTab) => void;
  onStartSmartDrill?: (keys?: string[]) => void;
  /** Opens the username/bio editor. */
  onEditProfile?: () => void;
  /** Opens the Typing Passport share card. */
  onSharePassport?: () => void;
}

export function AnalyticsView({
  analytics,
  settings,
  onOpenTab,
  onStartSmartDrill,
  onEditProfile,
  onSharePassport,
}: AnalyticsViewProps) {
  const [activeTab, setActiveTab] = useState<"session" | "lifetime" | "heatmap" | "recent">("session");
  const [sessionMetric, setSessionMetric] = useState<"wpm" | "accuracy">("wpm");
  const [lifetimeMetric, setLifetimeMetric] = useState<"wpm" | "accuracy" | "words">("wpm");
  const [timeRange, setTimeRange] = useState<"7" | "30" | "90" | "365" | "all">("all");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [heatmapMode, setHeatmapMode] = useState<"drift" | "accuracy">("accuracy");
  const [heatmapView, setHeatmapView] = useState<"keyboard" | "list">("keyboard");
  const [keyAccuracySortOrder, setKeyAccuracySortOrder] = useState<"asc" | "desc">("asc");
  const [isShiftPressed, setIsShiftPressed] = useState(false);
  const [shiftPinned, setShiftPinned] = useState(false);
  const [excludeSpaceTransitions, setExcludeSpaceTransitions] = useState(true);
  const [visibleSessionCount, setVisibleSessionCount] = useState(10);

  const showShift = isShiftPressed || shiftPinned;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Shift") setIsShiftPressed(true);
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") setIsShiftPressed(false);
    };
    const handleBlur = () => setIsShiftPressed(false);

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, []);

  const layout = useMemo(() => {
    const base = settings ? resolveKeyboardLayout(settings) : keyboardLayoutPresets["qwerty-us"];
    if (!showShift) return base;
    return {
      ...base,
      rows: base.rows.map((row) => [...row].map((char) => SHIFT_MAP[char] || char.toUpperCase()).join("")),
    };
  }, [settings, showShift]);

  const profile = analytics?.profile ?? buildProfileProgress(0, 0, 100);
  const nextReward = useMemo(
    () => LEVEL_REWARDS.find((reward) => reward.level > profile.level) ?? null,
    [profile.level],
  );

  const filteredSessionPoints = useMemo(() => {
    if (!analytics) return [];
    return analytics.sessionPoints
      .filter((s) => (s.source as string) !== "reader" && (s.source as string) !== "read" && s.wordsTyped >= 5)
      .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime());
  }, [analytics]);

  const excludedSessionCount = analytics
    ? Math.max(0, analytics.sessionPoints.length - filteredSessionPoints.length)
    : 0;
  const displaySessionCount =
    !analytics || filteredSessionPoints.length === 0
      ? 0
      : Math.max(filteredSessionPoints.length, (analytics.sessions ?? 0) - excludedSessionCount);

  const sessionPoints = useMemo<ChartPointInput[]>(() => {
    if (!analytics) return [];
    const raw =
      sessionMetric === "wpm"
        ? (analytics.latestDeepAnalytics?.macroWpm ?? [])
        : (analytics.latestDeepAnalytics?.macroAccuracy ?? []);
    return raw;
  }, [analytics, sessionMetric]);

  const lifetimePoints = useMemo<ChartPointInput[]>(() => {
    if (!analytics) return [];
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const parseLocalDay = (dayStr: string): Date | null => {
      const local = new Date(`${dayStr}T00:00:00`);
      if (!Number.isNaN(local.getTime())) return local;
      const fallback = new Date(dayStr);
      if (Number.isNaN(fallback.getTime())) return null;
      fallback.setHours(0, 0, 0, 0);
      return fallback;
    };

    const withDates = analytics.history
      .map((d) => ({ entry: d, date: parseLocalDay(d.day) }))
      .filter((item): item is { entry: (typeof analytics.history)[number]; date: Date } => {
        if (!item.date) return false;
        if (timeRange === "all") return true;
        const diffDays = Math.round((todayStart.getTime() - item.date.getTime()) / (1000 * 3600 * 24));
        return diffDays >= 0 && diffDays < Number(timeRange);
      });

    if (withDates.length === 0) return [];
    withDates.sort((a, b) => a.date.getTime() - b.date.getTime());

    return withDates.map(({ entry: d, date }) => ({
      at: date.getTime(),
      value: lifetimeMetric === "wpm" ? d.wpm : lifetimeMetric === "accuracy" ? d.accuracy : d.wordsTyped,
      label: date.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    }));
  }, [analytics, lifetimeMetric, timeRange]);

  const accuracyMap = useMemo(() => {
    const map = new Map<string, KeyAccuracy>();
    for (const acc of analytics?.keyAccuracies || []) {
      const key = acc.key.toLowerCase();
      const prior = map.get(key);
      map.set(key, { key, correct: (prior?.correct ?? 0) + acc.correct, total: (prior?.total ?? 0) + acc.total });
    }
    return map;
  }, [analytics?.keyAccuracies]);

  const driftCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const pair of analytics?.aggregateConfusions ?? []) {
      const key = pair.expected.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + pair.count);
    }
    return counts;
  }, [analytics?.aggregateConfusions]);


  const filterTransitionRows = (rows: TransitionStat[]) =>
    excludeSpaceTransitions ? rows.filter((row) => !row.combo.includes(" ")) : rows;

  const xpIntoLevel = Math.max(0, profile.totalXp - profile.currentLevelXp);
  const xpNeededForLevel = Math.max(1, profile.nextLevelXp - profile.currentLevelXp);

  // Actionable Profile Header (always visible, even before first session!)
  const profileCard = (
    <Card
      className={cn(
        "relative overflow-hidden p-7 sm:p-8",
        settings?.theme === "frosted-glass" ||
          settings?.theme === "rainy-window" ||
          settings?.theme === "nebula-drift" ||
          settings?.theme === "satin-heart" ||
          settings?.theme === "everfrost-silence"
          ? "liquid-glass shadow-2xl"
          : "border border-[var(--border)] bg-gradient-to-br from-[var(--accent-soft)] to-transparent shadow-2xl",
      )}
    >
      <div className="grid gap-7 lg:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--text-muted)]">Profile</p>
            <InfoTooltip content={SECTION_DESCRIPTIONS.profile} trigger="click">
              <InfoIcon className="h-4 w-4" />
            </InfoTooltip>
            {nextReward && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-0.5 text-xs font-medium text-[var(--text)]">
                <TrophyIcon size={12} className="text-[var(--accent)]" />
                Next Unlock: Lvl {nextReward.level} · {nextReward.label.replace(" unlocked", "")}
              </span>
            )}
            {(onEditProfile || onSharePassport) && (
              <div className="ml-auto flex items-center gap-1.5">
                {onEditProfile && (
                  <button
                    type="button"
                    onClick={onEditProfile}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-1 text-xs font-semibold text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
                  >
                    <PencilIcon size={12} />
                    Edit Profile
                  </button>
                )}
                {onSharePassport && (
                  <button
                    type="button"
                    onClick={onSharePassport}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition",
                      displaySessionCount === 0
                        ? "border border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]"
                        : "bg-[var(--accent)] text-[var(--accent-fg)] hover:brightness-105",
                    )}
                  >
                    <ShareIcon size={12} />
                    Share Passport
                  </button>
                )}
              </div>
            )}
          </div>

          <h1 className="mt-3 text-4xl font-bold tracking-tight sm:text-5xl">
            {settings?.username ? (
              <>
                {settings.username} <span className="text-[var(--accent)]">·</span>{" "}
                <span className="text-[var(--text-muted)]">Lvl {profile.level}</span>{" "}
                <span className="text-2xl font-semibold text-[var(--text-muted)] sm:text-3xl">{profile.title}</span>
              </>
            ) : (
              <>
                Level {profile.level} <span className="text-[var(--accent)]">·</span> {profile.title}
              </>
            )}
          </h1>
          {settings?.profileBio ? (
            <blockquote className="mt-3 max-w-2xl whitespace-pre-line border-l-[3px] border-[var(--accent)] pl-4 text-sm italic leading-relaxed text-[var(--text)]">
              {settings.profileBio}
            </blockquote>
          ) : (
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--text-muted)]">
              Earn XP by typing books and racing the pace bot (Practice tracks stats without XP). Your first 100 book words each day receive a 2× Rested XP multiplier.
              {onEditProfile && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={onEditProfile}
                    className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline"
                  >
                    Add a bio or favorite quote
                  </button>
                </>
              )}
            </p>
          )}

          <div className="mt-6">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[var(--text-muted)]">
              <span>Progress to Level {profile.level + 1}</span>
              <span className="tabular-nums text-[var(--text)]">
                {xpIntoLevel.toLocaleString()} / {xpNeededForLevel.toLocaleString()} XP (
                {Math.round(profile.progressToNextLevel * 100)}%)
              </span>
            </div>
            <div className="mt-2.5 h-3.5 overflow-hidden rounded-full bg-[var(--panel-soft)] p-0.5">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all duration-700"
                style={{ width: `${Math.max(2, profile.progressToNextLevel * 100)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2">
          <HeroMetric label="Total XP" value={profile.totalXp.toLocaleString()} />
          <HeroMetric label="Streak" value={`${profile.streakDays}d`} />
          <HeroMetric label="Rested Buffer" value={`${profile.restedWordsAvailable.toLocaleString()} words`} />
          <HeroMetric label="Sessions" value={displaySessionCount.toLocaleString()} />
        </div>
      </div>
    </Card>
  );

  if (!analytics || filteredSessionPoints.length === 0) {
    return (
      <div className="space-y-6 pb-12">
        {profileCard}
        <Card className="flex flex-col items-center justify-center p-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <BookOpenIcon size={22} />
          </div>
          <h2 className="mt-4 text-2xl font-semibold">No Typing Data Yet</h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--text-muted)]">
            Open a book in your library and type at least 5 words—or warm up in Practice—to unlock rolling speed curves, key accuracy heatmaps, and bigram transition insights.
          </p>
          {onOpenTab && (
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Button onClick={() => onOpenTab("library")} className="gap-2">
                <BookOpenIcon size={15} />
                Open Library
              </Button>
              <Button variant="secondary" onClick={() => onOpenTab("type-test")} className="gap-2">
                <KeyboardIcon size={15} />
                Open Practice
              </Button>
            </div>
          )}
        </Card>
      </div>
    );
  }

  const latestSession = filteredSessionPoints[0];

  // Desktop history pools letter case. Shifted punctuation has independent counts.
  const listRows = [...accuracyMap.values()].filter(row => row.total > 0)
    .filter(({ key }) => {
      // Letters and whitespace use the same recorded totals on both layers.
      if (key.toUpperCase() !== key.toLowerCase() || !key.trim()) return true;
      return SHIFTED_CHARS.has(key) === showShift;
    })
    .sort((a, b) => (keyAccuracySortOrder === "asc" ? 1 : -1) * (a.correct / a.total - b.correct / b.total)
      || b.total - a.total || a.key.localeCompare(b.key));
  const visibleKeys = heatmapView === "keyboard" ? [...layout.rows.join(""), " "] : listRows.map(row => row.key);
  const candidate = selectedKey && (showShift ? resolveShiftedKey(selectedKey) : resolveBaseKey(selectedKey));
  const activeKey = [selectedKey, candidate, selectedKey?.toLowerCase()].find(key => key && visibleKeys.includes(key))
    ?? null;
  const activeRecord = activeKey ? accuracyMap.get(activeKey.toLowerCase()) : undefined;
  const selectedDrifts = analytics.aggregateConfusions.filter(pair => pair.expected.toLowerCase() === activeKey?.toLowerCase())
    .sort((a, b) => b.count - a.count || a.typed.localeCompare(b.typed));

  const focusedDrift = heatmapView === "keyboard" && heatmapMode === "drift" && activeKey !== null;
  const counts = focusedDrift ? new Map<string, number>() : driftCounts;
  if (focusedDrift) {
    // Both shift layers share physical destination keys. The panel retains exact typed characters.
    for (const pair of selectedDrifts) {
      const destination = resolveBaseKey(pair.typed);
      counts.set(destination, (counts.get(destination) ?? 0) + pair.count);
    }
  }
  const peakDrift = Math.max(0, ...counts.values());

  const drillComboTargets = filterTransitionRows(analytics.aggregateTransitions.errorProne)
    .slice(0, 6)
    .map((item) => item.combo.trim().toLowerCase())
    .filter(Boolean);

  return (
    <div className="space-y-6 pb-12">
      {profileCard}

      {/* Lifetime Totals */}
      <Card className="p-7 sm:p-8">
        <div className="flex items-center gap-2.5">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--text-muted)]">Lifetime Totals</p>
          <InfoTooltip content={SECTION_DESCRIPTIONS.lifetime} trigger="click">
            <InfoIcon className="h-4 w-4" />
          </InfoTooltip>
        </div>
        <div className="mt-5 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <HeroMetric label="Average WPM" value={analytics.averageWpm.toFixed(1)} />
          <HeroMetric label="Average Accuracy" value={`${analytics.averageAccuracy.toFixed(1)}%`} />
          <HeroMetric label="Words Typed" value={analytics.totalWordsTyped.toLocaleString()} />
          <HeroMetric label="Time Typed" value={formatDuration(analytics.totalTimeSeconds)} />
        </div>
      </Card>

      {/* Sub-navigation Tabs */}
      <div
        className={cn(
          "inline-flex flex-wrap gap-1.5 rounded-full p-1.5",
          settings?.theme === "frosted-glass" ||
            settings?.theme === "rainy-window" ||
            settings?.theme === "nebula-drift" ||
            settings?.theme === "satin-heart" ||
            settings?.theme === "everfrost-silence"
            ? "liquid-glass-soft"
            : "border border-[var(--border)] bg-[var(--panel-soft)]",
        )}
      >
        <TabButton active={activeTab === "session"} onClick={() => setActiveTab("session")} label="Latest Session" />
        <TabButton active={activeTab === "lifetime"} onClick={() => setActiveTab("lifetime")} label="Lifetime Trends" />
        <TabButton active={activeTab === "heatmap"} onClick={() => setActiveTab("heatmap")} label="Keyboard Heatmap" />
        <TabButton active={activeTab === "recent"} onClick={() => setActiveTab("recent")} label="Session Log" />
      </div>

      {/* Latest Session Tab */}
      {activeTab === "session" && (
        <div className="grid gap-6 animate-fade-in xl:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.75fr)]">
          <Card className="p-7 sm:p-8">
            {latestSession && (
              <div className="mb-7 flex flex-wrap items-center gap-6 border-b border-[var(--border)] pb-6">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--accent)]">Latest Session</p>
                  <h3 className="mt-1 text-xl font-bold tracking-tight">{latestSession.title}</h3>
                </div>
                <div className="hidden h-8 w-px bg-[var(--border)] lg:block" />
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]">Mode</p>
                  <p className="mt-1 text-xs font-bold uppercase tracking-wider text-[var(--text)]">
                    {SOURCE_LABELS[latestSession.source] || latestSession.source}
                  </p>
                </div>
                <div className="hidden h-8 w-px bg-[var(--border)] lg:block" />
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]">
                    Completed
                  </p>
                  <p className="mt-1 text-xs font-semibold tabular-nums text-[var(--text)]">
                    {new Date(latestSession.startTime).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <h2 className="text-2xl font-bold tracking-tight">
                  Rolling {sessionMetric === "wpm" ? "WPM" : "Accuracy"} Curve
                </h2>
                <InfoTooltip content={SECTION_DESCRIPTIONS.graph} trigger="click">
                  <InfoIcon className="h-4 w-4" />
                </InfoTooltip>
              </div>
              <div className="flex gap-1 rounded-full bg-[var(--panel-soft)] p-1">
                <ToggleButton active={sessionMetric === "wpm"} onClick={() => setSessionMetric("wpm")} label="WPM" />
                <ToggleButton
                  active={sessionMetric === "accuracy"}
                  onClick={() => setSessionMetric("accuracy")}
                  label="Accuracy"
                />
              </div>
            </div>
            <div className="mt-8">
              <SessionGraph
                points={sessionPoints}
                unit={sessionMetric === "wpm" ? "WPM" : "%"}
                xAxisLabel="Elapsed Time (Seconds)"
                xAxisType="time"
              />
            </div>
          </Card>

          <Card className="p-7 sm:p-8">
            <div className="flex items-center gap-2.5">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--text-muted)]">
                Session Quality
              </p>
              <InfoTooltip content={SECTION_DESCRIPTIONS.quality} trigger="click">
                <InfoIcon className="h-4 w-4" />
              </InfoTooltip>
            </div>
            <div className="mt-6 grid gap-3.5">
              <HeroMetric
                label="Rhythm Score"
                value={`${(analytics.latestDeepAnalytics?.rhythmScore ?? 0).toFixed(0)}%`}
              />
              <HeroMetric
                label="Focus Score"
                value={`${(analytics.latestDeepAnalytics?.focusScore ?? 0).toFixed(0)}%`}
              />
              <HeroMetric
                label="Consistency"
                value={(analytics.latestDeepAnalytics?.cadenceCv ?? 0).toFixed(2)}
              />
              <HeroMetric
                label="Active Typing"
                value={formatDuration(analytics.latestDeepAnalytics?.activeTypingSeconds ?? 0)}
              />
            </div>
          </Card>
        </div>
      )}

      {/* Lifetime Trends Tab */}
      {activeTab === "lifetime" && (
        <div className="animate-fade-in">
          <Card className="p-7 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <h2 className="text-2xl font-bold tracking-tight">Lifetime Trends</h2>
                <InfoTooltip content={SECTION_DESCRIPTIONS.lifetime} trigger="click">
                  <InfoIcon className="h-4 w-4" />
                </InfoTooltip>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex gap-1 rounded-full bg-[var(--panel-soft)] p-1">
                  <ToggleButton active={timeRange === "7"} onClick={() => setTimeRange("7")} label="7d" />
                  <ToggleButton active={timeRange === "30"} onClick={() => setTimeRange("30")} label="30d" />
                  <ToggleButton active={timeRange === "90"} onClick={() => setTimeRange("90")} label="90d" />
                  <ToggleButton active={timeRange === "365"} onClick={() => setTimeRange("365")} label="1y" />
                  <ToggleButton active={timeRange === "all"} onClick={() => setTimeRange("all")} label="All" />
                </div>
                <div className="flex gap-1 rounded-full bg-[var(--panel-soft)] p-1">
                  <ToggleButton active={lifetimeMetric === "wpm"} onClick={() => setLifetimeMetric("wpm")} label="WPM" />
                  <ToggleButton
                    active={lifetimeMetric === "accuracy"}
                    onClick={() => setLifetimeMetric("accuracy")}
                    label="Accuracy"
                  />
                  <ToggleButton
                    active={lifetimeMetric === "words"}
                    onClick={() => setLifetimeMetric("words")}
                    label="Words"
                  />
                </div>
              </div>
            </div>
            <div className="mt-8">
              <SessionGraph
                points={lifetimePoints}
                unit={lifetimeMetric === "wpm" ? "WPM" : lifetimeMetric === "accuracy" ? "%" : "Words"}
                xAxisLabel="Calendar Date"
                xAxisType="day"
              />
            </div>
          </Card>
        </div>
      )}

      {/* Keyboard Heatmap Tab */}
      {activeTab === "heatmap" && (
        <div className="space-y-6 animate-fade-in">
          <Card className="p-7 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--text-muted)]">
                    Keyboard Heatmap
                  </p>
                  <InfoTooltip content={SECTION_DESCRIPTIONS.heatmap} trigger="click">
                    <InfoIcon className="h-4 w-4" />
                  </InfoTooltip>
                </div>
                <h2 className="mt-2 text-2xl font-bold">
                  {heatmapView === "list" || heatmapMode === "accuracy" ? "Key accuracy" : "Key substitutions"}
                </h2>
                <p className="mt-1 text-sm text-[var(--text-muted)]">
                  {heatmapView === "list" || heatmapMode === "accuracy"
                    ? "Correct attempts divided by all attempts at the expected key, including retries. Letter case is combined."
                    : focusedDrift ? `Keys typed instead of ${keyLabel(activeKey!)}. Select it again to see all expected keys.`
                    : "Recorded substitutions by expected key. Select a key to see what you typed instead."}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {/* Discoverable Shift Layer Button */}
                <button
                  type="button"
                  aria-pressed={showShift}
                  onClick={() => setShiftPinned((v) => !v)}
                  title="Toggle uppercase & shifted symbols (or hold Shift)"
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition",
                    showShift
                      ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] hover:text-[var(--text)]",
                  )}
                >
                  <ShiftIcon size={13} />
                  <span>Shift</span>
                </button>

                <div className="flex rounded-full border border-[var(--border)] bg-[var(--panel-soft)] p-1">
                  <ToggleButton
                    active={heatmapView === "keyboard"}
                    onClick={() => setHeatmapView("keyboard")}
                    label="Keyboard"
                  />
                  <ToggleButton active={heatmapView === "list"} onClick={() => setHeatmapView("list")} label="List" />
                </div>

                {heatmapView === "keyboard" ? (
                  <div className="flex rounded-full border border-[var(--border)] bg-[var(--panel-soft)] p-1">
                    <ToggleButton
                      active={heatmapMode === "accuracy"}
                      onClick={() => setHeatmapMode("accuracy")}
                      label="Accuracy"
                    />
                    <ToggleButton
                      active={heatmapMode === "drift"}
                      onClick={() => setHeatmapMode("drift")}
                      label="Drift"
                    />
                  </div>
                ) : (
                  <div className="flex gap-1 rounded-full bg-[var(--panel-soft)] p-1">
                    <ToggleButton
                      active={keyAccuracySortOrder === "asc"}
                      onClick={() => setKeyAccuracySortOrder("asc")}
                      label="Lowest First"
                    />
                    <ToggleButton
                      active={keyAccuracySortOrder === "desc"}
                      onClick={() => setKeyAccuracySortOrder("desc")}
                      label="Highest First"
                    />
                  </div>
                )}

                <span className="rounded-full border border-[var(--border)] bg-[var(--panel-soft)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-muted)]">
                  {layout.name}
                </span>
              </div>
            </div>

            {/* Color Scale Legend */}
            {heatmapView === "keyboard" && (
              <div className="mt-5 flex flex-wrap items-center gap-4 text-xs text-[var(--text-muted)]">
                <span className="font-semibold">{heatmapMode === "accuracy" ? "Accuracy" : "Substitutions"}</span>
                {heatmapMode === "drift" && (
                  <span className="inline-flex items-center gap-2 tabular-nums">
                    0 {peakDrift > 0 && <>
                      <span className="h-3 w-28 rounded border border-[var(--border)]" style={{ background: "linear-gradient(to right in srgb, var(--panel), color-mix(in srgb, var(--danger) 60%, var(--panel)))" }} />
                      {peakDrift}
                    </>}
                  </span>
                )}
                {(heatmapMode === "accuracy" ? [bands.strong, bands.moderate, bands.weak, bands.unknown] : focusedDrift ? [] : [bands.unknown]).map(band => (
                  <span key={band.label} className="inline-flex items-center gap-1.5">
                    <span style={{ background: band.color }} className={cn("h-4 w-4 rounded border border-[var(--border)]", band === bands.unknown && "border-dashed")} />
                    {band.label}
                  </span>
                ))}
              </div>
            )}

            <div className="mt-5 grid min-w-0 gap-4">
              <div
                className={cn(
                  "flex rounded-[28px] border border-[var(--border)] bg-[var(--panel-soft)] min-w-0 p-3 sm:p-5",
                  heatmapView === "keyboard" ? "items-start overflow-x-auto" : "items-start",
                )}
              >
                {heatmapView === "keyboard" ? (
                  <KeyboardHeatmap
                    layout={layout}
                    counts={counts}
                    focusedDrift={focusedDrift}
                    peak={peakDrift}
                    accuracyMap={accuracyMap}
                    mode={heatmapMode}
                    selectedKey={activeKey}
                    onSelectKey={key => setSelectedKey(key === activeKey ? null : key)}
                  />
                ) : (
                  <div className="grid max-h-[540px] w-full grid-cols-2 gap-3.5 overflow-y-auto pr-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6">
                    {listRows.length === 0 && <p className="col-span-full py-6 text-center text-sm">No attempts recorded on this layer.</p>}
                    {listRows.map((acc) => {
                        const accuracy = (acc.correct / acc.total) * 100;
                        const isSelected = activeKey === acc.key;
                        return (
                          <button
                            key={acc.key}
                            type="button"
                            aria-pressed={isSelected}
                            aria-label={`${keyLabel(acc.key)} ${formatKeyAccuracy(accuracy)} ${acc.total} attempts`}
                            onClick={() => setSelectedKey(acc.key)}
                            className={cn(
                              "flex flex-col items-center justify-center rounded-2xl border p-4 transition-all hover:border-[var(--accent)]",
                              isSelected
                                ? "border-[var(--accent)] bg-[var(--panel)] ring-2 ring-[var(--accent)]/40"
                                : "border-[var(--border)] bg-[var(--panel-soft)]",
                            )}
                          >
                            <span className="font-mono text-xl font-bold text-[var(--text)]">
                              {keyLabel(acc.key)}
                            </span>
                            <span
                              className={cn(
                                "mt-1.5 text-sm font-bold tabular-nums",
                                accuracy < 92
                                  ? "text-[var(--danger)]"
                                  : accuracy >= 97
                                    ? "text-[var(--success)]"
                                    : "text-[var(--text)]",
                              )}
                            >
                              {formatKeyAccuracy(accuracy)}
                            </span>
                            <p className="mt-1 text-[11px] text-[var(--text-muted)]">{acc.total} attempts</p>
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>

              {activeKey && <DirectionalPanel
                layout={layout}
                selectedKey={activeKey}
                drifts={selectedDrifts}
                record={activeRecord}
                onDrillKey={onStartSmartDrill}
              />}
            </div>
          </Card>

          <Card className="p-7 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--text-muted)]">
                  Bigram Transitions
                </p>
                <InfoTooltip content={SECTION_DESCRIPTIONS.transitions} trigger="click">
                  <InfoIcon className="h-4 w-4" />
                </InfoTooltip>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  aria-pressed={excludeSpaceTransitions}
                  onClick={() => setExcludeSpaceTransitions((v) => !v)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition",
                    excludeSpaceTransitions
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)]",
                  )}
                >
                  {excludeSpaceTransitions && <CheckIcon size={12} />}
                  <span>{excludeSpaceTransitions ? "Excluding Spacebar" : "Including Spacebar"}</span>
                </button>

                {onStartSmartDrill && (
                  <Button
                    onClick={() => onStartSmartDrill(drillComboTargets)}
                    className="h-9 gap-1.5 px-4 text-xs font-semibold"
                  >
                    <TargetIcon size={13} />
                    Practice Drill List
                  </Button>
                )}
              </div>
            </div>

            <div className="mt-6 grid gap-5 lg:grid-cols-3">
              <TransitionTable
                title="Fastest"
                rows={filterTransitionRows(analytics.aggregateTransitions.fastest).slice(0, 6)}
                description={SECTION_DESCRIPTIONS.fastest}
              />
              <TransitionTable
                title="Slowest"
                rows={filterTransitionRows(analytics.aggregateTransitions.slowest).slice(0, 6)}
                description={SECTION_DESCRIPTIONS.slowest}
              />
              <TransitionTable
                title="Drill List"
                rows={filterTransitionRows(analytics.aggregateTransitions.errorProne).slice(0, 6)}
                showErrorRate
                description={SECTION_DESCRIPTIONS.drills}
              />
            </div>
          </Card>
        </div>
      )}

      {/* Session Log Tab */}
      {activeTab === "recent" && (
        <Card className="p-7 sm:p-8 animate-fade-in">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--text-muted)]">Session Log</p>
              <InfoTooltip content={SECTION_DESCRIPTIONS.recent} trigger="click">
                <InfoIcon className="h-4 w-4" />
              </InfoTooltip>
            </div>
            <span className="text-xs text-[var(--text-muted)]">
              Showing {Math.min(visibleSessionCount, filteredSessionPoints.length)} of {filteredSessionPoints.length}
            </span>
          </div>

          <div className="mt-6 overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)]">
            <table className="w-full border-collapse text-left">
              <thead className="border-b border-[var(--border)] bg-[var(--panel-soft)] text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                <tr>
                  <th className="px-5 py-3.5">Date</th>
                  <th className="px-5 py-3.5">Source</th>
                  <th className="px-5 py-3.5">Mode</th>
                  <th className="px-5 py-3.5">Duration</th>
                  <th className="px-5 py-3.5">WPM</th>
                  <th className="px-5 py-3.5">Accuracy</th>
                  <th className="px-5 py-3.5">XP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)] text-sm">
                {filteredSessionPoints.slice(0, visibleSessionCount).map((session) => {
                  const date = new Date(session.startTime);
                  return (
                    <tr key={session.id} className="transition-colors hover:bg-[var(--panel)]">
                      <td className="whitespace-nowrap px-5 py-3.5 text-xs tabular-nums text-[var(--text-muted)]">
                        {isNaN(date.getTime())
                          ? "—"
                          : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                      </td>
                      <td className="max-w-[260px] truncate px-5 py-3.5 font-medium text-[var(--text)]">
                        {session.title}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                        {SOURCE_LABELS[session.source] || session.source}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-xs tabular-nums text-[var(--text-muted)]">
                        {formatDuration(session.durationSeconds)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 font-semibold tabular-nums">
                        {session.wpm.toFixed(1)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-[var(--text-muted)]">
                        {session.accuracy.toFixed(1)}%
                      </td>
                      <td
                        className={cn(
                          "whitespace-nowrap px-5 py-3.5 font-semibold tabular-nums",
                          session.xpGained > 0 ? "text-[var(--success)]" : "text-[var(--text-muted)]",
                        )}
                      >
                        {session.xpGained > 0 ? `+${session.xpGained.toLocaleString()}` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {visibleSessionCount < filteredSessionPoints.length && (
            <div className="mt-5 flex justify-center">
              <Button variant="secondary" onClick={() => setVisibleSessionCount((c) => c + 15)}>
                Show More Sessions ({filteredSessionPoints.length - visibleSessionCount} remaining)
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function TabButton({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full px-5 py-2 text-xs font-semibold transition-all duration-200",
        active
          ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm"
          : "text-[var(--text-muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]",
      )}
    >
      {label}
    </button>
  );
}

function ToggleButton({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all",
        active
          ? "bg-[var(--accent)] text-[var(--accent-fg)]"
          : "text-[var(--text-muted)] hover:text-[var(--text)]",
      )}
    >
      {label}
    </button>
  );
}

function HeroMetric({ label, value }: { label: string; value: string }) {
  const description = METRIC_DESCRIPTIONS[label] || "Metric summary.";

  return (
    <InfoTooltip content={description} trigger="hover" maxWidth="260px" className="w-full">
      <div className="group relative w-full cursor-help overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-5 py-4 transition-all hover:border-[var(--accent)] hover:bg-[var(--panel)]">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)] group-hover:text-[var(--accent)]">
          {label}
        </p>
        <p className="mt-2.5 text-2xl font-bold tracking-tight tabular-nums sm:text-3xl">{value}</p>
      </div>
    </InfoTooltip>
  );
}

function SessionGraph({
  points,
  unit = "WPM",
  xAxisLabel = "Time (Seconds)",
  xAxisType = "time",
}: {
  points: ChartPointInput[];
  unit?: string;
  xAxisLabel?: string;
  xAxisType?: "time" | "day";
}) {
  const uid = useId().replace(/:/g, "");
  const lineGradId = `analytics-line-${uid}`;
  const areaGradId = `analytics-area-${uid}`;
  const glowId = `analytics-glow-${uid}`;

  const width = 940;
  const height = 320;
  const padding = { top: 26, right: 28, bottom: 48, left: 66 };
  const [hoveredPointIndex, setHoveredPointIndex] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="flex h-[280px] items-center justify-center text-sm font-medium text-[var(--text-muted)]">
        No data available for this range.
      </div>
    );
  }

  const minAt = points[0]?.at ?? 0;
  const maxAt = points[points.length - 1]?.at ?? minAt;
  const values = points.map((point) => point.value);
  const minValue = 0;
  const maxValue = values.length > 0 ? Math.max(...values, unit === "%" ? 100 : 80) : unit === "%" ? 100 : 80;

  const chartPoints = points.map((point) => ({
    x:
      points.length === 1 || maxAt <= minAt
        ? padding.left
        : padding.left + ((point.at - minAt) / (maxAt - minAt)) * (width - padding.left - padding.right),
    y:
      height -
      padding.bottom -
      ((point.value - minValue) / Math.max(maxValue - minValue, 1)) * (height - padding.top - padding.bottom),
    raw: point,
  }));

  const xTicks = (() => {
    if (points.length === 1 || maxAt <= minAt) {
      return [
        {
          ratio: 0,
          x: padding.left,
          label:
            xAxisType === "time"
              ? "0.0s"
              : (points[0]?.label ??
                new Date(minAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })),
        },
      ];
    }

    const ratios = [0, 0.25, 0.5, 0.75, 1];
    if (xAxisType === "time") {
      return ratios.map((ratio) => ({
        ratio,
        x: padding.left + ratio * (width - padding.left - padding.right),
        label: `${(((maxAt - minAt) * ratio) / 1000).toFixed(1)}s`,
      }));
    }

    const candidates = ratios.map((ratio) => {
      const tickAt = minAt + ratio * (maxAt - minAt);
      const label =
        ratio === 0 && points[0]?.label
          ? points[0].label
          : ratio === 1 && points[points.length - 1]?.label
            ? points[points.length - 1].label!
            : new Date(tickAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
      return {
        ratio,
        x: padding.left + ratio * (width - padding.left - padding.right),
        label,
      };
    });

    const firstLabel = candidates[0].label;
    const lastLabel = candidates[candidates.length - 1].label;
    const deduped: typeof candidates = [];
    for (let i = 0; i < candidates.length; i++) {
      const tick = candidates[i];
      if (i === 0) {
        deduped.push(tick);
      } else if (i === candidates.length - 1) {
        if (tick.label !== firstLabel && tick.label !== deduped[deduped.length - 1]?.label) {
          deduped.push(tick);
        }
      } else if (tick.label !== deduped[deduped.length - 1]?.label && tick.label !== lastLabel) {
        deduped.push(tick);
      }
    }
    return deduped;
  })();

  const pointsToPath = (pts: { x: number; y: number }[]) => {
    if (pts.length === 0) return "";
    return `M ${pts[0].x},${pts[0].y} ` + pts.slice(1).map((p) => `L ${p.x},${p.y}`).join(" ");
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = e.currentTarget;
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * width;

    let closestIndex = 0;
    let minDistance = Math.abs(chartPoints[0].x - x);

    for (let i = 1; i < chartPoints.length; i++) {
      const distance = Math.abs(chartPoints[i].x - x);
      if (distance < minDistance) {
        minDistance = distance;
        closestIndex = i;
      }
    }

    setHoveredPointIndex(closestIndex);
  };

  const hoveredPoint = hoveredPointIndex !== null ? chartPoints[hoveredPointIndex] : null;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[320px] w-full cursor-crosshair overflow-visible"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoveredPointIndex(null)}
      >
        <defs>
          <linearGradient id={lineGradId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="var(--accent)" />
            <stop offset="100%" stopColor="color-mix(in srgb, var(--accent) 75%, white)" />
          </linearGradient>
          <linearGradient id={areaGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.18" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
          <filter id={glowId} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feComposite in="SourceGraphic" in2="blur" operator="over" />
          </filter>
        </defs>

        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = height - padding.bottom - ratio * (height - padding.top - padding.bottom);
          const val = Math.round(minValue + ratio * (maxValue - minValue));
          return (
            <g key={`y-${ratio}`}>
              <line
                x1={padding.left}
                x2={width - padding.right}
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeDasharray="5 8"
                strokeWidth="1"
                opacity="0.4"
              />
              <text
                x={padding.left - 14}
                y={y}
                textAnchor="end"
                alignmentBaseline="middle"
                className="fill-[var(--text-muted)] text-[11px] font-semibold tabular-nums"
              >
                {val}
                {ratio === 1 ? ` ${unit}` : ""}
              </text>
            </g>
          );
        })}

        {xTicks.map((tick) => (
          <text
            key={`x-${tick.ratio}`}
            x={tick.x}
            y={height - padding.bottom + 22}
            textAnchor="middle"
            className="fill-[var(--text-muted)] text-[11px] font-semibold tabular-nums"
          >
            {tick.label}
          </text>
        ))}

        <line
          x1={padding.left}
          x2={padding.left}
          y1={padding.top}
          y2={height - padding.bottom}
          stroke="var(--border)"
          strokeWidth="1.5"
          opacity="0.5"
        />
        <line
          x1={padding.left}
          x2={width - padding.right}
          y1={height - padding.bottom}
          y2={height - padding.bottom}
          stroke="var(--border)"
          strokeWidth="1.5"
          opacity="0.5"
        />

        {chartPoints.length > 1 && (
          <path
            d={`${pointsToPath(chartPoints)} L ${chartPoints[chartPoints.length - 1].x},${height - padding.bottom} L ${chartPoints[0].x},${height - padding.bottom} Z`}
            fill={`url(#${areaGradId})`}
          />
        )}

        {chartPoints.length > 1 ? (
          <path
            fill="none"
            stroke={`url(#${lineGradId})`}
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
            d={pointsToPath(chartPoints)}
            filter={`url(#${glowId})`}
          />
        ) : chartPoints.length === 1 ? (
          <circle cx={chartPoints[0].x} cy={chartPoints[0].y} r="5" fill="var(--accent)" />
        ) : null}

        {hoveredPoint && (
          <g>
            <line
              x1={hoveredPoint.x}
              x2={hoveredPoint.x}
              y1={padding.top}
              y2={height - padding.bottom}
              stroke="var(--accent)"
              strokeWidth="1.5"
              strokeDasharray="4 4"
              opacity="0.6"
            />
            <circle cx={hoveredPoint.x} cy={hoveredPoint.y} r="5.5" fill="var(--accent)" />
            <circle cx={hoveredPoint.x} cy={hoveredPoint.y} r="11" fill="var(--accent)" opacity="0.18" />
            <foreignObject
              x={hoveredPoint.x > width - 160 ? hoveredPoint.x - 150 : hoveredPoint.x + 12}
              y={Math.max(8, hoveredPoint.y - 58)}
              width="142"
              height="54"
              className="pointer-events-none"
            >
              <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-popout)] px-3 py-2 shadow-xl">
                <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {xAxisType === "time"
                    ? `${((hoveredPoint.raw.at - minAt) / 1000).toFixed(1)}s`
                    : (hoveredPoint.raw.label ?? `Day ${Math.round(hoveredPoint.raw.at)}`)}
                </p>
                <p className="text-base font-bold tabular-nums text-[var(--accent)]">
                  {hoveredPoint.raw.value.toFixed(1)} <span className="text-xs text-[var(--text-muted)]">{unit}</span>
                </p>
              </div>
            </foreignObject>
          </g>
        )}

        <text
          x={width / 2}
          y={height - 4}
          textAnchor="middle"
          className="fill-[var(--text-muted)] text-[11px] font-semibold uppercase tracking-[0.14em]"
        >
          {xAxisLabel}
        </text>
      </svg>
    </div>
  );
}

function KeyboardHeatmap({
  layout,
  counts,
  focusedDrift,
  peak,
  accuracyMap,
  mode,
  selectedKey,
  onSelectKey,
}: {
  layout: KeyboardLayoutDefinition;
  counts: Map<string, number>;
  focusedDrift: boolean;
  peak: number;
  accuracyMap: Map<string, KeyAccuracy>;
  mode: "drift" | "accuracy";
  selectedKey: string | null;
  onSelectKey: (key: string) => void;
}) {
  function keyButton(key: string, index: number) {
    const record = accuracyMap.get(key.toLowerCase());
    const count = counts.get(focusedDrift ? resolveBaseKey(key) : key.toLowerCase()) ?? 0;
    const accuracy = record && record.total > 0 ? 100 * record.correct / record.total : null;
    const unknown = !focusedDrift && accuracy === null && (mode === "accuracy" || count === 0);
    let value = "—";
    let background = bands.unknown.color;
    if (mode === "drift" && !unknown) {
      value = String(count);
      background = `color-mix(in srgb, var(--danger) ${60 * count / Math.max(1, peak)}%, var(--panel))`;
    } else if (accuracy !== null) {
      value = formatKeyAccuracy(accuracy);
      background = (accuracy >= 97 ? bands.strong : accuracy >= 92 ? bands.moderate : bands.weak).color;
    }
    return (
      <button key={index} type="button" aria-pressed={selectedKey === key}
        aria-label={keyLabel(key) + ", " + (value === "—" ? "no data" : value + (mode === "accuracy" ? " accuracy" : " substitutions"))}
        onClick={() => onSelectKey(key)} style={{ background }}
        className={cn("flex h-12 w-11 shrink-0 flex-col items-center justify-center rounded-lg border border-[var(--border)] hover:border-[var(--text)]",
          key === " " && "w-48", unknown && "border-dashed",
          selectedKey === key && "border-[var(--accent)] ring-2 ring-[var(--accent)]")}>
        <span className="font-mono text-sm font-bold">{keyLabel(key)}</span>
        <span className="text-[10px] tabular-nums">{value}</span>
      </button>
    );
  }
  return (
    <div className="mx-auto flex w-max shrink-0 flex-col gap-1.5 p-1">
      {layout.rows.map((row, i) => (
        <div key={i} className="flex gap-1.5" style={{ paddingLeft: rowOffset(i) * 50 }}>{[...row].map(keyButton)}</div>
      ))}
      <div className="flex justify-center">{keyButton(" ", 0)}</div>
    </div>
  );
}

function rowOffset(row: number) {
  return [0, 0.4, 0.7, 1.1][row] ?? 0;
}

function DirectionalPanel({ layout, selectedKey, drifts, record, onDrillKey }: {
  layout: KeyboardLayoutDefinition;
  selectedKey: string | null;
  drifts: ConfusionPair[];
  record?: KeyAccuracy;
  onDrillKey?: (keys: string[]) => void;
}) {
  const positions = useMemo(() => buildKeyPositions(layout), [layout]);
  const drillable = selectedKey?.trim().toLowerCase();
  const origin = selectedKey && positions.get(resolveBaseKey(selectedKey));
  const total = record?.total ?? 0;
  const misses = total - (record?.correct ?? 0);
  const substitutions = drifts.reduce((sum, pair) => sum + pair.count, 0);
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(180px,1fr)_2fr]">
      <div className="flex flex-col items-start rounded-2xl border border-[var(--border)] p-4">
        <h3 className="font-bold">Expected key · {selectedKey ? keyLabel(selectedKey) : "—"}</h3>
        <p className="mt-3 text-2xl font-bold tabular-nums">{record && total > 0 ? formatKeyAccuracy(100 * record.correct / total) : "No data"}</p>
        <p className="text-xs text-[var(--text-muted)]">{record?.correct ?? 0} correct / {total} attempts</p>
        {record && misses !== substitutions && <p className="mt-1 text-xs text-[var(--text-muted)]">
          {misses > substitutions ? `${misses - substitutions} misses without a recorded replacement.` : "Recorded substitutions include attempts missing from the accuracy totals."}
        </p>}
        {onDrillKey && <Button variant="secondary" disabled={!drillable} className="mt-3 h-9 text-xs"
          onClick={() => drillable && onDrillKey([drillable])}>Practice selected key</Button>}
      </div>
      <section className="min-w-0 rounded-2xl border border-[var(--border)] p-4">
        <h3 className="font-bold">Typed instead</h3>
        <div className="mt-2 h-32 space-y-1 overflow-y-auto">
          {drifts.length === 0 && <p className="pt-2 text-sm text-[var(--text-muted)]">No recorded substitutions for this key.</p>}
          {drifts.map(pair => {
            const target = positions.get(resolveBaseKey(pair.typed));
            let direction = "";
            if (origin && target) {
              const angle = Math.atan2(target.y - origin.y, target.x - origin.x);
              direction = target === origin ? "•" : ["→", "↘", "↓", "↙", "←", "↖", "↑", "↗"][(Math.round(angle / (Math.PI / 4)) + 8) % 8];
            }
            return <div key={pair.expected + pair.typed} className="flex h-7 items-center gap-3 text-sm">
              <span className="w-16 shrink-0 font-mono">{direction} {keyLabel(pair.typed)}</span>
              <div className="h-2 flex-1 overflow-hidden rounded bg-[var(--panel-soft)]">
                <div className="h-full min-w-px rounded bg-[var(--accent)]" style={{ width: (100 * pair.count / drifts[0].count) + "%" }} />
              </div>
              <span className="min-w-8 text-right tabular-nums">{pair.count}×</span>
            </div>;
          })}
        </div>
      </section>
    </div>
  );
}

function TransitionTable({
  title,
  rows,
  showErrorRate = false,
  description,
}: {
  title: string;
  rows: TransitionStat[];
  showErrorRate?: boolean;
  description: string;
}) {
  return (
    <div className="flex flex-col rounded-[26px] border border-[var(--border)] bg-[var(--panel-soft)] p-5">
      <div className="flex items-center gap-2">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--text-muted)]">{title}</p>
        <InfoTooltip content={description} trigger="click">
          <InfoIcon className="h-3.5 w-3.5" />
        </InfoTooltip>
      </div>
      <div className="mt-4 flex-1 space-y-2.5">
        {rows.length > 0 ? (
          rows.map((row) => (
            <div
              key={row.combo}
              className="flex items-center justify-between rounded-2xl border border-[var(--border)] bg-[var(--panel)] px-4 py-3"
            >
              <div>
                <span className="font-mono text-base font-bold text-[var(--text)]">
                  {row.combo.replace(/ /g, "␣")}
                </span>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{row.samples} samples</p>
              </div>
              <div className="text-right">
                <span
                  className={cn(
                    "text-sm font-bold tabular-nums",
                    showErrorRate
                      ? row.errorRate > 0.1
                        ? "text-[var(--danger)]"
                        : "text-[var(--success)]"
                      : "text-[var(--accent)]",
                  )}
                >
                  {showErrorRate ? `${Math.round(row.errorRate * 100)}%` : `${row.averageMs.toFixed(0)}ms`}
                </span>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  {showErrorRate ? "Error Rate" : "Avg Speed"}
                </p>
              </div>
            </div>
          ))
        ) : (
          <div className="flex h-28 items-center justify-center px-4 text-center text-xs text-[var(--text-muted)]">
            Type a few more passages to unlock transition stats.
          </div>
        )}
      </div>
    </div>
  );
}

function buildKeyPositions(layout: KeyboardLayoutDefinition) {
  const positions = new Map<string, { x: number; y: number }>();
  layout.rows.forEach((row, y) => {
    [...row].forEach((key, x) => positions.set(resolveBaseKey(key), { x: x + rowOffset(y), y }));
  });
  positions.set(" ", { x: Math.max(...layout.rows.map(row => [...row].length)) / 2, y: layout.rows.length });
  return positions;
}
