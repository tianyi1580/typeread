import { useCallback, useRef, useState } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { Sparkles } from "lucide-react";
import { TYPEREAD_THEMES, type ShowcaseTheme } from "../config/themes";
import { AsciiArtwork, moodToPlate } from "./AsciiArtwork";
import { ThemeBackdropCanvas } from "./ThemeBackdropCanvas";

const FONT_SPECIMENS = [
  { id: "mono", name: "JetBrains Mono", className: "font-mono", note: "Default typing monospace" },
  { id: "fira", name: "Fira Code", className: "font-fira", note: "Ligature-ready monospace" },
  { id: "geist", name: "Geist Mono", className: "font-geist", note: "Crisp Swiss monospace" },
  {
    id: "atkinson",
    name: "Atkinson Hyperlegible",
    className: "font-atkinson",
    note: "High-legibility reading",
  },
  { id: "lexend", name: "Lexend", className: "font-lexend", note: "Reduced visual crowding" },
  { id: "serif", name: "Newsreader Serif", className: "font-serif", note: "Classic book reading" },
] as const;

type SpecimenFontId = (typeof FONT_SPECIMENS)[number]["id"];

const loadedSpecimenFonts = new Set<SpecimenFontId>(["mono", "serif"]);

function ensureSpecimenFontLoaded(id: SpecimenFontId) {
  if (loadedSpecimenFonts.has(id)) return;
  loadedSpecimenFonts.add(id);
  switch (id) {
    case "fira":
      void import("@fontsource-variable/fira-code");
      break;
    case "geist":
      void import("@fontsource-variable/geist-mono");
      break;
    case "atkinson":
      void import("@fontsource/atkinson-hyperlegible");
      break;
    case "lexend":
      void import("@fontsource-variable/lexend");
      break;
  }
}

interface ThemesShowcaseProps {
  activeTheme: ShowcaseTheme;
  onSelectTheme: (theme: ShowcaseTheme) => void;
}

export function ThemesShowcase({ activeTheme, onSelectTheme }: ThemesShowcaseProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [selectedFontIdx, setSelectedFontIdx] = useState(0);

  const handleSelectFont = useCallback((idx: number) => {
    ensureSpecimenFontLoaded(FONT_SPECIMENS[idx].id);
    setSelectedFontIdx(idx);
  }, []);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start end", "end start"],
  });

  const row1X = useTransform(scrollYProgress, [0, 1], prefersReducedMotion ? [0, 0] : [18, -18]);
  const row2X = useTransform(scrollYProgress, [0, 1], prefersReducedMotion ? [0, 0] : [-18, 18]);

  const activeFont = FONT_SPECIMENS[selectedFontIdx];

  return (
    <section
      id="themes"
      ref={sectionRef}
      className="relative overflow-hidden border-t border-rule py-20 sm:py-28"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="grid grid-cols-1 items-end gap-8 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <h2 className="font-serif text-3xl font-normal leading-[1.1] tracking-[-0.02em] text-ink sm:text-5xl">
              {TYPEREAD_THEMES.length} themes.
            </h2>
            <p className="mt-4 max-w-[40ch] text-[15px] leading-[1.68] text-ink-muted sm:text-base">
              Pick a swatch to preview it across the whole page. Set your typing and reading fonts
              independently.
            </p>
          </div>

          {/* Live Theme + Living ASCII Stage */}
          <div className="lg:col-span-7">
            <div
              className="relative overflow-hidden rounded-[22px] border p-6 shadow-2xl transition-colors duration-500 sm:p-7"
              style={{
                backgroundColor: activeTheme.background,
                borderColor: activeTheme.border,
                color: activeTheme.text,
              }}
            >
              <ThemeBackdropCanvas key={activeTheme.id} mode={activeTheme.animated} />

              <div
                className="relative z-10 grid grid-cols-1 items-center gap-5 rounded-2xl border p-5 backdrop-blur-md transition-colors duration-500 sm:grid-cols-12 sm:p-6"
                style={{
                  backgroundColor: activeTheme.panel,
                  borderColor: activeTheme.border,
                }}
              >
                <div className="sm:col-span-7">
                  <div className="flex items-center gap-2 font-mono text-xs font-semibold">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: activeTheme.accent }}
                    />
                    <span>{activeTheme.name}</span>
                    {activeTheme.animated && (
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: activeTheme.isLight
                            ? "rgba(0,0,0,0.08)"
                            : "rgba(255,255,255,0.12)",
                          color: activeTheme.accent,
                        }}
                      >
                        <Sparkles className="h-2.5 w-2.5" />
                        Live
                      </span>
                    )}
                  </div>

                  <p className={`mt-3.5 text-[15px] leading-[1.82] ${activeFont.className}`}>
                    <span>Switch themes mid-chapter without losing your place. </span>
                    <span style={{ color: activeTheme.textMuted, opacity: 0.78 }}>
                      Adjust font size, line height, and motion intensity anytime.
                    </span>
                  </p>

                  <div
                    className="mt-4 font-mono text-xs"
                    style={{ color: activeTheme.textMuted }}
                  >
                    {activeTheme.tagline} · {activeFont.name}
                  </div>
                </div>

                {/* Theme-Reactive Living ASCII Vignette */}
                <div
                  className="flex items-center justify-center rounded-xl border p-3 sm:col-span-5"
                  style={{
                    borderColor: activeTheme.border,
                    backgroundColor: activeTheme.panelSoft,
                  }}
                >
                  <AsciiArtwork
                    key={activeTheme.asciiMood}
                    plate={moodToPlate(activeTheme.asciiMood)}
                    instant
                    frameIntervalMs={850}
                    className="text-[9px] sm:text-[10px]"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* All 15 Themes — Mobile/Tablet Grid */}
        <div className="mt-8 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:hidden">
          {TYPEREAD_THEMES.map((theme) => (
            <ThemeSwatch
              key={theme.id}
              theme={theme}
              active={theme.id === activeTheme.id}
              onSelect={onSelectTheme}
            />
          ))}
        </div>

        {/* All 15 Themes — Desktop Parallax Rows (8 + 7) */}
        <div className="mt-10 hidden space-y-3 lg:block">
          <motion.div style={{ x: row1X }} className="grid grid-cols-8 gap-2.5">
            {TYPEREAD_THEMES.slice(0, 8).map((theme) => (
              <ThemeSwatch
                key={theme.id}
                theme={theme}
                active={theme.id === activeTheme.id}
                onSelect={onSelectTheme}
              />
            ))}
          </motion.div>

          <motion.div style={{ x: row2X }} className="mx-auto grid max-w-[90%] grid-cols-7 gap-2.5">
            {TYPEREAD_THEMES.slice(8).map((theme) => (
              <ThemeSwatch
                key={theme.id}
                theme={theme}
                active={theme.id === activeTheme.id}
                onSelect={onSelectTheme}
              />
            ))}
          </motion.div>
        </div>

        {/* Interactive Font Picker */}
        <div className="mt-8 rounded-2xl border border-rule bg-leaf/[0.92] p-5 backdrop-blur-md transition-colors duration-500 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="font-mono text-xs text-ink-muted">
              Included fonts
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Font specimens">
              {FONT_SPECIMENS.map((f, idx) => {
                const active = idx === selectedFontIdx;
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onMouseEnter={() => ensureSpecimenFontLoaded(f.id)}
                    onFocus={() => ensureSpecimenFontLoaded(f.id)}
                    onClick={() => handleSelectFont(idx)}
                    className={`rounded-full border px-3 py-1.5 text-xs transition-all ${f.className} ${active
                        ? "border-accent bg-accent text-accent-fg"
                        : "border-rule bg-desk/50 text-ink hover:border-accent"
                      }`}
                  >
                    {f.name}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

interface SwatchProps {
  theme: ShowcaseTheme;
  active: boolean;
  onSelect: (theme: ShowcaseTheme) => void;
}

function ThemeSwatch({ theme, active, onSelect }: SwatchProps) {
  return (
    <button
      type="button"
      onClick={() => onSelect(theme)}
      className="group relative overflow-hidden rounded-2xl border p-3.5 text-left transition-all duration-300 hover:-translate-y-1"
      style={{
        backgroundColor: theme.background,
        borderColor: active ? theme.accent : theme.border,
        color: theme.text,
        boxShadow: active ? `0 0 0 1.5px ${theme.accent}` : undefined,
      }}
    >
      {theme.animated && <ThemeBackdropCanvas mode={theme.animated} subtle />}

      <div className="relative z-10">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: theme.accent }} />
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: theme.success }} />
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: theme.danger }} />
          </div>
          {theme.animated && (
            <span
              className="rounded-full px-1.5 py-0.5 font-mono text-[9px] font-medium"
              style={{
                backgroundColor: theme.isLight ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.12)",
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
