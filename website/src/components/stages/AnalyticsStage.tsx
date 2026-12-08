import { useRef } from "react";
import { motion, useInView, useReducedMotion } from "framer-motion";

interface StageProps {
  mediaSrc?: string;
}

const KEY_ROWS = [
  [
    { k: "Q", acc: 86 },
    { k: "W", acc: 96 },
    { k: "E", acc: 99 },
    { k: "R", acc: 98 },
    { k: "T", acc: 99 },
    { k: "Y", acc: 93 },
    { k: "U", acc: 97 },
    { k: "I", acc: 98 },
    { k: "O", acc: 97 },
    { k: "P", acc: 89 },
  ],
  [
    { k: "A", acc: 99 },
    { k: "S", acc: 98 },
    { k: "D", acc: 97 },
    { k: "F", acc: 99 },
    { k: "G", acc: 95 },
    { k: "H", acc: 98 },
    { k: "J", acc: 97 },
    { k: "K", acc: 96 },
    { k: "L", acc: 98 },
    { k: ";", acc: 91 },
  ],
];

const BIGRAMS = [
  { pair: "th", ms: 44, pct: 32, tone: "#86efac", label: "Fastest" },
  { pair: "qu", ms: 138, pct: 92, tone: "#fca5a5", label: "Drill target" },
];

function keyTone(acc: number) {
  if (acc >= 97) {
    return "border-emerald-400/30 bg-emerald-400/15 text-emerald-200";
  }
  if (acc >= 93) {
    return "border-amber-400/30 bg-amber-400/15 text-amber-200";
  }
  return "border-rose-400/40 bg-rose-400/20 text-rose-200";
}

export function AnalyticsStage({ mediaSrc }: StageProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const inView = useInView(ref, { amount: 0.4 });
  const prefersReducedMotion = useReducedMotion() ?? false;

  if (mediaSrc) {
    return (
      <div className="mt-6 overflow-hidden rounded-2xl border border-white/[0.08] bg-black/40">
        <video src={mediaSrc} autoPlay loop muted playsInline className="w-full object-cover" />
      </div>
    );
  }

  return (
    <div ref={ref} className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-12">
      {/* QWERTY Accuracy Heatmap */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0b0b0e]/90 p-4 sm:col-span-7">
        <div className="mb-3 flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
          <span className="whitespace-nowrap">Key Heatmap</span>
          <span className="whitespace-nowrap text-right text-emerald-300">
            QWERTY · Colemak · Dvorak
          </span>
        </div>

        <div className="space-y-1.5">
          {KEY_ROWS.map((row, rowIdx) => (
            <div key={rowIdx} className={`grid grid-cols-10 gap-1 ${rowIdx === 1 ? "pl-2.5" : ""}`}>
              {row.map((cell, colIdx) => (
                <motion.div
                  key={cell.k}
                  initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.85 }}
                  animate={
                    inView || prefersReducedMotion
                      ? { opacity: 1, scale: 1 }
                      : { opacity: 0.25, scale: 0.9 }
                  }
                  transition={{
                    duration: 0.35,
                    delay: (rowIdx * 10 + colIdx) * 0.025,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  title={`${cell.k}: ${cell.acc}% accuracy`}
                  className={`flex h-9 flex-col items-center justify-center rounded-lg border font-mono text-[10px] ${keyTone(cell.acc)}`}
                >
                  <span className="font-semibold leading-none">{cell.k}</span>
                  <span className="mt-0.5 text-[8px] opacity-75">{cell.acc}</span>
                </motion.div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* Bigram Transitions + Rolling WPM Sparkline */}
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#0b0b0e]/90 p-4 sm:col-span-5">
        <div>
          <div className="mb-2 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            <span>Rolling WPM</span>
            <span className="text-[#8aadf4]">+12.1 (30d)</span>
          </div>
          <svg viewBox="0 0 180 44" className="h-11 w-full overflow-visible" aria-hidden="true">
            <defs>
              <linearGradient id="wpmGlow" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#8aadf4" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#86efac" stopOpacity="0.95" />
              </linearGradient>
            </defs>
            <motion.path
              d="M 4 36 C 26 34, 38 28, 60 27 C 84 26, 98 18, 124 15 C 148 12, 160 7, 176 5"
              fill="none"
              stroke="url(#wpmGlow)"
              strokeWidth="2.4"
              strokeLinecap="round"
              initial={prefersReducedMotion ? false : { pathLength: 0, opacity: 0.2 }}
              animate={
                inView || prefersReducedMotion
                  ? { pathLength: 1, opacity: 1 }
                  : { pathLength: 0, opacity: 0.2 }
              }
              transition={{ duration: 1.15, ease: [0.22, 1, 0.36, 1] }}
            />
          </svg>
        </div>

        <div className="space-y-2 border-t border-white/[0.07] pt-3">
          {BIGRAMS.map((bg, idx) => (
            <div key={bg.pair} className="space-y-1">
              <div className="flex items-center justify-between font-mono text-[10px]">
                <span className="text-zinc-300">
                  {bg.pair} <span className="text-zinc-500">· {bg.label}</span>
                </span>
                <span style={{ color: bg.tone }}>{bg.ms}ms</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                <motion.div
                  initial={prefersReducedMotion ? false : { width: 0 }}
                  animate={{ width: inView || prefersReducedMotion ? `${bg.pct}%` : "0%" }}
                  transition={{ duration: 0.8, delay: 0.25 + idx * 0.14, ease: [0.22, 1, 0.36, 1] }}
                  className="h-full rounded-full"
                  style={{ backgroundColor: bg.tone }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
