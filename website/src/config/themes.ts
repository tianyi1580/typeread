export interface ShowcaseTheme {
  id: string;
  name: string;
  tagline: string;
  animated?: "rain" | "snow" | "nebula" | "satin";
  background: string;
  panel: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  success: string;
  danger: string;
  isLight?: boolean;
}

/**
 * Curated exact tokens from TypeRead's desktop src/theme.ts so the website
 * showcases the authentic color systems users live in inside the app.
 */
export const TYPEREAD_THEMES: ShowcaseTheme[] = [
  {
    id: "frosted-glass",
    name: "Frosted Glass",
    tagline: "Translucent glass",
    background: "#0c0c0d",
    panel: "rgba(26, 26, 28, 0.86)",
    border: "rgba(255, 255, 255, 0.12)",
    text: "#f4f4f5",
    textMuted: "#a1a1aa",
    accent: "#e4e4e7",
    success: "#86efac",
    danger: "#fca5a5",
  },
  {
    id: "rainy-window",
    name: "Rainy Window",
    tagline: "Animated rain",
    animated: "rain",
    background: "#162030",
    panel: "rgba(30, 41, 59, 0.72)",
    border: "rgba(125, 180, 182, 0.24)",
    text: "#f1f5f9",
    textMuted: "#a8b8cc",
    accent: "#7db4b6",
    success: "#7dd3fc",
    danger: "#fb7185",
  },
  {
    id: "everfrost-silence",
    name: "Winter Night",
    tagline: "Drifting snow",
    animated: "snow",
    background: "#02040a",
    panel: "rgba(15, 23, 42, 0.68)",
    border: "rgba(186, 230, 253, 0.20)",
    text: "#f8fafc",
    textMuted: "#94a3b8",
    accent: "#bae6fd",
    success: "#38bdf8",
    danger: "#fb7185",
  },
  {
    id: "sepia",
    name: "Sepia",
    tagline: "Warm book paper",
    background: "#f4ead6",
    panel: "rgba(255, 250, 241, 0.94)",
    border: "rgba(111, 78, 55, 0.20)",
    text: "#352519",
    textMuted: "#6b4f38",
    accent: "#9e5722",
    success: "#3f6a34",
    danger: "#a63422",
    isLight: true,
  },
  {
    id: "catppuccin-macchiato",
    name: "Catppuccin",
    tagline: "Macchiato pastel",
    background: "#1e2030",
    panel: "rgba(36, 39, 58, 0.90)",
    border: "rgba(138, 173, 244, 0.22)",
    text: "#cad3f5",
    textMuted: "#a5adce",
    accent: "#8aadf4",
    success: "#a6da95",
    danger: "#ed8796",
  },
  {
    id: "nebula-drift",
    name: "Nebula Drift",
    tagline: "Animated stars",
    animated: "nebula",
    background: "#0a0b1e",
    panel: "rgba(15, 17, 45, 0.72)",
    border: "rgba(192, 132, 252, 0.22)",
    text: "#e0e0ff",
    textMuted: "#9ca8c2",
    accent: "#c084fc",
    success: "#34d399",
    danger: "#f87171",
  },
  {
    id: "gruvbox-dark",
    name: "Gruvbox Dark",
    tagline: "Retro charcoal",
    background: "#1d2021",
    panel: "rgba(40, 40, 40, 0.92)",
    border: "rgba(250, 189, 47, 0.22)",
    text: "#ebdbb2",
    textMuted: "#bdae93",
    accent: "#fabd2f",
    success: "#b8bb26",
    danger: "#fc5d4a",
  },
  {
    id: "nord",
    name: "Nord",
    tagline: "Arctic slate & frost cyan",
    background: "#111922",
    panel: "rgba(34, 44, 56, 0.92)",
    border: "rgba(136, 192, 208, 0.22)",
    text: "#e5eef6",
    textMuted: "#aab9cb",
    accent: "#88c0d0",
    success: "#a3be8c",
    danger: "#ef6b73",
  },
  {
    id: "dracula",
    name: "Dracula",
    tagline: "Midnight violet & warm amber",
    background: "#17181f",
    panel: "rgba(34, 36, 48, 0.92)",
    border: "rgba(189, 147, 249, 0.22)",
    text: "#f8f8f2",
    textMuted: "#b9b6d3",
    accent: "#ffb86c",
    success: "#50fa7b",
    danger: "#ff5555",
  },
  {
    id: "satin-heart",
    name: "Satin Heart",
    tagline: "Animated soft rose daylight",
    animated: "satin",
    background: "#fff0f5",
    panel: "rgba(255, 255, 255, 0.80)",
    border: "rgba(220, 80, 120, 0.20)",
    text: "#431929",
    textMuted: "#7d4c5d",
    accent: "#d62952",
    success: "#187747",
    danger: "#9f1239",
    isLight: true,
  },
  {
    id: "solarized-light",
    name: "Solarized Light",
    tagline: "Crisp sunlit parchment",
    background: "#fdf6e3",
    panel: "rgba(255, 251, 239, 0.94)",
    border: "rgba(38, 139, 210, 0.20)",
    text: "#073642",
    textMuted: "#586e75",
    accent: "#1d70b8",
    success: "#4d6b00",
    danger: "#c92a2a",
    isLight: true,
  },
  {
    id: "rosewood",
    name: "Rosewood",
    tagline: "Velvet burgundy & blush",
    background: "#2d2424",
    panel: "rgba(54, 43, 43, 0.90)",
    border: "rgba(255, 183, 197, 0.20)",
    text: "#fce4ec",
    textMuted: "#c8a9a9",
    accent: "#ffb1b1",
    success: "#a8e6cf",
    danger: "#ff8b94",
  },
  {
    id: "mocha-blush",
    name: "Mocha Blush",
    tagline: "Roasted espresso & rose",
    background: "#4e342e",
    panel: "rgba(93, 64, 55, 0.90)",
    border: "rgba(244, 143, 177, 0.22)",
    text: "#fde4ec",
    textMuted: "#e0b8bc",
    accent: "#f8a8c4",
    success: "#a5d6a7",
    danger: "#ffa299",
  },
];

export const HERO_THEMES = [
  TYPEREAD_THEMES[0], // Frosted Glass
  TYPEREAD_THEMES[3], // Sepia
  TYPEREAD_THEMES[1], // Rainy Window (animated rain)
  TYPEREAD_THEMES[2], // Winter Night (animated snow)
  TYPEREAD_THEMES[4], // Catppuccin
];
