import { useRef, useState } from "react";
import {
  motion,
  useInView,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "framer-motion";
import { Award, Flame, Keyboard } from "lucide-react";
import { AsciiArtwork } from "./AsciiArtwork";

type LayoutId = "qwerty" | "colemak" | "dvorak";

const KEYBOARD_LAYOUTS: Record<LayoutId, string[]> = {
  qwerty: ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"],
  colemak: ["QWFPGJLUY;", "ARSTDHNEI", "ZXCVBKM"],
  dvorak: ["',.PYFGCRL", "AOEUIDHTN", ";QJKXBM"],
};

interface KeyMetric {
  acc: number;
  ms: number;
  tier: "fast" | "mid" | "weak";
}

const KEY_METRICS: Record<string, KeyMetric> = {
  E: { acc: 99.4, ms: 84, tier: "fast" },
  T: { acc: 99.1, ms: 88, tier: "fast" },
  A: { acc: 98.9, ms: 91, tier: "fast" },
  O: { acc: 98.5, ms: 95, tier: "fast" },
  N: { acc: 99.0, ms: 86, tier: "fast" },
  S: { acc: 98.2, ms: 96, tier: "fast" },
  R: { acc: 97.8, ms: 102, tier: "fast" },
  H: { acc: 98.7, ms: 90, tier: "fast" },
  I: { acc: 98.8, ms: 92, tier: "fast" },
  D: { acc: 98.4, ms: 94, tier: "fast" },
  L: { acc: 98.1, ms: 99, tier: "fast" },
  Q: { acc: 91.2, ms: 168, tier: "weak" },
  Z: { acc: 92.4, ms: 159, tier: "weak" },
  X: { acc: 93.1, ms: 149, tier: "weak" },
  P: { acc: 94.8, ms: 134, tier: "mid" },
  B: { acc: 94.2, ms: 138, tier: "mid" },
  V: { acc: 95.0, ms: 126, tier: "mid" },
  K: { acc: 95.8, ms: 121, tier: "mid" },
  W: { acc: 96.5, ms: 114, tier: "mid" },
};

const BIGRAMS = [
  { pair: "th", ms: 62, pct: 28, tone: "fast" as const },
  { pair: "er", ms: 74, pct: 36, tone: "fast" as const },
  { pair: "in", ms: 81, pct: 44, tone: "mid" as const },
  { pair: "qu", ms: 148, pct: 86, tone: "weak" as const },
];

export function CraftChapter() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const inView = useInView(sectionRef, { once: true, amount: 0.14 });
  const prefersReducedMotion = useReducedMotion() ?? false;

  const [layout, setLayout] = useState<LayoutId>("qwerty");
  const [hoveredKey, setHoveredKey] = useState("Q");

  // 3D pointer-tracking spring physics for Typing Passport
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const rotateY = useSpring(useTransform(mouseX, [-0.5, 0.5], [-11, 11]), {
    stiffness: 220,
    damping: 22,
  });
  const rotateX = useSpring(useTransform(mouseY, [-0.5, 0.5], [11, -11]), {
    stiffness: 220,
    damping: 22,
  });

  const activeMetric: KeyMetric = KEY_METRICS[hoveredKey] ?? {
    acc: 97.9,
    ms: 104,
    tier: "fast",
  };

  const tierLabel =
    activeMetric.tier === "weak"
      ? "Slow key"
      : activeMetric.tier === "mid"
        ? "Moderate"
        : "Fast key";

  const tierColor =
    activeMetric.tier === "weak"
      ? "var(--tr-danger)"
      : activeMetric.tier === "mid"
        ? "#d97706"
        : "var(--tr-success)";

  return (
    <section
      id="craft"
      ref={sectionRef}
      className="relative border-t border-rule py-24 sm:py-32"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-xl">
            <h2 className="font-serif text-3xl font-normal leading-[1.1] tracking-[-0.02em] text-ink sm:text-5xl">
              See which keys slow you down.
            </h2>
            <p className="mt-4 max-w-[46ch] text-[15px] leading-[1.68] text-ink-muted sm:text-base">
              Track per-key accuracy and bigram speed on QWERTY, Colemak, or Dvorak. Run weak-key
              drills on your problem letters and export a PNG share card when you finish a book.
            </p>
          </div>

          {/* Layout Switcher */}
          <div
            className="inline-flex items-center gap-1 rounded-full border border-rule bg-leaf p-1 font-mono text-xs"
            role="tablist"
            aria-label="Keyboard layout"
          >
            {(["qwerty", "colemak", "dvorak"] as const).map((id) => {
              const active = layout === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setLayout(id)}
                  className="relative rounded-full px-3.5 py-1.5 uppercase transition-colors"
                  style={{ color: active ? "var(--tr-accent-fg)" : "var(--tr-text)" }}
                >
                  {active && (
                    <motion.span
                      layoutId="kb-layout-pill"
                      transition={{ type: "spring", stiffness: 380, damping: 32 }}
                      className="absolute inset-0 rounded-full bg-accent"
                    />
                  )}
                  <span className="relative z-10">{id}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-10 grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
          {/* Interactive Scroll-Illuminated Keyboard Heatmap */}
          <div className="flex flex-col justify-between rounded-[22px] border border-rule bg-leaf p-6 shadow-lg backdrop-blur-xl transition-colors duration-500 sm:p-8 lg:col-span-7">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-ink-muted">
              <span className="inline-flex items-center gap-1.5">
                <Keyboard className="h-3.5 w-3.5 text-ink" />
                <span>Hover a key to inspect</span>
              </span>
              <span className="inline-flex items-center gap-2 font-semibold tabular-nums text-ink">
                <span>
                  &quot;{hoveredKey}&quot; · {activeMetric.acc}% · {activeMetric.ms}ms
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${tierColor} 16%, transparent)`,
                    color: tierColor,
                  }}
                >
                  {tierLabel}
                </span>
              </span>
            </div>

            <div className="space-y-1.5 py-1 sm:space-y-2">
              {KEYBOARD_LAYOUTS[layout].map((row, rowIdx) => (
                <div
                  key={rowIdx}
                  className={`flex justify-center gap-1 sm:gap-1.5 ${
                    rowIdx === 1 ? "pl-2 sm:pl-3.5" : rowIdx === 2 ? "pl-4 sm:pl-8" : ""
                  }`}
                >
                  {row.split("").map((ch, colIdx) => {
                    const m = KEY_METRICS[ch] ?? { acc: 97.9, ms: 104, tier: "fast" as const };
                    const keyBg =
                      !inView && !prefersReducedMotion
                        ? "var(--tr-surface-soft)"
                        : m.tier === "fast"
                          ? "color-mix(in srgb, var(--tr-success) 22%, var(--tr-surface))"
                          : m.tier === "mid"
                            ? "color-mix(in srgb, #d97706 24%, var(--tr-surface))"
                            : "color-mix(in srgb, var(--tr-danger) 28%, var(--tr-surface))";

                    const keyBorder =
                      !inView && !prefersReducedMotion
                        ? "var(--tr-border)"
                        : m.tier === "fast"
                          ? "color-mix(in srgb, var(--tr-success) 52%, var(--tr-border))"
                          : m.tier === "mid"
                            ? "color-mix(in srgb, #d97706 55%, var(--tr-border))"
                            : "color-mix(in srgb, var(--tr-danger) 65%, var(--tr-border))";

                    const isSelectedKey = ch === hoveredKey;
                    const delay = (rowIdx * 10 + colIdx) * 0.02;

                    return (
                      <motion.button
                        key={`${layout}-${ch}-${colIdx}`}
                        type="button"
                        layout={!prefersReducedMotion}
                        initial={prefersReducedMotion ? false : { opacity: 0.3, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{
                          duration: 0.35,
                          delay: inView ? delay : 0,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                        onMouseEnter={() => setHoveredKey(ch)}
                        onFocus={() => setHoveredKey(ch)}
                        onClick={() => setHoveredKey(ch)}
                        className="tactile-key flex h-8 w-[26px] shrink-0 items-center justify-center rounded-md border font-mono text-[10px] font-semibold text-ink sm:h-11 sm:w-11 sm:rounded-lg sm:text-xs"
                        style={{
                          backgroundColor: keyBg,
                          borderColor: isSelectedKey ? "var(--tr-accent)" : keyBorder,
                          boxShadow: isSelectedKey
                            ? "0 0 0 1.5px var(--tr-accent), 0 3px 0 var(--tr-border)"
                            : undefined,
                        }}
                      >
                        {ch}
                      </motion.button>
                    );
                  })}
                </div>
              ))}
            </div>

            {/* Bigram Transition Bars */}
            <div className="mt-7 border-t border-rule pt-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-ink-muted">
                <span>Bigram speed</span>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: "var(--tr-success)" }}
                    />
                    Fast
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "#d97706" }} />
                    Mid
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: "var(--tr-danger)" }}
                    />
                    Slow
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {BIGRAMS.map((bg) => (
                  <div
                    key={bg.pair}
                    className="rounded-xl border border-rule bg-desk/50 px-3 py-2.5 font-mono text-[11px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-ink">{bg.pair}</span>
                      <span className="tabular-nums text-ink-muted">{bg.ms}ms</span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-rule/50">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: inView ? `${bg.pct}%` : "0%" }}
                        transition={{ duration: 0.7, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
                        className="h-full rounded-full"
                        style={{
                          backgroundColor:
                            bg.tone === "weak"
                              ? "var(--tr-danger)"
                              : bg.tone === "mid"
                                ? "#d97706"
                                : "var(--tr-success)",
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 3D Pointer-Tilting Typing Passport Card */}
          <div className="flex items-center justify-center lg:col-span-5 [perspective:1100px]">
            <motion.div
              onMouseMove={(e) => {
                if (prefersReducedMotion) return;
                const rect = e.currentTarget.getBoundingClientRect();
                mouseX.set((e.clientX - rect.left) / rect.width - 0.5);
                mouseY.set((e.clientY - rect.top) / rect.height - 0.5);
              }}
              onMouseLeave={() => {
                mouseX.set(0);
                mouseY.set(0);
              }}
              style={{
                rotateX: prefersReducedMotion ? 0 : rotateX,
                rotateY: prefersReducedMotion ? 0 : rotateY,
                transformStyle: "preserve-3d",
              }}
              className="w-full rounded-[22px] border border-rule bg-accent p-7 text-accent-fg shadow-2xl transition-colors duration-500 sm:p-8"
            >
              <div className="flex items-center justify-between border-b border-accent-fg/15 pb-4 font-mono text-xs opacity-80">
                <span className="inline-flex items-center gap-1.5">
                  <Award className="h-3.5 w-3.5" />
                  <span>Typing Passport</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Flame className="h-3.5 w-3.5" />
                  <span>14-day streak</span>
                </span>
              </div>

              <div className="mt-6 flex items-start justify-between gap-4">
                <div>
                  <div className="font-serif text-2xl italic leading-tight sm:text-3xl">
                    Level 18
                  </div>
                  <div className="mt-1.5 font-mono text-xs opacity-80">
                    3 books finished · 24 achievements
                  </div>
                </div>

                {/* Handcrafted ASCII Wax Seal Crest */}
                <div className="shrink-0 opacity-85">
                  <AsciiArtwork
                    plate="passport-seal"
                    instant
                    className="text-[7px] [&_pre]:text-current"
                  />
                </div>
              </div>

              <div className="mt-7 grid grid-cols-3 gap-2.5 font-mono">
                <div className="rounded-xl bg-accent-fg/10 p-3.5">
                  <div className="text-xs opacity-70">WPM</div>
                  <div className="mt-1 text-xl font-bold tabular-nums">84</div>
                </div>
                <div className="rounded-xl bg-accent-fg/10 p-3.5">
                  <div className="text-xs opacity-70">Accuracy</div>
                  <div className="mt-1 text-xl font-bold tabular-nums">98.6%</div>
                </div>
                <div className="rounded-xl bg-accent-fg/10 p-3.5">
                  <div className="text-xs opacity-70">Rhythm</div>
                  <div className="mt-1 text-xl font-bold tabular-nums">95</div>
                </div>
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-accent-fg/15 pt-4 font-mono text-xs opacity-80">
                <span>2× rested XP</span>
                <span>PNG share card</span>
              </div>
            </motion.div>
          </div>
        </div>
      </div>
    </section>
  );
}
