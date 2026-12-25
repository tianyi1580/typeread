import type { BackdropMode } from "../components/ThemeBackdropCanvas";

export type AsciiThemeMood =
  | "book"
  | "rain"
  | "snow"
  | "nebula"
  | "satin"
  | "cat-cafe"
  | "lily-pond"
  | "study";

export interface ShowcaseTheme {
  id: string;
  name: string;
  tagline: string;
  animated?: BackdropMode;
  pixelScene?: boolean;
  unlockLevel?: number;
  swatchGradient?: string;
  asciiMood: AsciiThemeMood;
  background: string;
  panel: string;
  panelSoft: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  accentForeground: string;
  success: string;
  danger: string;
  isLight?: boolean;
}

/**
 * All 16 authentic TypeRead themes synced directly with src/theme.ts,
 * ordered with E‑Paper first as the signature Living Book opening atmosphere.
 */
export const TYPEREAD_THEMES: ShowcaseTheme[] = [
  {
    id: "e-paper",
    name: "E‑Paper",
    tagline: "Monochrome matte ink",
    asciiMood: "book",
    background: "#e7dfd0",
    panel: "#f5eddb",
    panelSoft: "#ece2cd",
    border: "#c9bda5",
    text: "#2c271f",
    textMuted: "#645a49",
    accent: "#2c271f",
    accentForeground: "#f5eddb",
    success: "#2c271f",
    danger: "#2c271f",
    isLight: true,
  },
  {
    id: "sepia",
    name: "Sepia",
    tagline: "Warm paper",
    asciiMood: "book",
    background: "#f4ead6",
    panel: "rgba(255, 250, 241, 0.92)",
    panelSoft: "rgba(241, 228, 198, 0.74)",
    border: "rgba(111, 78, 55, 0.14)",
    text: "#352519",
    textMuted: "#6b4f38",
    accent: "#8b4918",
    accentForeground: "#ffffff",
    success: "#3c6631",
    danger: "#a63422",
    isLight: true,
  },
  {
    id: "rainy-window",
    name: "Rainy Window",
    tagline: "Falling rain",
    animated: "rain",
    swatchGradient:
      "linear-gradient(155deg, rgba(125,180,182,0.22) 0%, rgba(30,41,59,0) 55%), repeating-linear-gradient(96deg, transparent 0 11px, rgba(125,180,182,0.14) 11px 12px)",
    asciiMood: "rain",
    background: "#1e293b",
    panel: "rgba(36, 39, 58, 0.52)",
    panelSoft: "rgba(54, 58, 79, 0.22)",
    border: "rgba(125, 180, 182, 0.16)",
    text: "#f1f5f9",
    textMuted: "#a8b8cc",
    accent: "#7db4b6",
    accentForeground: "#0b141a",
    success: "#7dd3fc",
    danger: "#fd8597",
  },
  {
    id: "everfrost-silence",
    name: "Winter Night",
    tagline: "Falling snow",
    animated: "snow",
    swatchGradient:
      "radial-gradient(circle at 22% 24%, rgba(248,250,252,0.34) 0 1.5px, transparent 2px), radial-gradient(circle at 72% 38%, rgba(186,230,253,0.32) 0 2px, transparent 2.5px), radial-gradient(circle at 52% 76%, rgba(248,250,252,0.24) 0 1.5px, transparent 2px), linear-gradient(160deg, rgba(56,189,248,0.18), rgba(2,4,10,0))",
    asciiMood: "snow",
    background: "#02040a",
    panel: "rgba(15, 23, 42, 0.52)",
    panelSoft: "rgba(15, 23, 42, 0.24)",
    border: "rgba(186, 230, 253, 0.12)",
    text: "#f8fafc",
    textMuted: "#94a3b8",
    accent: "#bae6fd",
    accentForeground: "#040d1a",
    success: "#38bdf8",
    danger: "#fb7185",
  },
  {
    id: "cat-cafe",
    name: "Pixel Cat Café",
    tagline: "Espresso & purrs",
    pixelScene: true,
    asciiMood: "cat-cafe",
    background: "#302625",
    panel: "#40312e",
    panelSoft: "#493833",
    border: "#74594c",
    text: "#fff1d7",
    textMuted: "#d9c1aa",
    accent: "#f1bc86",
    accentForeground: "#342420",
    success: "#b8cf99",
    danger: "#ffaeaa",
  },
  {
    id: "lily-pond",
    name: "Pixel Lily Pond",
    tagline: "Clear pond, koi & frogs",
    pixelScene: true,
    asciiMood: "lily-pond",
    background: "#14364f",
    panel: "#193b52",
    panelSoft: "#204863",
    border: "#4a829e",
    text: "#eef8fc",
    textMuted: "#a2c9dc",
    accent: "#9ee079",
    accentForeground: "#0e2618",
    success: "#86e6a8",
    danger: "#fcacb8",
  },
  {
    id: "frosted-glass",
    name: "Frosted Glass",
    tagline: "Translucent dark",
    asciiMood: "study",
    background: "#0c0c0d",
    panel: "rgba(26, 26, 28, 0.68)",
    panelSoft: "rgba(34, 34, 38, 0.54)",
    border: "rgba(255, 255, 255, 0.10)",
    text: "#f4f4f5",
    textMuted: "#a1a1aa",
    accent: "#e4e4e7",
    accentForeground: "#09090b",
    success: "#86efac",
    danger: "#fca5a5",
  },
  {
    id: "catppuccin-macchiato",
    name: "Catppuccin Macchiato",
    tagline: "Soft indigo",
    asciiMood: "study",
    background: "#1e2030",
    panel: "rgba(36, 39, 58, 0.86)",
    panelSoft: "rgba(54, 58, 79, 0.72)",
    border: "rgba(145, 215, 227, 0.16)",
    text: "#cad3f5",
    textMuted: "#a5adce",
    accent: "#8aadf4",
    accentForeground: "#09090b",
    success: "#a6da95",
    danger: "#ed8796",
  },
  {
    id: "nebula-drift",
    name: "Nebula Drift",
    tagline: "Drifting stars",
    animated: "nebula",
    swatchGradient:
      "radial-gradient(circle at 24% 30%, rgba(147,51,234,0.34), transparent 62%), radial-gradient(circle at 78% 72%, rgba(37,99,235,0.28), transparent 60%)",
    asciiMood: "nebula",
    background: "#0a0b1e",
    panel: "rgba(15, 17, 45, 0.52)",
    panelSoft: "rgba(25, 28, 65, 0.22)",
    border: "rgba(192, 132, 252, 0.12)",
    text: "#e0e0ff",
    textMuted: "#9ca8c2",
    accent: "#c084fc",
    accentForeground: "#0d091c",
    success: "#34d399",
    danger: "#f87171",
  },
  {
    id: "gruvbox-dark",
    name: "Gruvbox Dark",
    tagline: "Warm charcoal",
    asciiMood: "study",
    background: "#1d2021",
    panel: "rgba(40, 40, 40, 0.9)",
    panelSoft: "rgba(60, 56, 54, 0.74)",
    border: "rgba(250, 189, 47, 0.16)",
    text: "#ebdbb2",
    textMuted: "#bdae93",
    accent: "#fabd2f",
    accentForeground: "#141617",
    success: "#b8bb26",
    danger: "#ff7664",
  },
  {
    id: "solarized-light",
    name: "Solarized Light",
    tagline: "Soft cream",
    asciiMood: "book",
    background: "#fdf6e3",
    panel: "rgba(255, 251, 239, 0.94)",
    panelSoft: "rgba(238, 232, 213, 0.72)",
    border: "rgba(38, 139, 210, 0.16)",
    text: "#073642",
    textMuted: "#50656c",
    accent: "#1760a0",
    accentForeground: "#ffffff",
    success: "#4d6b00",
    danger: "#b82222",
    isLight: true,
  },
  {
    id: "satin-heart",
    name: "Satin Heart",
    tagline: "Floating hearts",
    animated: "satin",
    swatchGradient:
      "radial-gradient(circle at 20% 28%, rgba(255,105,180,0.22), transparent 58%), radial-gradient(circle at 82% 76%, rgba(232,55,90,0.16), transparent 56%)",
    asciiMood: "satin",
    background: "#fff0f5",
    panel: "rgba(255, 255, 255, 0.62)",
    panelSoft: "rgba(255, 228, 235, 0.40)",
    border: "rgba(220, 80, 120, 0.14)",
    text: "#431929",
    textMuted: "#7d4c5d",
    accent: "#b81e44",
    accentForeground: "#ffffff",
    success: "#156a3f",
    danger: "#9f1239",
    isLight: true,
  },
  {
    id: "nord",
    name: "Nord",
    tagline: "Cool slate",
    unlockLevel: 15,
    asciiMood: "snow",
    background: "#111922",
    panel: "rgba(34, 44, 56, 0.9)",
    panelSoft: "rgba(59, 74, 93, 0.72)",
    border: "rgba(136, 192, 208, 0.16)",
    text: "#e5eef6",
    textMuted: "#aab9cb",
    accent: "#88c0d0",
    accentForeground: "#0b1118",
    success: "#a3be8c",
    danger: "#f48890",
  },
  {
    id: "dracula",
    name: "Dracula",
    tagline: "Deep violet",
    unlockLevel: 10,
    asciiMood: "study",
    background: "#17181f",
    panel: "rgba(34, 36, 48, 0.9)",
    panelSoft: "rgba(52, 55, 71, 0.76)",
    border: "rgba(189, 147, 249, 0.18)",
    text: "#f8f8f2",
    textMuted: "#b9b6d3",
    accent: "#ffb86c",
    accentForeground: "#111218",
    success: "#50fa7b",
    danger: "#ff7070",
  },
  {
    id: "rosewood",
    name: "Rosewood",
    tagline: "Muted rose",
    unlockLevel: 10,
    asciiMood: "book",
    background: "#2d2424",
    panel: "rgba(54, 43, 43, 0.88)",
    panelSoft: "rgba(74, 59, 59, 0.75)",
    border: "rgba(255, 183, 197, 0.15)",
    text: "#fce4ec",
    textMuted: "#c8a9a9",
    accent: "#ffb1b1",
    accentForeground: "#1f1616",
    success: "#a8e6cf",
    danger: "#ff919a",
  },
  {
    id: "mocha-blush",
    name: "Mocha Blush",
    tagline: "Warm cocoa",
    unlockLevel: 15,
    asciiMood: "cat-cafe",
    background: "#4e342e",
    panel: "rgba(93, 64, 55, 0.88)",
    panelSoft: "rgba(121, 85, 72, 0.72)",
    border: "rgba(244, 143, 177, 0.18)",
    text: "#fde4ec",
    textMuted: "#ebd0d3",
    accent: "#fabad0",
    accentForeground: "#231411",
    success: "#a5d6a7",
    danger: "#ffb6af",
  },
];

export const DEFAULT_SITE_THEME = TYPEREAD_THEMES[0]; // E‑Paper

export function applySiteTheme(theme: ShowcaseTheme) {
  const root = document.documentElement;
  root.setAttribute("data-theme", theme.id);
  root.style.setProperty("--tr-bg", theme.background);
  root.style.setProperty("--tr-surface", theme.panel);
  root.style.setProperty("--tr-surface-soft", theme.panelSoft);
  root.style.setProperty("--tr-border", theme.border);
  root.style.setProperty("--tr-text", theme.text);
  root.style.setProperty("--tr-muted", theme.textMuted);
  root.style.setProperty("--tr-accent", theme.accent);
  root.style.setProperty("--tr-accent-fg", theme.accentForeground);
  root.style.setProperty("--tr-success", theme.success);
  root.style.setProperty("--tr-danger", theme.danger);
  root.style.setProperty("--tr-ghost", theme.isLight ? "#b45309" : "#fbbf24");
  root.style.setProperty(
    "--tr-spine-shadow",
    theme.isLight ? "rgba(44, 39, 31, 0.095)" : "rgba(0, 0, 0, 0.42)",
  );
  root.style.setProperty(
    "--tr-spine-shadow-mid",
    theme.isLight ? "rgba(44, 39, 31, 0.03)" : "rgba(0, 0, 0, 0.14)",
  );
  root.style.setProperty("--tr-grain-opacity", theme.isLight ? "0.045" : "0.03");
  root.style.setProperty(
    "--tr-elev-shadow",
    theme.isLight
      ? "0 28px 70px -28px rgba(44, 39, 31, 0.24)"
      : "0 32px 84px -24px rgba(0, 0, 0, 0.72)",
  );

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme.background);
  }
}
