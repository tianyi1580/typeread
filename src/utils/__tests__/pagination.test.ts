import { describe, expect, it } from "vitest";
import { paginateText } from "../pagination";
import { normalizeTypingText, tokenizeText } from "../typing";

describe("measured pagination", () => {
  const measure = (text: string) =>
    [...text].reduce((width, char) => width + (char === "W" ? 10 : 4), 0);

  it("wraps words by their measured width and uses the supplied page width", () => {
    const text = "WW ii en";
    const tokens = tokenizeText(text);
    const narrow = paginateText(text, 1, 60, tokens, { width: 30, measure });
    const wide = paginateText(text, 1, 60, tokens, { width: 50, measure });

    expect(narrow.map(({ start, end }) => text.slice(start, end))).toEqual(["WW ", "ii en"]);
    expect(wide).toEqual([{ start: 0, end: text.length }]);
  });

  it("covers the chapter exactly once at different sizes, including long words and paragraph breaks", () => {
    const text = normalizeTypingText("Café déjà vu.\n\nWWWWWWWWWWWWWWWWWW end.\nNew line with café.");
    const tokens = tokenizeText(text);
    for (const width of [38, 80, 160]) {
      const pages = paginateText(text, 2, 60, tokens, { width, measure, newlineMarkerWidth: 8 });
      let cursor = 0;
      for (const { start, end } of pages) {
        expect(start).toBe(cursor);
        expect(end).toBeGreaterThan(start);
        cursor = end;
      }
      expect(cursor).toBe(text.length);
    }
  });
});
