import { useEffect, useId, useMemo, useState } from "react";
import { resolveKeyboardLayout } from "../lib/keyboard-layouts";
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
  heatmap: "Highlights per-key accuracy or directional finger drift across your layout.",
  lifetime: "Aggregate statistics across your entire typing history.",
  transitions: "Breakdown of your fastest, slowest, and most error-prone character bigrams.",
  recent: "A chronological log of your completed typing sessions.",
  vectors: "Visual representation of finger drift. Red dots show where your fingers actually landed.",
  misses: "Your most frequent character substitutions for the selected key.",
  fastest: "Your most fluid character transitions.",
  slowest: "Transitions where your muscle memory hesitates most.",
  drills: "Character pairings with the highest error rates. Practice them directly in Weak-Key Drill.",
};

const METRIC_DESCRIPTIONS: Record<string, string> = {
  "Total XP": "Experience earned through reading/typing sessions and practice runs.",
  Streak: "Consecutive days with at least one completed session.",
  "Rested Buffer": "Your first 100 words each day grant 2x XP.",
  Sessions: "Total typing sessions completed.",
  "Rhythm Score": "A measure of how steady your typing cadence is.",
  "Focus Score": "Your ability to maintain speed without sudden pauses.",
  Consistency: "Coefficient of Variation (lower values indicate steadier rhythm).",
  "Active Typing": "Actual time spent with fingers actively pressing keys.",
  "Average WPM": "Mean Words Per Minute across all completed sessions.",
  "Average Accuracy": "Lifetime percentage of correct first-attempt characters.",
  "Words Typed": "Total words typed across books and tests.",
  "Time Typed": "Cumulative active typing time.",
};

const SOURCE_LABELS: Record<string, string> = {
  book: "Library",
  "type-test": "Practice",
  versus: "Versus Race",
  reader: "Library",
  read: "Library",
};

const FALLBACK_KEYBOARD_LAYOUT: KeyboardLayoutDefinition = {
  id: "qwerty-us",
  name: "QWERTY (US)",
  rows: ["1234567890-=", "qwertyuiop[]\\", "asdfghjkl;'", "zxcvbnm,./"],
};

const SHIFT_MAP: Record<string, string> = {
  "1": "!", "2": "@", "3": "#", "4": "$", "5": "%", "6": "^", "7": "&", "8": "*", "9": "(", "0": ")", "-": "_", "=": "+",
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

function resolveKeyAccuracyRecord(
  key: string,
  accuracyMap: Map<string, KeyAccuracy>,
): KeyAccuracy | undefined {
  const exact = accuracyMap.get(key);
  if (exact && exact.total > 0) {
    return exact;
  }
  const baseKey = resolveBaseKey(key);
  if (baseKey !== key) {
    const fallback = accuracyMap.get(baseKey);
    if (fallback && fallback.total > 0) {
      return fallback;
    }
  }
  return exact;
}

function resolveDriftsForKey(
  key: string,
  confusions: ConfusionPair[],
  accuracyMap: Map<string, KeyAccuracy>,
): ConfusionPair[] {
  const exactDrifts = confusions
    .filter((pair) => pair.expected === key)
    .sort((left, right) => right.count - left.count);
  if (exactDrifts.length > 0) {
    return exactDrifts;
  }
  const exactAcc = accuracyMap.get(key);
  if (exactAcc && exactAcc.total > 0) {
    return [];
  }
  const baseKey = resolveBaseKey(key);
  if (baseKey === key) {
    return [];
  }
  return confusions
    .filter((pair) => pair.expected === baseKey)
    .sort((left, right) => right.count - left.count);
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
    const base = settings ? resolveKeyboardLayout(settings) : FALLBACK_KEYBOARD_LAYOUT;
    if (!showShift) return base;
    return {
      ...base,
      rows: base.rows.map((row) => [...row].map((char) => SHIFT_MAP[char] || char.toUpperCase()).join("")),
    };
  }, [settings, showShift]);

  useEffect(() => {
    if (!selectedKey || heatmapView !== "keyboard") return;
    const validKeys = new Set<string>([" "]);
    for (const row of layout.rows) {
      for (const ch of row) {
        validKeys.add(ch);
      }
    }
    if (validKeys.has(selectedKey)) return;

    const candidate = showShift ? resolveShiftedKey(selectedKey) : resolveBaseKey(selectedKey);
    if (validKeys.has(candidate)) {
      setSelectedKey(candidate);
    } else {
      setSelectedKey(null);
    }
  }, [heatmapView, layout, selectedKey, showShift]);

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
    const now = Date.now();
    const parseLocalDay = (dayStr: string): Date | null => {
      const local = new Date(`${dayStr}T00:00:00`);
      if (!Number.isNaN(local.getTime())) return local;
      const fallback = new Date(dayStr);
      return Number.isNaN(fallback.getTime()) ? null : fallback;
    };

    const withDates = analytics.history
      .map((d) => ({ entry: d, date: parseLocalDay(d.day) }))
      .filter((item): item is { entry: (typeof analytics.history)[number]; date: Date } => {
        if (!item.date) return false;
        if (timeRange === "all") return true;
        const diffDays = (now - item.date.getTime()) / (1000 * 3600 * 24);
        return diffDays <= Number(timeRange);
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
      map.set(acc.key, acc);
    }
    return map;
  }, [analytics?.keyAccuracies]);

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
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[var(--accent-fg)] transition hover:brightness-105"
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
              Earn XP across books and practice tests. Your first 100 words every day receive a 2× Rested XP multiplier.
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
            <KeyboardIcon size={22} />
          </div>
          <h2 className="mt-4 text-2xl font-semibold">No Typing Sessions Yet</h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--text-muted)]">
            Complete at least 5 words in a book chapter or take a quick timed practice test to unlock rolling speed curves, key accuracy heatmaps, and bigram transition insights.
          </p>
          {onOpenTab && (
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Button onClick={() => onOpenTab("type-test")} className="gap-2">
                <KeyboardIcon size={15} />
                Take a Practice Test
              </Button>
              <Button variant="secondary" onClick={() => onOpenTab("library")} className="gap-2">
                <BookOpenIcon size={15} />
                Open Library
              </Button>
            </div>
          )}
        </Card>
      </div>
    );
  }

  const latestSession = filteredSessionPoints[0];

  const activeKey = selectedKey ?? analytics.aggregateConfusions[0]?.expected ?? null;
  const selectedDrifts = activeKey
    ? resolveDriftsForKey(activeKey, analytics.aggregateConfusions, accuracyMap).slice(0, 8)
    : [];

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
                  {heatmapMode === "accuracy" ? "Key-by-key accuracy" : "Directional finger drift"}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {/* Discoverable Shift Layer Button */}
                <button
                  type="button"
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
                <span className="font-semibold">Scale:</span>
                {heatmapMode === "accuracy" ? (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-3 w-3 rounded-full bg-[var(--success)]/55" /> ≥97% Strong
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-3 w-3 rounded-full bg-amber-400/60" /> 92–97% Moderate
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-3 w-3 rounded-full bg-[var(--danger)]/65" /> &lt;92% Needs Practice
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-3 w-3 rounded-full border border-dashed border-[var(--border)]" /> Untested
                    </span>
                  </>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-3 w-3 rounded-full bg-[var(--panel-soft)] border border-[var(--border)]" /> Low Drift
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-3 w-3 rounded-full bg-amber-400/55" /> Moderate Drift
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-3 w-3 rounded-full bg-[var(--danger)]/75" /> Frequent Drift
                    </span>
                  </>
                )}
              </div>
            )}

            <div className="mt-6 grid gap-8 xl:grid-cols-[minmax(0,1fr)_330px]">
              <div
                className={cn(
                  "flex rounded-[28px] border border-[var(--border)] bg-[var(--panel-soft)] p-6 sm:p-8 shadow-inner",
                  heatmapView === "keyboard" ? "items-center justify-center overflow-x-auto" : "items-start",
                )}
              >
                {heatmapView === "keyboard" ? (
                  <KeyboardHeatmap
                    layout={layout}
                    confusions={analytics.aggregateConfusions}
                    keyAccuracies={analytics.keyAccuracies}
                    mode={heatmapMode}
                    selectedKey={activeKey}
                    onSelectKey={setSelectedKey}
                  />
                ) : (
                  <div className="grid max-h-[540px] w-full grid-cols-2 gap-3.5 overflow-y-auto pr-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6">
                    {[...(analytics.keyAccuracies || [])]
                      .filter((acc) => {
                        if (acc.total === 0) return false;
                        const isShiftChar = SHIFTED_CHARS.has(acc.key) || (acc.key >= "A" && acc.key <= "Z");
                        return showShift ? isShiftChar : !isShiftChar;
                      })
                      .sort((a, b) => {
                        const accA = a.correct / a.total;
                        const accB = b.correct / b.total;
                        if (Math.abs(accA - accB) < 0.0001) {
                          return b.total - a.total;
                        }
                        return keyAccuracySortOrder === "asc" ? accA - accB : accB - accA;
                      })
                      .map((acc) => {
                        const accuracy = (acc.correct / acc.total) * 100;
                        const isSelected = activeKey === acc.key;
                        return (
                          <button
                            key={acc.key}
                            type="button"
                            onClick={() => setSelectedKey(acc.key)}
                            className={cn(
                              "flex flex-col items-center justify-center rounded-2xl border p-4 transition-all hover:border-[var(--accent)]",
                              isSelected
                                ? "border-[var(--accent)] bg-[var(--panel)] ring-2 ring-[var(--accent)]/40"
                                : "border-[var(--border)] bg-[var(--panel-soft)]",
                            )}
                          >
                            <span className="font-mono text-xl font-bold text-[var(--text)]">
                              {acc.key === " "
                                ? "Space"
                                : acc.key === "\n" || acc.key === "\r" || acc.key === "\r\n"
                                  ? "Enter"
                                  : acc.key === "\t"
                                    ? "Tab"
                                    : acc.key.trim() === ""
                                      ? "Space"
                                      : acc.key}
                            </span>
                            <span
                              className={cn(
                                "mt-1.5 text-sm font-bold tabular-nums",
                                accuracy < 92
                                  ? "text-[var(--danger)]"
                                  : accuracy >= 97
                                    ? "text-[var(--success)]"
                                    : "text-amber-400",
                              )}
                            >
                              {accuracy.toFixed(1)}%
                            </span>
                            <p className="mt-1 text-[11px] text-[var(--text-muted)]">{acc.total} hits</p>
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>

              <DirectionalPanel
                layout={layout}
                selectedKey={activeKey}
                drifts={selectedDrifts}
                mode={heatmapMode}
                keyAccuracies={analytics.keyAccuracies}
                onDrillKey={onStartSmartDrill}
              />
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
                      <td className="whitespace-nowrap px-5 py-3.5 font-semibold tabular-nums text-[var(--success)]">
                        +{session.xpGained.toLocaleString()}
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
  confusions,
  keyAccuracies,
  mode,
  selectedKey,
  onSelectKey,
}: {
  layout: KeyboardLayoutDefinition;
  confusions: ConfusionPair[];
  keyAccuracies: KeyAccuracy[];
  mode: "drift" | "accuracy";
  selectedKey: string | null;
  onSelectKey: (key: string) => void;
}) {
  const counts = new Map<string, number>();
  for (const pair of confusions) {
    counts.set(pair.expected, (counts.get(pair.expected) ?? 0) + pair.count);
  }
  const offsets = [0, 22, 38, 56];

  const accuracyMap = new Map<string, KeyAccuracy>();
  for (const acc of keyAccuracies || []) {
    accuracyMap.set(acc.key, acc);
  }

  const resolveKeyDriftCount = (key: string) => {
    const exactCount = counts.get(key);
    if (exactCount !== undefined && exactCount > 0) {
      return exactCount;
    }
    const exactAcc = accuracyMap.get(key);
    if (exactAcc && exactAcc.total > 0) {
      return 0;
    }
    const baseKey = resolveBaseKey(key);
    return baseKey !== key ? (counts.get(baseKey) ?? 0) : 0;
  };

  let peak = 1;
  for (const row of layout.rows) {
    for (const ch of row) {
      peak = Math.max(peak, resolveKeyDriftCount(ch));
    }
  }
  peak = Math.max(peak, resolveKeyDriftCount(" "));

  const resolveKeyStyle = (key: string) => {
    const accObj = resolveKeyAccuracyRecord(key, accuracyMap);
    const total = accObj?.total ?? 0;
    const hasData = total > 0;
    const accuracy = hasData ? (accObj!.correct / total) * 100 : 100;
    const count = resolveKeyDriftCount(key);

    if (mode === "accuracy") {
      if (!hasData) {
        return { bg: "transparent", dashed: true, textClass: "text-[var(--text-muted)]/60" };
      }
      if (accuracy >= 97) {
        return {
          bg: "color-mix(in srgb, var(--success) 24%, var(--panel))",
          dashed: false,
          textClass: "text-[var(--text)]",
        };
      }
      if (accuracy >= 92) {
        return {
          bg: "rgba(251, 191, 36, 0.24)",
          dashed: false,
          textClass: "text-[var(--text)]",
        };
      }
      return {
        bg: "color-mix(in srgb, var(--danger) 38%, var(--panel))",
        dashed: false,
        textClass: "text-[var(--text)]",
      };
    }

    const driftRatio = count / peak;
    if (count === 0) {
      return { bg: "var(--panel)", dashed: false, textClass: "text-[var(--text-muted)]" };
    }
    if (driftRatio < 0.4) {
      return { bg: "rgba(251, 191, 36, 0.24)", dashed: false, textClass: "text-[var(--text)]" };
    }
    return {
      bg: `color-mix(in srgb, var(--danger) ${Math.round(35 + driftRatio * 45)}%, var(--panel))`,
      dashed: false,
      textClass: "text-[var(--text)]",
    };
  };

  const spaceStyle = resolveKeyStyle(" ");
  const isSpaceActive = selectedKey === " ";

  return (
    <div className="flex flex-col gap-3">
      {layout.rows.map((row, rowIndex) => (
        <div key={`row-${rowIndex}`} className="flex gap-2.5" style={{ paddingLeft: `${offsets[rowIndex] ?? 0}px` }}>
          {[...row].map((key, keyIndex) => {
            const isActive = selectedKey === key;
            const style = resolveKeyStyle(key);

            return (
              <button
                key={`${rowIndex}-${keyIndex}-${key}`}
                type="button"
                onClick={() => onSelectKey(key)}
                className={cn(
                  "flex h-[52px] w-[52px] items-center justify-center rounded-2xl border font-mono text-sm font-bold transition-all duration-150 hover:scale-105",
                  style.dashed ? "border-dashed border-[var(--border)]" : "border-[var(--border)]",
                  style.textClass,
                  isActive && "z-10 scale-105 border-[var(--accent)] ring-2 ring-[var(--accent)]",
                )}
                style={{ width: 52, height: 52, background: style.bg }}
              >
                {key}
              </button>
            );
          })}
        </div>
      ))}

      {/* Spacebar Row */}
      <div className="mt-1 flex justify-center">
        <button
          type="button"
          onClick={() => onSelectKey(" ")}
          className={cn(
            "flex h-12 w-72 items-center justify-center rounded-2xl border text-xs font-semibold uppercase tracking-widest transition-all hover:scale-[1.02]",
            spaceStyle.dashed ? "border-dashed border-[var(--border)]" : "border-[var(--border)]",
            spaceStyle.textClass,
            isSpaceActive && "border-[var(--accent)] ring-2 ring-[var(--accent)]",
          )}
          style={{ background: spaceStyle.bg }}
        >
          Space
        </button>
      </div>
    </div>
  );
}

function DirectionalPanel({
  layout,
  selectedKey,
  drifts,
  mode,
  keyAccuracies,
  onDrillKey,
}: {
  layout: KeyboardLayoutDefinition;
  selectedKey: string | null;
  drifts: ConfusionPair[];
  mode: "drift" | "accuracy";
  keyAccuracies: KeyAccuracy[];
  onDrillKey?: (keys: string[]) => void;
}) {
  const positions = useMemo(() => buildKeyPositions(layout), [layout]);
  const accuracyMap = useMemo(() => {
    const map = new Map<string, KeyAccuracy>();
    for (const acc of keyAccuracies || []) {
      map.set(acc.key, acc);
    }
    return map;
  }, [keyAccuracies]);
  const selectedPosition = selectedKey
    ? (positions.get(selectedKey) ??
      positions.get(resolveShiftedKey(selectedKey)) ??
      positions.get(resolveBaseKey(selectedKey)) ??
      null)
    : null;
  const displayKeyLabel = selectedKey === " " ? "Space" : selectedKey;
  const drillableKey = selectedKey && selectedKey.trim().length > 0 ? selectedKey.trim().toLowerCase() : null;

  return (
    <div className="space-y-4">
      <div className="rounded-[26px] border border-[var(--border)] bg-[var(--panel-soft)] p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">
              {mode === "accuracy" ? "Selected Key" : "Drift Vectors"}
            </p>
            <InfoTooltip
              content={
                mode === "accuracy"
                  ? "Exact accuracy percentage and hit count for the selected key."
                  : SECTION_DESCRIPTIONS.vectors
              }
              trigger="click"
            >
              <InfoIcon className="h-3.5 w-3.5" />
            </InfoTooltip>
          </div>
          {displayKeyLabel && (
            <span className="rounded-lg border border-[var(--border)] bg-[var(--panel)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--accent)]">
              {displayKeyLabel}
            </span>
          )}
        </div>

        <div className="relative mt-4 flex h-[168px] items-center justify-center overflow-hidden rounded-2xl bg-[var(--panel)]">
          {mode === "accuracy" ? (
            selectedKey ? (
              (() => {
                const accObj = resolveKeyAccuracyRecord(selectedKey, accuracyMap);
                const total = accObj?.total ?? 0;
                const accuracy = total > 0 ? (accObj!.correct / total) * 100 : null;
                return (
                  <div className="flex flex-col items-center gap-1.5 animate-fade-in">
                    <span className="text-4xl font-bold tabular-nums text-[var(--text)]">
                      {accuracy !== null ? `${accuracy.toFixed(1)}%` : "Untested"}
                    </span>
                    <span className="text-xs text-[var(--text-muted)]">
                      {total > 0 ? `${accObj?.correct ?? 0} / ${total} correct hits` : "No keystrokes recorded yet"}
                    </span>
                  </div>
                );
              })()
            ) : (
              <p className="px-6 text-center text-xs text-[var(--text-muted)]">
                Select any key on the keyboard to inspect its accuracy.
              </p>
            )
          ) : (
            <>
              <svg viewBox="0 0 220 160" className="h-full w-full">
                {selectedPosition && (
                  <>
                    <circle cx={selectedPosition.x} cy={selectedPosition.y} r="9" fill="var(--accent)" />
                    {drifts.map((drift) => {
                      const target =
                        positions.get(drift.typed) ??
                        positions.get(resolveShiftedKey(drift.typed)) ??
                        positions.get(resolveBaseKey(drift.typed));
                      if (!target) return null;
                      return (
                        <g key={`${drift.expected}-${drift.typed}`}>
                          <line
                            x1={selectedPosition.x}
                            y1={selectedPosition.y}
                            x2={target.x}
                            y2={target.y}
                            stroke="var(--accent)"
                            strokeWidth={Math.max(2, drift.count / 4)}
                            opacity="0.65"
                            strokeLinecap="round"
                          />
                          <circle cx={target.x} cy={target.y} r="5" fill="var(--danger)" />
                        </g>
                      );
                    })}
                  </>
                )}
              </svg>
              {!selectedKey && (
                <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-xs text-[var(--text-muted)]">
                  Select a key to inspect directional drift vectors.
                </p>
              )}
            </>
          )}
        </div>

        {drillableKey && onDrillKey && (
          <Button
            variant="secondary"
            onClick={() => onDrillKey([drillableKey])}
            className="mt-3.5 h-9 w-full gap-1.5 text-xs font-semibold"
          >
            <TargetIcon size={13} />
            Drill &ldquo;{displayKeyLabel}&rdquo; in Practice
          </Button>
        )}
      </div>

      <div className="rounded-[26px] border border-[var(--border)] bg-[var(--panel-soft)] p-5">
        <div className="flex items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">Top Substitutions</p>
          <InfoTooltip content={SECTION_DESCRIPTIONS.misses} trigger="click">
            <InfoIcon className="h-3.5 w-3.5" />
          </InfoTooltip>
        </div>
        <div className="mt-4 space-y-2.5">
          {drifts.length > 0 ? (
            drifts.slice(0, 5).map((drift) => (
              <div
                key={`${drift.expected}-${drift.typed}`}
                className="flex h-11 items-center justify-between rounded-2xl border border-[var(--border)] bg-[var(--panel)] px-4 text-sm font-medium"
              >
                <span className="flex items-center gap-2 font-mono">
                  <span className="text-[var(--text-muted)]">{drift.expected === " " ? "␣" : drift.expected}</span>
                  <span className="text-[var(--accent)]">→</span>
                  <span>{drift.typed === " " ? "␣" : drift.typed}</span>
                </span>
                <span className="rounded-full bg-[var(--danger)]/15 px-2.5 py-0.5 text-xs font-bold tabular-nums text-[var(--danger)]">
                  {drift.count}×
                </span>
              </div>
            ))
          ) : (
            <div className="flex h-24 items-center justify-center rounded-2xl border border-dashed border-[var(--border)] text-xs text-[var(--text-muted)]">
              {selectedKey ? "No recorded substitutions for this key." : "Select a key to view substitutions."}
            </div>
          )}
        </div>
      </div>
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
          <div className="flex h-28 items-center justify-center text-xs text-[var(--text-muted)]">
            Awaiting more non-space bigram samples…
          </div>
        )}
      </div>
    </div>
  );
}

function buildKeyPositions(layout: KeyboardLayoutDefinition) {
  const positions = new Map<string, { x: number; y: number }>();
  const offsets = [0, 8, 14, 24];
  layout.rows.forEach((row, rowIndex) => {
    [...row].forEach((key, keyIndex) => {
      positions.set(key, {
        x: 25 + (offsets[rowIndex] ?? 0) + keyIndex * 13,
        y: 30 + rowIndex * 28,
      });
    });
  });
  positions.set(" ", { x: 110, y: 142 });
  return positions;
}
