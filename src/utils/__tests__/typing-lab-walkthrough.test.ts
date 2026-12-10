import { describe, expect, it } from "vitest";
import type { KeystrokeEvent, TokenizedWord, TypingSnapshot } from "../../types";
import {
  DEFAULT_IGNORED_CHARACTERS,
  applyTypingInput,
  createTypingSnapshot,
  currentProgress,
  finalizeMetrics,
  parseIgnoredCharacterSet,
  tokenizeText,
} from "../typing";

/**
 * End-to-end typing walkthrough over the golden parser output for every fixture in
 * tests/books. The goldens are produced by the Rust test
 * `typing_lab_golden_snapshots_match_parser_output`, so this suite types exactly the
 * strings a user is shown after importing each book.
 */

interface GoldenBook {
  source: string;
  title: string;
  format: string;
  chapters: Array<{ title: string; text: string }>;
}

const goldenModules = import.meta.glob<GoldenBook>("../../../tests/books/__golden__/*.json", {
  eager: true,
  import: "default",
});
const goldens: GoldenBook[] = Object.keys(goldenModules)
  .sort()
  .map((path) => goldenModules[path]);

const last = <T,>(items: T[]): T => items[items.length - 1];

/** The reader receives a named Enter key for a newline. */
function keyFor(char: string) {
  return char === "\n" ? "Enter" : char;
}

interface PassOptions {
  ignored?: ReadonlySet<string>;
  /** Type a wrong key before every word's first character, then Backspace it. */
  injectErrors?: boolean;
}

interface PassResult {
  snapshot: TypingSnapshot;
  events: KeystrokeEvent[];
  specialChars: Set<string>;
  keystrokes: number;
}

function typeThrough(tokens: TokenizedWord[], options: PassOptions = {}): PassResult {
  const behavior = { tabToSkip: true, ignoredCharacterSet: options.ignored };
  let snapshot = createTypingSnapshot(tokens, 0, options.ignored);
  const events: KeystrokeEvent[] = [];
  const specialChars = new Set<string>();
  let now = 1_000;
  let keystrokes = 0;

  const press = (key: string, ctrlKey = false) => {
    keystrokes += 1;
    now += 120;
    const result = applyTypingInput(snapshot, tokens, { key, ctrlKey }, now, 0, behavior);
    snapshot = result.snapshot;
    if (result.event) events.push(result.event);
  };

  let guard = 0;
  while (currentProgress(snapshot, tokens) < 1) {
    if ((guard += 1) > 50_000) throw new Error("walkthrough did not terminate");
    const index = snapshot.currentWordIndex;
    const token = tokens[index];
    const state = snapshot.words[index];
    const expected = token.word + token.separator;
    const remaining = expected.slice(state.typed.length);

    const next = Array.from(remaining)[0];
    if (/[^\x20-\x7e\n]/.test(next)) specialChars.add(next);
    // A wrong key on a word's last remaining character would complete that word with an
    // error (covered separately below), so only inject where a repair is still possible.
    if (options.injectErrors && state.typed.length === 0 && next !== "\n" && remaining.length > 1) {
      press(next === "~" ? "#" : "~");
      press("Backspace");
    }
    press(keyFor(next));
  }

  return { snapshot, events, specialChars, keystrokes };
}

describe.each(goldens.map((book) => [book.source, book] as const))("walkthrough: %s", (_source, book) => {
  it("has at least one non-empty chapter", () => {
    expect(book.chapters.length).toBeGreaterThan(0);
    for (const chapter of book.chapters) {
      expect(chapter.text.trim().length).toBeGreaterThan(0);
    }
  });

  describe.each(book.chapters.map((chapter, index) => [index + 1, chapter.title, chapter] as const))(
    "chapter %i (%s)",
    (_index, _title, chapter) => {
      const tokens = tokenizeText(chapter.text);

      it("clean pass reaches 100% progress with perfect accuracy and nothing after the last key", () => {
        const { snapshot, events } = typeThrough(tokens);
        expect(currentProgress(snapshot, tokens)).toBe(1);
        const metrics = finalizeMetrics(events, 1_000, last(events).at);
        expect(metrics.errors).toBe(0);
        expect(metrics.accuracy).toBe(100);
        expect(events.some(event => event.skippedWord)).toBe(false);
        expect(metrics.wordsTyped).toBe(tokens.length);
        // Pressing more keys after completion must not change anything.
        const after = applyTypingInput(snapshot, tokens, { key: "x" }, 999_999, 0, { tabToSkip: true });
        expect(after.event).toBeUndefined();
        expect(after.snapshot).toBe(snapshot);
      });

      it("error-and-repair pass completes and first-attempt accuracy remembers the mistakes", () => {
        const { snapshot, events } = typeThrough(tokens, { injectErrors: true });
        expect(currentProgress(snapshot, tokens)).toBe(1);
        const metrics = finalizeMetrics(events, 1_000, last(events).at);
        // Repaired words score cleanly; accuracy still records the wrong first attempts.
        expect(metrics.errors).toBe(0);
        const wrong = events.filter((event) => event.type === "char" && event.isCorrect === false).length;
        expect(wrong).toBeGreaterThan(0);
        expect(metrics.accuracy).toBeLessThan(100);
      });

      it("ignored-quotes pass completes without ever typing a quote", () => {
        const ignored = parseIgnoredCharacterSet(DEFAULT_IGNORED_CHARACTERS);
        const { snapshot, events } = typeThrough(tokens, { ignored });
        expect(currentProgress(snapshot, tokens)).toBe(1);
        expect(events.some((event) => event.char !== undefined && /["'“”‘’]/.test(event.char))).toBe(false);
        expect(finalizeMetrics(events, 1_000, (events.length ? last(events).at : 1_001)).errors).toBe(0);
      });
    },
  );

  it("a wrong key on the final character completes the chapter with that error recorded", () => {
    const chapter = last(book.chapters);
    const tokens = tokenizeText(chapter.text);
    let snapshot = createTypingSnapshot(tokens, 0);
    const finalToken = last(tokens);
    snapshot = createTypingSnapshot(tokens, finalToken.end - 1);
    const expected = last([...(finalToken.word + finalToken.separator)]);
    const wrong = expected === "~" ? "#" : "~";
    const result = applyTypingInput(snapshot, tokens, { key: wrong }, 5_000, 0, { tabToSkip: true });
    // Current behaviour: no chance to repair before the reader flushes the session.
    expect(currentProgress(result.snapshot, tokens)).toBe(1);
    expect(result.event?.isCorrect).toBe(false);
    expect(result.event?.errors).toBe(1);
  });

  it("records the non-ASCII targets exercised in each chapter", () => {
    const report = book.chapters.map((chapter) => {
      const result = typeThrough(tokenizeText(chapter.text));
      return {
        chapter: chapter.title,
        special: [...result.specialChars].sort().join(""),
      };
    });
    expect(report).toMatchSnapshot();
  });
});
