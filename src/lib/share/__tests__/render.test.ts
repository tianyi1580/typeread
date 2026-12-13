import { describe, expect, it } from "vitest";
import { keyboardLayoutPresets } from "../../keyboard-layouts";
import { themeMap } from "../../../theme";
import { THEME_NAMES } from "../../../types";
import {
  defaultShareOptions,
  type ShareCardPayload,
  type ShareOptions,
} from "../payloads";
import {
  SHARE_CARD_SCALE,
  SHARE_CARD_SIZES,
  ellipsize,
  parseColor,
  renderShareCard,
  solidify,
  wrapText,
} from "../render";

/** Minimal 2D context mock: every method is a no-op; measureText is 10px per character. */
function createMockCanvas() {
  const calls: string[] = [];
  const texts: string[] = [];
  const fills: Array<{ text: string; fillStyle: string }> = [];
  const gradient = { addColorStop: () => undefined };
  let lastFillStyle = "";
  const ctx: Record<string, unknown> = {
    measureText: (text: string) => ({ width: Array.from(text).length * 10 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    fillText: (text: string) => {
      texts.push(text);
    },
    fill: () => {
      lastFillStyle = String(proxy.fillStyle ?? "");
    },
    letterSpacing: "0px",
  };
  const proxy = new Proxy(ctx, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return (..._args: unknown[]) => {
        calls.push(prop);
      };
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  });
  ctx.fillText = (text: string) => {
    texts.push(text);
    fills.push({ text, fillStyle: lastFillStyle });
  };
  const canvas = { width: 0, height: 0, getContext: () => proxy } as unknown as HTMLCanvasElement;
  return { canvas, calls, texts, fills };
}

const measurer = { measureText: (t: string) => ({ width: Array.from(t).length * 10 }) as TextMetrics };

const samplePayloads: ShareCardPayload[] = [
  {
    kind: "session",
    source: "book",
    title: "A Very Long Book Title That Should Definitely Be Truncated On The Card",
    wpm: 94.2,
    accuracy: 100,
    words: 1234,
    seconds: 600,
    xp: 450,
    levelUp: 6,
    achievements: ["100 WPM", "Flawless"],
    curve: [
      { at: 0, value: 80 },
      { at: 500, value: 110 },
      { at: 1000, value: 92 },
    ],
    versus: null,
    date: "2026-12-08T10:00:00Z",
  },
  {
    kind: "session",
    source: "versus",
    title: null,
    wpm: 0,
    accuracy: 0,
    words: 0,
    seconds: 0,
    xp: 0,
    levelUp: null,
    achievements: [],
    curve: [],
    versus: { won: false, botWpm: 60, wordDelta: -4 },
    date: "",
  },
  {
    kind: "book",
    title: "Dracula",
    author: "Bram Stoker",
    words: 160_000,
    avgWpm: 88,
    totalSeconds: 40_000,
    sessions: 42,
    coverUrl: null,
    date: "2026-12-08T10:00:00Z",
  },
  {
    kind: "achievement",
    name: "Flawless",
    description: "Finish a session with 100% accuracy.",
    category: "precision",
    earnedAt: "2026-12-08T10:00:00Z",
    earnedCount: 5,
    totalCount: 24,
    isProgress: false,
  },
  {
    kind: "passport",
    username: "quickbrownfox",
    bio: "“It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.” Jane Austen",
    level: 12,
    title: "Wordsmith",
    streakDays: 9,
    totalWords: 250_000,
    avgWpm: 85,
    bestWpm: 131,
    sessions: 310,
    totalSeconds: 180_000,
    achievementsEarned: 14,
    achievementsTotal: 24,
    heatmap: [
      { key: "a", correct: 98, total: 100 },
      { key: "q", correct: 70, total: 100 },
    ],
    layout: keyboardLayoutPresets["qwerty-us"],
  },
  {
    kind: "passport",
    username: "",
    bio: "",
    level: 1,
    title: "Novice",
    streakDays: 0,
    totalWords: 0,
    avgWpm: 0,
    bestWpm: 0,
    sessions: 0,
    totalSeconds: 0,
    achievementsEarned: 0,
    achievementsTotal: 24,
    heatmap: [],
    layout: null,
  },
];

describe("renderShareCard", () => {
  for (const ratio of ["landscape", "square"] as const) {
    it(`renders every card kind without throwing (${ratio})`, () => {
      for (const payload of samplePayloads) {
        const { canvas, texts } = createMockCanvas();
        const options: ShareOptions = { ...defaultShareOptions, ratio };
        renderShareCard(canvas, payload, { theme: themeMap["frosted-glass"], options });
        expect(canvas.width).toBe(SHARE_CARD_SIZES[ratio].width * SHARE_CARD_SCALE);
        expect(canvas.height).toBe(SHARE_CARD_SIZES[ratio].height * SHARE_CARD_SCALE);
        expect(texts).toContain("TypeRead");
        expect(texts).toContain("typeread-iota.vercel.app");
      }
    });
  }

  it("renders with every theme", () => {
    for (const name of THEME_NAMES) {
      const { canvas } = createMockCanvas();
      expect(() =>
        renderShareCard(canvas, samplePayloads[4], { theme: themeMap[name], options: defaultShareOptions }),
      ).not.toThrow();
    }
  });

  it("hides the book title and bio when requested", () => {
    const hidden = createMockCanvas();
    renderShareCard(hidden.canvas, samplePayloads[2], {
      theme: themeMap.sepia,
      options: { ...defaultShareOptions, hideTitle: true },
    });
    expect(hidden.texts.join(" ")).not.toContain("Dracula");

    const noBio = createMockCanvas();
    renderShareCard(noBio.canvas, samplePayloads[4], {
      theme: themeMap.sepia,
      options: { ...defaultShareOptions, showBio: false },
    });
    expect(noBio.texts.join(" ")).not.toContain("truth universally");
    expect(noBio.texts).toContain("quickbrownfox");
  });

  it("aggregates mixed-case keyAccuracies in the passport heatmap instead of overwriting", () => {
    const basePassport = samplePayloads[4];
    if (basePassport.kind !== "passport") throw new Error("Expected passport payload");

    // "a" (100% over 10) + "A" (85% over 10) => aggregated 92.5% (mid-point between danger and success).
    // "s" (92.5% aggregated directly: 185/200) must produce the exact same keycap fill as "a" + "A".
    const mixed = createMockCanvas();
    renderShareCard(
      mixed.canvas,
      {
        ...basePassport,
        heatmap: [
          { key: "a", correct: 10, total: 10 },
          { key: "A", correct: 8, total: 10 },
          { key: "s", correct: 18, total: 20 },
        ],
      },
      { theme: themeMap["frosted-glass"], options: defaultShareOptions },
    );

    const aFill = mixed.fills.find((f) => f.text === "a")?.fillStyle;
    const sFill = mixed.fills.find((f) => f.text === "s")?.fillStyle;
    expect(aFill).toBeTruthy();
    expect(aFill).toBe(sFill);

    // Confirm it did not overwrite with 100% ("a" alone) or 80% ("A" alone)
    const pure100 = createMockCanvas();
    renderShareCard(
      pure100.canvas,
      { ...basePassport, heatmap: [{ key: "a", correct: 10, total: 10 }] },
      { theme: themeMap["frosted-glass"], options: defaultShareOptions },
    );
    const pure80 = createMockCanvas();
    renderShareCard(
      pure80.canvas,
      { ...basePassport, heatmap: [{ key: "a", correct: 8, total: 10 }] },
      { theme: themeMap["frosted-glass"], options: defaultShareOptions },
    );
    expect(aFill).not.toBe(pure100.fills.find((f) => f.text === "a")?.fillStyle);
    expect(aFill).not.toBe(pure80.fills.find((f) => f.text === "a")?.fillStyle);
  });
});

describe("text helpers", () => {
  it("ellipsizes text that exceeds the width", () => {
    expect(ellipsize(measurer, "short", 100)).toBe("short");
    const out = ellipsize(measurer, "abcdefghijklmnop", 60);
    expect(out.endsWith("…")).toBe(true);
    expect(Array.from(out).length * 10).toBeLessThanOrEqual(60);
  });

  it("wraps text and truncates to the max number of lines", () => {
    const lines = wrapText(measurer, "one two three four five six seven eight nine ten", 100, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith("…")).toBe(true);
    for (const line of lines) expect(Array.from(line).length * 10).toBeLessThanOrEqual(100);
  });

  it("keeps short text on a single line", () => {
    expect(wrapText(measurer, "hello world", 500, 3)).toEqual(["hello world"]);
  });
});

describe("color helpers", () => {
  it("parses hex and rgba colors", () => {
    expect(parseColor("#fff")).toEqual([255, 255, 255, 1]);
    expect(parseColor("rgba(10, 20, 30, 0.5)")).toEqual([10, 20, 30, 0.5]);
    expect(parseColor("not-a-color")).toBeNull();
  });

  it("composites translucent colors onto an opaque base", () => {
    expect(solidify("rgba(255, 255, 255, 0.5)", "#000000")).toBe("rgb(128, 128, 128)");
    expect(solidify("#123456", "#000000")).toBe("rgb(18, 52, 86)");
  });
});
