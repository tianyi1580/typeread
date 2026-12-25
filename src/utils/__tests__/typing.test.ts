import { describe, expect, it } from "vitest";
import type { KeystrokeEvent, TokenizedWord, TypingSnapshot } from "../../types";
import {
  DEFAULT_IGNORED_CHARACTERS,
  applyTypingInput,
  calculateActiveDuration,
  calculateActiveDurationMs,
  computeLiveMetricsFromAccumulator,
  computeMetrics,
  computeWordScore,
  createMetricsAccumulator,
  createSnapshotFromWordStart,
  createTypingSnapshot,
  currentCursorIndex,
  currentProgress,
  finalizeMetrics,
  normalizeForCompare,
  normalizeTypingChar,
  normalizeTypingText,
  parseIgnoredCharacterSet,
  recordMetricsEvent,
  syncSnapshotIgnoredCharacters,
  textIndexForWordStart,
  tokenizeText,
  wordIndexFromTextIndex,
} from "../typing";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Key = string | { key: string; ctrlKey?: boolean };
type Options = Parameters<typeof applyTypingInput>[5];

const QUOTES = parseIgnoredCharacterSet(DEFAULT_IGNORED_CHARACTERS);

/** Converts literal text into the key sequence a user would press. */
function keysFor(text: string): string[] {
  return [...text].map((ch) => (ch === "\n" ? "Enter" : ch));
}

function cloneSnapshot(snapshot: TypingSnapshot): TypingSnapshot {
  return {
    currentWordIndex: snapshot.currentWordIndex,
    words: snapshot.words.map((w) => ({ ...w })),
  };
}

interface Session {
  tokens: TokenizedWord[];
  snapshot: TypingSnapshot;
  events: KeystrokeEvent[];
  /** Results (event or undefined) of each individual key press, in order. */
  results: Array<KeystrokeEvent | undefined>;
  options: Options;
  clock: number;
}

function start(text: string, options: Options = {}): Session {
  const tokens = tokenizeText(text);
  return {
    tokens,
    snapshot: createTypingSnapshot(tokens, 0, options?.ignoredCharacterSet),
    events: [],
    results: [],
    options,
    clock: 1_000,
  };
}

/** Presses keys one by one (100ms apart), mirroring how ReaderView clones before each call. */
function press(session: Session, ...keys: Key[]): Session {
  for (const k of keys) {
    const input = typeof k === "string" ? { key: k } : k;
    session.clock += 100;
    const result = applyTypingInput(cloneSnapshot(session.snapshot), session.tokens, input, session.clock, 0, session.options);
    session.snapshot = result.snapshot;
    session.results.push(result.event);
    if (result.event) {
      session.events.push(result.event);
    }
  }
  return session;
}

function type(session: Session, text: string): Session {
  return press(session, ...keysFor(text));
}

const BS: Key = "Backspace";
const WORD_DELETE: Key = { key: "Backspace", ctrlKey: true };

function progress(session: Session) {
  return currentProgress(session.snapshot, session.tokens);
}

function typedWords(session: Session) {
  return session.snapshot.words.map((w) => w.typed);
}

// ---------------------------------------------------------------------------
// Normalization & tokenization
// ---------------------------------------------------------------------------

describe("normalizeTypingChar", () => {
  it("maps typographic punctuation to ASCII equivalents", () => {
    expect(normalizeTypingChar("“”")).toBe('""');
    expect(normalizeTypingChar("‘’")).toBe("''");
    expect(normalizeTypingChar("—")).toBe("--");
    expect(normalizeTypingChar("–")).toBe("-");
    expect(normalizeTypingChar("…")).toBe("...");
    expect(normalizeTypingChar("\u00a0")).toBe(" ");
    expect(normalizeTypingChar("plain")).toBe("plain");
  });
});

describe("normalizeTypingText", () => {
  it("normalizes CRLF and lone CR to LF", () => {
    expect(normalizeTypingText("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
  });

  it("applies NFKC compatibility normalization", () => {
    expect(normalizeTypingText("ﬁne ＡＢＣ")).toBe("fine ABC");
  });
});

describe("tokenizeText", () => {
  it("returns no tokens for empty or whitespace-only text", () => {
    expect(tokenizeText("")).toEqual([]);
    expect(tokenizeText("  \n\t ")).toEqual([]);
  });

  it("attaches trailing whitespace (including newlines) to each word as its separator", () => {
    const tokens = tokenizeText("Hello world\nNext\n\nPara");
    expect(tokens.map((t) => [t.word, t.separator])).toEqual([
      ["Hello", " "],
      ["world", "\n"],
      ["Next", "\n\n"],
      ["Para", ""],
    ]);
    expect(tokens.map((t) => [t.start, t.end])).toEqual([
      [0, 6],
      [6, 12],
      [12, 18],
      [18, 22],
    ]);
    expect(new Set(tokens.map((t) => t.id)).size).toBe(tokens.length);
  });

  it("normalizes CRLF / CR before tokenizing", () => {
    const tokens = tokenizeText("a\r\nb\rc\r\n\r\nd");
    expect(tokens.map((t) => t.separator)).toEqual(["\n", "\n", "\n\n", ""]);
  });

  it("applies NFKC (ligatures, full-width letters)", () => {
    expect(tokenizeText("ﬁne ＡＢＣ").map((t) => t.word)).toEqual(["fine", "ABC"]);
  });

  it("straightens quotes and expands dashes and ellipses", () => {
    const tokens = tokenizeText("“Hi” ‘yo’ a—b c–d wait…");
    expect(tokens.map((t) => t.word)).toEqual(['"Hi"', "'yo'", "a--b", "c-d", "wait..."]);
  });

  it("treats NBSP as a normal space separator", () => {
    const tokens = tokenizeText("a\u00a0b");
    expect(tokens.map((t) => [t.word, t.separator])).toEqual([
      ["a", " "],
      ["b", ""],
    ]);
  });

  it("keeps offsets of the first word when text has leading whitespace", () => {
    const tokens = tokenizeText("\n\nHello");
    expect(tokens).toHaveLength(1);
    expect(tokens[0].start).toBe(2);
    expect(tokens[0].end).toBe(7);
  });
});

describe("index helpers", () => {
  const tokens = tokenizeText("ab cd ef");

  it("wordIndexFromTextIndex resolves cursor positions to words", () => {
    expect(wordIndexFromTextIndex(tokens, 0)).toBe(0);
    expect(wordIndexFromTextIndex(tokens, 2)).toBe(0);
    expect(wordIndexFromTextIndex(tokens, 3)).toBe(1);
    expect(wordIndexFromTextIndex(tokens, 999)).toBe(2);
    expect(wordIndexFromTextIndex([], 5)).toBe(0);
  });

  it("textIndexForWordStart clamps the word index", () => {
    expect(textIndexForWordStart(tokens, 1)).toBe(3);
    expect(textIndexForWordStart(tokens, -4)).toBe(0);
    expect(textIndexForWordStart(tokens, 99)).toBe(6);
    expect(textIndexForWordStart([], 3)).toBe(0);
  });

  it("createSnapshotFromWordStart marks previous words completed", () => {
    const snap = createSnapshotFromWordStart(tokens, 2);
    expect(snap.currentWordIndex).toBe(2);
    expect(snap.words.map((w) => w.completed)).toEqual([true, true, false]);
    expect(snap.words.map((w) => w.typed)).toEqual(["ab ", "cd ", ""]);
  });
});

// ---------------------------------------------------------------------------
// createTypingSnapshot / currentProgress
// ---------------------------------------------------------------------------

describe("createTypingSnapshot", () => {
  const tokens = tokenizeText("one two three");

  it("starts at the first word for cursor 0", () => {
    const snap = createTypingSnapshot(tokens, 0);
    expect(snap.currentWordIndex).toBe(0);
    expect(snap.words.every((w) => w.typed === "" && !w.completed && !w.skipped)).toBe(true);
    expect(currentProgress(snap, tokens)).toBe(0);
  });

  it("resumes mid-word", () => {
    const snap = createTypingSnapshot(tokens, 6);
    expect(snap.currentWordIndex).toBe(1);
    expect(snap.words[1].typed).toBe("tw");
    expect(snap.words[0]).toEqual({ typed: "one ", completed: true, skipped: false });
    expect(currentCursorIndex(snap, tokens)).toBe(6);
  });

  it("clamps the cursor to the end of the text and marks the final word completed", () => {
    const snap = createTypingSnapshot(tokens, 10_000);
    expect(snap.currentWordIndex).toBe(2);
    expect(snap.words[2].completed).toBe(true);
    expect(currentProgress(snap, tokens)).toBe(1);
  });

  it("handles empty token lists", () => {
    const snap = createTypingSnapshot([], 5);
    expect(snap).toEqual({ currentWordIndex: 0, words: [] });
    expect(currentProgress(snap, [])).toBe(1);
    expect(currentCursorIndex(snap, [])).toBe(0);
  });

  it("progress is 0 before typing when chapter text starts with whitespace", () => {
    const leading = tokenizeText("\n\nHello");
    const snap = createTypingSnapshot(leading, 0);
    expect(currentProgress(snap, leading)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// applyTypingInput — basic typing
// ---------------------------------------------------------------------------

describe("applyTypingInput: correct typing", () => {
  it("types through a multi-line text to progress 1", () => {
    const text = "Hi there\nnew\n\nend.";
    const s = type(start(text), text);
    expect(progress(s)).toBe(1);
    expect(s.events.every((e) => e.isCorrect)).toBe(true);
    expect(s.events.filter((e) => e.type === "enter")).toHaveLength(3);
    expect(s.events.filter((e) => e.type === "space")).toHaveLength(1);
    expect(s.snapshot.words.every((w) => w.completed)).toBe(true);
    expect(s.snapshot.currentWordIndex).toBe(s.tokens.length - 1);
  });

  it("requires one Enter per newline in a '\\n\\n' separator", () => {
    const s = type(start("para\n\nnext"), "para");
    press(s, "Enter");
    expect(s.snapshot.currentWordIndex).toBe(0);
    expect(s.snapshot.words[0]).toMatchObject({ typed: "para\n", completed: false });
    press(s, "Enter");
    expect(s.snapshot.currentWordIndex).toBe(1);
    expect(s.snapshot.words[0].completed).toBe(true);
  });

  it("emits word-level scores on the keystroke that completes a word", () => {
    const s = type(start("cat dog"), "cat ");
    const last = s.events[s.events.length - 1];
    expect(last).toMatchObject({ type: "space", correctChars: 4, typedChars: 4, errors: 0 });
    // Intermediate keystrokes carry no word score.
    expect(s.events[0].typedChars).toBeUndefined();
  });

  it("records cursorIndex, expected char, layout and chapter index on events", () => {
    const tokens = tokenizeText("ab cd");
    const snap = createTypingSnapshot(tokens);
    const { event } = applyTypingInput(snap, tokens, { key: "a" }, 42, 3, { layoutId: "colemak" });
    expect(event).toMatchObject({
      at: 42,
      type: "char",
      char: "a",
      expected: "a",
      isCorrect: true,
      layout: "colemak",
      chapterIndex: 3,
      cursorIndex: 0,
    });
  });

  it("ignores non-character keys like ArrowLeft and Shift", () => {
    const s = start("ab");
    press(s, "ArrowLeft", "Shift", "F5", "CapsLock");
    expect(s.results).toEqual([undefined, undefined, undefined, undefined]);
    expect(s.snapshot.words[0].typed).toBe("");
  });

  it("returns the snapshot untouched when there are no tokens", () => {
    const snap = createTypingSnapshot([]);
    const result = applyTypingInput(snap, [], { key: "a" }, 1, 0);
    expect(result.event).toBeUndefined();
    expect(result.snapshot).toBe(snap);
  });
});

describe("applyTypingInput: mistakes and Backspace", () => {
  it("records a wrong character and Backspace repairs it", () => {
    const s = press(start("cat dog"), "x");
    expect(s.events[0]).toMatchObject({ type: "char", char: "x", expected: "c", isCorrect: false });
    expect(s.snapshot.words[0].typed).toBe("x");

    press(s, BS);
    expect(s.events[1].type).toBe("backspace");
    expect(s.snapshot.words[0].typed).toBe("");

    press(s, "c");
    expect(s.events[2]).toMatchObject({ char: "c", isCorrect: true });
    expect(s.snapshot.words[0].typed).toBe("c");
  });

  it("first-attempt accuracy remembers a mistake after it was repaired", () => {
    const s = press(start("cat dog"), "x", BS);
    type(s, "cat dog");
    expect(progress(s)).toBe(1);
    const metrics = finalizeMetrics(s.events, 1_000, s.clock);
    // 7 positions, the first one was initially wrong.
    expect(metrics.accuracy).toBeCloseTo((6 / 7) * 100, 5);
    // Word score reflects the final, repaired word.
    expect(metrics.errors).toBe(0);
  });

  it("a wrong character at the end of a word still completes it and counts an error", () => {
    const s = type(start("cat dog"), "cax ");
    expect(s.snapshot.currentWordIndex).toBe(1);
    const completion = s.events[s.events.length - 1];
    expect(completion).toMatchObject({ correctChars: 3, errors: 1, typedChars: 4 });
  });

  it("Space at a carriage return / newline target is marked correct, including multi-newline breaks", () => {
    const s = type(start("a\nb\n\nc"), "a b \nc");
    expect(progress(s)).toBe(1);
    expect(s.events.every((e) => e.isCorrect)).toBe(true);
    expect(s.events[1]).toMatchObject({
      type: "space",
      char: " ",
      expected: "\n",
      isCorrect: true,
      correctChars: 2,
      typedChars: 2,
      errors: 0,
    });
    const metrics = finalizeMetrics(s.events, 1_000, s.clock);
    expect(metrics.accuracy).toBe(100);
    expect(metrics.errors).toBe(0);
  });

  it("non-space/non-enter character at a newline target is marked wrong", () => {
    const s = type(start("a\nb"), "ax");
    expect(s.events[1]).toMatchObject({ type: "char", char: "x", expected: "\n", isCorrect: false, errors: 1 });
  });

  it("Enter at a Space target is marked wrong", () => {
    const s = type(start("a b"), "a");
    press(s, "Enter");
    expect(s.events[1]).toMatchObject({ type: "enter", char: "\n", expected: " ", isCorrect: false });
  });

  it("Backspace at the very start is a no-op on state", () => {
    const s = press(start("ab cd"), BS);
    expect(s.snapshot.currentWordIndex).toBe(0);
    expect(s.snapshot.words.map((w) => w.typed)).toEqual(["", ""]);
    expect(s.events[0]).toMatchObject({ type: "backspace", cursorIndex: 0 });
  });

  it("Backspace at the start of a word returns into the previous word, removing its separator", () => {
    const s = type(start("ab cd"), "ab ");
    expect(s.snapshot.currentWordIndex).toBe(1);
    press(s, BS);
    expect(s.snapshot.currentWordIndex).toBe(0);
    expect(s.snapshot.words[0]).toEqual({ typed: "ab", completed: false, skipped: false });
    expect(s.events[s.events.length - 1].cursorIndex).toBe(2);
    press(s, " ");
    expect(s.snapshot.currentWordIndex).toBe(1);
  });

  it("repeated identical words keep independent state", () => {
    const s = type(start("the the the"), "the x");
    expect(typedWords(s)).toEqual(["the ", "x", ""]);
    expect(s.snapshot.words[0]).not.toBe(s.snapshot.words[1]);
    press(s, BS);
    type(s, "the the");
    expect(typedWords(s)).toEqual(["the ", "the ", "the"]);
    expect(progress(s)).toBe(1);
  });

  it("does not mutate word state objects shared with a previous snapshot", () => {
    const tokens = tokenizeText("ab cd");
    const before = createTypingSnapshot(tokens);
    const frozenWord = before.words[0];
    const after = applyTypingInput({ ...before, words: [...before.words] }, tokens, { key: "a" }, 1, 0).snapshot;
    expect(frozenWord.typed).toBe("");
    expect(after.words[0].typed).toBe("a");
  });
});

describe("applyTypingInput: word deletion (ctrl+Backspace)", () => {
  it("clears the partially typed current word", () => {
    const s = type(start("hello world"), "hello wo");
    press(s, WORD_DELETE);
    expect(s.snapshot.currentWordIndex).toBe(1);
    expect(typedWords(s)).toEqual(["hello ", ""]);
    expect(s.events[s.events.length - 1]).toMatchObject({ type: "meta", cursorIndex: 6 });
  });

  it("at the start of a word clears the previous word", () => {
    const s = type(start("hello world"), "hello ");
    press(s, WORD_DELETE);
    expect(s.snapshot.currentWordIndex).toBe(0);
    expect(s.snapshot.words[0]).toEqual({ typed: "", completed: false, skipped: false });
  });

  it("clears the first word when partially typed", () => {
    const s = type(start("hello world"), "hel");
    press(s, WORD_DELETE);
    expect(s.snapshot.currentWordIndex).toBe(0);
    expect(s.snapshot.words[0].typed).toBe("");
  });

  it("at index 0 with nothing typed is a no-op", () => {
    const s = press(start("hello world"), WORD_DELETE);
    expect(s.snapshot.currentWordIndex).toBe(0);
    expect(typedWords(s)).toEqual(["", ""]);
  });
});

// ---------------------------------------------------------------------------
// Tab skipping
// ---------------------------------------------------------------------------

describe("applyTypingInput: Tab", () => {
  it("with tabToSkip disabled consumes nothing and returns no event", () => {
    const tokens = tokenizeText("skip me");
    const snap = createTypingSnapshot(tokens);
    const result = applyTypingInput(cloneSnapshot(snap), tokens, { key: "Tab" }, 1, 0, { tabToSkip: false });
    expect(result.event).toBeUndefined();
    expect(result.snapshot).toEqual(snap);
  });

  it("with tabToSkip enabled skips the word once and emits a skippedWord event", () => {
    const s = press(start("skip me now", { tabToSkip: true }), "Tab");
    expect(s.snapshot.currentWordIndex).toBe(1);
    expect(s.snapshot.words[0]).toEqual({ typed: "", completed: true, skipped: true });
    expect(s.events).toHaveLength(1);
    expect(s.events[0]).toMatchObject({ type: "meta", skippedWord: true, cursorIndex: 0, expected: "s" });
    expect(s.snapshot.words[1].typed).toBe("");
  });

  it("skipping a partially typed word discards what was typed", () => {
    const s = type(start("skip me", { tabToSkip: true }), "sk");
    press(s, "Tab");
    expect(s.snapshot.words[0]).toEqual({ typed: "", completed: true, skipped: true });
    expect(s.snapshot.currentWordIndex).toBe(1);
  });

  it("skipped words get no typedWords credit in metrics", () => {
    const s = press(start("skip me now", { tabToSkip: true }), "Tab");
    type(s, "me now");
    expect(progress(s)).toBe(1);
    const metrics = finalizeMetrics(s.events, 1_000, s.clock);
    expect(metrics.wordsTyped).toBe(2);
    const live = computeMetrics(s.events, 10, s.snapshot, s.tokens);
    expect(live.typedWords).toBe(2);
  });

  it("Backspace after a skip returns into the skipped word", () => {
    const s = press(start("skip me", { tabToSkip: true }), "Tab", BS);
    expect(s.snapshot.currentWordIndex).toBe(0);
    expect(s.snapshot.words[0]).toEqual({ typed: "", completed: false, skipped: false });
    type(s, "skip me");
    expect(progress(s)).toBe(1);
  });

  it("Tab on the final word marks it complete and ignores extra printable keys", () => {
    const s = type(start("a b", { tabToSkip: true }), "a ");
    press(s, "Tab");
    expect(s.snapshot.words[1]).toEqual({ typed: "", completed: true, skipped: true });
    press(s, "b");
    expect(s.results[s.results.length - 1]).toBeUndefined();
    expect(s.snapshot.words[1].typed).toBe("");
  });

  it("Tab on the final word completes the chapter (progress 1)", () => {
    const s = type(start("a b", { tabToSkip: true }), "a ");
    press(s, "Tab");
    expect(progress(s)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Final word
// ---------------------------------------------------------------------------

describe("applyTypingInput: final word", () => {
  it("ignores printable keys after completion but still accepts Backspace", () => {
    const s = type(start("ab"), "ab");
    expect(progress(s)).toBe(1);
    const before = cloneSnapshot(s.snapshot);

    press(s, "c", " ", "Enter");
    expect(s.results.slice(-3)).toEqual([undefined, undefined, undefined]);
    expect(s.snapshot).toEqual(before);

    press(s, BS);
    expect(s.snapshot.words[0]).toMatchObject({ typed: "a", completed: false });
    expect(progress(s)).toBeLessThan(1);
    press(s, "b");
    expect(progress(s)).toBe(1);
  });

  it("word deletion still works on a completed final word", () => {
    const s = type(start("ab cd"), "ab cd");
    press(s, WORD_DELETE);
    expect(s.snapshot.currentWordIndex).toBe(1);
    expect(s.snapshot.words[1].typed).toBe("");
  });

  it("Tab is ignored after the final word is completed", () => {
    const s = type(start("ab", { tabToSkip: true }), "ab");
    press(s, "Tab");
    expect(s.results[s.results.length - 1]).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Special keys: em dash / ellipsis / curly quotes
// ---------------------------------------------------------------------------

describe("applyTypingInput: special typographic keys", () => {
  it.each([["—", "--"], ["…", "..."]])("consumes a direct %s and its ASCII expansion", (key, expansion) => {
    const session = press(start(key + "x"), key);
    expect(session.snapshot.words[0].typed).toBe(expansion);
    press(session, "x");
    expect(progress(session)).toBe(1);
    expect(session.events.every(event => event.isCorrect)).toBe(true);
  });

  it("curly quote / en dash keys are normalized to their ASCII forms", () => {
    const s = press(start('"a" b-c'), "“", "a", "”", " ", "b", "–", "c");
    expect(s.events.every((e) => e.isCorrect)).toBe(true);
    expect(progress(s)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Ignored characters
// ---------------------------------------------------------------------------

describe("parseIgnoredCharacterSet", () => {
  it("returns an empty set for blank specs", () => {
    expect(parseIgnoredCharacterSet("").size).toBe(0);
    expect(parseIgnoredCharacterSet("   ").size).toBe(0);
  });

  it("parses DEFAULT_IGNORED_CHARACTERS into all straight and curly quotes", () => {
    for (const ch of ['"', "'", "“", "”", "‘", "’"]) {
      expect(QUOTES.has(ch)).toBe(true);
    }
  });

  it("supports comma-separated specs like '(,)'", () => {
    const set = parseIgnoredCharacterSet("(,)");
    expect([...set].sort()).toEqual(["(", ")"]);
  });

  it("supports quoted specs with escapes", () => {
    const set = parseIgnoredCharacterSet(`"*_" '\\''`);
    expect(set.has("*")).toBe(true);
    expect(set.has("_")).toBe(true);
    expect(set.has("'")).toBe(true);
  });

  it("a quoted spec of only whitespace escapes yields an empty set (not letters n/t)", () => {
    const set = parseIgnoredCharacterSet('" \\n\\t"');
    expect(set.has("n")).toBe(false);
    expect(set.has("t")).toBe(false);
    expect(set.size).toBe(0);
  });

  it("adds the normalized form of typographic characters", () => {
    const set = parseIgnoredCharacterSet("—");
    expect(set.has("—")).toBe(true);
    expect(set.has("-")).toBe(true);
  });

  it("never ignores space, newline or tab", () => {
    expect(parseIgnoredCharacterSet("\t, ,\n").size).toBe(0);
    expect(parseIgnoredCharacterSet(" ").size).toBe(0);
    const set = parseIgnoredCharacterSet('"a \\n\\tb"');
    expect([...set].sort()).toEqual(["a", "b"]);
    // Even an explicit space in the set does not make Space ignorable for the engine.
    const s = type(start("ab cd\nef", { ignoredCharacterSet: parseIgnoredCharacterSet("x, ,\t") }), "ab cd\nef");
    expect(s.events.filter((e) => e.type === "space" || e.type === "enter")).toHaveLength(2);
    expect(s.events.every((e) => e.isCorrect)).toBe(true);
    expect(progress(s)).toBe(1);
  });
});

describe("normalizeForCompare / computeWordScore", () => {
  it("filters ignored characters when comparing", () => {
    expect(normalizeForCompare('“Hi”', QUOTES)).toBe("Hi");
    expect(normalizeForCompare("a—b")).toBe("a--b");
  });

  it("scores exact, wrong, short and long words", () => {
    expect(computeWordScore("cat ", "cat ")).toEqual({ correctChars: 4, typedChars: 4, errors: 0 });
    expect(computeWordScore("cat\n", "cat ")).toEqual({ correctChars: 4, typedChars: 4, errors: 0 });
    expect(computeWordScore("cat\n\n", "cat \n")).toEqual({ correctChars: 5, typedChars: 5, errors: 0 });
    expect(computeWordScore("cat ", "cat\n")).toEqual({ correctChars: 3, typedChars: 4, errors: 1 });
    expect(computeWordScore("cat ", "cxt ")).toEqual({ correctChars: 3, typedChars: 4, errors: 1 });
    expect(computeWordScore("cat ", "ca")).toEqual({ correctChars: 2, typedChars: 2, errors: 2 });
    expect(computeWordScore("cat", "cats")).toEqual({ correctChars: 3, typedChars: 4, errors: 1 });
    expect(computeWordScore('"hi" ', '"hi" ', { ignoredCharacterSet: QUOTES })).toEqual({
      correctChars: 3,
      typedChars: 3,
      errors: 0,
    });
  });
});

describe("applyTypingInput: ignored characters", () => {
  const opts = { ignoredCharacterSet: QUOTES, tabToSkip: true };

  it("auto-consumes a leading quote at session start and the trailing quote after the word", () => {
    const s = start('"Hello" world', opts);
    expect(s.snapshot.words[0].typed).toBe('"');
    type(s, "Hello");
    expect(s.snapshot.words[0].typed).toBe('"Hello"');
    type(s, " world");
    expect(progress(s)).toBe(1);
    expect(s.events.every((e) => e.isCorrect)).toBe(true);
  });

  it("auto-consumes embedded quotes (apostrophes)", () => {
    const s = type(start("don't stop", opts), "dont stop");
    expect(progress(s)).toBe(1);
    expect(s.events.every((e) => e.isCorrect)).toBe(true);
  });

  it("auto-consumes consecutive quotes", () => {
    const s = start(`"'nested'" end`, opts);
    expect(s.snapshot.words[0].typed).toBe(`"'`);
    type(s, "nested end");
    expect(progress(s)).toBe(1);
  });

  it("auto-consumes whole quote-only tokens", () => {
    const s = type(start('a " b', opts), "a ");
    expect(s.snapshot.currentWordIndex).toBe(2);
    expect(s.snapshot.words[1]).toEqual({ typed: '" ', completed: true, skipped: false });
    type(s, "b");
    expect(progress(s)).toBe(1);
  });

  it("swallows a typed quote while quotes are ignored (no event, no state change)", () => {
    const s = type(start("don't", opts), "don");
    const before = cloneSnapshot(s.snapshot);
    press(s, "'");
    press(s, '"');
    press(s, "’");
    expect(s.results.slice(-3)).toEqual([undefined, undefined, undefined]);
    expect(s.snapshot).toEqual(before);
  });

  it("Backspace removes an auto-consumed ignored char together with the char before it", () => {
    const s = type(start("don't", opts), "don");
    expect(s.snapshot.words[0].typed).toBe("don'");
    press(s, BS);
    expect(s.snapshot.words[0].typed).toBe("do");
  });

  it("Backspace skips back over standalone ignored tokens to editable text", () => {
    const s = type(start('a " b', opts), "a ");
    press(s, BS);
    expect(s.snapshot.currentWordIndex).toBe(0);
    expect(s.snapshot.words[0].typed).toBe("a");
    expect(s.snapshot.words[1]).toMatchObject({ typed: "", completed: false });
  });

  it("Backspace from a word with only an auto-consumed leading quote returns to the previous word", () => {
    const s = type(start('hi "there"', opts), "hi ");
    expect(s.snapshot.words[1].typed).toBe('"');
    press(s, BS);
    expect(s.snapshot.currentWordIndex).toBe(0);
    expect(s.snapshot.words[0].typed).toBe("hi");
  });

  it("word deletion skips back over standalone ignored tokens", () => {
    const s = type(start('a " b', opts), "a ");
    press(s, WORD_DELETE);
    expect(s.snapshot.currentWordIndex).toBe(0);
    expect(s.snapshot.words[0].typed).toBe("");
  });

  it("word deletion keeps auto-consumed leading quotes", () => {
    const s = type(start('"hello" x', opts), "hel");
    press(s, WORD_DELETE);
    expect(s.snapshot.words[0].typed).toBe('"');
  });

  it("supports parentheses via the '(,)' spec", () => {
    const s = start("(aside) yes", { ignoredCharacterSet: parseIgnoredCharacterSet("(,)") });
    type(s, "aside yes");
    expect(progress(s)).toBe(1);
    expect(s.events.every((e) => e.isCorrect)).toBe(true);
  });

  it("Tab skip advances past following ignored-only tokens", () => {
    const s = press(start('skip " b', opts), "Tab");
    expect(s.snapshot.currentWordIndex).toBe(2);
  });

  it("a chapter whose final token is ignored-only still reaches progress 1", () => {
    const s = type(start("end ”", opts), "end ");
    expect(s.snapshot.currentWordIndex).toBe(1);
    expect(s.snapshot.words[1].completed).toBe(true);
    expect(progress(s)).toBe(1);
  });

  it("a chapter consisting only of ignored characters is immediately complete", () => {
    const s = start('" "', opts);
    expect(progress(s)).toBe(1);
  });

  it("Backspace at the first editable word after a leading ignored-only token is a no-op", () => {
    const s = start('" hello', opts);
    expect(s.snapshot.currentWordIndex).toBe(1);
    press(s, BS);
    expect(s.snapshot.currentWordIndex).toBe(1);
    expect(currentCursorIndex(s.snapshot, s.tokens)).toBe(2);
  });

  it("word-delete at the first editable word after a leading ignored-only token is a no-op", () => {
    const s = start('" hello', opts);
    press(s, WORD_DELETE);
    expect(s.snapshot.currentWordIndex).toBe(1);
    expect(currentCursorIndex(s.snapshot, s.tokens)).toBe(2);
  });
});

describe("createTypingSnapshot / syncSnapshotIgnoredCharacters with ignored chars", () => {
  it("createTypingSnapshot advances past ignored leading chars and ignored-only tokens", () => {
    const tokens = tokenizeText('" “Hi” there');
    const snap = createTypingSnapshot(tokens, 0, QUOTES);
    expect(snap.currentWordIndex).toBe(1);
    expect(snap.words[0].completed).toBe(true);
    expect(snap.words[1].typed).toBe('"');
  });

  it("createTypingSnapshot advances when resuming mid-text before an ignored char", () => {
    const tokens = tokenizeText('ab "cd"');
    const snap = createTypingSnapshot(tokens, 3, QUOTES);
    expect(snap.currentWordIndex).toBe(1);
    expect(snap.words[1].typed).toBe('"');
  });

  it("sync advances past newly ignored leading chars mid-session", () => {
    const tokens = tokenizeText('a "b"');
    const s = type({ ...start('a "b"'), tokens }, "a ");
    expect(s.snapshot.words[1].typed).toBe("");
    const synced = syncSnapshotIgnoredCharacters(s.snapshot, tokens, QUOTES);
    expect(synced).not.toBe(s.snapshot);
    expect(synced.words[1].typed).toBe('"');
    // Original snapshot is not mutated.
    expect(s.snapshot.words[1].typed).toBe("");
  });

  it("sync advances past newly ignored standalone tokens", () => {
    const tokens = tokenizeText('a " b');
    const s = type({ ...start('a " b'), tokens }, "a ");
    expect(s.snapshot.currentWordIndex).toBe(1);
    const synced = syncSnapshotIgnoredCharacters(s.snapshot, tokens, QUOTES);
    expect(synced.currentWordIndex).toBe(2);
  });

  it("sync returns the same snapshot when nothing changes", () => {
    const tokens = tokenizeText("plain words");
    const snap = createTypingSnapshot(tokens);
    expect(syncSnapshotIgnoredCharacters(snap, tokens, QUOTES)).toBe(snap);
    expect(syncSnapshotIgnoredCharacters(snap, tokens, new Set())).toBe(snap);
    expect(syncSnapshotIgnoredCharacters(snap, [], QUOTES)).toBe(snap);
  });

  it("sync leaves a completed final word alone", () => {
    const tokens = tokenizeText('ab "');
    const snap = createTypingSnapshot(tokens, 1_000);
    expect(syncSnapshotIgnoredCharacters(snap, tokens, QUOTES)).toBe(snap);
  });
});

// ---------------------------------------------------------------------------
// Surrogate pairs
// ---------------------------------------------------------------------------

describe("applyTypingInput: surrogate-pair characters", () => {
  it("restores an old offset inside a surrogate pair at the start of that character", () => {
    const tokens = tokenizeText("a😀b");
    const snapshot = createTypingSnapshot(tokens, 2);
    expect(snapshot.words[0].typed).toBe("a");
    expect(currentCursorIndex(snapshot, tokens)).toBe(1);
  });

  it("auto-consumes ignored emoji and removes them along with the preceding typed scalar", () => {
    const session = start("a😀b", {ignoredCharacterSet: new Set(["😀"])});
    press(session, "a");
    expect(currentCursorIndex(session.snapshot, session.tokens)).toBe(3);
    press(session, BS);
    expect(currentCursorIndex(session.snapshot, session.tokens)).toBe(0);
    press(session, "a", "b");
    expect(progress(session)).toBe(1);
  });

  it("reopens a skipped final word with Backspace and awards credit only when typed", () => {
    const session = press(start("a z", {tabToSkip: true}), "a", " ", "Tab");
    expect(progress(session)).toBe(1);
    press(session, BS);
    expect(currentCursorIndex(session.snapshot, session.tokens)).toBe(2);
    expect(session.snapshot.words[1]).toEqual({typed: "", completed: false, skipped: false});
    press(session, "z");
    expect(progress(session)).toBe(1);
    expect(session.events[session.events.length - 1].typedChars).toBe(1);
  });

  it.each(["😀", "𝄞"])("preserves target offsets when correcting %s", glyph => {
    const session = press(start(glyph + "ab"), "x");
    expect(session.events[0].expected).toBe(glyph);
    expect(currentCursorIndex(session.snapshot, session.tokens)).toBe(2);
    press(session, BS, glyph, glyph);
    expect(currentCursorIndex(session.snapshot, session.tokens)).toBe(3);
    press(session, BS, "a", "b");
    expect(progress(session)).toBe(1);
    expect(session.events[session.events.length - 1]?.errors).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

function charEvent(at: number, cursorIndex: number, extra: Partial<KeystrokeEvent> = {}): KeystrokeEvent {
  return { at, type: "char", char: "a", expected: "a", isCorrect: true, chapterIndex: 0, cursorIndex, ...extra };
}

describe("calculateActiveDuration", () => {
  it("returns 0 for no events and at least 1s otherwise", () => {
    expect(calculateActiveDuration([], 0, 50_000)).toBe(0);
    expect(calculateActiveDuration([charEvent(10, 0)], 0, 20)).toBe(1);
  });

  it("excludes gaps of 10s or more", () => {
    const events = [charEvent(1_000, 0), charEvent(2_000, 1), charEvent(20_000, 2)];
    expect(calculateActiveDuration(events, 0, 20_000)).toBe(2);
    // Exactly the threshold is excluded too.
    expect(calculateActiveDuration([charEvent(10_000, 0)], 0, 10_000)).toBe(1);
  });

  it("excludes explicitly paused intervals", () => {
    const events = [charEvent(1_000, 0), charEvent(2_000, 1), charEvent(9_000, 2)];
    expect(calculateActiveDuration(events, 0, 9_000)).toBe(9);
    expect(calculateActiveDuration(events, 0, 9_000, 10_000, [{ start: 2_000, end: 8_000 }])).toBe(3);
  });

  it("excludes a trailing pause after the last event", () => {
    const events = [charEvent(1_000, 0), charEvent(2_000, 1)];
    expect(calculateActiveDuration(events, 0, 9_000)).toBe(9);
    expect(calculateActiveDuration(events, 0, 9_000, 10_000, [{ start: 3_000, end: 9_000 }])).toBe(3);
  });
});

describe("finalizeMetrics", () => {
  it("excludes paused intervals from duration", () => {
    const events = [charEvent(1_000, 0), charEvent(2_000, 1), charEvent(9_000, 2)];
    const unpaused = finalizeMetrics(events, 0, 9_000);
    const paused = finalizeMetrics(events, 0, 9_000, [{ start: 2_000, end: 8_000 }]);
    expect(unpaused.durationSeconds).toBe(9);
    expect(paused.durationSeconds).toBe(3);
    expect(paused.wpm).toBeGreaterThan(unpaused.wpm);
    expect(paused.effectiveEndTimeMs).toBe(9_000);
  });

  it("excludes gaps longer than 10s", () => {
    const events = [charEvent(1_000, 0), charEvent(2_000, 1), charEvent(30_000, 2)];
    expect(finalizeMetrics(events, 0, 30_000).durationSeconds).toBe(2);
  });

  it("caps wpm at 350", () => {
    const events = Array.from({ length: 500 }, (_, i) => charEvent(1 + i, i));
    const m = finalizeMetrics(events, 0, 600);
    expect(m.durationSeconds).toBe(1);
    expect(m.wpm).toBe(350);
  });

  it("does not count skipped words towards typedWords", () => {
    const events: KeystrokeEvent[] = [
      charEvent(100, 0, { typedChars: 4, correctChars: 4, errors: 0 }),
      { at: 200, type: "meta", skippedWord: true, chapterIndex: 0, cursorIndex: 4 },
      { at: 300, type: "meta", skippedWord: true, typedChars: 0, chapterIndex: 0, cursorIndex: 8 },
      charEvent(400, 12, { typedChars: 3, correctChars: 2, errors: 1 }),
    ];
    const m = finalizeMetrics(events, 0, 500);
    expect(m.wordsTyped).toBe(2);
    expect(m.charsTyped).toBe(7);
    expect(m.errors).toBe(1);
  });

  it("reports 100% accuracy with no typing events", () => {
    expect(finalizeMetrics([], 0, 1_000).accuracy).toBe(100);
  });

  it("keys first attempts by chapter and cursor index", () => {
    const events = [
      charEvent(100, 0, { chapterIndex: 0, isCorrect: false }),
      charEvent(200, 0, { chapterIndex: 0, isCorrect: true }),
      charEvent(300, 0, { chapterIndex: 1, isCorrect: true }),
    ];
    expect(finalizeMetrics(events, 0, 400).accuracy).toBe(50);
  });
});

describe("metrics accumulator", () => {
  it("matches computeMetrics for a real typing session", () => {
    const s = press(start("cat dog bird", { tabToSkip: true }), "x", BS);
    type(s, "cat ");
    press(s, "Tab");
    type(s, "bird");

    const acc = createMetricsAccumulator();
    for (const ev of s.events) {
      recordMetricsEvent(acc, ev, 1_000);
    }
    const live = computeLiveMetricsFromAccumulator(acc, 1_000, s.clock, s.snapshot, s.tokens);
    const elapsedMs = calculateActiveDurationMs(s.events, 1_000, s.clock);
    const reference = computeMetrics(s.events, elapsedMs / 1000, s.snapshot, s.tokens);

    expect(live.typedWords).toBe(reference.typedWords);
    expect(live.typedWords).toBe(2);
    expect(live.typedChars).toBe(reference.typedChars);
    expect(live.errors).toBe(reference.errors);
    expect(live.accuracy).toBeCloseTo(reference.accuracy, 10);
    expect(live.elapsedSeconds).toBe(Math.round(elapsedMs / 1000));
    expect(live.wpm).toBeCloseTo(reference.wpm, 10);
    expect(live.progress).toBe(1);
  });

  it("deduplicates correctChars on backspace and word re-completion, and blocks 0%-accuracy mashing", () => {
    // 1. Retyping after backspace does not inflate correctChars/WPM
    const s = type(start("their book"), "th");
    press(s, WORD_DELETE);
    type(s, "their book");
    const m = finalizeMetrics(s.events, 1_000, s.clock);
    expect(m.wordsTyped).toBe(2);
    expect(m.charsTyped).toBe(10);
    // WPM computed strictly over 10 net correct chars
    const activeMs = calculateActiveDurationMs(s.events, 1_000, s.clock);
    expect(m.wpm).toBeCloseTo((10 / 5) / (activeMs / 60_000), 6);

    // 2. Re-opening previous word via Backspace + Space does not double-count typedWords
    const s2 = type(start("ab cd"), "ab ");
    press(s2, BS, " ");
    type(s2, "cd");
    const m2 = finalizeMetrics(s2.events, 1_000, s2.clock);
    expect(m2.wordsTyped).toBe(2);

    // 3. 0%-accuracy key-mashing awards 0 typedWords
    const s3 = type(start("cat dog"), "xxxxxxxx");
    const m3 = finalizeMetrics(s3.events, 1_000, s3.clock);
    expect(m3.wordsTyped).toBe(0);
    expect(m3.wpm).toBe(0);
  });

  it("realigns to next word when pressing Space early and preserves text on Backspace", () => {
    const s = type(start("the cat"), "th ");
    expect(s.snapshot.currentWordIndex).toBe(1);
    expect(s.snapshot.words[0].completed).toBe(true);
    expect(s.snapshot.words[0].typed).toBe("th");
    const evt = s.events[s.events.length - 1];
    expect(evt).toMatchObject({ type: "space", isCorrect: false, correctChars: 2, typedChars: 2, errors: 2 });

    // Backspace immediately reopens "th" without chopping off the 'h'
    press(s, BS);
    expect(s.snapshot.currentWordIndex).toBe(0);
    expect(s.snapshot.words[0]).toEqual({ typed: "th", completed: false, skipped: false });
  });

  it("normalizes invisible format chars, non-breaking hyphens, fraction slashes, and two/three-em dashes", () => {
    expect(normalizeTypingText("spot\u2060—say")).toBe("spot--say");
    expect(normalizeTypingText("a\u200Bb\u00ADc\uFEFFd")).toBe("abcd");
    expect(normalizeTypingText("½")).toBe("1/2");
    expect(normalizeTypingText("well\u2011known")).toBe("well-known");
    expect(normalizeTypingText("«hi» „ho“ 5′ 2″ 1∶2")).toBe("\"hi\" \"ho\" 5' 2\" 1:2");
    expect(normalizeTypingText("a⸺b⸻c")).toBe("a----b------c");
  });

  it("returns empty metrics before the first event", () => {
    const tokens = tokenizeText("ab cd");
    const snap = createTypingSnapshot(tokens, 3);
    const live = computeLiveMetricsFromAccumulator(createMetricsAccumulator(), null, 5_000, snap, tokens);
    expect(live).toMatchObject({ wpm: 0, accuracy: 100, elapsedSeconds: 0, typedWords: 0 });
    expect(live.progress).toBeCloseTo(3 / 5);
  });

  it("subtracts paused time and ignores gaps over the threshold", () => {
    const acc = createMetricsAccumulator();
    recordMetricsEvent(acc, charEvent(1_000, 0), 0);
    expect(acc.activeMs).toBe(1_000);
    recordMetricsEvent(acc, charEvent(9_000, 1), 0, 10_000, 6_000);
    expect(acc.activeMs).toBe(3_000);
    recordMetricsEvent(acc, charEvent(30_000, 2), 0);
    expect(acc.activeMs).toBe(3_000);
    expect(acc.lastEventAt).toBe(30_000);
  });

  it("excludes the current pause from the trailing live gap and caps wpm", () => {
    const tokens = tokenizeText("ab");
    const snap = createTypingSnapshot(tokens);
    const acc = createMetricsAccumulator();
    for (let i = 0; i < 500; i += 1) {
      recordMetricsEvent(acc, charEvent(1 + i, i), 1);
    }
    const live = computeLiveMetricsFromAccumulator(acc, 1, 6_000, snap, tokens, 10_000, 5_500);
    expect(live.elapsedSeconds).toBe(1);
    expect(live.wpm).toBe(350);
  });
});
