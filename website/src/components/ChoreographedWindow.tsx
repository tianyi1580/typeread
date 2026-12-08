import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { HERO_THEMES, type ShowcaseTheme } from "../config/themes";

interface BeatConfig {
  theme: ShowcaseTheme;
  modeLabel: string;
  chapterLabel: string;
  wpm: number;
  acc: string;
  versusGhostOffset?: number;
  highlightNote: string;
}

const BEATS: BeatConfig[] = [
  {
    theme: HERO_THEMES[0], // Frosted Glass
    modeLabel: "TYPE · LOOSE ANCHOR",
    chapterLabel: "Chapter I · Deliberate Practice",
    wpm: 72,
    acc: "98.1%",
    highlightNote: "Frosted Glass — native translucency",
  },
  {
    theme: HERO_THEMES[1], // Sepia
    modeLabel: "TYPE · 2-PAGE SPREAD",
    chapterLabel: "Chapter IV · Meditations",
    wpm: 68,
    acc: "97.6%",
    highlightNote: "Sepia — warm literary paper",
  },
  {
    theme: HERO_THEMES[2], // Rainy Window
    modeLabel: "FOCUS · AMBIENT RAIN",
    chapterLabel: "Chapter VII · Late Night Reading",
    wpm: 74,
    acc: "98.4%",
    highlightNote: "Rainy Window — living raindrop canvas",
  },
  {
    theme: HERO_THEMES[3], // Winter Night
    modeLabel: "FOCUS · EVERFROST",
    chapterLabel: "Chapter IX · Quiet Cadence",
    wpm: 71,
    acc: "97.9%",
    highlightNote: "Winter Night — drifting snowfall",
  },
  {
    theme: HERO_THEMES[4], // Catppuccin + Versus Ghost Caret
    modeLabel: "VERSUS · 75 WPM BOT",
    chapterLabel: "Chapter XII · Pace Challenge",
    wpm: 76,
    acc: "98.2%",
    versusGhostOffset: 8,
    highlightNote: "Catppuccin — race a pace-bot ghost caret",
  },
];

const SHOWCASE_PASSAGE =
  "TypeRead turns passive reading into measurable, repeatable practice. Import your own book, choose a chapter, and flow through every sentence—without friction breaking your rhythm.";

// Deliberate subtle typo indices in "repeatable" (indices 47-56) to demonstrate non-blocking loose anchor
const TYPO_START = 50;
const TYPO_END = 52;

interface AmbientCanvasProps {
  mode?: "rain" | "snow" | "nebula" | "satin";
  reducedMotion: boolean;
}

function AmbientCanvas({ mode, reducedMotion }: AmbientCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!mode || reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener("resize", resize);

    const count = mode === "rain" ? 56 : 48;
    const particles = Array.from({ length: count }, () => ({
      x: Math.random() * 920,
      y: Math.random() * 440,
      speed: mode === "rain" ? 4.2 + Math.random() * 4.2 : 0.45 + Math.random() * 0.85,
      size: mode === "rain" ? 11 + Math.random() * 14 : 1 + Math.random() * 2,
      alpha: 0.16 + Math.random() * 0.48,
      drift: (Math.random() - 0.5) * 0.45,
    }));

    const render = () => {
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      ctx.clearRect(0, 0, w, h);

      for (const p of particles) {
        if (mode === "rain") {
          ctx.strokeStyle = `rgba(186, 224, 230, ${p.alpha * 0.5})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - 2.4, p.y + p.size);
          ctx.stroke();
          p.x -= 0.7;
          p.y += p.speed;
          if (p.y > h + 12) {
            p.y = -20;
            p.x = Math.random() * (w + 70);
          }
        } else {
          ctx.fillStyle = `rgba(224, 242, 254, ${p.alpha * 0.75})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
          p.x += p.drift;
          p.y += p.speed;
          if (p.y > h + 8) {
            p.y = -6;
            p.x = Math.random() * w;
          }
        }
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [mode, reducedMotion]);

  if (!mode || reducedMotion) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full opacity-90"
    />
  );
}

interface ChoreographedWindowProps {
  onBeatChange?: (accentHex: string) => void;
}

export function ChoreographedWindow({ onBeatChange }: ChoreographedWindowProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [beatIndex, setBeatIndex] = useState(0);
  const [typedLength, setTypedLength] = useState(64);
  const [pausedUntil, setPausedUntil] = useState(0);

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ["start end", "center center"],
  });

  const rotateX = useTransform(scrollYProgress, [0, 1], prefersReducedMotion ? [0, 0] : [5, 0]);
  const scale = useTransform(scrollYProgress, [0, 1], prefersReducedMotion ? [1, 1] : [0.975, 1]);

  const beat = BEATS[beatIndex];
  const { theme } = beat;

  useEffect(() => {
    onBeatChange?.(theme.accent);
  }, [theme.accent, onBeatChange]);

  // Smooth auto-typing choreographer
  useEffect(() => {
    if (prefersReducedMotion) return;
    let tick = 0;

    const timer = window.setInterval(() => {
      tick += 1;
      setTypedLength((prev) => {
        if (prev >= SHOWCASE_PASSAGE.length) {
          return 22;
        }
        return prev + 1;
      });

      if (tick % 44 === 0 && Date.now() > pausedUntil) {
        setBeatIndex((prev) => (prev + 1) % BEATS.length);
      }
    }, 92);

    return () => window.clearInterval(timer);
  }, [prefersReducedMotion, pausedUntil]);

  const handleSelectBeat = (idx: number) => {
    setBeatIndex(idx);
    // Pause auto-cycling briefly so the user can admire the theme they clicked
    setPausedUntil(Date.now() + 7500);
  };

  const ghostIndex = beat.versusGhostOffset
    ? Math.min(SHOWCASE_PASSAGE.length - 1, typedLength + beat.versusGhostOffset)
    : -1;

  const progressPct = Math.round((typedLength / SHOWCASE_PASSAGE.length) * 100);
  const liveWpm = beat.wpm + ((typedLength % 5) - 2);

  return (
    <div ref={containerRef} className="relative mx-auto mt-12 max-w-4xl [perspective:1400px]">
      {/* Soft ambient aura beneath window */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-x-6 -bottom-8 -top-6 rounded-[36px] opacity-35 blur-3xl transition-colors duration-700"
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
        transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
      >
        {/* Optional living weather canvas (Rainy Window / Winter Night) */}
        <AmbientCanvas mode={theme.animated} reducedMotion={prefersReducedMotion} />

        {/* Native Titlebar mirroring src/components/Titlebar.tsx */}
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
            className="text-[10px] font-semibold uppercase tracking-[0.24em] opacity-65"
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

        {/* Main Frosted Reader Stage */}
        <div className="relative z-10 px-6 py-7 sm:px-10 sm:py-9">
          {/* Chapter & Mode Header */}
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2" style={{ color: theme.textMuted }}>
              <span className="font-medium" style={{ color: theme.text }}>
                {beat.chapterLabel}
              </span>
              <span className="opacity-40">·</span>
              <span className="hidden sm:inline">Local EPUB</span>
            </div>

            <div className="flex items-center gap-2">
              <span
                className="rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-medium tracking-wider"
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
          </div>

          {/* Typing Prose Surface */}
          <div
            className="rounded-2xl border p-5 sm:p-7 backdrop-blur-xl transition-colors duration-700"
            style={{
              backgroundColor: theme.panel,
              borderColor: theme.border,
            }}
          >
            <p className="min-h-[110px] font-mono text-[15px] leading-[1.9] tracking-[-0.012em] sm:min-h-[104px] sm:text-[17px]">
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

            {/* Subtle Chapter Progress Hairline */}
            <div className="mt-6 flex items-center justify-between gap-4">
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
                {progressPct}% · Auto-saved
              </span>
            </div>
          </div>

          {/* Bottom Choreography Beat Selector */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[11px]" style={{ color: theme.textMuted }}>
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: theme.accent }}
              />
              <span>{beat.highlightNote}</span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Preview themes">
              {BEATS.map((b, idx) => {
                const active = idx === beatIndex;
                return (
                  <button
                    key={b.theme.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleSelectBeat(idx)}
                    className="rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all"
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
        </div>
      </motion.div>
    </div>
  );
}
