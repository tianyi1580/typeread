import { describe, expect, it } from "vitest";
import { themeMap } from "../theme";
import { THEME_NAMES, type ThemeName } from "../types";
import { TYPEREAD_THEMES } from "../../website/src/config/themes";

type Rgba = [number, number, number, number];
type Rgb = [number, number, number];

function parseColor(color: string): Rgba {
  const trimmed = color.trim();
  if (trimmed === "transparent") {
    return [0, 0, 0, 0];
  }
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
      1,
    ];
  }
  const rgbMatch = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/i.exec(trimmed);
  if (rgbMatch) {
    return [
      Number(rgbMatch[1]),
      Number(rgbMatch[2]),
      Number(rgbMatch[3]),
      rgbMatch[4] === undefined ? 1 : Number(rgbMatch[4]),
    ];
  }
  throw new Error(`Unsupported color format: ${color}`);
}

function compositeOver(foreground: string, backdrop: Rgb): Rgb {
  const [r, g, b, a] = parseColor(foreground);
  return [
    r * a + backdrop[0] * (1 - a),
    g * a + backdrop[1] * (1 - a),
    b * a + backdrop[2] * (1 - a),
  ];
}

function relativeLuminance([r, g, b]: Rgb): number {
  const linearize = (channel: number) => {
    const s = Math.max(0, Math.min(255, channel)) / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(foreground: string, surface: Rgb): number {
  const fgRgb = compositeOver(foreground, surface);
  const l1 = relativeLuminance(fgRgb);
  const l2 = relativeLuminance(surface);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("WCAG AA theme contrast (>= 4.5:1)", () => {
  it("passes >= 4.5:1 for all 16 desktop themes across background, panel, panelSoft, panelPopout, accentSoft, and accentForeground/accent", () => {
    const failures: string[] = [];

    for (const themeName of THEME_NAMES) {
      const theme = themeMap[themeName];
      const baseRgb = parseColor(theme.background).slice(0, 3) as Rgb;
      const surfaces: Array<[string, Rgb]> = [
        ["background", baseRgb],
        ["panel", compositeOver(theme.panel, baseRgb)],
        ["panelSoft", compositeOver(theme.panelSoft, baseRgb)],
        ["panelPopout", compositeOver(theme.panelPopout, baseRgb)],
        ["accentSoft", compositeOver(theme.accentSoft, baseRgb)],
      ];
      const foregroundKeys = ["text", "textMuted", "textRead", "accent", "success", "danger"] as const;

      for (const [surfaceName, surfaceRgb] of surfaces) {
        for (const fgKey of foregroundKeys) {
          const ratio = contrastRatio(theme[fgKey], surfaceRgb);
          if (ratio < 4.5) {
            failures.push(`${themeName}: ${fgKey} (${theme[fgKey]}) on ${surfaceName} = ${ratio.toFixed(2)}:1`);
          }
        }
      }

      const accentSurface = parseColor(theme.accent).slice(0, 3) as Rgb;
      const accentFgRatio = contrastRatio(theme.accentForeground, accentSurface);
      if (accentFgRatio < 4.5) {
        failures.push(
          `${themeName}: accentForeground (${theme.accentForeground}) on accent (${theme.accent}) = ${accentFgRatio.toFixed(2)}:1`,
        );
      }
    }

    expect(failures).toEqual([]);
  });

  it("keeps website themes >= 4.5:1 and synced with src/theme.ts core tokens", () => {
    const failures: string[] = [];

    for (const siteTheme of TYPEREAD_THEMES) {
      const desktopId = (siteTheme.id === "winter-night" ? "everfrost-silence" : siteTheme.id) as ThemeName;
      const desktopTheme = themeMap[desktopId];
      expect(desktopTheme).toBeDefined();

      // Website non-epaper themes stay aligned with desktop theme accent/danger/success/textMuted adjustments.
      if (desktopId !== "e-paper") {
        expect(siteTheme.accent).toBe(desktopTheme.accent);
        expect(siteTheme.accentForeground).toBe(desktopTheme.accentForeground);
        expect(siteTheme.success).toBe(desktopTheme.success);
        expect(siteTheme.danger).toBe(desktopTheme.danger);
        expect(siteTheme.textMuted).toBe(desktopTheme.textMuted);
      }

      const baseRgb = parseColor(siteTheme.background).slice(0, 3) as Rgb;
      const surfaces: Array<[string, Rgb]> = [
        ["background", baseRgb],
        ["panel", compositeOver(siteTheme.panel, baseRgb)],
        ["panelSoft", compositeOver(siteTheme.panelSoft, baseRgb)],
      ];
      for (const [surfaceName, surfaceRgb] of surfaces) {
        for (const fgKey of ["text", "textMuted", "accent", "success", "danger"] as const) {
          const ratio = contrastRatio(siteTheme[fgKey], surfaceRgb);
          if (ratio < 4.5) {
            failures.push(`website/${siteTheme.id}: ${fgKey} (${siteTheme[fgKey]}) on ${surfaceName} = ${ratio.toFixed(2)}:1`);
          }
        }
      }
      const accentFgRatio = contrastRatio(siteTheme.accentForeground, parseColor(siteTheme.accent).slice(0, 3) as Rgb);
      if (accentFgRatio < 4.5) {
        failures.push(
          `website/${siteTheme.id}: accentForeground on accent = ${accentFgRatio.toFixed(2)}:1`,
        );
      }
    }

    expect(failures).toEqual([]);
  });
});
