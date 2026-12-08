import { useRef, useState } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { Sparkles } from "lucide-react";
import { TYPEREAD_THEMES, type ShowcaseTheme } from "../config/themes";

const FONT_SPECIMENS = [
  { name: "JetBrains Mono", role: "Type Mode", className: "font-mono" },
  { name: "Fira Code", role: "Type Mode", className: "font-fira" },
  { name: "Geist Mono", role: "Type Mode", className: "font-geist" },
  { name: "Atkinson Hyperlegible", role: "Read Mode", className: "font-atkinson" },
  { name: "Lexend", role: "Read Mode", className: "font-lexend" },
];

export function ThemesShowcase() {
  const [selected, setSelected] = useState<ShowcaseTheme>(TYPEREAD_THEMES[1]); // Rainy Window
  const sectionRef = useRef<HTMLElement | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start end", "end start"],
  });

  const row1X = useTransform(scrollYProgress, [0, 1], prefersReducedMotion ? [0, 0] : [18, -18]);
  const row2X = useTransform(scrollYProgress, [0, 1], prefersReducedMotion ? [0, 0] : [-18, 18]);

  const topRow = TYPEREAD_THEMES.slice(0, 7);
  const bottomRow = TYPEREAD_THEMES.slice(7);

  return (
    <section
      id="themes"
      ref={sectionRef}
      className="relative overflow-hidden border-t border-white/[0.06] py-24 sm:py-32"
    >
      {/* Dynamic subtle ambient wash matching selected theme */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 h-[420px] -translate-y-1/2 opacity-20 blur-3xl transition-colors duration-700"
        style={{
          background: `radial-gradient(50% 50% at 50% 50%, ${selected.accent}55 0%, transparent 72%)`,
        }}
      />

      <div className="relative z-10 mx-auto max-w-6xl px-5 sm:px-8">
        {/* Heading + Live Theme Specimen Preview */}
        <div className="grid grid-cols-1 items-end gap-8 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <p className="font-mono text-xs uppercase tracking-[0.22em] text-teal-300">
              13 Curated Atmospheres
            </p>
            <h2 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-white sm:text-4xl">
              A room that fits the book and the hour.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-zinc-400 sm:text-base">
              Choose native Frosted Glass translucency, warm literary Sepia, classic developer
              palettes, or four living animated backdrops—paired with five hand-picked reading and
              typing fonts.
            </p>
          </div>

          {/* Live Specimen Card mirroring selected theme */}
          <div className="lg:col-span-6">
            <div
              className="rounded-2xl border p-5 shadow-2xl transition-all duration-500"
              style={{
                backgroundColor: selected.background,
                borderColor: selected.border,
                color: selected.text,
              }}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: selected.accent }}
                  />
                  <span>{selected.name}</span>
                </div>
                {selected.animated ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px]"
                    style={{ borderColor: selected.border, color: selected.accent }}
                  >
                    <Sparkles className="h-2.5 w-2.5" />
                    Animated backdrop
                  </span>
                ) : (
                  <span className="font-mono text-[10px]" style={{ color: selected.textMuted }}>
                    {selected.tagline}
                  </span>
                )}
              </div>

              <p className="mt-3.5 font-mono text-sm leading-relaxed">
                <span>Themes, typography, and chapter chunking are not decorative details. </span>
                <span style={{ color: selected.textMuted, opacity: 0.65 }}>
                  They determine whether an app feels calm enough to live in every day.
                </span>
              </p>
            </div>
          </div>
        </div>

        {/* Unified responsive grid on mobile/tablet (no orphan row, flush edges) */}
        <div className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:hidden">
          {TYPEREAD_THEMES.map((theme) => {
            const active = theme.id === selected.id;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => setSelected(theme)}
                className="group relative overflow-hidden rounded-2xl border p-3.5 text-left transition-all duration-300"
                style={{
                  backgroundColor: theme.background,
                  borderColor: active ? theme.accent : theme.border,
                  color: theme.text,
                  boxShadow: active ? `0 0 0 1px ${theme.accent}66` : undefined,
                }}
              >
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-1">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: theme.accent }}
                    />
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: theme.success }}
                    />
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: theme.danger }}
                    />
                  </div>
                  {theme.animated && (
                    <Sparkles className="h-3 w-3 opacity-80" style={{ color: theme.accent }} />
                  )}
                </div>
                <div className="truncate text-xs font-semibold">{theme.name}</div>
                <div className="mt-0.5 truncate text-[10px]" style={{ color: theme.textMuted }}>
                  {theme.tagline}
                </div>
              </button>
            );
          })}
        </div>

        {/* Scroll-Parallax 13-Theme Gallery on Desktop */}
        <div className="mt-10 hidden space-y-3 lg:block">
          <motion.div style={{ x: row1X }} className="grid grid-cols-7 gap-3">
            {topRow.map((theme) => {
              const active = theme.id === selected.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onMouseEnter={() => setSelected(theme)}
                  onFocus={() => setSelected(theme)}
                  onClick={() => setSelected(theme)}
                  className="group relative overflow-hidden rounded-2xl border p-3.5 text-left transition-all duration-300 hover:-translate-y-0.5"
                  style={{
                    backgroundColor: theme.background,
                    borderColor: active ? theme.accent : theme.border,
                    color: theme.text,
                    boxShadow: active ? `0 0 0 1px ${theme.accent}66` : undefined,
                  }}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-1">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: theme.accent }}
                      />
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: theme.success }}
                      />
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: theme.danger }}
                      />
                    </div>
                    {theme.animated && (
                      <Sparkles className="h-3 w-3 opacity-80" style={{ color: theme.accent }} />
                    )}
                  </div>
                  <div className="truncate text-xs font-semibold">{theme.name}</div>
                  <div
                    className="mt-0.5 truncate text-[10px]"
                    style={{ color: theme.textMuted }}
                  >
                    {theme.tagline}
                  </div>
                </button>
              );
            })}
          </motion.div>

          <motion.div style={{ x: row2X }} className="grid grid-cols-6 gap-3">
            {bottomRow.map((theme) => {
              const active = theme.id === selected.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onMouseEnter={() => setSelected(theme)}
                  onFocus={() => setSelected(theme)}
                  onClick={() => setSelected(theme)}
                  className="group relative overflow-hidden rounded-2xl border p-3.5 text-left transition-all duration-300 hover:-translate-y-0.5"
                  style={{
                    backgroundColor: theme.background,
                    borderColor: active ? theme.accent : theme.border,
                    color: theme.text,
                    boxShadow: active ? `0 0 0 1px ${theme.accent}66` : undefined,
                  }}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-1">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: theme.accent }}
                      />
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: theme.success }}
                      />
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: theme.danger }}
                      />
                    </div>
                    {theme.animated && (
                      <Sparkles className="h-3 w-3 opacity-80" style={{ color: theme.accent }} />
                    )}
                  </div>
                  <div className="truncate text-xs font-semibold">{theme.name}</div>
                  <div
                    className="mt-0.5 truncate text-[10px]"
                    style={{ color: theme.textMuted }}
                  >
                    {theme.tagline}
                  </div>
                </button>
              );
            })}
          </motion.div>
        </div>

        {/* Bundled Typography Strip */}
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] px-5 py-4">
          <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
            Bundled Fonts
          </span>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            {FONT_SPECIMENS.map((f) => (
              <div key={f.name} className="flex items-baseline gap-2">
                <span className={`text-sm text-zinc-200 ${f.className}`}>{f.name}</span>
                <span className="text-[10px] text-zinc-500">{f.role}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
