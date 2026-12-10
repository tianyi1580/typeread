import { useRef, useState } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { TYPEREAD_THEMES, type ShowcaseTheme } from "../config/themes";
import { ThemeBackdropCanvas } from "./ThemeBackdropCanvas";

const FONTS = [
  { name: "JetBrains Mono", className: "font-mono" },
  { name: "Fira Code", className: "font-fira" },
  { name: "Geist Mono", className: "font-geist" },
  { name: "Atkinson Hyperlegible", className: "font-atkinson" },
  { name: "Lexend", className: "font-lexend" },
];

interface SwatchProps {
  theme: ShowcaseTheme;
  active: boolean;
  onSelect: (theme: ShowcaseTheme) => void;
}

function ThemeSwatch({ theme, active, onSelect }: SwatchProps) {
  return (
    <button
      type="button"
      onMouseEnter={() => onSelect(theme)}
      onFocus={() => onSelect(theme)}
      onClick={() => onSelect(theme)}
      className="group relative overflow-hidden rounded-2xl border p-3.5 text-left transition-all duration-300 lg:hover:-translate-y-0.5"
      style={{
        backgroundColor: theme.background,
        borderColor: active ? theme.accent : theme.border,
        color: theme.text,
        boxShadow: active ? `0 0 0 1px ${theme.accent}66` : undefined,
      }}
    >
      {/* Live subtle animated effect right inside the 4 animated theme cards */}
      {theme.animated && (
        <>
          <ThemeBackdropCanvas mode={theme.animated} subtle />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-14"
            style={{
              background: `linear-gradient(to top, ${theme.background}e6 0%, ${theme.background}88 55%, transparent 100%)`,
            }}
          />
        </>
      )}

      <div className="relative z-10">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: theme.accent }} />
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: theme.success }} />
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: theme.danger }} />
          </div>
          {theme.animated && (
            <span
              className="rounded-full px-1.5 py-0.5 font-mono text-[9px] font-medium"
              style={{
                backgroundColor: theme.isLight
                  ? "rgba(214, 41, 82, 0.12)"
                  : "rgba(255, 255, 255, 0.12)",
                color: theme.accent,
              }}
            >
              Live
            </span>
          )}
        </div>
        <div className="truncate text-xs font-semibold">{theme.name}</div>
        <div className="mt-0.5 truncate text-[10px]" style={{ color: theme.textMuted }}>
          {theme.tagline}
        </div>
      </div>
    </button>
  );
}

export function ThemesShowcase() {
  const [selected, setSelected] = useState<ShowcaseTheme>(TYPEREAD_THEMES[1]); // Rainy Window
  const sectionRef = useRef<HTMLElement | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start end", "end start"],
  });

  const row1X = useTransform(scrollYProgress, [0, 1], prefersReducedMotion ? [0, 0] : [16, -16]);
  const row2X = useTransform(scrollYProgress, [0, 1], prefersReducedMotion ? [0, 0] : [-16, 16]);

  const topRow = TYPEREAD_THEMES.slice(0, 7);
  const bottomRow = TYPEREAD_THEMES.slice(7);

  return (
    <section
      id="themes"
      ref={sectionRef}
      className="relative overflow-hidden border-t border-white/[0.06] py-20 sm:py-28"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 h-[420px] -translate-y-1/2 opacity-20 blur-3xl transition-colors duration-700"
        style={{
          background: `radial-gradient(50% 50% at 50% 50%, ${selected.accent}55 0%, transparent 72%)`,
        }}
      />

      <div className="relative z-10 mx-auto max-w-5xl px-5 sm:px-8">
        <div className="grid grid-cols-1 items-end gap-8 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <h2 className="text-3xl font-semibold tracking-[-0.03em] text-white sm:text-4xl">
              {TYPEREAD_THEMES.length} themes, {TYPEREAD_THEMES.filter((theme) => theme.animated).length} with live backgrounds
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-zinc-400 sm:text-base">
              Pick a look that matches the time of day. Click or hover any theme to preview Rainy
              Window, Winter Night, Nebula Drift, Satin Heart, and more.
            </p>
          </div>

          {/* Live Theme Preview Card with actual animated backdrop */}
          <div className="lg:col-span-7">
            <div
              className="relative overflow-hidden rounded-2xl border p-5 shadow-2xl transition-colors duration-500 sm:p-6"
              style={{
                backgroundColor: selected.background,
                borderColor: selected.border,
                color: selected.text,
              }}
            >
              {/* Actual full animated background effect for Rainy Window / Winter Night / Nebula Drift / Satin Heart */}
              <ThemeBackdropCanvas key={selected.id} mode={selected.animated} />

              <div
                className="relative z-10 rounded-xl border p-4 backdrop-blur-md transition-colors duration-500 sm:p-5"
                style={{
                  backgroundColor: selected.panel,
                  borderColor: selected.border,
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
                  <span className="font-mono text-[11px]" style={{ color: selected.textMuted }}>
                    {selected.tagline}
                  </span>
                </div>

                <p className="mt-3.5 font-mono text-sm leading-[1.85]">
                  <span>Good themes and clean typography make reading feel effortless. </span>
                  <span style={{ color: selected.textMuted, opacity: selected.id === "e-paper" ? 1 : 0.65 }}>
                    Switch anytime without losing your place in the chapter.
                  </span>
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Mobile / tablet unified grid */}
        <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:hidden">
          {TYPEREAD_THEMES.map((theme) => (
            <ThemeSwatch
              key={theme.id}
              theme={theme}
              active={theme.id === selected.id}
              onSelect={setSelected}
            />
          ))}
        </div>

        {/* Desktop parallax rows */}
        <div className="mt-8 hidden space-y-3 lg:block">
          <motion.div style={{ x: row1X }} className="grid grid-cols-7 gap-3">
            {topRow.map((theme) => (
              <ThemeSwatch
                key={theme.id}
                theme={theme}
                active={theme.id === selected.id}
                onSelect={setSelected}
              />
            ))}
          </motion.div>

          <motion.div style={{ x: row2X }} className="grid grid-cols-7 gap-3">
            {bottomRow.map((theme) => (
              <ThemeSwatch
                key={theme.id}
                theme={theme}
                active={theme.id === selected.id}
                onSelect={setSelected}
              />
            ))}
          </motion.div>
        </div>

        {/* Minimal Fonts Strip */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] px-5 py-3.5">
          <span className="text-xs text-zinc-500">Included fonts</span>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            {FONTS.map((f) => (
              <span key={f.name} className={`text-sm text-zinc-200 ${f.className}`}>
                {f.name}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
