import { useEffect, useRef, useState } from "react";
import { motion, useInView, useReducedMotion } from "framer-motion";

interface StageProps {
  mediaSrc?: string;
}

type ModeKey = "type" | "read" | "versus";

const MODES: { key: ModeKey; label: string }[] = [
  { key: "type", label: "Type" },
  { key: "read", label: "Read" },
  { key: "versus", label: "Versus" },
];

export function ModesStage({ mediaSrc }: StageProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const inView = useInView(ref, { amount: 0.45 });
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [activeMode, setActiveMode] = useState<ModeKey>("versus");

  useEffect(() => {
    if (prefersReducedMotion || !inView) return;
    const order: ModeKey[] = ["versus", "type", "read"];
    let idx = 0;

    const timer = window.setInterval(() => {
      idx = (idx + 1) % order.length;
      setActiveMode(order[idx]);
    }, 3200);

    return () => window.clearInterval(timer);
  }, [inView, prefersReducedMotion]);

  if (mediaSrc) {
    return (
      <div className="mt-6 overflow-hidden rounded-2xl border border-white/[0.08] bg-black/40">
        <video src={mediaSrc} autoPlay loop muted playsInline className="w-full object-cover" />
      </div>
    );
  }

  return (
    <div ref={ref} className="mt-6 space-y-3">
      {/* Mode Segmented Control */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0b0b0e]/90 p-1.5">
        <div className="flex flex-1 gap-1">
          {MODES.map((m) => {
            const active = activeMode === m.key;
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => setActiveMode(m.key)}
                className="relative flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors"
                style={{ color: active ? "#ffffff" : "#71717a" }}
              >
                {active && (
                  <motion.span
                    layoutId="modes-pill-bg"
                    transition={{ type: "spring", stiffness: 320, damping: 30 }}
                    className="absolute inset-0 rounded-lg border border-white/15 bg-white/[0.09]"
                  />
                )}
                <span className="relative z-10">{m.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Mode Specimen Card */}
      <div className="min-h-[126px] rounded-2xl border border-white/[0.08] bg-[#0b0b0e]/90 p-4">
        {activeMode === "versus" && (
          <motion.div
            key="versus"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="space-y-3"
          >
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider">
              <span className="text-zinc-400">Pace Bot Race</span>
              <span className="text-amber-300">75 WPM Target</span>
            </div>

            {/* Dual track race */}
            <div className="space-y-2.5">
              <div>
                <div className="mb-1 flex justify-between font-mono text-[10px] text-zinc-400">
                  <span>You</span>
                  <span className="text-zinc-200">72 WPM</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/[0.07]">
                  <motion.div
                    initial={{ width: "24%" }}
                    animate={{ width: inView ? "72%" : "24%" }}
                    transition={{ duration: 1.6, ease: [0.22, 1, 0.36, 1] }}
                    className="h-full rounded-full bg-gradient-to-r from-[#8aadf4] to-sky-300"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1 flex justify-between font-mono text-[10px] text-amber-300/80">
                  <span>Pace Bot</span>
                  <span>75 WPM</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/[0.07]">
                  <motion.div
                    initial={{ width: "28%" }}
                    animate={{ width: inView ? "78%" : "28%" }}
                    transition={{ duration: 1.6, ease: "linear" }}
                    className="h-full rounded-full bg-gradient-to-r from-amber-400/80 to-amber-300"
                  />
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {activeMode === "read" && (
          <motion.div
            key="read"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="space-y-2"
          >
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-zinc-500">
              <span>Atkinson Hyperlegible</span>
              <span className="font-mono text-emerald-300">2-Page Spread</span>
            </div>
            <p className="font-atkinson text-sm leading-relaxed text-zinc-200">
              Switch to clean reading whenever you want to rest your hands. Your exact paragraph
              position stays synced when you return to typing.
            </p>
          </motion.div>
        )}

        {activeMode === "type" && (
          <motion.div
            key="type"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="space-y-2"
          >
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              <span>JetBrains Mono</span>
              <span className="text-[#8aadf4]">Infinite Scroll</span>
            </div>
            <p className="font-mono text-xs leading-[1.85] text-zinc-200">
              The point is not to gamify every keystroke.{" "}
              <span className="border-l-2 border-[#8aadf4] pl-0.5 text-zinc-500">
                The point is to make long-form text usable for deliberate work.
              </span>
            </p>
          </motion.div>
        )}
      </div>

      {/* Layout Pills */}
      <div className="flex items-center gap-2 text-[11px] text-zinc-500">
        <span className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-1 text-zinc-300">
          2-Page Spread
        </span>
        <span className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-1 text-zinc-300">
          Infinite Scroll
        </span>
      </div>
    </div>
  );
}
