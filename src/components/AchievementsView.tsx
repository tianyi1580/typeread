import { useMemo, useState } from "react";
import { achievementDefinitions, type AchievementDefinition } from "../lib/achievements";
import { achievementPayload, achievementProgressPayload, type ShareCardPayload } from "../lib/share/payloads";
import type { AchievementAward, AnalyticsSummary } from "../types";
import { Card } from "./ui/card";
import { InfoTooltip, InfoIcon } from "./ui/InfoTooltip";
import { CheckIcon, ShareIcon, TrophyIcon } from "./ui/icons";
import { cn } from "../lib/utils";

type CategoryFilter = "all" | AchievementDefinition["category"];

interface AchievementsViewProps {
  earnedAwards: AchievementAward[];
  analytics?: AnalyticsSummary | null;
  /** Opens the share card for an achievement or overall progress. */
  onShare?: (payload: ShareCardPayload) => void;
}

export function AchievementsView({ earnedAwards, analytics, onShare }: AchievementsViewProps) {
  const [category, setCategory] = useState<CategoryFilter>("all");
  const earnedMap = useMemo(() => new Map(earnedAwards.map((award) => [award.key, award.earnedAt])), [earnedAwards]);

  const statsSnapshot = useMemo(() => {
    const sessions = (analytics?.sessionPoints ?? []).filter(
      (s) => (s.source as string) !== "reader" && (s.source as string) !== "read" && s.wordsTyped >= 5,
    );
    let bestWpm = analytics?.bestWpm ?? 0;
    let longestSeconds = analytics?.longestSessionSeconds ?? 0;
    let bestAccuracy = analytics?.bestAccuracy ?? 0;
    for (const s of sessions) {
      if (s.wpm > bestWpm) bestWpm = s.wpm;
      if (s.durationSeconds > longestSeconds) longestSeconds = s.durationSeconds;
      if (s.accuracy > bestAccuracy) bestAccuracy = s.accuracy;
    }
    return {
      totalWords: analytics?.totalWordsTyped ?? 0,
      bestWpm,
      longestMinutes: longestSeconds / 60,
      bestAccuracy,
    };
  }, [analytics]);

  const getProgressForAchievement = (item: AchievementDefinition) => {
    if (earnedMap.has(item.key)) {
      return { ratio: 1, label: `Earned on ${new Date(earnedMap.get(item.key)!).toLocaleDateString()}` };
    }
    const [, rawTarget] = item.key.split("-");
    const target = Number(rawTarget);

    if (item.category === "speed" && target > 0) {
      const ratio = Math.min(0.99, Math.max(0, statsSnapshot.bestWpm / target));
      return {
        ratio,
        label: `Best: ${statsSnapshot.bestWpm.toFixed(0)} / ${target} WPM`,
      };
    }
    if (item.category === "endurance" && target > 0) {
      const ratio = Math.min(0.99, Math.max(0, statsSnapshot.longestMinutes / target));
      return {
        ratio,
        label: `Longest: ${statsSnapshot.longestMinutes.toFixed(1)} / ${target} min`,
      };
    }
    if (item.category === "volume" && target > 0) {
      const ratio = Math.min(0.99, Math.max(0, statsSnapshot.totalWords / target));
      return {
        ratio,
        label: `${statsSnapshot.totalWords.toLocaleString()} / ${target.toLocaleString()} words`,
      };
    }
    if (item.key === "accuracy-100") {
      const ratio = Math.min(0.99, Math.max(0, statsSnapshot.bestAccuracy / 100));
      return {
        ratio,
        label:
          statsSnapshot.bestAccuracy > 0
            ? `Closest: ${statsSnapshot.bestAccuracy.toFixed(1)}% / 100%`
            : "0 / 1 flawless session",
      };
    }
    return { ratio: 0, label: "Not earned yet" };
  };

  const filteredAchievements = useMemo(() => {
    return achievementDefinitions.filter((a) => category === "all" || a.category === category);
  }, [category]);

  const earnedCount = earnedAwards.length;
  const totalCount = achievementDefinitions.length;
  const completionPct = totalCount > 0 ? Math.round((earnedCount / totalCount) * 100) : 0;

  return (
    <div className="space-y-6 pb-12">
      <Card className="relative overflow-hidden bg-gradient-to-br from-[var(--accent-soft)] to-transparent p-7 sm:p-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="flex items-center gap-2.5">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--text-muted)]">Achievements</p>
              <InfoTooltip content="Unlock milestones for speed, endurance, volume, and flawless precision." trigger="click">
                <InfoIcon className="h-4 w-4" />
              </InfoTooltip>
            </div>
            <h1 className="mt-3 text-4xl font-bold tracking-tight">Milestones</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--text-muted)]">
              Track your typing milestones across books and practice sessions.
            </p>
          </div>

          <div className="min-w-[240px] rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] p-4">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5 text-[var(--text)]">
                <TrophyIcon size={14} className="text-[var(--accent)]" />
                {earnedCount} / {totalCount} Earned
              </span>
              <span className="tabular-nums text-[var(--accent)]">{completionPct}%</span>
            </div>
            <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-[var(--panel)]">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all duration-500"
                style={{ width: `${completionPct}%` }}
              />
            </div>
            {onShare && earnedCount > 0 && (
              <button
                type="button"
                onClick={() => onShare(achievementProgressPayload(earnedAwards))}
                className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-muted)] transition hover:text-[var(--accent)]"
              >
                <ShareIcon size={13} />
                Share progress
              </button>
            )}
          </div>
        </div>
      </Card>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["all", "All Milestones"],
            ["speed", "Speed"],
            ["volume", "Volume"],
            ["endurance", "Endurance"],
            ["precision", "Precision"],
          ] as Array<[CategoryFilter, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={category === key}
            onClick={() => setCategory(key)}
            className={cn(
              "rounded-full border px-4 py-1.5 text-xs font-semibold transition",
              category === key
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filteredAchievements.map((achievement) => {
          const earnedAt = earnedMap.get(achievement.key);
          const progress = getProgressForAchievement(achievement);

          return (
            <Card
              key={achievement.key}
              className={cn(
                "flex flex-col justify-between p-5 transition",
                earnedAt
                  ? "achievement-card-earned border-[var(--accent)]"
                  : "achievement-card-unearned border-[var(--border)]",
              )}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                      {achievement.category}
                    </p>
                    <h2 className="mt-1.5 text-xl font-semibold text-[var(--text)]">{achievement.name}</h2>
                  </div>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider",
                      earnedAt
                        ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                        : "bg-[var(--panel-soft)] text-[var(--text-muted)]",
                    )}
                  >
                    {earnedAt && <CheckIcon size={12} />}
                    {earnedAt ? "Earned" : `${Math.round(progress.ratio * 100)}%`}
                  </span>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">{achievement.description}</p>
              </div>

              <div className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-3">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className={earnedAt ? "text-[var(--text)]" : "text-[var(--text-muted)]"}>{progress.label}</span>
                  {earnedAt && onShare && (
                    <button
                      type="button"
                      aria-label={`Share ${achievement.name}`}
                      title="Share"
                      onClick={() =>
                        onShare(achievementPayload(achievement, earnedAt, earnedCount, totalCount))
                      }
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold text-[var(--text-muted)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                    >
                      <ShareIcon size={13} />
                      Share
                    </button>
                  )}
                </div>
                {!earnedAt && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--panel)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-all duration-500"
                      style={{ width: `${Math.round(progress.ratio * 100)}%` }}
                    />
                  </div>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
