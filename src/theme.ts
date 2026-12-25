import type { AppFont, AppSettings, ReadFont, ThemeName } from "./types";

const DEFAULT_SUCCESS_COLOR = "#a6da95";
const DEFAULT_ERROR_COLORS = new Set(["#ed8796", "#aa3d2b"]);

function parseHexToRgb(color: string): [number, number, number] | null {
  const trimmed = color.trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch) {
    const raw = hexMatch[1];
    const full = raw.length === 3 ? raw.split("").map((ch) => ch + ch).join("") : raw;
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
    ];
  }
  const rgbMatch = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)/i.exec(trimmed);
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  return null;
}

function getRelativeLuminance(rgb: [number, number, number]): number {
  const linearize = (channel: number) => {
    const s = Math.max(0, Math.min(255, channel)) / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(rgb[0]) + 0.7152 * linearize(rgb[1]) + 0.0722 * linearize(rgb[2]);
}

function resolveContrastForeground(bgColor: string): string {
  const rgb = parseHexToRgb(bgColor);
  if (!rgb) {
    return "#ffffff";
  }
  const lum = getRelativeLuminance(rgb);
  const darkLum = getRelativeLuminance([0x11, 0x11, 0x18]);
  const whiteContrast = (1.0 + 0.05) / (lum + 0.05);
  const darkContrast = (Math.max(lum, darkLum) + 0.05) / (Math.min(lum, darkLum) + 0.05);
  return darkContrast >= whiteContrast ? "#111118" : "#ffffff";
}

let lastRequestedEffectsIntensity: AppSettings["effectsIntensity"] = "full";
let reducedMotionListenerAttached = false;

function getPrefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function ensureReducedMotionSync() {
  if (
    reducedMotionListenerAttached ||
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return;
  }
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  const sync = (matches: boolean) => {
    document.documentElement.setAttribute(
      "data-effects",
      matches ? "off" : (lastRequestedEffectsIntensity ?? "full"),
    );
  };
  mq.addEventListener("change", (event) => sync(event.matches));
  reducedMotionListenerAttached = true;
}

export interface ThemeDefinition {
  name: string;
  background: string;
  windowBackdrop?: string;
  panel: string;
  panelSoft: string;
  panelPopout: string;
  border: string;
  text: string;
  textMuted: string;
  textRead: string;
  accent: string;
  accentForeground: string;
  accentSoft: string;
  success: string;
  danger: string;
  shadow: string;
}

export const themeMap: Record<ThemeName, ThemeDefinition> = {
  "frosted-glass": {
    name: "Frosted Glass",
    background: "#0c0c0d",
    windowBackdrop: "rgba(12, 12, 13, 0.42)",
    panel: "rgba(26, 26, 28, 0.68)",
    panelSoft: "rgba(34, 34, 38, 0.54)",
    panelPopout: "rgba(18, 18, 20, 0.94)",
    border: "rgba(255, 255, 255, 0.10)",
    text: "#f4f4f5",
    textMuted: "#a1a1aa",
    textRead: "#d4d4d8",
    accent: "#e4e4e7",
    accentForeground: "#09090b",
    accentSoft: "rgba(255, 255, 255, 0.10)",
    success: "#86efac",
    danger: "#fca5a5",
    shadow: "rgba(0, 0, 0, 0.55)",
  },
  "catppuccin-macchiato": {
    name: "Catppuccin Macchiato",
    background: "#1e2030",
    panel: "rgba(36, 39, 58, 0.86)",
    panelSoft: "rgba(54, 58, 79, 0.72)",
    panelPopout: "rgba(36, 39, 58, 0.98)",
    border: "rgba(145, 215, 227, 0.16)",
    text: "#cad3f5",
    textMuted: "#a5adce",
    textRead: "#b8c0e0",
    accent: "#8aadf4",
    accentForeground: "#09090b",
    accentSoft: "rgba(138, 173, 244, 0.16)",
    success: "#a6da95",
    danger: "#ed8796",
    shadow: "rgba(0, 0, 0, 0.38)",
  },
  "gruvbox-dark": {
    name: "Gruvbox Dark",
    background: "#1d2021",
    panel: "rgba(40, 40, 40, 0.9)",
    panelSoft: "rgba(60, 56, 54, 0.74)",
    panelPopout: "rgba(40, 40, 40, 0.98)",
    border: "rgba(250, 189, 47, 0.16)",
    text: "#ebdbb2",
    textMuted: "#bdae93",
    textRead: "#d5c4a1",
    accent: "#fabd2f",
    accentForeground: "#141617",
    accentSoft: "rgba(250, 189, 47, 0.14)",
    success: "#b8bb26",
    danger: "#ff7664",
    shadow: "rgba(0, 0, 0, 0.44)",
  },
  sepia: {
    name: "Sepia",
    background: "#f4ead6",
    panel: "rgba(255, 250, 241, 0.92)",
    panelSoft: "rgba(241, 228, 198, 0.74)",
    panelPopout: "rgba(255, 250, 241, 0.98)",
    border: "rgba(111, 78, 55, 0.14)",
    text: "#352519",
    textMuted: "#6b4f38",
    textRead: "#4a3829",
    accent: "#8b4918",
    accentForeground: "#ffffff",
    accentSoft: "rgba(139, 73, 24, 0.12)",
    success: "#3c6631",
    danger: "#a63422",
    shadow: "rgba(120, 88, 54, 0.18)",
  },
  "e-paper": {
    name: "E‑Paper",
    background: "#e7dfd0",
    panel: "#f5eddb",
    panelSoft: "#ece2cd",
    panelPopout: "#f5eddb",
    border: "#c9bda5",
    text: "#2c271f",
    textMuted: "#645a49",
    textRead: "#2c271f",
    accent: "#2c271f",
    accentForeground: "#f5eddb",
    accentSoft: "#ded3bd",
    success: "#2c271f",
    danger: "#2c271f",
    shadow: "transparent",
  },
  "solarized-light": {
    name: "Solarized Light",
    background: "#fdf6e3",
    panel: "rgba(255, 251, 239, 0.94)",
    panelSoft: "rgba(238, 232, 213, 0.72)",
    panelPopout: "rgba(255, 251, 239, 0.98)",
    border: "rgba(38, 139, 210, 0.16)",
    text: "#073642",
    textMuted: "#50656c",
    textRead: "#2b444b",
    accent: "#1760a0",
    accentForeground: "#ffffff",
    accentSoft: "rgba(23, 96, 160, 0.11)",
    success: "#4d6b00",
    danger: "#b82222",
    shadow: "rgba(88, 110, 117, 0.16)",
  },
  dracula: {
    name: "Dracula",
    background: "#17181f",
    panel: "rgba(34, 36, 48, 0.9)",
    panelSoft: "rgba(52, 55, 71, 0.76)",
    panelPopout: "rgba(34, 36, 48, 0.98)",
    border: "rgba(189, 147, 249, 0.18)",
    text: "#f8f8f2",
    textMuted: "#b9b6d3",
    textRead: "#d1d1cc",
    accent: "#ffb86c",
    accentForeground: "#111218",
    accentSoft: "rgba(255, 184, 108, 0.15)",
    success: "#50fa7b",
    danger: "#ff7070",
    shadow: "rgba(10, 10, 18, 0.4)",
  },
  nord: {
    name: "Nord",
    background: "#111922",
    panel: "rgba(34, 44, 56, 0.9)",
    panelSoft: "rgba(59, 74, 93, 0.72)",
    panelPopout: "rgba(34, 44, 56, 0.98)",
    border: "rgba(136, 192, 208, 0.16)",
    text: "#e5eef6",
    textMuted: "#aab9cb",
    textRead: "#d8dee9",
    accent: "#88c0d0",
    accentForeground: "#0b1118",
    accentSoft: "rgba(136, 192, 208, 0.14)",
    success: "#a3be8c",
    danger: "#f48890",
    shadow: "rgba(6, 10, 16, 0.42)",
  },
  rosewood: {
    name: "Rosewood",
    background: "#2d2424",
    panel: "rgba(54, 43, 43, 0.88)",
    panelSoft: "rgba(74, 59, 59, 0.75)",
    panelPopout: "rgba(54, 43, 43, 0.98)",
    border: "rgba(255, 183, 197, 0.15)",
    text: "#fce4ec",
    textMuted: "#c8a9a9",
    textRead: "#e2c0c7",
    accent: "#ffb1b1",
    accentForeground: "#1f1616",
    accentSoft: "rgba(255, 177, 177, 0.18)",
    success: "#a8e6cf",
    danger: "#ff919a",
    shadow: "rgba(0, 0, 0, 0.4)",
  },
  "mocha-blush": {
    name: "Mocha Blush",
    background: "#4e342e",
    panel: "rgba(93, 64, 55, 0.88)",
    panelSoft: "rgba(121, 85, 72, 0.72)",
    panelPopout: "rgba(93, 64, 55, 0.98)",
    border: "rgba(244, 143, 177, 0.18)",
    text: "#fde4ec",
    textMuted: "#ebd0d3",
    textRead: "#f0cbd3",
    accent: "#fabad0",
    accentForeground: "#231411",
    accentSoft: "rgba(250, 186, 208, 0.18)",
    success: "#a5d6a7",
    danger: "#ffb6af",
    shadow: "rgba(38, 28, 25, 0.45)",
  },
  "nebula-drift": {
    name: "Nebula Drift",
    background: "#0a0b1e",
    panel: "rgba(15, 17, 45, 0.52)",
    panelSoft: "rgba(25, 28, 65, 0.22)",
    panelPopout: "rgba(15, 17, 45, 0.96)",
    border: "rgba(192, 132, 252, 0.12)",
    text: "#e0e0ff",
    textMuted: "#9ca8c2",
    textRead: "#c4c4e4",
    accent: "#c084fc",
    accentForeground: "#0d091c",
    accentSoft: "rgba(192, 132, 252, 0.15)",
    success: "#34d399",
    danger: "#f87171",
    shadow: "rgba(0, 0, 0, 0.5)",
  },
  "cat-cafe": {
    name: "Pixel Cat Café",
    background: "#302625",
    panel: "#40312e",
    panelSoft: "#493833",
    panelPopout: "#3b2d2a",
    border: "#74594c",
    text: "#fff1d7",
    textMuted: "#d9c1aa",
    textRead: "#e4ceb2",
    accent: "#f1bc86",
    accentForeground: "#342420",
    accentSoft: "#654838",
    success: "#b8cf99",
    danger: "#ffaeaa",
    shadow: "rgba(25, 15, 18, 0.42)",
  },
  "lily-pond": {
    name: "Pixel Lily Pond",
    background: "#14364f",
    panel: "#193b52",
    panelSoft: "#204863",
    panelPopout: "#143145",
    border: "#4a829e",
    text: "#eef8fc",
    textMuted: "#a2c9dc",
    textRead: "#cde5f0",
    accent: "#9ee079",
    accentForeground: "#0e2618",
    accentSoft: "#285469",
    success: "#86e6a8",
    danger: "#fcacb8",
    shadow: "rgba(7, 22, 36, 0.48)",
  },
  "rainy-window": {
    name: "Rainy Window",
    background: "#1e293b",
    panel: "rgba(36, 39, 58, 0.52)",
    panelSoft: "rgba(54, 58, 79, 0.22)",
    panelPopout: "rgba(36, 39, 58, 0.96)",
    border: "rgba(125, 180, 182, 0.16)",
    text: "#f1f5f9",
    textMuted: "#a8b8cc",
    textRead: "#cbd5e1",
    accent: "#7db4b6",
    accentForeground: "#0b141a",
    accentSoft: "rgba(125, 180, 182, 0.16)",
    success: "#7dd3fc",
    danger: "#fd8597",
    shadow: "rgba(0, 0, 0, 0.4)",
  },
  "satin-heart": {
    name: "Satin Heart",
    background: "#fff0f5",
    panel: "rgba(255, 255, 255, 0.62)",
    panelSoft: "rgba(255, 228, 235, 0.40)",
    panelPopout: "rgba(255, 248, 250, 0.97)",
    border: "rgba(220, 80, 120, 0.14)",
    text: "#431929",
    textMuted: "#7d4c5d",
    textRead: "#5c2f40",
    accent: "#b81e44",
    accentForeground: "#ffffff",
    accentSoft: "rgba(184, 30, 68, 0.11)",
    success: "#156a3f",
    danger: "#9f1239",
    shadow: "rgba(180, 100, 130, 0.12)",
  },
  "everfrost-silence": {
    name: "Winter Night",
    background: "#02040a",
    panel: "rgba(15, 23, 42, 0.52)",
    panelSoft: "rgba(15, 23, 42, 0.24)",
    panelPopout: "rgba(15, 23, 42, 0.95)",
    border: "rgba(186, 230, 253, 0.12)",
    text: "#f8fafc",
    textMuted: "#94a3b8",
    textRead: "#bae6fd",
    accent: "#bae6fd",
    accentForeground: "#040d1a",
    accentSoft: "rgba(186, 230, 253, 0.15)",
    success: "#38bdf8",
    danger: "#fb7185",
    shadow: "rgba(0, 0, 0, 0.55)",
  },
};

export const DEFAULT_THEME_NAME: ThemeName = "frosted-glass";

const fontFamilyMap: Record<AppFont, string> = {
  "jetbrains-mono": '"JetBrains Mono Variable", "JetBrains Mono"',
  "fira-code": '"Fira Code Variable", "Fira Code"',
  "geist-mono": '"Geist Mono Variable", "Geist Mono"',
  "atkinson-mono": '"Atkinson Hyperlegible Mono Variable"',
  "open-dyslexic-mono": '"OpenDyslexic Mono"',
};

const readFontFamilyMap: Record<ReadFont, string> = {
  atkinson: '"Atkinson Hyperlegible"',
  lexend: '"Lexend Variable", "Lexend"',
  inter: '"Inter Variable", "Inter"',
  "open-dyslexic": '"OpenDyslexic"',
  georgia: 'Georgia, "Times New Roman", serif',
};

export const typingFontLabels: Record<AppFont, { full: string; short: string }> = {
  "jetbrains-mono": { full: "JetBrains Mono", short: "JetBrains" },
  "fira-code": { full: "Fira Code", short: "Fira Code" },
  "geist-mono": { full: "Geist Mono", short: "Geist" },
  "atkinson-mono": { full: "Atkinson Hyperlegible Mono", short: "Atkinson Mono" },
  "open-dyslexic-mono": { full: "OpenDyslexic Mono", short: "OpenDyslexic Mono" },
};

export const readingFontLabels: Record<ReadFont, { full: string; short: string }> = {
  atkinson: { full: "Atkinson Hyperlegible", short: "Atkinson" },
  lexend: { full: "Lexend", short: "Lexend" },
  inter: { full: "Inter", short: "Inter" },
  "open-dyslexic": { full: "OpenDyslexic", short: "OpenDyslexic" },
  georgia: { full: "Georgia", short: "Georgia" },
};

export function resolveMonoFontStack(font: AppFont) {
  return `${fontFamilyMap[font] ?? fontFamilyMap["jetbrains-mono"]}, ui-monospace, monospace`;
}

export function resolveReadFontStack(font: ReadFont) {
  if (font === "georgia") return readFontFamilyMap.georgia;
  return `${readFontFamilyMap[font] ?? readFontFamilyMap.inter}, system-ui, -apple-system, sans-serif`;
}

export function resolveReaderFontStack(settings: AppSettings, mode = settings.interactionMode) {
  return mode === "read" ? resolveReadFontStack(settings.readFont) : resolveMonoFontStack(settings.font);
}

const WINDOWS_MICA_BACKDROP_TINT = "rgba(12, 12, 13, 0.06)";

function isWindowsPlatform(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /Win/i.test(navigator.platform || navigator.userAgent || "")
  );
}

export function applyTheme(settings: AppSettings) {
  const theme = themeMap[settings.theme] ?? themeMap[DEFAULT_THEME_NAME];
  const root = document.documentElement;
  const windowBackdrop =
    settings.theme === "frosted-glass" && isWindowsPlatform()
      ? WINDOWS_MICA_BACKDROP_TINT
      : (theme.windowBackdrop ?? theme.background);

  root.style.setProperty("--bg", theme.background);
  root.style.setProperty("--window-bg", windowBackdrop);
  root.style.setProperty("--panel", theme.panel);
  root.style.setProperty("--panel-soft", theme.panelSoft);
  root.style.setProperty("--panel-popout", theme.panelPopout);
  root.style.setProperty("--border", theme.border);
  root.style.setProperty("--text", theme.text);
  root.style.setProperty("--text-muted", theme.textMuted);
  root.style.setProperty("--text-read", theme.textRead);
  root.style.setProperty("--accent", theme.accent);
  root.style.setProperty("--accent-fg", theme.accentForeground);
  root.style.setProperty("--accent-soft", theme.accentSoft);
  const successColor =
    settings.successColor && settings.successColor.toLowerCase() !== DEFAULT_SUCCESS_COLOR
      ? settings.successColor
      : theme.success;
  const errorColor =
    settings.errorColor && !DEFAULT_ERROR_COLORS.has(settings.errorColor.toLowerCase())
      ? settings.errorColor
      : theme.danger;

  root.style.setProperty("--success", successColor);
  root.style.setProperty("--danger", errorColor);
  root.style.setProperty("--danger-fg", resolveContrastForeground(errorColor));
  root.style.setProperty("--shadow", theme.shadow);

  // Keep UI chrome decoupled in Inter while scoping reader/typing typography to --reader-font-*
  root.style.setProperty("--font-ui", '"Inter Variable", "Inter", system-ui, -apple-system, sans-serif');
  root.style.setProperty("--reader-font-main", resolveReaderFontStack(settings));
  root.style.setProperty("--reader-font-size", `${settings.baseFontSize}px`);
  root.style.setProperty("--reader-line-height", settings.lineHeight.toString());
  root.setAttribute("data-theme", settings.theme);
  lastRequestedEffectsIntensity = settings.effectsIntensity ?? "full";
  ensureReducedMotionSync();
  root.setAttribute(
    "data-effects",
    getPrefersReducedMotion() ? "off" : lastRequestedEffectsIntensity,
  );
}
