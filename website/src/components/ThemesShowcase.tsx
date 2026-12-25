import { useCallback, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { TYPEREAD_THEMES, type ShowcaseTheme } from "../config/themes";
import { AsciiArtwork, moodToPlate } from "./AsciiArtwork";
import { ThemeBackdropCanvas } from "./ThemeBackdropCanvas";

const FONT_SPECIMENS = [
  { id: "mono", name: "JetBrains Mono", className: "font-mono", note: "Default typing monospace" },
  {
    id: "fira",
    name: "Fira Code",
    className: "font-fira",
    note: "Ligature-ready monospace",
    unlockLevel: 15,
  },
  { id: "geist", name: "Geist Mono", className: "font-geist", note: "Crisp Swiss monospace" },
  {
    id: "atkinson",
    name: "Atkinson Hyperlegible",
    className: "font-atkinson",
    note: "High-legibility reading",
  },
  { id: "lexend", name: "Lexend", className: "font-lexend", note: "Reduced visual crowding" },
  { id: "georgia", name: "Georgia", className: "font-georgia", note: "Classic book serif" },
] as const;

const DESKTOP_STUDIO_DETAILS = [
  {
    label: "Typing & reading fonts",
    value:
      "JetBrains Mono, Fira Code (Lvl 15), Geist Mono, Atkinson Hyperlegible & Mono, Lexend, Inter, OpenDyslexic, and Georgia.",
  },
  {
    label: "Mechanical sound packs",
    value:
      "Topre Purple Hybrid PBT, MCHOSE K99, and Wallhack K-001 bundled offline, plus custom audio import.",
  },
  {
    label: "Reading flow",
    value:
      "Paginated, 2-page spread, or Infinite Scroll layout, Focus Mode, and Cmd/Ctrl + K Command Palette.",
  },
] as const;

type SpecimenFontId = (typeof FONT_SPECIMENS)[number]["id"];

const loadedSpecimenFonts = new Set<SpecimenFontId>(["mono", "georgia"]);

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
  const [selectedFontIdx, setSelectedFontIdx] = useState(0);

  const handleSelectFont = useCallback((idx: number) => {
    ensureSpecimenFontLoaded(FONT_SPECIMENS[idx].id);
    setSelectedFontIdx(idx);
  }, []);

  const activeFont = FONT_SPECIMENS[selectedFontIdx];

  return (
    <section
      id="themes"
      ref={sectionRef}
      className="relative overflow-hidden border-t border-rule py-24 sm:py-32"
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
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-semibold">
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
                    {activeTheme.pixelScene && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: "rgba(255,255,255,0.12)",
                          color: activeTheme.accent,
                        }}
                      >
                        Pixel Scene
                      </span>
                    )}
                    {activeTheme.unlockLevel && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: activeTheme.isLight
                            ? "rgba(0,0,0,0.08)"
                            : "rgba(255,255,255,0.10)",
                          color: activeTheme.textMuted,
                        }}
                      >
                        Lvl {activeTheme.unlockLevel}
                      </span>
                    )}
                  </div>

                  <p className={`mt-3.5 text-[15px] leading-[1.82] ${activeFont.className}`}>
                    <span>Switch themes mid-chapter without losing your place. </span>
                    <span style={{ color: activeTheme.textMuted, opacity: 0.85 }}>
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

        {/* All 16 Themes — Single Responsive Grid (16 DOM nodes total, static CSS previews) */}
        <div className="mt-8 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:mt-10 lg:grid-cols-8">
          {TYPEREAD_THEMES.map((theme) => (
            <ThemeSwatch
              key={theme.id}
              theme={theme}
              active={theme.id === activeTheme.id}
              onSelect={onSelectTheme}
            />
          ))}
        </div>

        {/* Interactive Font Picker & Desktop Studio Details */}
        <div className="mt-8 space-y-5 rounded-2xl border border-rule bg-leaf/[0.92] p-5 backdrop-blur-md transition-colors duration-500 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="font-mono text-xs text-ink-muted">Font preview</div>

            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Font specimens">
              {FONT_SPECIMENS.map((f, idx) => {
                const active = idx === selectedFontIdx;
                return (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={active}
                    onMouseEnter={() => ensureSpecimenFontLoaded(f.id)}
                    onFocus={() => ensureSpecimenFontLoaded(f.id)}
                    onClick={() => handleSelectFont(idx)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-all ${f.className} ${
                      active
                        ? "border-accent bg-accent text-accent-fg"
                        : "border-rule bg-desk/50 text-ink hover:border-accent"
                    }`}
                  >
                    <span>{f.name}</span>
                    {"unlockLevel" in f && (
                      <span
                        className={`font-mono text-[10px] ${
                          active ? "opacity-80" : "text-ink-muted"
                        }`}
                      >
                        Lvl {f.unlockLevel}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-rule pt-4 sm:grid-cols-3">
            {DESKTOP_STUDIO_DETAILS.map((item) => (
              <div key={item.label} className="rounded-xl border border-rule/80 bg-desk/40 p-3.5">
                <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
                  {item.label}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink">{item.value}</p>
              </div>
            ))}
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
  const badgeText = theme.animated
    ? "Live"
    : theme.pixelScene
      ? "Pixel Scene"
      : theme.unlockLevel
        ? `Lvl ${theme.unlockLevel}`
        : null;

  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onSelect(theme)}
      className="group relative overflow-hidden rounded-2xl border p-3.5 text-left transition-all duration-300 hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-desk"
      style={{
        backgroundColor: theme.background,
        backgroundImage: theme.swatchGradient,
        borderColor: active ? theme.accent : theme.border,
        color: theme.text,
        boxShadow: active ? `0 0 0 1.5px ${theme.accent}` : undefined,
      }}
    >
      <div className="relative z-10">
        <div className="mb-2.5 flex items-center justify-between gap-1">
          <div className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: theme.accent }} />
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: theme.success }} />
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: theme.danger }} />
          </div>
          {badgeText && (
            <span
              className="shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[8.5px] font-medium leading-none"
              style={{
                backgroundColor: theme.isLight ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.12)",
                color: theme.animated || theme.pixelScene ? theme.accent : theme.textMuted,
              }}
            >
              {badgeText}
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
