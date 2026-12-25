// @ts-expect-error -- tsconfig.json targets browser globals without @types/node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { defaultSettings } from "../store/app-store";
import { applyTheme } from "../theme";

describe("Frosted Glass grain overlay", () => {
  it("uses an explicitly sized, repeating SVG noise tile without overlay blending", () => {
    const css = readFileSync("src/index.css", "utf8") as string;
    const blockMatch = /\.obsidian-etched-grain\s*\{([^}]*)\}/.exec(css);
    expect(blockMatch, "Expected .obsidian-etched-grain rule in src/index.css").not.toBeNull();
    const block = blockMatch![1];

    const urlMatch = /background-image:\s*url\("data:image\/svg\+xml,([^"]+)"\)/.exec(block);
    expect(urlMatch, "Expected inline SVG data URI for background-image").not.toBeNull();
    const svg = decodeURIComponent(urlMatch![1]);

    const widthMatch = /<svg[^>]*\bwidth=['"](\d+)['"]/.exec(svg);
    const heightMatch = /<svg[^>]*\bheight=['"](\d+)['"]/.exec(svg);
    const viewBoxMatch = /<svg[^>]*\bviewBox=['"]0 0 (\d+) (\d+)['"]/.exec(svg);

    expect(widthMatch, "SVG must declare an explicit width").not.toBeNull();
    expect(heightMatch, "SVG must declare an explicit height").not.toBeNull();
    expect(viewBoxMatch, "SVG must declare a matching viewBox").not.toBeNull();

    const width = Number(widthMatch![1]);
    const height = Number(heightMatch![1]);
    const viewBoxWidth = Number(viewBoxMatch![1]);
    const viewBoxHeight = Number(viewBoxMatch![2]);

    expect(width).toBe(viewBoxWidth);
    expect(height).toBe(viewBoxHeight);

    expect(block).toMatch(new RegExp(`background-size:\\s*${width}px\\s+${height}px\\s*;`));
    expect(block).toMatch(/background-repeat:\s*repeat\s*;/);
    expect(block).not.toMatch(/mix-blend-mode:\s*overlay\b/);
  });

  it("tunes --window-bg lightly over Windows 11 dark Mica while preserving macOS tint", () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      vi.stubGlobal("navigator", { platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh)" });
      applyTheme({ ...defaultSettings, theme: "frosted-glass" });
      expect(document.documentElement.style.getPropertyValue("--window-bg")).toBe("rgba(12, 12, 13, 0.42)");

      vi.stubGlobal("navigator", { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
      applyTheme({ ...defaultSettings, theme: "frosted-glass" });
      expect(document.documentElement.style.getPropertyValue("--window-bg")).toBe("rgba(12, 12, 13, 0.06)");
    } finally {
      vi.unstubAllGlobals();
      if (originalDescriptor) {
        Object.defineProperty(globalThis, "navigator", originalDescriptor);
      }
    }
  });
});
