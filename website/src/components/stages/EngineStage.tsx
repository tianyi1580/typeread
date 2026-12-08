import { useEffect, useRef, useState } from "react";
import { motion, useInView, useReducedMotion } from "framer-motion";

interface StageProps {
  mediaSrc?: string;
}

const DEMO_LINE =
  "Never freeze on a typo — loose anchors let you recover smoothly and keep reading every sentence in flow.";
const TYPO_IDX_A = 19; // 'p'
const TYPO_IDX_B = 20; // 'o'

const NORMALIZATIONS = [
  { from: "“ ”", to: '" "', label: "Curly quotes" },
  { from: "—", to: "-", label: "Em-dashes" },
  { from: "Tab", to: "Skip word", label: "Optional skip" },
];

export function EngineStage({ mediaSrc }: StageProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const inView = useInView(ref, { amount: 0.4 });
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [cursor, setCursor] = useState(prefersReducedMotion ? DEMO_LINE.length : 12);

  useEffect(() => {
    if (prefersReducedMotion || !inView) return;

    const timer = window.setInterval(() => {
      setCursor((prev) => (prev >= DEMO_LINE.length ? 8 : prev + 1));
    }, 105);

    return () => window.clearInterval(timer);
  }, [inView, prefersReducedMotion]);

  if (mediaSrc) {
    return (
      <div className="mt-6 overflow-hidden rounded-2xl border border-white/[0.08] bg-black/40">
        <video src={mediaSrc} autoPlay loop muted playsInline className="w-full object-cover" />
      </div>
    );
  }

  const spaceRealignActive = cursor >= 22 && cursor <= 28;

  return (
    <div ref={ref} className="mt-6 space-y-3">
      {/* Live Loose-Anchor Flow Bar */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0b0b0e]/90 p-5 shadow-inner">
        <div className="mb-3 flex items-center justify-between font-mono text-[10px] uppercase tracking-widest text-zinc-500">
          <span>Loose-Anchor Stream</span>
          <span
            className="rounded-full border px-2 py-0.5 transition-colors duration-300"
            style={{
              borderColor: spaceRealignActive
                ? "rgba(138, 173, 244, 0.45)"
                : "rgba(255, 255, 255, 0.08)",
              color: spaceRealignActive ? "#8aadf4" : "#71717a",
              backgroundColor: spaceRealignActive ? "rgba(138, 173, 244, 0.12)" : "transparent",
            }}
          >
            {spaceRealignActive ? "Space → Realigned" : "Non-blocking"}
          </span>
        </div>

        <p className="min-h-[54px] font-mono text-sm leading-[1.85] tracking-[-0.01em] sm:text-[15px]">
          {DEMO_LINE.split("").map((ch, idx) => {
            const isTyped = idx < cursor;
            const isCaret = idx === cursor;
            const isTypo = isTyped && (idx === TYPO_IDX_A || idx === TYPO_IDX_B);

            return (
              <span key={idx} className="relative">
                {isCaret && (
                  <span
                    aria-hidden="true"
                    className="caret-pulse absolute -left-[1px] top-[0.12em] inline-block h-[1.1em] w-[2px] rounded-full bg-[#8aadf4]"
                  />
                )}
                <span
                  className={
                    isTypo
                      ? "rounded bg-rose-400/20 text-rose-300 underline decoration-rose-400 underline-offset-4"
                      : isTyped
                        ? "text-zinc-100"
                        : "text-zinc-600"
                  }
                >
                  {ch}
                </span>
              </span>
            );
          })}
        </p>
      </div>

      {/* Auto-Normalization Pills */}
      <div className="grid grid-cols-3 gap-2">
        {NORMALIZATIONS.map((item, idx) => (
          <motion.div
            key={item.label}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
            animate={inView || prefersReducedMotion ? { opacity: 1, y: 0 } : { opacity: 0.35, y: 8 }}
            transition={{ duration: 0.45, delay: idx * 0.09, ease: [0.22, 1, 0.36, 1] }}
            className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5"
          >
            <div className="flex items-center gap-1.5 font-mono text-xs text-zinc-200">
              <span className="text-zinc-500">{item.from}</span>
              <span className="text-[#8aadf4]">→</span>
              <span>{item.to}</span>
            </div>
            <div className="mt-1 text-[11px] text-zinc-500">{item.label}</div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
