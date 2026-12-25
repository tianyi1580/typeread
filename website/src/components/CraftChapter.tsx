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
  colemak: ["QWFPGJLUY;", "ARSTDHNEIO", "ZXCVBKM"],
  dvorak: ["',.PYFGCRL", "AOEUIDHTNS", ";QJKXBMWVZ"],
};

interface KeyMetric {
  acc: number;
  band: "strong" | "moderate" | "weak";
  drifts?: Array<{ typed: string; count: number }>;
}

const KEY_METRICS: Record<string, KeyMetric> = {
  E: { acc: 99.4, band: "strong", drifts: [{ typed: "r", count: 2 }] },
  T: { acc: 99.1, band: "strong", drifts: [{ typed: "r", count: 3 }] },
  A: { acc: 98.9, band: "strong", drifts: [{ typed: "s", count: 4 }] },
  O: { acc: 98.5, band: "strong", drifts: [{ typed: "i", count: 3 }] },
  N: { acc: 99.0, band: "strong", drifts: [{ typed: "m", count: 2 }] },
  S: { acc: 98.2, band: "strong", drifts: [{ typed: "d", count: 5 }] },
  R: { acc: 97.8, band: "strong", drifts: [{ typed: "t", count: 6 }] },
  H: { acc: 98.7, band: "strong", drifts: [{ typed: "j", count: 2 }] },
  I: { acc: 98.8, band: "strong", drifts: [{ typed: "o", count: 3 }] },
  D: { acc: 98.4, band: "strong", drifts: [{ typed: "s", count: 3 }] },
  L: { acc: 98.1, band: "strong", drifts: [{ typed: "k", count: 3 }] },
  Q: {
    acc: 89.2,
    band: "weak",
    drifts: [
      { typed: "a", count: 11 },
      { typed: "w", count: 7 },
    ],
  },
  Z: {
    acc: 90.4,
    band: "weak",
    drifts: [
      { typed: "x", count: 8 },
      { typed: "a", count: 4 },
    ],
  },
  X: {
    acc: 91.1,
    band: "weak",
    drifts: [
      { typed: "c", count: 7 },
      { typed: "z", count: 5 },
    ],
  },
  P: { acc: 94.8, band: "moderate", drifts: [{ typed: "o", count: 6 }] },
  B: { acc: 94.2, band: "moderate", drifts: [{ typed: "v", count: 8 }] },
  V: { acc: 95.0, band: "moderate", drifts: [{ typed: "c", count: 5 }] },
  K: { acc: 95.8, band: "moderate", drifts: [{ typed: "l", count: 4 }] },
  W: { acc: 96.5, band: "moderate", drifts: [{ typed: "e", count: 5 }] },
};

const BIGRAMS = [
  { pair: "th", ms: 62, pct: 28, tone: "strong" as const },
  { pair: "er", ms: 74, pct: 36, tone: "strong" as const },
  { pair: "in", ms: 81, pct: 44, tone: "moderate" as const },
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
    band: "strong",
    drifts: [],
  };

  const bandLabel =
    activeMetric.band === "weak"
      ? "<92%"
      : activeMetric.band === "moderate"
        ? "92–<97%"
        : "≥97%";

  const bandColor =
    activeMetric.band === "weak"
      ? "var(--tr-danger)"
      : activeMetric.band === "moderate"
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
              Inspect per-key accuracy bands and finger-drift substitutions on QWERTY, Colemak,
              Dvorak, or your own custom layout. Latency in milliseconds is tracked on character
              bigrams so you can drill problem sequences and export a PNG share card.
            </p>
          </div>

          {/* Layout Switcher */}
          <div
            className="inline-flex items-center gap-1 rounded-full border border-rule bg-leaf p-1 font-mono text-xs"
            role="group"
            aria-label="Keyboard layout"
          >
            {(["qwerty", "colemak", "dvorak"] as const).map((id) => {
              const active = layout === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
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
          <div className="flex flex-col justify-between rounded-[22px] border border-rule bg-leaf p-5 shadow-lg backdrop-blur-xl transition-colors duration-500 sm:p-8 lg:col-span-7">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-ink-muted">
              <span className="inline-flex items-center gap-1.5">
                <Keyboard className="h-3.5 w-3.5 text-ink" />
                <span>Key accuracy &amp; finger drift</span>
              </span>
              <span className="inline-flex flex-wrap items-center gap-2 font-semibold tabular-nums text-ink">
                <span>
                  &quot;{hoveredKey}&quot; · {activeMetric.acc.toFixed(1)}%
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${bandColor} 16%, transparent)`,
                    color: bandColor,
                  }}
                >
                  {bandLabel}
                </span>
              </span>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="space-y-1.5 py-1 sm:space-y-2">
                {KEYBOARD_LAYOUTS[layout].map((row, rowIdx) => (
                  <div
                    key={rowIdx}
                    className={`flex justify-center gap-1 sm:gap-1.5 ${
                      rowIdx === 1 ? "pl-1.5 sm:pl-3" : rowIdx === 2 ? "pl-3 sm:pl-6" : ""
                    }`}
                  >
                    {row.split("").map((ch, colIdx) => {
                      const m = KEY_METRICS[ch] ?? { acc: 97.9, band: "strong" as const };
                      const keyBg =
                        !inView && !prefersReducedMotion
                          ? "var(--tr-surface-soft)"
                          : m.band === "strong"
                            ? "color-mix(in srgb, var(--tr-success) 22%, var(--tr-surface))"
                            : m.band === "moderate"
                              ? "color-mix(in srgb, #d97706 24%, var(--tr-surface))"
                              : "color-mix(in srgb, var(--tr-danger) 28%, var(--tr-surface))";

                      const keyBorder =
                        !inView && !prefersReducedMotion
                          ? "var(--tr-border)"
                          : m.band === "strong"
                            ? "color-mix(in srgb, var(--tr-success) 52%, var(--tr-border))"
                            : m.band === "moderate"
                              ? "color-mix(in srgb, #d97706 55%, var(--tr-border))"
                              : "color-mix(in srgb, var(--tr-danger) 65%, var(--tr-border))";

                      const isSelectedKey = ch === hoveredKey;
                      const delay = (rowIdx * 10 + colIdx) * 0.015;

                      return (
                        <motion.button
                          key={`${layout}-${ch}-${colIdx}`}
                          type="button"
                          aria-pressed={isSelectedKey}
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
                          className="tactile-key flex h-9 min-w-0 max-w-[44px] flex-1 items-center justify-center rounded-md border font-mono text-[10px] font-semibold text-ink sm:h-11 sm:rounded-lg sm:text-xs"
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
            </div>

            {/* Finger-Drift Substitution Readout */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rule bg-desk/45 px-3.5 py-2.5 font-mono text-[11px] text-ink-muted">
              <span>Finger-drift substitutions for &quot;{hoveredKey}&quot;:</span>
              <span className="flex flex-wrap items-center gap-1.5">
                {activeMetric.drifts && activeMetric.drifts.length > 0 ? (
                  activeMetric.drifts.map((d) => (
                    <span
                      key={d.typed}
                      className="rounded-md border border-rule bg-leaf px-2 py-0.5 tabular-nums text-ink"
                    >
                      {hoveredKey.toLowerCase()} → {d.typed} ({d.count}×)
                    </span>
                  ))
                ) : (
                  <span className="text-ink-muted">No recorded drift</span>
                )}
              </span>
            </div>

            {/* Bigram Latency Bars */}
            <div className="mt-6 border-t border-rule pt-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-ink-muted">
                <span>Bigram latency (ms)</span>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: "var(--tr-success)" }}
                    />
                    ≥97%
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "#d97706" }} />
                    92–&lt;97%
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: "var(--tr-danger)" }}
                    />
                    &lt;92%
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
                              : bg.tone === "moderate"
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
                    Level 18 · Scribe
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
                <span>2× Rested XP</span>
                <span>PNG share card</span>
              </div>
            </motion.div>
          </div>
        </div>
      </div>
    </section>
  );
}
