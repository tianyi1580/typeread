import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { HERO_THEMES, type ShowcaseTheme } from "../config/themes";
import { ThemeBackdropCanvas } from "./ThemeBackdropCanvas";

interface BeatConfig {
  theme: ShowcaseTheme;
  modeLabel: string;
  chapterLabel: string;
  wpm: number;
  acc: string;
  versusGhostOffset?: number;
}

const BEATS: BeatConfig[] = [
  {
    theme: HERO_THEMES[0], // Frosted Glass
    modeLabel: "Type",
    chapterLabel: "Chapter I",
    wpm: 72,
    acc: "98%",
  },
  {
    theme: HERO_THEMES[1], // Sepia
    modeLabel: "2-Page Spread",
    chapterLabel: "Chapter IV",
    wpm: 68,
    acc: "97%",
  },
  {
    theme: HERO_THEMES[2], // Rainy Window
    modeLabel: "Rainy Window",
    chapterLabel: "Chapter VII",
    wpm: 74,
    acc: "98%",
  },
  {
    theme: HERO_THEMES[3], // Winter Night
    modeLabel: "Winter Night",
    chapterLabel: "Chapter IX",
    wpm: 71,
    acc: "98%",
  },
  {
    theme: HERO_THEMES[4], // Catppuccin + Versus Ghost Caret
    modeLabel: "Versus · 75 WPM",
    chapterLabel: "Chapter XII",
    wpm: 76,
    acc: "98%",
    versusGhostOffset: 8,
  },
];

const SHOWCASE_PASSAGE =
  "Open a book you actually want to read. Type through a chapter at your own pace, make a mistake without getting stuck, and pick up right where you left off tomorrow.";

// Subtle typo highlight in "mistake" to show non-blocking flow
const TYPO_START = 92;
const TYPO_END = 94;

interface ChoreographedWindowProps {
  onBeatChange?: (accentHex: string) => void;
}

export function ChoreographedWindow({ onBeatChange }: ChoreographedWindowProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [beatIndex, setBeatIndex] = useState(0);
  const [typedLength, setTypedLength] = useState(72);
  const [pausedUntil, setPausedUntil] = useState(0);

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ["start end", "center center"],
  });

  const rotateX = useTransform(scrollYProgress, [0, 1], prefersReducedMotion ? [0, 0] : [4, 0]);
  const scale = useTransform(scrollYProgress, [0, 1], prefersReducedMotion ? [1, 1] : [0.98, 1]);

  const beat = BEATS[beatIndex];
  const { theme } = beat;

  useEffect(() => {
    onBeatChange?.(theme.accent);
  }, [theme.accent, onBeatChange]);

  useEffect(() => {
    if (prefersReducedMotion) return;
    let tick = 0;

    const timer = window.setInterval(() => {
      tick += 1;
      setTypedLength((prev) => (prev >= SHOWCASE_PASSAGE.length ? 24 : prev + 1));

      if (tick % 44 === 0 && Date.now() > pausedUntil) {
        setBeatIndex((prev) => (prev + 1) % BEATS.length);
      }
    }, 94);

    return () => window.clearInterval(timer);
  }, [prefersReducedMotion, pausedUntil]);

  const handleSelectBeat = (idx: number) => {
    setBeatIndex(idx);
    setPausedUntil(Date.now() + 8000);
  };

  const ghostIndex = beat.versusGhostOffset
    ? Math.min(SHOWCASE_PASSAGE.length - 1, typedLength + beat.versusGhostOffset)
    : -1;

  const progressPct = Math.round((typedLength / SHOWCASE_PASSAGE.length) * 100);
  const liveWpm = beat.wpm + ((typedLength % 5) - 2);

  return (
    <div ref={containerRef} className="relative mx-auto mt-12 max-w-4xl [perspective:1400px]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-x-6 -bottom-8 -top-6 rounded-[36px] opacity-30 blur-3xl transition-colors duration-700"
        style={{
          background: `radial-gradient(60% 55% at 50% 45%, ${theme.accent}33 0%, transparent 72%)`,
        }}
      />

      <motion.div
        style={{ rotateX, scale }}
        className="relative overflow-hidden rounded-[22px] border shadow-[0_36px_100px_-20px_rgba(0,0,0,0.85)] transition-[background-color,border-color,color] duration-700"
        animate={{
          backgroundColor: theme.background,
          borderColor: theme.border,
          color: theme.text,
        }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      >
        <ThemeBackdropCanvas mode={theme.animated} />

        {/* Native Titlebar */}
        <div
          className="relative z-10 flex h-10 items-center justify-between border-b px-4 backdrop-blur-md transition-colors duration-700"
          style={{
            borderColor: theme.border,
            backgroundColor: theme.isLight
              ? "rgba(255, 250, 241, 0.65)"
              : "rgba(255, 255, 255, 0.025)",
          }}
        >
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#ed8796]/85" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#eed49f]/85" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#a6da95]/85" />
          </div>

          <span
            className="text-[10px] font-semibold uppercase tracking-[0.22em] opacity-65"
            style={{ color: theme.textMuted }}
          >
            TypeRead
          </span>

          <div
            className="flex items-center gap-2 font-mono text-[11px] tabular-nums"
            style={{ color: theme.textMuted }}
          >
            <span>{liveWpm} WPM</span>
            <span className="opacity-40">·</span>
            <span>{beat.acc}</span>
          </div>
        </div>

        {/* Reader Stage */}
        <div className="relative z-10 px-6 py-7 sm:px-10 sm:py-9">
          <div className="mb-4 flex items-center justify-between gap-2 text-xs">
            <span className="font-medium" style={{ color: theme.text }}>
              {beat.chapterLabel}
            </span>
            <span
              className="rounded-full border px-2.5 py-0.5 font-mono text-[10px]"
              style={{
                borderColor: theme.border,
                backgroundColor: theme.isLight
                  ? "rgba(111, 78, 55, 0.08)"
                  : "rgba(255, 255, 255, 0.05)",
                color: theme.accent,
              }}
            >
              {beat.modeLabel}
            </span>
          </div>

          <div
            className="rounded-2xl border p-5 backdrop-blur-xl transition-colors duration-700 sm:p-7"
            style={{
              backgroundColor: theme.panel,
              borderColor: theme.border,
            }}
          >
            <p className="min-h-[104px] font-mono text-[15px] leading-[1.9] tracking-[-0.012em] sm:text-[17px]">
              {SHOWCASE_PASSAGE.split("").map((char, idx) => {
                const isTyped = idx < typedLength;
                const isCaret = idx === typedLength;
                const isGhostCaret = idx === ghostIndex;
                const isTypo = isTyped && idx >= TYPO_START && idx < TYPO_END;

                return (
                  <span key={idx} className="relative">
                    {isCaret && (
                      <span
                        aria-hidden="true"
                        className="caret-pulse absolute -left-[1px] top-[0.12em] inline-block h-[1.15em] w-[2px] rounded-full"
                        style={{ backgroundColor: theme.accent }}
                      />
                    )}
                    {isGhostCaret && (
                      <span
                        aria-hidden="true"
                        className="absolute -left-[1px] top-[0.12em] inline-block h-[1.15em] w-[2px] rounded-full opacity-85"
                        style={{
                          backgroundColor: "#fabd2f",
                          boxShadow: "0 0 8px rgba(250, 189, 47, 0.75)",
                        }}
                      />
                    )}
                    <span
                      style={{
                        color: isTypo
                          ? theme.danger
                          : isTyped
                            ? theme.text
                            : theme.textMuted,
                        opacity: isTyped ? 1 : 0.44,
                        textDecoration: isTypo ? "underline" : "none",
                        textDecorationColor: isTypo ? theme.danger : undefined,
                        textUnderlineOffset: isTypo ? "4px" : undefined,
                      }}
                    >
                      {char}
                    </span>
                  </span>
                );
              })}
            </p>

            <div className="mt-6 flex items-center gap-4">
              <div
                className="h-1 flex-1 overflow-hidden rounded-full"
                style={{
                  backgroundColor: theme.isLight
                    ? "rgba(53, 37, 25, 0.1)"
                    : "rgba(255, 255, 255, 0.08)",
                }}
              >
                <div
                  className="h-full rounded-full transition-all duration-150"
                  style={{
                    width: `${progressPct}%`,
                    backgroundColor: theme.accent,
                  }}
                />
              </div>
              <span
                className="font-mono text-[10px] tabular-nums"
                style={{ color: theme.textMuted }}
              >
                {progressPct}%
              </span>
            </div>
          </div>

          <div
            className="mt-5 flex flex-wrap items-center justify-center gap-1.5"
            role="tablist"
            aria-label="Preview themes"
          >
            {BEATS.map((b, idx) => {
              const active = idx === beatIndex;
              return (
                <button
                  key={b.theme.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectBeat(idx)}
                  className="rounded-full border px-3 py-1 text-[11px] font-medium transition-all"
                  style={{
                    borderColor: active ? theme.accent : theme.border,
                    backgroundColor: active
                      ? theme.isLight
                        ? "rgba(158, 87, 34, 0.12)"
                        : "rgba(255, 255, 255, 0.10)"
                      : "transparent",
                    color: active ? theme.text : theme.textMuted,
                  }}
                >
                  {b.theme.name}
                </button>
              );
            })}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
