import { type ReactNode, useMemo, useState } from "react";
import { keyboardLayoutPresets } from "../lib/keyboard-layouts";
import { Button } from "./ui/button";
import { ColorPicker } from "./ui/color-picker";
import { Modal } from "./ui/modal";
import { CheckIcon, CloseIcon } from "./ui/icons";
import { triggerOnboardingReplay } from "./OnboardingTutorial";
import { themeMap } from "../theme";
import { cn, clamp } from "../lib/utils";
import { api } from "../lib/tauri";
import { defaultSettings } from "../store/app-store";
import { parseIgnoredCharacterSet } from "../utils/typing";
import type { AppSettings, AppFont, EffectsIntensity, ReadFont, ProfileProgress, ThemeName } from "../types";

type SettingsSection = "appearance" | "reading" | "storage";

const IGNORED_CHAR_PRESETS = [
  { id: "quotes", label: "Quotation Marks", chars: ["\"", "'", "“", "”", "‘", "’"] },
  { id: "dashes", label: "Dashes & Hyphens", chars: ["-", "–", "—"] },
  { id: "brackets", label: "Parens & Brackets", chars: ["(", ")", "[", "]", "{", "}"] },
  { id: "colons", label: "Semicolons & Colons", chars: [";", ":"] },
  { id: "numbers", label: "Numbers (0–9)", chars: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"] },
] as const;

interface SettingsViewProps {
  isOpen: boolean;
  settings: AppSettings;
  profile: ProfileProgress | null;
  desktopReady: boolean;
  onClose: () => void;
  onChange: (settings: AppSettings) => void;
  onExportDatabase: () => void;
  onImportDatabase: () => void;
  onClearSessionHistory: () => void;
  onDeleteLibrary: () => void;
  onRefresh: () => Promise<void>;
  /** Opens the username/bio editor. */
  onEditProfile?: () => void;
}

export function SettingsView({
  isOpen,
  settings,
  profile,
  desktopReady,
  onClose,
  onChange,
  onExportDatabase,
  onImportDatabase,
  onClearSessionHistory,
  onDeleteLibrary,
  onRefresh,
  onEditProfile,
}: SettingsViewProps) {
  const [section, setSection] = useState<SettingsSection>("appearance");
  const themeEntries = useMemo(
    () => Object.entries(themeMap) as Array<[ThemeName, (typeof themeMap)[ThemeName]]>,
    [],
  );

  const defaultUnlocks = {
    draculaTheme: false,
    nordTheme: false,
    rosewoodTheme: false,
    mochaBlushTheme: false,
    nebulaDriftTheme: true,
    rainyWindowTheme: true,
    satinHeartTheme: true,
    everfrostSilenceTheme: true,
    smoothCaret: false,
    premiumTypography: false,
    customErrorColors: false,
    customSuccessColors: false,
  };
  const unlocks = { ...defaultUnlocks, ...profile?.unlocks };

  const activeIgnoredSet = useMemo(
    () => parseIgnoredCharacterSet(settings.ignoredCharacters),
    [settings.ignoredCharacters],
  );

  const toggleIgnoredPreset = (chars: readonly string[]) => {
    const next = new Set(activeIgnoredSet);
    const allEnabled = chars.every((ch) => next.has(ch));
    if (allEnabled) {
      chars.forEach((ch) => next.delete(ch));
    } else {
      chars.forEach((ch) => next.add(ch));
    }
    const serialized = Array.from(next)
      .map((c) => `"${c.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`)
      .join(", ");
    onChange({ ...settings, ignoredCharacters: serialized });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="settings-title"
      zIndexClassName="z-[90]"
      panelClassName="grid h-[min(860px,88vh)] w-full max-w-[1140px] overflow-hidden p-0 lg:grid-cols-[240px_minmax(0,1fr)]"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close settings"
        title="Close (Esc)"
        className="absolute right-5 top-5 z-30 inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
      >
        <CloseIcon size={16} />
      </button>

      {/* Sidebar */}
      <aside
        className={cn(
          "border-b border-[var(--border)] p-5 lg:border-b-0 lg:border-r",
          settings.theme === "frosted-glass" ||
            settings.theme === "rainy-window" ||
            settings.theme === "nebula-drift" ||
            settings.theme === "satin-heart" ||
            settings.theme === "everfrost-silence"
            ? "bg-[color-mix(in_srgb,var(--bg)_94%,transparent)]"
            : "bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)]",
        )}
      >
        <div className="pr-12 lg:pr-0">
          <p className="px-2 text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--text-muted)]">Preferences</p>
          <h2 id="settings-title" className="mt-1 px-2 text-2xl font-bold tracking-tight">
            Settings
          </h2>
        </div>

        <nav className="mt-6 flex gap-1.5 lg:flex-col">
          <SidebarButton active={section === "appearance"} onClick={() => setSection("appearance")}>
            Appearance
          </SidebarButton>
          <SidebarButton active={section === "reading"} onClick={() => setSection("reading")}>
            Reading & Typing
          </SidebarButton>
          <SidebarButton active={section === "storage"} onClick={() => setSection("storage")}>
            Data & Storage
          </SidebarButton>
        </nav>
      </aside>

      {/* Main Content */}
      <div className="overflow-y-auto p-6 lg:p-8 lg:pr-14">
        {section === "appearance" && (
          <div className="space-y-8">
            <SectionTitle title="Appearance" description="Customize themes, typography, motion effects, and feedback colors." />

            {/* Themes */}
            <div className="space-y-3">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--text-muted)]">Themes</p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {themeEntries.map(([key, theme]) => {
                  const locked =
                    (key === "dracula" && !unlocks.draculaTheme) ||
                    (key === "nord" && !unlocks.nordTheme) ||
                    (key === "rosewood" && !unlocks.rosewoodTheme) ||
                    (key === "mocha-blush" && !unlocks.mochaBlushTheme);

                  const unlockLevel =
                    key === "dracula" || key === "rosewood"
                      ? 10
                      : key === "nord" || key === "mocha-blush"
                        ? 15
                        : 0;

                  const isActive = settings.theme === key;

                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={locked}
                      onClick={() => onChange({ ...settings, theme: key })}
                      className={cn(
                        "group relative flex flex-col overflow-hidden rounded-[24px] border text-left transition-all duration-300 disabled:cursor-not-allowed",
                        isActive
                          ? "border-[var(--accent)] ring-2 ring-[var(--accent)]/40"
                          : "border-[var(--border)] bg-[var(--panel-soft)] hover:border-[var(--accent)]/50",
                      )}
                    >
                      <div
                        className="relative h-28 w-full overflow-hidden p-4"
                        style={{
                          background:
                            key === "frosted-glass"
                              ? "linear-gradient(135deg, #18181b 0%, #09090b 55%, #1c1917 100%)"
                              : theme.background,
                        }}
                      >
                        <div
                          className="absolute bottom-0 left-9 right-0 top-5 rounded-tl-2xl p-3.5 shadow-xl transition-transform duration-300 group-hover:-translate-x-0.5 group-hover:-translate-y-0.5"
                          style={{
                            background: theme.panel,
                            borderLeft: `1px solid ${theme.border}`,
                            borderTop: `1px solid ${theme.border}`,
                          }}
                        >
                          <div className="space-y-2.5">
                            <div className="h-2 w-14 rounded-full" style={{ background: theme.accent }} />
                            <div className="space-y-1.5">
                              <div className="h-1.5 w-full rounded-full" style={{ background: theme.text }} />
                              <div className="h-1.5 w-4/5 rounded-full" style={{ background: theme.text }} />
                              <div className="h-1.5 w-3/5 rounded-full opacity-50" style={{ background: theme.textMuted }} />
                            </div>
                            <div className="flex gap-1.5 pt-1">
                              <div className="h-2 w-2 rounded-full" style={{ background: theme.success }} />
                              <div className="h-2 w-2 rounded-full" style={{ background: theme.danger }} />
                            </div>
                          </div>
                        </div>

                        <div
                          className="absolute left-3.5 top-3.5 h-3 w-3 rounded-full"
                          style={{ background: theme.accent }}
                        />

                        {isActive && (
                          <div
                            className="absolute right-3.5 top-3.5 z-20 flex h-6 w-6 items-center justify-center rounded-full shadow-md"
                            style={{ background: theme.accent, color: theme.accentForeground }}
                          >
                            <CheckIcon size={13} />
                          </div>
                        )}

                        {locked && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-[2px]">
                            <span className="rounded-full border border-white/20 bg-black/60 px-3 py-1 text-xs font-bold text-white">
                              Unlocks at Lvl {unlockLevel}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between px-4 py-3">
                        <span
                          className={cn(
                            "text-xs font-bold",
                            isActive ? "text-[var(--accent)]" : "text-[var(--text)]",
                          )}
                        >
                          {theme.name}
                        </span>
                        {locked && unlockLevel > 0 && (
                          <span className="text-[11px] font-semibold text-[var(--text-muted)]">Lvl {unlockLevel}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Typography & Motion */}
            <div className="space-y-3">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--text-muted)]">
                Typography & Motion
              </p>
              <div className="liquid-glass-soft space-y-7 rounded-[28px] p-6 sm:p-7">
                <div className="space-y-3">
                  <p className="text-xs font-semibold text-[var(--text-muted)]">Typing Font (Monospace)</p>
                  <div className="grid gap-3.5 md:grid-cols-3">
                    <FontPreviewCard
                      label="JetBrains Mono"
                      value="jetbrains-mono"
                      active={settings.font === "jetbrains-mono"}
                      sample="The quick brown fox hits 87 WPM."
                      onClick={(font) => onChange({ ...settings, font: font as AppFont })}
                    />
                    <FontPreviewCard
                      label="Fira Code"
                      value="fira-code"
                      active={settings.font === "fira-code"}
                      sample="Pack my box with five dozen jugs."
                      locked={!unlocks.premiumTypography}
                      lockLabel="Lvl 15"
                      onClick={(font) => onChange({ ...settings, font: font as AppFont })}
                    />
                    <FontPreviewCard
                      label="Geist Mono"
                      value="geist-mono"
                      active={settings.font === "geist-mono"}
                      sample="Sphinx of black quartz, judge my vow."
                      onClick={(font) => onChange({ ...settings, font: font as AppFont })}
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <p className="text-xs font-semibold text-[var(--text-muted)]">Reading Font (Proportional)</p>
                  <div className="grid gap-3.5 md:grid-cols-3">
                    <FontPreviewCard
                      label="Atkinson Hyperlegible"
                      value="atkinson"
                      active={settings.readFont === "atkinson"}
                      sample="Designed for maximum character distinction."
                      onClick={(font) => onChange({ ...settings, readFont: font as ReadFont })}
                    />
                    <FontPreviewCard
                      label="Lexend"
                      value="lexend"
                      active={settings.readFont === "lexend"}
                      sample="Designed to reduce visual crowding while reading."
                      onClick={(font) => onChange({ ...settings, readFont: font as ReadFont })}
                    />
                    <FontPreviewCard
                      label="Inter"
                      value="inter"
                      active={settings.readFont === "inter"}
                      sample="Crisp contemporary sans-serif for clean pages."
                      onClick={(font) => onChange({ ...settings, readFont: font as ReadFont })}
                    />
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <SliderField
                    label="Reader Font Size"
                    value={settings.baseFontSize}
                    min={14}
                    max={24}
                    step={1}
                    format={(value) => `${value}px`}
                    onChange={(value) => onChange({ ...settings, baseFontSize: clamp(Math.round(value), 14, 24) })}
                  />

                  <SliderField
                    label="Reader Line Spacing"
                    value={settings.lineHeight}
                    min={1.2}
                    max={2}
                    step={0.05}
                    format={(value) => value.toFixed(2)}
                    onChange={(value) =>
                      onChange({ ...settings, lineHeight: clamp(Number(value.toFixed(2)), 1.2, 2) })
                    }
                  />
                </div>

                {/* Effects Intensity Control */}
                <div className="flex flex-col gap-4 rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-[var(--text)]">Visual & Particle Effects</p>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      Controls animated theme backdrops, lightning, keystroke particle trails, and confetti. Automatically turns off when macOS Reduce Motion is enabled.
                    </p>
                  </div>
                  <div className="inline-flex shrink-0 rounded-full border border-[var(--border)] bg-[var(--panel)] p-1">
                    {(["full", "subtle", "off"] as EffectsIntensity[]).map((level) => (
                      <button
                        key={level}
                        type="button"
                        onClick={() => onChange({ ...settings, effectsIntensity: level })}
                        className={cn(
                          "rounded-full px-3.5 py-1.5 text-xs font-semibold capitalize transition",
                          settings.effectsIntensity === level
                            ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                            : "text-[var(--text-muted)] hover:text-[var(--text)]",
                        )}
                      >
                        {level}
                      </button>
                    ))}
                  </div>
                </div>

                <ToggleRow
                  label="Smooth Caret"
                  description="Unlocks at Level 5 across all themes. Smoothly animates the typing caret between characters and enables themed caret trails."
                  checked={settings.smoothCaret && unlocks.smoothCaret}
                  disabled={!unlocks.smoothCaret}
                  badge={!unlocks.smoothCaret ? "Lvl 5" : undefined}
                  onChange={(checked) => onChange({ ...settings, smoothCaret: checked })}
                />
              </div>
            </div>

            {/* Custom Feedback Colors */}
            <div className="space-y-3">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--text-muted)]">Feedback Colors</p>
              <div className="liquid-glass-soft space-y-6 rounded-[28px] p-6 sm:p-7">
                <div className="grid gap-6 md:grid-cols-2">
                  <ColorPicker
                    label="Correct Character Color"
                    value={settings.successColor}
                    disabled={!unlocks.customSuccessColors}
                    levelLabel="Lvl 2"
                    onChange={(color) => onChange({ ...settings, successColor: color })}
                  />
                  <div className="flex flex-col justify-end">
                    <span className="mb-2 text-xs font-medium text-[var(--text-muted)]">Preview</span>
                    <div className="font-reader liquid-glass-soft flex h-12 items-center rounded-2xl px-5 text-sm">
                      <span>
                        Sphinx of <span style={{ color: "var(--success)" }}>black quartz</span>, judge my vow.
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <ColorPicker
                    label="Error Highlight Color"
                    value={settings.errorColor}
                    disabled={!unlocks.customErrorColors}
                    levelLabel="Lvl 10"
                    onChange={(color) => onChange({ ...settings, errorColor: color })}
                  />
                  <div className="flex flex-col justify-end">
                    <span className="mb-2 text-xs font-medium text-[var(--text-muted)]">Preview</span>
                    <div className="font-reader liquid-glass-soft flex h-12 items-center rounded-2xl px-5 text-sm">
                      <span>
                        Sphinx of black{" "}
                        <span
                          className="rounded-sm px-0.5"
                          style={{
                            backgroundColor: "color-mix(in srgb, var(--danger) 20%, transparent)",
                            color: "var(--danger)",
                            borderBottom: "2px solid var(--danger)",
                          }}
                        >
                          quartz
                        </span>
                        , judge my vow.
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...settings,
                        successColor: defaultSettings.successColor,
                        errorColor: defaultSettings.errorColor,
                      })
                    }
                    className="text-xs font-semibold text-[var(--text-muted)] transition hover:text-[var(--accent)]"
                  >
                    Reset to Theme Defaults
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {section === "reading" && (
          <div className="space-y-8">
            <SectionTitle title="Reading & Typing" description="Configure typing behavior, HUD focus, keyboard layout, and skipped punctuation." />

            <div className="liquid-glass-soft space-y-6 rounded-[28px] p-6 sm:p-7">
              <ToggleRow
                label="Focus Mode (Auto-Hide Reader HUD)"
                description="Gently fades the top and side navigation bars once you start typing, bringing them back whenever you move the mouse or press Esc."
                checked={settings.focusMode}
                onChange={(checked) => onChange({ ...settings, focusMode: checked })}
              />

              <ToggleRow
                label="Tab to Skip Word"
                description="Press Tab while typing a book or test to skip unfamiliar names or symbols without counting them toward WPM or errors."
                checked={settings.tabToSkip}
                onChange={(checked) => onChange({ ...settings, tabToSkip: checked })}
              />

              <SelectField
                label="Keyboard Layout (for Drift Heatmap)"
                value={settings.keyboardLayout}
                options={[
                  { value: "qwerty-us", label: keyboardLayoutPresets["qwerty-us"].name },
                  { value: "colemak", label: keyboardLayoutPresets.colemak.name },
                  { value: "dvorak", label: keyboardLayoutPresets.dvorak.name },
                  { value: "custom", label: "Custom" },
                ]}
                onValueChange={(value) => onChange({ ...settings, keyboardLayout: value })}
              />

              {settings.keyboardLayout === "custom" && (
                <label className="block space-y-2">
                  <span className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                    Custom Keyboard Layout Rows
                  </span>
                  <p className="text-xs text-[var(--text-muted)]">
                    Enter one row per line. Used by Analytics to render your keyboard heatmap and finger drift arrows.
                  </p>
                  <textarea
                    value={settings.customKeyboardLayout || ""}
                    onChange={(event) => onChange({ ...settings, customKeyboardLayout: event.target.value })}
                    rows={4}
                    placeholder={"1234567890-=\nqwertyuiop[]\\\nasdfghjkl;'\nzxcvbnm,./"}
                    className="w-full rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-3 font-mono text-sm outline-none transition focus:border-[var(--accent)]"
                  />
                </label>
              )}

              {/* Friendly Preset Chips for Ignored Characters */}
              <div className="space-y-3 pt-2">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                    Auto-Skipped Characters
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                    Selected character groups remain visible on the page for reading context, and the cursor skips past them while typing.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {IGNORED_CHAR_PRESETS.map((preset) => {
                    const enabled = preset.chars.every((ch) => activeIgnoredSet.has(ch));
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => toggleIgnoredPreset(preset.chars)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition",
                          enabled
                            ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                            : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]",
                        )}
                      >
                        {enabled && <CheckIcon size={12} />}
                        <span>{preset.label}</span>
                      </button>
                    );
                  })}
                  {activeIgnoredSet.size > 0 && (
                    <button
                      type="button"
                      onClick={() => onChange({ ...settings, ignoredCharacters: "" })}
                      className="rounded-full px-3 py-1.5 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--danger)]"
                    >
                      Clear All
                    </button>
                  )}
                </div>

                <label className="block pt-2">
                  <span className="text-xs font-medium text-[var(--text-muted)]">
                    Custom ignored characters (comma-separated or quoted)
                  </span>
                  <input
                    type="text"
                    value={settings.ignoredCharacters || ""}
                    onChange={(event) => onChange({ ...settings, ignoredCharacters: event.target.value })}
                    placeholder={`e.g. *, _, ~`}
                    className="mt-1.5 w-full rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-2.5 font-mono text-xs outline-none transition focus:border-[var(--accent)]"
                  />
                </label>
              </div>
            </div>
          </div>
        )}

        {section === "storage" && (
          <div className="space-y-8">
            <SectionTitle title="Data & Storage" description="Back up your local SQLite database, replay the tour, or reset history." />

            <div className="grid gap-4 md:grid-cols-2">
              {onEditProfile && (
                <StorageCard
                  title="Profile & Bio"
                  description={
                    settings.username || settings.profileBio
                      ? `Shown on your shareable Typing Passport${settings.username ? ` as ${settings.username}` : ""}.`
                      : "Add a username and a short bio or favorite quote for your shareable Typing Passport."
                  }
                  actionLabel="Edit Profile"
                  disabled={false}
                  onAction={onEditProfile}
                />
              )}
              <StorageCard
                title="Export Backup"
                description="Save a complete copy of your books, progress, and typing analytics."
                actionLabel="Export Database"
                disabled={!desktopReady}
                onAction={onExportDatabase}
              />
              <StorageCard
                title="Import Backup"
                description="Restore your library and stats from a previously exported SQLite file."
                actionLabel="Import Database"
                disabled={!desktopReady}
                onAction={onImportDatabase}
              />
              <StorageCard
                title="Interactive Tour"
                description="Walk through the quick 3-step introduction to TypeRead’s main workflows."
                actionLabel="Replay Tour"
                disabled={false}
                onAction={() => {
                  onClose();
                  triggerOnboardingReplay();
                }}
              />
            </div>

            <div className="liquid-glass-soft overflow-hidden rounded-[28px] border border-[color-mix(in_srgb,var(--danger)_32%,var(--border))]">
              <div className="bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] p-6">
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--danger)]">Danger Zone</p>
                <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                  Permanent actions affecting your local session history or imported library.
                </p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <Button variant="danger" onClick={onClearSessionHistory} disabled={!desktopReady}>
                    Clear Session History
                  </Button>
                  <Button variant="danger" onClick={onDeleteLibrary} disabled={!desktopReady}>
                    Delete Entire Library
                  </Button>
                  {import.meta.env.DEV && (
                    <Button
                      variant="secondary"
                      onClick={async () => {
                        try {
                          await api.gainOneLevel();
                          await onRefresh();
                        } catch (err) {
                          console.error("Failed to gain level:", err);
                        }
                      }}
                      disabled={!desktopReady}
                    >
                      Gain 1 Level (Dev)
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function SidebarButton({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-center rounded-2xl px-4 py-2.5 text-left text-xs font-semibold transition-all lg:w-full lg:text-sm",
        active
          ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm"
          : "text-[var(--text-muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--text)]",
      )}
    >
      {children}
    </button>
  );
}

function SectionTitle({ title, description }: { title: string; description: string }) {
  return (
    <div>
      <h3 className="text-2xl font-bold tracking-tight text-[var(--text)] sm:text-3xl">{title}</h3>
      <p className="mt-1.5 max-w-2xl text-sm text-[var(--text-muted)]">{description}</p>
    </div>
  );
}

function SelectField<T extends string>({
  label,
  value,
  options,
  onValueChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onValueChange: (value: T) => void;
}) {
  return (
    <label className="block space-y-2">
      <span className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--text-muted)]">{label}</span>
      <select
        value={value}
        onChange={(event) => onValueChange(event.target.value as T)}
        className="w-full cursor-pointer rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-3 text-sm outline-none transition focus:border-[var(--accent)]"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} className="bg-[var(--bg)] text-[var(--text)]">
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function FontPreviewCard({
  label,
  value,
  active,
  sample,
  locked = false,
  lockLabel,
  onClick,
}: {
  label: string;
  value: AppFont | ReadFont;
  active: boolean;
  sample: string;
  locked?: boolean;
  lockLabel?: string;
  onClick: (font: AppFont | ReadFont) => void;
}) {
  const previewFont =
    value === "fira-code"
      ? '"Fira Code Variable", "Fira Code", ui-monospace, monospace'
      : value === "geist-mono"
        ? '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace'
        : value === "jetbrains-mono"
          ? '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace'
          : value === "atkinson"
            ? '"Atkinson Hyperlegible", sans-serif'
            : value === "lexend"
              ? '"Lexend Variable", "Lexend", sans-serif'
              : '"Inter Variable", "Inter", sans-serif';

  return (
    <button
      type="button"
      disabled={locked}
      onClick={() => onClick(value)}
      className={cn(
        "liquid-glass-soft relative rounded-2xl border p-4 text-left transition-all disabled:cursor-not-allowed disabled:opacity-50",
        active
          ? "border-[var(--accent)] ring-2 ring-[var(--accent)]/35"
          : "border-[var(--border)] hover:border-[var(--accent)]/50",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className={cn("text-xs font-bold", active && "text-[var(--accent)]")}>{label}</p>
        {locked && lockLabel && (
          <span className="rounded-full bg-[var(--panel)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
            {lockLabel}
          </span>
        )}
      </div>
      <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]" style={{ fontFamily: previewFont }}>
        {sample}
      </p>
    </button>
  );
}

function SliderField({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block">
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="font-semibold text-[var(--text-muted)]">{label}</span>
        <span className="font-bold tabular-nums text-[var(--text)]">{format(value)}</span>
      </div>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-3 h-2 w-full cursor-pointer accent-[var(--accent)]"
      />
    </label>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  disabled = false,
  badge,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  badge?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-5 rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-5 py-4",
        disabled && "opacity-60",
      )}
    >
      <div>
        <div className="flex items-center gap-2">
          <p className="text-sm font-semibold text-[var(--text)]">{label}</p>
          {badge && (
            <span className="rounded-full border border-[var(--border)] bg-[var(--panel)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
              {badge}
            </span>
          )}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">{description}</p>
      </div>
      <button
        type="button"
        disabled={disabled}
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative h-7 w-12 shrink-0 rounded-full transition disabled:cursor-not-allowed",
          checked ? "bg-[var(--accent)]" : "bg-[color-mix(in_srgb,var(--text-muted)_38%,transparent)]",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all",
            checked ? "left-[22px]" : "left-0.5",
          )}
        />
      </button>
    </div>
  );
}

function StorageCard({
  title,
  description,
  actionLabel,
  disabled,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel: string;
  disabled: boolean;
  onAction: () => void;
}) {
  return (
    <div className="liquid-glass-soft flex flex-col justify-between rounded-[24px] p-5">
      <div>
        <p className="text-base font-semibold text-[var(--text)]">{title}</p>
        <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">{description}</p>
      </div>
      <Button className="mt-5 w-fit" variant="secondary" onClick={onAction} disabled={disabled}>
        {actionLabel}
      </Button>
    </div>
  );
}
