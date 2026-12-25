import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cn, formatDuration, MOD_KEY, MOD_SHIFT_KEY } from "../lib/utils";
import { achievementDefinitions } from "../lib/achievements";
import { useEffectiveEffects } from "../hooks/useEffectiveEffects";
import type { SessionSummaryResponse, VersusRaceResult, WpmSample } from "../types";
import { Button } from "./ui/button";
import { isTopModalElement, Modal } from "./ui/modal";
import { InfoTooltip } from "./ui/InfoTooltip";
import { CheckIcon, CloseIcon, RotateCcwIcon, ShareIcon, TrophyIcon } from "./ui/icons";
import { ShareCardModal } from "./ShareCardModal";
import { sessionPayload, type ShareCardPayload } from "../lib/share/payloads";
import { motion, animate } from "framer-motion";
import confetti from "canvas-confetti";

const METRIC_DESCRIPTIONS: Record<string, string> = {
  Speed: "Words Per Minute (WPM). A measure of your typing throughput.",
  Accuracy: "Characters typed correctly / total first-attempt characters.",
  Words: "Total words completed in this session.",
  Rhythm: "Consistency of your inter-character timing. Higher is better.",
  Focus: "Ability to maintain speed without sudden pauses or long hesitations.",
  Consistency: "Coefficient of Variation for rhythm. Lower values mean more stable typing.",
  Time: "Active duration spent typing during this session.",
};

interface SessionSummaryModalProps {
  summary: SessionSummaryResponse | null;
  versusResult?: VersusRaceResult | null;
  onClose: () => void;
  onRestart?: () => void;
}

function CountUp({
  value,
  decimals = 0,
  suffix = "",
  instant = false,
}: {
  value: number;
  decimals?: number;
  suffix?: string;
  instant?: boolean;
}) {
  const [displayValue, setDisplayValue] = useState(() => (instant ? value : 0));

  useEffect(() => {
    if (instant) {
      setDisplayValue(value);
      return;
    }
    const controls = animate(0, value, {
      duration: 1.1,
      ease: [0.16, 1, 0.3, 1],
      onUpdate(next) {
        setDisplayValue(next);
      },
    });
    return () => controls.stop();
  }, [instant, value]);

  return (
    <span>
      {displayValue.toFixed(decimals)}
      {suffix}
    </span>
  );
}

export function SessionSummaryModal({
  summary,
  versusResult,
  onClose,
  onRestart,
}: SessionSummaryModalProps) {
  const [activeMetric, setActiveMetric] = useState<"wpm" | "accuracy">("wpm");
  const [sharePayload, setSharePayload] = useState<ShareCardPayload | null>(null);
  const panelContainerRef = useRef<HTMLDivElement>(null);
  const effectiveEffects = useEffectiveEffects();
  const isTypeTest = summary?.sessionPoint.source === "type-test";

  const leveledUp = Boolean(summary && summary.levelAfter > summary.levelBefore);
  const hasNewAchievements = Boolean(summary && summary.newlyEarnedAchievements.length > 0);
  const shouldCelebrate =
    Boolean(summary) &&
    effectiveEffects !== "off" &&
    (leveledUp || hasNewAchievements || Boolean(versusResult?.won) || (summary?.sessionPoint.accuracy ?? 0) >= 99.5);

  useEffect(() => {
    if (!summary || !shouldCelebrate) {
      return;
    }

    const styles = getComputedStyle(document.documentElement);
    const colors = [
      styles.getPropertyValue("--accent").trim() || "#8aadf4",
      styles.getPropertyValue("--success").trim() || "#a6da95",
      styles.getPropertyValue("--text").trim() || "#f4f4f5",
    ];

    const duration = effectiveEffects === "subtle" ? 900 : 1600;
    const animationEnd = Date.now() + duration;
    const defaults = { startVelocity: 24, spread: 360, ticks: 55, zIndex: 130, colors };
    const randomInRange = (min: number, max: number) => Math.random() * (max - min) + min;

    const interval = window.setInterval(() => {
      const timeLeft = animationEnd - Date.now();
      if (timeLeft <= 0) {
        clearInterval(interval);
        return;
      }
      const particleCount = Math.max(4, Math.round(12 * (timeLeft / duration)));
      confetti({
        ...defaults,
        particleCount,
        origin: { x: randomInRange(0.15, 0.35), y: Math.random() * 0.3 + 0.1 },
      });
      confetti({
        ...defaults,
        particleCount,
        origin: { x: randomInRange(0.65, 0.85), y: Math.random() * 0.3 + 0.1 },
      });
    }, 380);

    return () => clearInterval(interval);
  }, [effectiveEffects, shouldCelebrate, summary?.sessionId]);

  useEffect(() => {
    if (!summary) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const modalPanelEl =
        (panelContainerRef.current?.closest('[aria-modal="true"]') as HTMLElement | null) ??
        panelContainerRef.current;
      if (!modalPanelEl || !isTopModalElement(modalPanelEl)) {
        return;
      }
      const activeModalEl =
        document.activeElement instanceof HTMLElement
          ? document.activeElement.closest('[aria-modal="true"]')
          : null;
      if (activeModalEl && activeModalEl !== modalPanelEl) {
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        setSharePayload(sessionPayload(summary, versusResult));
        return;
      }
      if (event.key === "Enter" && !mod && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        onClose();
        return;
      }
      if (onRestart && mod && event.key.toLowerCase() === "r") {
        event.preventDefault();
        onClose();
        onRestart();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, onRestart, summary, versusResult]);

  const graphPoints = useMemo(() => {
    if (!summary?.deepAnalytics) return [];
    const points = activeMetric === "wpm" ? summary.deepAnalytics.macroWpm : summary.deepAnalytics.macroAccuracy;
    return points || [];
  }, [summary, activeMetric]);

  const earnedAchievementLabels = useMemo(() => {
    if (!summary?.newlyEarnedAchievements?.length) return [];
    const defMap = new Map(achievementDefinitions.map((d) => [d.key, d.name]));
    return summary.newlyEarnedAchievements.map((award) => defMap.get(award.key) ?? award.key);
  }, [summary]);

  if (!summary) return null;

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      ariaLabelledBy="session-summary-title"
      zIndexClassName="z-[95]"
      panelClassName={cn(
        "max-h-[90vh] w-full overflow-y-auto p-6 md:p-9 no-scrollbar",
        isTypeTest ? "max-w-3xl" : "max-w-5xl",
      )}
    >
      <div ref={panelContainerRef}>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close session summary"
        className="absolute right-6 top-6 rounded-full p-2 text-[var(--text-muted)] transition hover:bg-[var(--panel-soft)] hover:text-[var(--text)]"
      >
        <CloseIcon size={18} />
      </button>

      {/* Header */}
      <div className="mb-7 text-center">
        <p className="text-xs font-bold uppercase tracking-[0.24em] text-[var(--accent)]">
          {isTypeTest ? "Practice Complete" : "Session Complete"}
        </p>
        <h2 id="session-summary-title" className="mt-2 text-3xl font-bold tracking-tight text-[var(--text)]">
          {leveledUp ? `Level ${summary.levelAfter} Reached!` : "Performance Report"}
        </h2>
        {!isTypeTest && summary.sessionPoint?.title && (
          <p className="mx-auto mt-1.5 max-w-xl truncate text-sm font-medium text-[var(--text-muted)]">
            {summary.sessionPoint.title}
          </p>
        )}
      </div>

      {/* Versus Race Outcome Banner */}
      {versusResult && (
        <div
          className={cn(
            "mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-3.5",
            versusResult.won
              ? "border-[var(--success)]/40 bg-[color-mix(in_srgb,var(--success)_12%,transparent)]"
              : versusResult.tied
                ? "border-[var(--border)] bg-[var(--panel-soft)]"
                : "border-[var(--danger)]/40 bg-[color-mix(in_srgb,var(--danger)_10%,transparent)]",
          )}
        >
          <div className="flex items-center gap-2.5">
            <TrophyIcon
              size={18}
              className={versusResult.won ? "text-[var(--success)]" : "text-[var(--text-muted)]"}
            />
            <span className="text-sm font-bold text-[var(--text)]">
              {versusResult.won ? "Victory against Pace Bot!" : versusResult.tied ? "Dead Heat!" : "Outpaced by Bot"}
            </span>
          </div>
          <span className="text-xs font-semibold tabular-nums text-[var(--text-muted)]">
            Bot target: {versusResult.botWpm} WPM ·{" "}
            {versusResult.wordDelta >= 0
              ? `+${versusResult.wordDelta} words ahead`
              : `${Math.abs(versusResult.wordDelta)} words behind`}
          </span>
        </div>
      )}

      {/* Newly Unlocked Rewards & Achievements */}
      {(summary.unlockedRewards.length > 0 || earnedAchievementLabels.length > 0) && (
        <div className="mb-6 flex flex-wrap gap-2.5 rounded-2xl border border-[var(--accent)]/35 bg-[var(--accent-soft)] p-4">
          {summary.unlockedRewards.map((reward) => (
            <span
              key={reward}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[var(--accent-fg)]"
            >
              <CheckIcon size={13} />
              {reward}
            </span>
          ))}
          {earnedAchievementLabels.map((name) => (
            <span
              key={name}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)] bg-[var(--panel-popout)] px-3 py-1 text-xs font-semibold text-[var(--text)]"
            >
              <TrophyIcon size={13} className="text-[var(--accent)]" />
              Achievement: {name}
            </span>
          ))}
        </div>
      )}

      {/* Hero Metrics */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <HeroMetric
          label="Average Speed"
          value={
            <CountUp
              value={summary.sessionPoint?.wpm || 0}
              decimals={1}
              suffix=" WPM"
              instant={effectiveEffects === "off"}
            />
          }
          description={METRIC_DESCRIPTIONS.Speed}
        />
        <HeroMetric
          label="Accuracy"
          value={
            <CountUp
              value={summary.sessionPoint?.accuracy || 0}
              decimals={1}
              suffix="%"
              instant={effectiveEffects === "off"}
            />
          }
          description={METRIC_DESCRIPTIONS.Accuracy}
          highlight={(summary.sessionPoint?.accuracy || 0) >= 98}
        />
        {isTypeTest ? (
          <HeroMetric
            label="Words Typed"
            value={<CountUp value={summary.sessionPoint?.wordsTyped || 0} instant={effectiveEffects === "off"} />}
            description={METRIC_DESCRIPTIONS.Words}
          />
        ) : (
          <HeroMetric
            label="Experience Earned"
            value={<CountUp value={summary.xpGained || 0} suffix=" XP" instant={effectiveEffects === "off"} />}
            description="Total experience points earned in this session."
            highlight={leveledUp}
          />
        )}
      </div>

      {/* Secondary Metrics */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
        <SummaryMetric label="Words" value={(summary.sessionPoint?.wordsTyped || 0).toLocaleString()} />
        <SummaryMetric label="Time" value={formatDuration(summary.deepAnalytics?.activeTypingSeconds || summary.sessionPoint?.durationSeconds || 0)} />
        <SummaryMetric label="Rhythm" value={`${(summary.deepAnalytics?.rhythmScore || 0).toFixed(0)}%`} />
        <SummaryMetric label="Focus" value={`${(summary.deepAnalytics?.focusScore || 0).toFixed(0)}%`} />
        <SummaryMetric label="Consistency" value={(summary.deepAnalytics?.cadenceCv || 0).toFixed(2)} />
      </div>

      {/* Graph & Multipliers */}
      <div className={cn("mb-7 grid gap-5", isTypeTest ? "grid-cols-1" : "lg:grid-cols-[1fr_280px]")}>
        <div className="rounded-[26px] border border-[var(--border)] bg-[var(--panel)] p-5">
          <div className="flex items-center justify-between gap-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">
              Performance Over Time
            </p>
            <div className="flex gap-1 rounded-full bg-[var(--panel-soft)] p-1">
              {(["wpm", "accuracy"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setActiveMetric(m)}
                  className={cn(
                    "rounded-full px-3.5 py-1 text-xs font-semibold uppercase transition",
                    activeMetric === m
                      ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]",
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-4 h-[190px]">
            <SimpleGraph points={graphPoints} unit={activeMetric === "wpm" ? "WPM" : "%"} />
          </div>
        </div>

        {!isTypeTest && (
          <div className="space-y-4">
            <div className="rounded-[26px] border border-[var(--border)] bg-[var(--panel-soft)] p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                XP Multipliers
              </p>
              <div className="mt-4 space-y-2.5">
                {summary.accuracyMultiplier !== 1 ||
                summary.cadenceMultiplier !== 1 ||
                summary.enduranceMultiplier !== 1 ||
                summary.restedBonusXp > 0 ? (
                  <>
                    <MultiplierRow label="Accuracy" value={summary.accuracyMultiplier} />
                    <MultiplierRow label="Cadence" value={summary.cadenceMultiplier} />
                    <MultiplierRow label="Endurance" value={summary.enduranceMultiplier} />
                    {summary.restedBonusXp > 0 && (
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[var(--text-muted)]">Rested Bonus</span>
                        <span className="font-bold tabular-nums text-[var(--accent)]">
                          +{summary.restedBonusXp.toLocaleString()} XP
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-[var(--text-muted)]">Base 1.00× rate applied</p>
                )}
              </div>
            </div>

            {summary.deepAnalytics?.transitions.slowest.length > 0 && (
              <div className="rounded-[26px] border border-[var(--border)] bg-[var(--panel-soft)] p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                  Slowest Transitions
                </p>
                <div className="mt-3 space-y-2">
                  {summary.deepAnalytics.transitions.slowest
                    .filter((t) => !t.combo.includes(" "))
                    .slice(0, 3)
                    .map((t) => (
                      <div
                        key={t.combo}
                        className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--panel)] px-3.5 py-2 text-xs"
                      >
                        <span className="font-mono font-bold text-[var(--text)]">{t.combo.replace(/ /g, "␣")}</span>
                        <span className="font-semibold tabular-nums text-[var(--text-muted)]">
                          {t.averageMs.toFixed(0)}ms
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="flex flex-col items-center justify-between gap-4 border-t border-[var(--border)] pt-5 sm:flex-row">
        <p className="text-xs text-[var(--text-muted)]">
          Press <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px]">Enter</kbd> or{" "}
          <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px]">Esc</kbd> to continue
          {onRestart && (
            <>
              {" · "}
              <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px]">{`${MOD_KEY}R`}</kbd>{" "}
              {isTypeTest ? "to practice again" : "to restart"}
            </>
          )}
          {" · "}
          <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px]">{`${MOD_SHIFT_KEY}S`}</kbd> to share
        </p>

        <div className="flex w-full items-center justify-end gap-3 sm:w-auto">
          <Button
            variant="ghost"
            onClick={() => setSharePayload(sessionPayload(summary, versusResult))}
            className="h-11 gap-2 px-4 font-semibold"
          >
            <ShareIcon size={15} />
            Share
          </Button>
          {onRestart && (
            <Button
              variant="secondary"
              onClick={() => {
                onClose();
                onRestart();
              }}
              className="h-11 gap-2 px-5 font-semibold"
            >
              <RotateCcwIcon size={15} />
              {isTypeTest ? "Practice Again" : "Restart Session"}
            </Button>
          )}
          <Button data-autofocus onClick={onClose} className="h-11 min-w-[140px] px-6 font-semibold">
            Continue
          </Button>
        </div>
      </div>
      </div>
      <ShareCardModal payload={sharePayload} onClose={() => setSharePayload(null)} />
    </Modal>
  );
}

function HeroMetric({
  label,
  value,
  description,
  highlight = false,
}: {
  label: string;
  value: React.ReactNode;
  description: string;
  highlight?: boolean;
}) {
  return (
    <InfoTooltip content={description} trigger="hover" maxWidth="240px" className="w-full">
      <div
        className={cn(
          "relative w-full cursor-help overflow-hidden rounded-[24px] border p-5 transition-all",
          highlight
            ? "border-[var(--accent)] bg-[var(--accent-soft)]"
            : "border-[var(--border)] bg-[var(--panel-soft)] hover:border-[var(--accent)]",
        )}
      >
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]">{label}</p>
        <div className="mt-2.5 text-3xl font-bold tracking-tight tabular-nums text-[var(--text)]">{value}</div>
      </div>
    </InfoTooltip>
  );
}

function SummaryMetric({ label, value }: { label: string; value: string }) {
  const description = METRIC_DESCRIPTIONS[label] || "Session metric.";

  return (
    <InfoTooltip content={description} trigger="hover" maxWidth="240px" className="w-full">
      <div className="w-full cursor-help rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-3.5 transition hover:border-[var(--accent)]">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]">{label}</p>
        <p className="mt-1.5 text-lg font-bold tabular-nums text-[var(--text)]">{value}</p>
      </div>
    </InfoTooltip>
  );
}

function MultiplierRow({ label, value }: { label: string; value: number }) {
  if (value === 1) return null;
  return (
    <div className="flex items-center justify-between text-xs">
      <span className="font-medium text-[var(--text-muted)]">{label}</span>
      <span className="font-bold tabular-nums text-[var(--text)]">×{value.toFixed(2)}</span>
    </div>
  );
}

function SimpleGraph({ points, unit }: { points: WpmSample[]; unit: string }) {
  const uid = useId().replace(/:/g, "");
  const gradId = `summary-grad-${uid}`;
  const glowId = `summary-glow-${uid}`;

  if (points.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-xs font-medium text-[var(--text-muted)]">
        Not enough duration samples for a timeline curve.
      </div>
    );
  }

  const width = 800;
  const height = 220;
  const padding = { top: 18, right: 20, bottom: 26, left: 48 };

  const minAt = points[0].at;
  const maxAt = points[points.length - 1].at;
  const values = points.map((p) => p.value);
  const minVal = 0;
  const maxVal = values.length > 0 ? Math.max(...values, unit === "%" ? 100 : 60) : unit === "%" ? 100 : 60;

  const chartPoints = points.map((p) => ({
    x: padding.left + ((p.at - minAt) / Math.max(1, maxAt - minAt)) * (width - padding.left - padding.right),
    y:
      height -
      padding.bottom -
      ((p.value - minVal) / Math.max(1, maxVal - minVal)) * (height - padding.top - padding.bottom),
  }));

  const path =
    chartPoints.length > 1
      ? `M ${chartPoints[0].x} ${chartPoints[0].y} ` + chartPoints.slice(1).map((p) => `L ${p.x} ${p.y}`).join(" ")
      : "";

  return (
    <motion.svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-full w-full overflow-visible"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.32" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
        <filter id={glowId} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3" result="blur" />
          <feComposite in="SourceGraphic" in2="blur" operator="over" />
        </filter>
      </defs>

      {[0, 0.5, 1].map((ratio) => {
        const y = height - padding.bottom - ratio * (height - padding.top - padding.bottom);
        const val = Math.round(minVal + ratio * (maxVal - minVal));
        return (
          <g key={ratio}>
            <line
              x1={padding.left}
              x2={width - padding.right}
              y1={y}
              y2={y}
              stroke="var(--border)"
              strokeWidth="1"
              strokeDasharray="6 6"
              opacity="0.35"
            />
            <text
              x={padding.left - 12}
              y={y}
              textAnchor="end"
              alignmentBaseline="middle"
              className="fill-[var(--text-muted)] text-[11px] font-semibold tabular-nums"
            >
              {val}
            </text>
          </g>
        );
      })}

      {path ? (
        <>
          <path
            d={`${path} L ${chartPoints[chartPoints.length - 1].x} ${height - padding.bottom} L ${chartPoints[0].x} ${height - padding.bottom} Z`}
            fill={`url(#${gradId})`}
          />
          <motion.path
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ duration: 0.9, ease: "easeOut" }}
            d={path}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
            filter={`url(#${glowId})`}
          />
        </>
      ) : chartPoints.length === 1 ? (
        <circle cx={chartPoints[0].x} cy={chartPoints[0].y} r="5" fill="var(--accent)" />
      ) : null}
    </motion.svg>
  );
}
