import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        serif: ['"Newsreader Variable"', '"Newsreader"', "Georgia", '"Times New Roman"', "serif"],
        georgia: ["Georgia", '"Times New Roman"', "serif"],
        sans: ['"Inter Variable"', '"Inter"', "system-ui", "-apple-system", "sans-serif"],
        mono: ['"JetBrains Mono Variable"', '"JetBrains Mono"', "ui-monospace", "monospace"],
        fira: ['"Fira Code Variable"', '"Fira Code"', "ui-monospace", "monospace"],
        geist: ['"Geist Mono Variable"', '"Geist Mono"', "ui-monospace", "monospace"],
        atkinson: ['"Atkinson Hyperlegible"', "system-ui", "sans-serif"],
        lexend: ['"Lexend Variable"', '"Lexend"', "system-ui", "sans-serif"],
      },
      colors: {
        desk: "color-mix(in srgb, var(--tr-bg) calc(<alpha-value> * 100%), transparent)",
        leaf: "color-mix(in srgb, var(--tr-surface) calc(<alpha-value> * 100%), transparent)",
        "leaf-soft": "color-mix(in srgb, var(--tr-surface-soft) calc(<alpha-value> * 100%), transparent)",
        rule: "color-mix(in srgb, var(--tr-border) calc(<alpha-value> * 100%), transparent)",
        ink: "color-mix(in srgb, var(--tr-text) calc(<alpha-value> * 100%), transparent)",
        "ink-muted": "color-mix(in srgb, var(--tr-muted) calc(<alpha-value> * 100%), transparent)",
        accent: "color-mix(in srgb, var(--tr-accent) calc(<alpha-value> * 100%), transparent)",
        "accent-fg": "color-mix(in srgb, var(--tr-accent-fg) calc(<alpha-value> * 100%), transparent)",
        success: "color-mix(in srgb, var(--tr-success) calc(<alpha-value> * 100%), transparent)",
        danger: "color-mix(in srgb, var(--tr-danger) calc(<alpha-value> * 100%), transparent)",
      },
    },
  },
  plugins: [],
} satisfies Config;
