import type { KeystrokeEvent, LiveMetrics, TokenizedWord, TypingSnapshot, WordTypingState } from "../types";
import { clamp } from "../lib/utils";

/**
 * Behavior options for the typing engine.
 */
interface TypingBehavior {
  /** Whether pressing Tab skips the current word. */
  tabToSkip?: boolean;
  /** Set of characters to ignore when comparing typed vs expected. */
  ignoredCharacterSet?: ReadonlySet<string>;
  /** The current keyboard layout ID. */
  layoutId?: string;
}

/**
 * Input event for a keystroke.
 */
interface TypingInput {
  /** The key pressed. */
  key: string;
  /** Whether the Ctrl key was held down. */
  ctrlKey?: boolean;
}

/** Default characters to ignore if ignoreQuotationMarks is enabled. */
export const DEFAULT_IGNORED_CHARACTERS = '"\'“”‘’';

const INVISIBLE_FORMAT_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

function isAsciiClean(input: string): boolean {
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code > 0x7e || (code < 0x20 && code !== 0x0a)) {
      return false;
    }
  }
  return true;
}

/**
 * Normalizes a single character or string for consistent typing comparison.
 * Replaces curly quotes, em dashes, non-breaking hyphens, fraction slashes, etc.
 * and strips invisible format/control characters.
 */
export function normalizeTypingChar(input: string) {
  if (isAsciiClean(input)) {
    return input;
  }
  return input
    .replace(INVISIBLE_FORMAT_RE, "")
    .replace(/[“”„‟″«»]/g, "\"")
    .replace(/[‘’‚‛′ʼʽ‹›]/g, "'")
    .replace(/\u2E3B/g, "------")
    .replace(/\u2E3A/g, "----")
    .replace(/[—―]/g, "--")
    .replace(/[–‐‑‒−]/g, "-")
    .replace(/…/g, "...")
    .replace(/\u2044/g, "/")
    .replace(/\u2236/g, ":")
    .replace(/\u00a0/g, " ");
}

/**
 * Normalizes full text content, handling line endings and special characters.
 */
export function normalizeTypingText(text: string) {
  if (isAsciiClean(text)) {
    return text;
  }
  const lf = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (isAsciiClean(lf)) {
    return lf;
  }
  // Run normalizeTypingChar before and after NFKC so NFKC outputs (e.g. ½ -> 1⁄2, ‑ -> ‐) map to ASCII.
  return normalizeTypingChar(normalizeTypingChar(lf).normalize("NFKC"));
}

const NON_IGNORABLE_CHARS = new Set([" ", "\n", "\r", "\t"]);

/**
 * Parses a string specification of ignored characters into a Set.
 * Supports comma-separated or quoted formats, while protecting core whitespace
 * keys (Space, Enter, Tab) so typing navigation can never be disabled.
 * 
 * @param spec - The string specification of ignored characters.
 * @returns A Set of parsed characters.
 */
export function parseIgnoredCharacterSet(spec: string) {
  const parsed = new Set<string>();
  if (!spec || !spec.trim()) {
    return parsed;
  }

  const addAllowedChar = (character: string) => {
    if (NON_IGNORABLE_CHARS.has(character)) {
      return;
    }
    const normalized = normalizeTypingChar(character);
    for (const n of [...normalized]) {
      if (!NON_IGNORABLE_CHARS.has(n)) {
        parsed.add(n);
      }
    }
    parsed.add(character);
  };

  const quotedPattern = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g;
  let match: RegExpExecArray | null;
  let hasQuotedToken = false;

  while ((match = quotedPattern.exec(spec)) !== null) {
    hasQuotedToken = true;
    const value = unescapeSettingToken(match[1] ?? match[2] ?? "");
    for (const character of [...value]) {
      addAllowedChar(character);
    }
  }

  if (hasQuotedToken) {
    return parsed;
  }

  for (const fragment of spec.split(",")) {
    const value = fragment.trim();
    if (!value) {
      continue;
    }
    for (const character of [...value]) {
      addAllowedChar(character);
    }
  }

  return parsed;
}

/**
 * Normalizes text specifically for comparison, filtering out ignored characters.
 * 
 * @param input - The input string to normalize.
 * @param ignoredCharacterSet - Optional set of characters to ignore.
 * @returns The normalized string ready for comparison.
 */
export function normalizeForCompare(input: string, ignoredCharacterSet?: ReadonlySet<string>) {
  const normalized = isAsciiClean(input)
    ? input
    : normalizeTypingChar(normalizeTypingChar(input).normalize("NFKC"));
  if (!ignoredCharacterSet || ignoredCharacterSet.size === 0) {
    return normalized;
  }

  return [...normalized].filter((character) => !charIsIgnored(character, ignoredCharacterSet)).join("");
}

/**
 * Checks whether a typed character satisfies an expected character.
 * Pressing either Enter (`\n`) or Space (` `) satisfies a carriage return (`\n`) target.
 */
export function charactersMatch(
  expected: string,
  typed: string,
  ignoredCharacterSet?: ReadonlySet<string>,
) {
  const normalizedExpected = normalizeForCompare(expected, ignoredCharacterSet);
  const normalizedTyped = normalizeForCompare(typed, ignoredCharacterSet);
  if (normalizedExpected === normalizedTyped) {
    return true;
  }
  return normalizedExpected === "\n" && normalizedTyped === " ";
}

/**
 * Checks if a character is in the ignored set.
 * 
 * @param char - The character to check.
 * @param set - The set of ignored characters.
 * @returns True if the character should be ignored.
 */
function charIsIgnored(char: string, set?: ReadonlySet<string>) {
  if (!set || set.size === 0) return false;
  if (set.has(char)) return true;
  const normalized = normalizeTypingChar(char).normalize("NFKC");
  for (const n of [...normalized]) {
    if (set.has(n)) return true;
  }
  return false;
}

/**
 * Tokenizes text into words and their trailing whitespace.
 * 
 * @param text - The text to tokenize.
 * @returns An array of tokenized words.
 */
export function tokenizeText(text: string): TokenizedWord[] {
  const normalizedText = normalizeTypingText(text);
  const tokens: TokenizedWord[] = [];
  const regex = /(\S+)(\s*)/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(normalizedText)) !== null) {
    const [full, word, separator] = match;
    tokens.push({
      id: `${tokens.length}-${match.index}`,
      word,
      separator,
      start: match.index,
      end: match.index + full.length,
    });
  }

  return tokens;
}


/**
 * Creates a typing snapshot based on the current cursor position in the text.
 * 
 * @param tokens - The tokenized words.
 * @param cursorTextIndex - The current character index of the cursor.
 * @returns A new TypingSnapshot.
 */
export function createTypingSnapshot(
  tokens: TokenizedWord[],
  cursorTextIndex = 0,
  ignoredCharacterSet?: ReadonlySet<string>,
): TypingSnapshot {
  const words = tokens.map<WordTypingState>(() => ({
    typed: "",
    completed: false,
    skipped: false,
  }));

  if (tokens.length === 0) {
    return {
      currentWordIndex: 0,
      words,
    };
  }

  const lastToken = tokens[tokens.length - 1];
  const clampedIndex = clamp(cursorTextIndex, 0, lastToken.end);
  let currentWordIndex = tokens.length - 1;
  let currentTyped = expectedText(tokens[currentWordIndex]);

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (clampedIndex <= token.start) {
      currentWordIndex = index;
      currentTyped = "";
      break;
    }

    if (clampedIndex < token.end) {
      currentWordIndex = index;
      currentTyped = expectedText(token).slice(0, clampedIndex - token.start).replace(/[\uD800-\uDBFF]$/, "");
      break;
    }
  }

  for (let index = 0; index < currentWordIndex; index += 1) {
    words[index] = {
      typed: expectedText(tokens[index]),
      completed: true,
      skipped: false,
    };
  }

  words[currentWordIndex] = {
    typed: currentTyped,
    completed: currentTyped.length >= expectedText(tokens[currentWordIndex]).length,
    skipped: false,
  };

  const snapshot: TypingSnapshot = {
    currentWordIndex,
    words,
  };

  if (ignoredCharacterSet && ignoredCharacterSet.size > 0 && !snapshot.words[snapshot.currentWordIndex]?.completed) {
    advanceIgnoredWordsAndLeadingChars(snapshot, tokens, ignoredCharacterSet);
  }

  return snapshot;
}

/**
 * Creates a typing snapshot starting at the beginning of a specific word.
 * 
 * @param tokens - The tokenized words.
 * @param wordIndex - The index of the word to start at.
 * @param ignoredCharacterSet - Optional set of ignored characters.
 * @returns A new TypingSnapshot.
 */
export function createSnapshotFromWordStart(
  tokens: TokenizedWord[],
  wordIndex: number,
  ignoredCharacterSet?: ReadonlySet<string>,
) {
  if (tokens.length === 0) {
    return createTypingSnapshot(tokens, 0, ignoredCharacterSet);
  }

  const safeIndex = clamp(wordIndex, 0, tokens.length - 1);
  return createTypingSnapshot(tokens, tokens[safeIndex].start, ignoredCharacterSet);
}

/**
 * Advances past newly ignored characters/words at the current cursor position
 * when ignored-character settings change mid-session.
 */
export function syncSnapshotIgnoredCharacters(
  snapshot: TypingSnapshot,
  tokens: TokenizedWord[],
  ignoredCharacterSet?: ReadonlySet<string>,
): TypingSnapshot {
  if (!ignoredCharacterSet || ignoredCharacterSet.size === 0 || tokens.length === 0) {
    return snapshot;
  }

  const next: TypingSnapshot = {
    currentWordIndex: snapshot.currentWordIndex,
    words: snapshot.words.slice(),
  };
  const current = next.words[next.currentWordIndex];
  if (!current || current.completed) {
    return snapshot;
  }

  advanceIgnoredWordsAndLeadingChars(next, tokens, ignoredCharacterSet);

  const prevWord = snapshot.words[snapshot.currentWordIndex];
  const nextWord = next.words[next.currentWordIndex];
  if (
    next.currentWordIndex === snapshot.currentWordIndex &&
    nextWord?.typed === prevWord?.typed &&
    nextWord?.completed === prevWord?.completed
  ) {
    return snapshot;
  }

  return next;
}

/**
 * Resolves the word index from a character index.
 * 
 * @param tokens - The tokenized words.
 * @param cursorTextIndex - The character index.
 * @returns The corresponding word index.
 */
export function wordIndexFromTextIndex(tokens: TokenizedWord[], cursorTextIndex: number) {
  if (tokens.length === 0) {
    return 0;
  }

  const lastToken = tokens[tokens.length - 1];
  const clampedIndex = clamp(cursorTextIndex, 0, lastToken.end);
  let low = 0;
  let high = tokens.length - 1;
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (clampedIndex < tokens[mid].end) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }
  return low;
}

/**
 * Resolves the character index of the start of a word.
 * 
 * @param tokens - The tokenized words.
 * @param wordIndex - The word index.
 * @returns The starting character index.
 */
export function textIndexForWordStart(tokens: TokenizedWord[], wordIndex: number) {
  if (tokens.length === 0) {
    return 0;
  }

  return tokens[clamp(wordIndex, 0, tokens.length - 1)]?.start ?? 0;
}

/**
 * Computes the score (correct chars, errors) for a typed word.
 * 
 * @param expected - The expected word text.
 * @param typed - The actual typed text.
 * @param options - Typing behavior options.
 * @returns Object containing correctChars, typedChars, and errors.
 */
export function computeWordScore(expected: string, typed: string, options: TypingBehavior = {}) {
  const normalizedExpected = Array.from(normalizeForCompare(expected, options.ignoredCharacterSet));
  const normalizedTyped = Array.from(normalizeForCompare(typed, options.ignoredCharacterSet));
  const overlap = Math.max(normalizedExpected.length, normalizedTyped.length);
  let correctChars = 0;
  let errors = 0;

  for (let index = 0; index < overlap; index += 1) {
    const exp = normalizedExpected[index];
    const got = normalizedTyped[index];
    if (!got && exp) {
      errors += 1;
      continue;
    }
    if (exp !== undefined && got !== undefined && charactersMatch(exp, got)) {
      correctChars += 1;
    } else if (got) {
      errors += 1;
    }
  }

  return {
    correctChars,
    typedChars: normalizedTyped.length,
    errors,
  };
}


/**
 * Moves the cursor to the previous word in the snapshot.
 * 
 * @param snapshot - The current TypingSnapshot.
 * @returns The updated snapshot.
 */
export function moveToPreviousWord(snapshot: TypingSnapshot, tokens?: TokenizedWord[]) {
  if (snapshot.currentWordIndex === 0) {
    return snapshot;
  }

  snapshot.currentWordIndex -= 1;
  const current = getMutableWord(snapshot, snapshot.currentWordIndex);
  if (!current) {
    return snapshot;
  }
  current.completed = false;
  current.skipped = false;

  const token = tokens?.[snapshot.currentWordIndex];
  if (current.typed.length > 0 && (!token || targetOffset(current, token) > token.word.length)) {
    current.typed = current.typed.replace(/[\s\S]$/u, "");
  }

  return snapshot;
}

/**
 * Applies a keystroke input to the current typing snapshot.
 * 
 * @param snapshot - The current TypingSnapshot.
 * @param tokens - The tokenized words.
 * @param input - The keystroke input.
 * @param timestamp - The timestamp of the event.
 * @param chapterIndex - The current chapter index.
 * @param options - Typing behavior options.
 * @returns Object containing the updated snapshot and an optional KeystrokeEvent.
 */
export function applyTypingInput(
  snapshot: TypingSnapshot,
  tokens: TokenizedWord[],
  input: TypingInput,
  timestamp: number,
  chapterIndex: number,
  options: TypingBehavior = {},
): { snapshot: TypingSnapshot; event?: KeystrokeEvent } {
  const current = getMutableWord(snapshot, snapshot.currentWordIndex);
  const token = tokens[snapshot.currentWordIndex];

  if (!current || !token) {
    return { snapshot };
  }

  const isFinalWordCompleted =
    snapshot.currentWordIndex >= tokens.length - 1 && current.completed;
  const isBackspaceInput = input.key === "Backspace";
  if (isFinalWordCompleted && !isBackspaceInput) {
    return { snapshot };
  }

  if (isBackspaceInput && options.ignoredCharacterSet?.size &&
      !current.skipped && ![...current.typed].some(ch => !charIsIgnored(ch, options.ignoredCharacterSet)) &&
      snapshot.currentWordIndex > 0 && tokens.slice(0, snapshot.currentWordIndex)
        .every(previous => isTokenWordEntirelyIgnored(previous, options.ignoredCharacterSet))) {
    return { snapshot };
  }

  if (input.ctrlKey && input.key === "Backspace") {
    const expected = currentExpectedCharacter(current, token);
    deleteCurrentWord(snapshot, tokens, options.ignoredCharacterSet);
    const activeToken = tokens[snapshot.currentWordIndex];
    const activeWord = snapshot.words[snapshot.currentWordIndex];
    return {
      snapshot,
      event: {
        at: timestamp,
        type: "meta",
        expected,
        layout: options.layoutId,
        chapterIndex,
        cursorIndex: activeWord && activeToken ? activeToken.start + targetOffset(activeWord, activeToken) : 0,
      },
    };
  }

  if (input.key === "Backspace") {
    const expected = currentExpectedCharacter(current, token);
    const hasNonIgnoredTyped = [...current.typed].some(
      (ch) => !charIsIgnored(ch, options.ignoredCharacterSet),
    );
    if (current.typed.length > 0 && hasNonIgnoredTyped) {
      while (current.typed && charIsIgnored(Array.from(current.typed).pop()!, options.ignoredCharacterSet)) {
        current.typed = current.typed.replace(/[\s\S]$/u, "");
      }
      if (current.typed.length > 0) {
        current.typed = current.typed.replace(/[\s\S]$/u, "");
      }
      current.completed = false;
      current.skipped = false;
      if (![...current.typed].some((ch) => !charIsIgnored(ch, options.ignoredCharacterSet))) {
        current.typed = "";
        autoConsumeIgnoredCharacters(current, token, options.ignoredCharacterSet);
      }
    } else if (current.skipped && current.completed) {
      current.completed = false;
      current.skipped = false;
      autoConsumeIgnoredCharacters(current, token, options.ignoredCharacterSet);
    } else {
      current.typed = "";
      current.completed = false;
      current.skipped = false;
      if (snapshot.currentWordIndex === 0) {
        autoConsumeIgnoredCharacters(current, token, options.ignoredCharacterSet);
      } else {
        moveToPreviousWord(snapshot, tokens);
        // Skip backwards past any purely-ignored standalone tokens
        while (
          snapshot.currentWordIndex > 0 &&
          isTokenWordEntirelyIgnored(tokens[snapshot.currentWordIndex], options.ignoredCharacterSet)
        ) {
          const skippedState = getMutableWord(snapshot, snapshot.currentWordIndex);
          if (skippedState) {
            skippedState.typed = "";
            skippedState.completed = false;
          }
          moveToPreviousWord(snapshot, tokens);
        }
        const landedToken = tokens[snapshot.currentWordIndex];
        const landedWord = getMutableWord(snapshot, snapshot.currentWordIndex);
        if (
          landedWord &&
          landedToken &&
          ![...landedWord.typed].some((ch) => !charIsIgnored(ch, options.ignoredCharacterSet))
        ) {
          landedWord.typed = "";
          autoConsumeIgnoredCharacters(landedWord, landedToken, options.ignoredCharacterSet);
        }
      }
    }
    const updatedToken = tokens[snapshot.currentWordIndex];
    const updatedWord = snapshot.words[snapshot.currentWordIndex];
    const cursorIndex = updatedWord && updatedToken ? updatedToken.start + targetOffset(updatedWord, updatedToken) : 0;
    return {
      snapshot,
      event: {
        at: timestamp,
        type: "backspace",
        expected,
        layout: options.layoutId,
        chapterIndex,
        cursorIndex,
        wordIndex: snapshot.currentWordIndex,
      },
    };
  }

  if (input.key === "Tab") {
    if (!options.tabToSkip) {
      return { snapshot };
    }

    current.completed = true;
    current.skipped = true;
    current.typed = "";
    if (snapshot.currentWordIndex < snapshot.words.length - 1) {
      snapshot.currentWordIndex += 1;
      advanceIgnoredWordsAndLeadingChars(snapshot, tokens, options.ignoredCharacterSet);
    }
    return {
      snapshot,
      event: {
        at: timestamp,
        type: "meta",
        expected: currentExpectedCharacter(current, token),
        layout: options.layoutId,
        chapterIndex,
        cursorIndex: token.start + current.typed.length,
        skippedWord: true,
      },
    };
  }


  const isEnter = input.key === "Enter";
  if (isEnter || isTypingCharacter(input.key)) {
    autoConsumeIgnoredCharacters(current, token, options.ignoredCharacterSet);

    const offset = targetOffset(current, token);
    const cursorIndex = token.start + offset;
    const normalized = isEnter ? "\n" : normalizeTypingText(input.key);
    const remaining = expectedText(token).slice(offset);
    const matchesExpansion = normalized.length > 1 && remaining.startsWith(normalized);
    const expected = matchesExpansion ? normalized : currentExpectedCharacter(current, token);
    const inputChar = matchesExpansion ? normalized : Array.from(normalized)[0];

    if (charIsIgnored(inputChar, options.ignoredCharacterSet)) {
      return { snapshot };
    }

    const completedWordIndex = snapshot.currentWordIndex;
    const expectedValue = expectedText(token);
    const hasNonIgnoredTyped = [...current.typed].some(
      (ch) => !charIsIgnored(ch, options.ignoredCharacterSet),
    );
    // Spacebar word-realignment: pressing Space early inside a word with >= 1 typed char
    // completes that word with untyped chars scored as errors and advances to the next word.
    if (
      inputChar === " " &&
      offset < token.word.length &&
      hasNonIgnoredTyped &&
      token.separator.length > 0 &&
      snapshot.currentWordIndex < snapshot.words.length - 1
    ) {
      current.completed = true;
      const score = computeWordScore(expectedValue, current.typed, options);
      snapshot.currentWordIndex += 1;
      advanceIgnoredWordsAndLeadingChars(snapshot, tokens, options.ignoredCharacterSet);
      return {
        snapshot,
        event: {
          at: timestamp,
          type: "space",
          char: inputChar,
          expected,
          isCorrect: false,
          layout: options.layoutId,
          chapterIndex,
          cursorIndex,
          wordIndex: completedWordIndex,
          correctChars: score.correctChars,
          typedChars: score.typedChars,
          errors: score.errors,
        },
      };
    }

    const isCorrect = charactersMatch(expected ?? "", inputChar, options.ignoredCharacterSet);
    current.typed += inputChar;

    autoConsumeIgnoredCharacters(current, token, options.ignoredCharacterSet);

    if (targetOffset(current, token) >= expectedValue.length) {
      current.completed = true;
      const score = computeWordScore(expectedValue, current.typed, options);
      if (snapshot.currentWordIndex < snapshot.words.length - 1) {
        snapshot.currentWordIndex += 1;
        advanceIgnoredWordsAndLeadingChars(snapshot, tokens, options.ignoredCharacterSet);
      }

      return {
        snapshot,
        event: {
          at: timestamp,
          type: isEnter ? "enter" : (inputChar === " " ? "space" : "char"),
          char: inputChar,
          expected,
          isCorrect,
          layout: options.layoutId,
          chapterIndex,
          cursorIndex,
          wordIndex: completedWordIndex,
          correctChars: score.correctChars,
          typedChars: score.typedChars,
          errors: score.errors,
        },
      };
    }

    return {
      snapshot,
      event: {
        at: timestamp,
        type: isEnter ? "enter" : (inputChar === " " ? "space" : "char"),
        char: inputChar,
        expected,
        isCorrect,
        layout: options.layoutId,
        chapterIndex,
        cursorIndex,
        wordIndex: completedWordIndex,
      },
    };
  }

  return { snapshot };
}

/**
 * Calculates the current cursor index in the text.
 * 
 * @param snapshot - The current TypingSnapshot.
 * @param tokens - The tokenized words.
 * @returns The character index of the cursor.
 */
export function currentCursorIndex(snapshot: TypingSnapshot, tokens: TokenizedWord[]) {
  const currentToken = tokens[snapshot.currentWordIndex];
  if (!currentToken) {
    const lastToken = tokens[tokens.length - 1];
    return lastToken?.end ?? 0;
  }

  const wordState = snapshot.words[snapshot.currentWordIndex];
  if (!wordState) {
    return currentToken.start;
  }

  return wordState.completed ? currentToken.end : currentToken.start + targetOffset(wordState, currentToken);
}

/**
 * Calculates the current progress as a fraction (0 to 1).
 * 
 * @param snapshot - The current TypingSnapshot.
 * @param tokens - The tokenized words.
 * @returns The progress fraction.
 */
export function currentProgress(snapshot: TypingSnapshot, tokens: TokenizedWord[]) {
  const lastToken = tokens[tokens.length - 1];
  if (!lastToken) {
    return 1;
  }

  const start = tokens[0].start;
  return (currentCursorIndex(snapshot, tokens) - start) / Math.max(lastToken.end - start, 1);
}

function computePausedOverlapMs(
  start: number,
  end: number,
  pausedIntervals?: ReadonlyArray<{ start: number; end: number }>,
): number {
  if (!pausedIntervals || pausedIntervals.length === 0 || end <= start) {
    return 0;
  }
  let overlap = 0;
  for (const interval of pausedIntervals) {
    const lo = Math.max(start, interval.start);
    const hi = Math.min(end, interval.end);
    if (hi > lo) {
      overlap += hi - lo;
    }
  }
  return Math.min(end - start, overlap);
}

/**
 * Calculates the active typing duration, excluding pauses longer than thresholdMs
 * and any explicitly paused intervals.
 * 
 * @param events - The keystroke events.
 * @param startTime - The session start timestamp.
 * @param currentTime - The current timestamp.
 * @param thresholdMs - The pause threshold in milliseconds (default 10s).
 * @param pausedIntervals - Optional explicit pause intervals to exclude.
 * @returns The active duration in seconds.
 */
export function calculateActiveDurationMs(
  events: KeystrokeEvent[],
  startTime: number,
  currentTime: number,
  thresholdMs: number = 10000,
  pausedIntervals?: ReadonlyArray<{ start: number; end: number }>,
): number {
  if (events.length === 0) {
    return 0;
  }

  let activeMs = 0;
  let lastAt = startTime;

  for (const event of events) {
    const rawGap = event.at - lastAt;
    const gap = Math.max(0, rawGap - computePausedOverlapMs(lastAt, event.at, pausedIntervals));
    if (gap < thresholdMs) {
      activeMs += gap;
    }
    lastAt = event.at;
  }

  const rawFinalGap = currentTime - lastAt;
  const finalGap = Math.max(0, rawFinalGap - computePausedOverlapMs(lastAt, currentTime, pausedIntervals));
  if (finalGap < thresholdMs) {
    activeMs += finalGap;
  }

  return Math.max(1000, activeMs);
}

export function calculateActiveDuration(
  events: KeystrokeEvent[],
  startTime: number,
  currentTime: number,
  thresholdMs: number = 10000,
  pausedIntervals?: ReadonlyArray<{ start: number; end: number }>,
): number {
  const activeMs = calculateActiveDurationMs(events, startTime, currentTime, thresholdMs, pausedIntervals);
  return activeMs === 0 ? 0 : Math.round(activeMs / 1000);
}

interface CreditedPosition {
  chapter: number;
  cursor: number;
  len: number;
}

interface CompletedWordContribution {
  chapter: number;
  wordIndex: number;
  typedChars: number;
  errors: number;
  countedWord: boolean;
}

/**
 * Summarizes session events to calculate typed words, chars, errors, etc.
 */
function summarizeSessionEvents(events: KeystrokeEvent[]) {
  const acc = createMetricsAccumulator();
  for (const event of events) {
    recordMetricsEvent(acc, event, event.at);
  }
  const totalFirstAttempts = acc.firstAttempts.size;
  const accuracy =
    totalFirstAttempts === 0 ? 100 : clamp((acc.correctFirstAttempts / totalFirstAttempts) * 100, 0, 100);

  return {
    typedWords: acc.typedWords,
    typedChars: acc.typedChars,
    correctChars: acc.correctChars,
    errors: acc.errors,
    accuracy,
  };
}

/**
 * Computes live metrics during a typing session.
 * 
 * @param events - The keystroke events.
 * @param elapsedSeconds - Elapsed time in seconds.
 * @param snapshot - The current TypingSnapshot.
 * @param tokens - The tokenized words.
 * @returns The LiveMetrics.
 */
export function computeMetrics(
  events: KeystrokeEvent[],
  elapsedSeconds: number,
  snapshot: TypingSnapshot,
  tokens: TokenizedWord[],
): LiveMetrics {
  // Live and persisted metrics need to share identical event accounting or the HUD lies.
  const { typedWords, typedChars, correctChars, errors, accuracy } = summarizeSessionEvents(events);
  const minutes = Math.max(elapsedSeconds / 60, 1 / 60);
  const rawWpm = correctChars / 5 / minutes;
  const wpm = Math.min(rawWpm, 350);
  const progress = currentProgress(snapshot, tokens);

  return {
    wpm,
    accuracy,
    elapsedSeconds,
    typedWords,
    typedChars,
    errors,
    progress,
    chapterProgress: progress,
  };
}

/**
 * Finalizes metrics at the end of a typing session.
 * 
 * @param events - The keystroke events.
 * @param startTime - The session start timestamp.
 * @param endTime - The session end timestamp.
 * @returns Finalized metrics.
 */
export function finalizeMetrics(
  events: KeystrokeEvent[],
  startTime: number,
  endTime: number,
  pausedIntervals?: ReadonlyArray<{ start: number; end: number }>,
  thresholdMs: number = 10000,
) {
  const activeMs = calculateActiveDurationMs(events, startTime, endTime, thresholdMs, pausedIntervals);
  const durationSeconds = activeMs === 0 ? 0 : Math.round(activeMs / 1000);
  const { typedWords, typedChars, correctChars, errors, accuracy } = summarizeSessionEvents(events);

  const minutes = activeMs / 60_000;
  const rawWpm = minutes <= 0 ? 0 : correctChars / 5 / minutes;
  const wpm = Math.min(rawWpm, 350);

  return {
    wordsTyped: typedWords,
    charsTyped: typedChars,
    errors,
    wpm,
    accuracy,
    durationSeconds,
    effectiveEndTimeMs: endTime,
  };
}

/**
 * Incremental O(1) accumulator for live session metrics so per-keystroke
 * updates do not re-scan the entire keystroke history array.
 */
export interface SessionMetricsAccumulator {
  typedWords: number;
  typedChars: number;
  correctChars: number;
  errors: number;
  correctFirstAttempts: number;
  firstAttempts: Map<string, boolean>;
  creditedPositions: Map<string, CreditedPosition>;
  completedWords: Map<string, CompletedWordContribution>;
  activeMs: number;
  lastEventAt: number | null;
}

export function createMetricsAccumulator(): SessionMetricsAccumulator {
  return {
    typedWords: 0,
    typedChars: 0,
    correctChars: 0,
    errors: 0,
    correctFirstAttempts: 0,
    firstAttempts: new Map<string, boolean>(),
    creditedPositions: new Map<string, CreditedPosition>(),
    completedWords: new Map<string, CompletedWordContribution>(),
    activeMs: 0,
    lastEventAt: null,
  };
}

export function recordMetricsEvent(
  acc: SessionMetricsAccumulator,
  event: KeystrokeEvent,
  sessionStartAt: number,
  thresholdMs = 10000,
  pausedMsSinceLastEvent = 0,
): void {
  const prevAt = acc.lastEventAt ?? sessionStartAt;
  const gap = Math.max(0, (event.at - prevAt) - Math.max(0, pausedMsSinceLastEvent));
  if (gap > 0 && gap < thresholdMs) {
    acc.activeMs += gap;
  }
  acc.lastEventAt = event.at;

  const chapter = event.chapterIndex ?? 0;

  if (event.type === "backspace" || (event.type === "meta" && !event.skippedWord)) {
    if (event.cursorIndex !== undefined) {
      for (const [k, pos] of acc.creditedPositions) {
        if (pos.chapter === chapter && pos.cursor >= event.cursorIndex) {
          acc.creditedPositions.delete(k);
          acc.correctChars = Math.max(0, acc.correctChars - pos.len);
        }
      }
    }
    if (event.wordIndex !== undefined) {
      for (const [k, word] of acc.completedWords) {
        if (word.chapter === chapter && word.wordIndex >= event.wordIndex) {
          acc.completedWords.delete(k);
          if (word.countedWord) acc.typedWords = Math.max(0, acc.typedWords - 1);
          acc.typedChars = Math.max(0, acc.typedChars - word.typedChars);
          acc.errors = Math.max(0, acc.errors - word.errors);
        }
      }
    }
    return;
  }

  if ((event.type === "char" || event.type === "space" || event.type === "enter") && event.cursorIndex !== undefined) {
    const key = `${chapter}:${event.cursorIndex}`;
    if (!acc.firstAttempts.has(key)) {
      const ok = !!event.isCorrect;
      acc.firstAttempts.set(key, ok);
      if (ok) {
        acc.correctFirstAttempts += 1;
      }
    }
    if (event.isCorrect && !acc.creditedPositions.has(key)) {
      const len = event.char ? Math.max(1, event.char.length) : 1;
      acc.creditedPositions.set(key, { chapter, cursor: event.cursorIndex, len });
      acc.correctChars += len;
    }
  }

  if (!event.skippedWord && event.typedChars !== undefined) {
    const countedWord = event.correctChars === undefined || event.correctChars > 0;
    const errors = event.errors ?? 0;
    if (event.wordIndex !== undefined) {
      const wordKey = `${chapter}:w${event.wordIndex}`;
      const prior = acc.completedWords.get(wordKey);
      if (prior) {
        if (prior.countedWord) acc.typedWords = Math.max(0, acc.typedWords - 1);
        acc.typedChars = Math.max(0, acc.typedChars - prior.typedChars);
        acc.errors = Math.max(0, acc.errors - prior.errors);
      }
      acc.completedWords.set(wordKey, {
        chapter,
        wordIndex: event.wordIndex,
        typedChars: event.typedChars,
        errors,
        countedWord,
      });
    }
    if (countedWord) {
      acc.typedWords += 1;
    }
    acc.typedChars += event.typedChars;
    acc.errors += errors;
  }
}

export function computeLiveMetricsFromAccumulator(
  acc: SessionMetricsAccumulator,
  sessionStartAt: number | null,
  currentTime: number,
  snapshot: TypingSnapshot,
  tokens: TokenizedWord[],
  thresholdMs = 10000,
  currentPauseMs = 0,
): LiveMetrics {
  if (!sessionStartAt || acc.lastEventAt === null) {
    const progress = currentProgress(snapshot, tokens);
    return {
      wpm: 0,
      accuracy: 100,
      elapsedSeconds: 0,
      typedWords: 0,
      typedChars: 0,
      errors: 0,
      progress,
      chapterProgress: progress,
    };
  }

  let totalActiveMs = acc.activeMs;
  const finalGap = Math.max(0, (currentTime - acc.lastEventAt) - Math.max(0, currentPauseMs));
  if (finalGap > 0 && finalGap < thresholdMs) {
    totalActiveMs += finalGap;
  }
  const safeActiveMs = Math.max(1000, totalActiveMs);
  const elapsedSeconds = Math.round(safeActiveMs / 1000);
  const totalFirstAttempts = acc.firstAttempts.size;
  const accuracy =
    totalFirstAttempts === 0 ? 100 : clamp((acc.correctFirstAttempts / totalFirstAttempts) * 100, 0, 100);
  const minutes = safeActiveMs / 60_000;
  const rawWpm = acc.correctChars / 5 / minutes;
  const wpm = Math.min(rawWpm, 350);
  const progress = currentProgress(snapshot, tokens);

  return {
    wpm,
    accuracy,
    elapsedSeconds,
    typedWords: acc.typedWords,
    typedChars: acc.typedChars,
    errors: acc.errors,
    progress,
    chapterProgress: progress,
  };
}

function deleteCurrentWord(
  snapshot: TypingSnapshot,
  tokens: TokenizedWord[],
  ignoredCharacterSet?: ReadonlySet<string>,
) {
  const current = getMutableWord(snapshot, snapshot.currentWordIndex);
  const token = tokens[snapshot.currentWordIndex];
  const hasNonIgnoredTyped = current
    ? [...current.typed].some((ch) => !charIsIgnored(ch, ignoredCharacterSet))
    : false;
  if (current && hasNonIgnoredTyped) {
    current.typed = "";
    current.completed = false;
    current.skipped = false;
    if (token) {
      autoConsumeIgnoredCharacters(current, token, ignoredCharacterSet);
    }
    return;
  }

  if (snapshot.currentWordIndex === 0) {
    if (current && token) {
      current.typed = "";
      autoConsumeIgnoredCharacters(current, token, ignoredCharacterSet);
    }
    return;
  }

  if (current) {
    current.typed = "";
    current.completed = false;
    current.skipped = false;
  }

  snapshot.currentWordIndex -= 1;
  while (
    snapshot.currentWordIndex > 0 &&
    isTokenWordEntirelyIgnored(tokens[snapshot.currentWordIndex], ignoredCharacterSet)
  ) {
    const skipped = getMutableWord(snapshot, snapshot.currentWordIndex);
    if (skipped) {
      skipped.typed = "";
      skipped.completed = false;
    }
    snapshot.currentWordIndex -= 1;
  }

  const previous = getMutableWord(snapshot, snapshot.currentWordIndex);
  const prevToken = tokens[snapshot.currentWordIndex];
  if (!previous) {
    return;
  }
  previous.typed = "";
  previous.completed = false;
  previous.skipped = false;
  if (prevToken) {
    autoConsumeIgnoredCharacters(previous, prevToken, ignoredCharacterSet);
  }
}

function isTokenWordEntirelyIgnored(token: TokenizedWord | undefined, ignoredCharacterSet?: ReadonlySet<string>) {
  if (!token || !ignoredCharacterSet || ignoredCharacterSet.size === 0 || token.word.length === 0) {
    return false;
  }
  return [...token.word].every((ch) => charIsIgnored(ch, ignoredCharacterSet));
}

function advanceIgnoredWordsAndLeadingChars(
  snapshot: TypingSnapshot,
  tokens: TokenizedWord[],
  ignoredCharacterSet?: ReadonlySet<string>,
) {
  if (!ignoredCharacterSet || ignoredCharacterSet.size === 0) {
    return;
  }

  while (snapshot.currentWordIndex < tokens.length) {
    const token = tokens[snapshot.currentWordIndex];
    const wordState = getMutableWord(snapshot, snapshot.currentWordIndex);
    if (!token || !wordState) {
      return;
    }

    if (isTokenWordEntirelyIgnored(token, ignoredCharacterSet)) {
      wordState.typed = expectedText(token);
      wordState.completed = true;
      wordState.skipped = false;
      if (snapshot.currentWordIndex < tokens.length - 1) {
        snapshot.currentWordIndex += 1;
        continue;
      }
      return;
    }

    autoConsumeIgnoredCharacters(wordState, token, ignoredCharacterSet);
    if (targetOffset(wordState, token) >= expectedText(token).length) {
      wordState.completed = true;
      if (snapshot.currentWordIndex < tokens.length - 1) {
        snapshot.currentWordIndex += 1;
        continue;
      }
    }
    return;
  }
}

function autoConsumeIgnoredCharacters(
  state: WordTypingState,
  token: TokenizedWord,
  ignoredCharacterSet?: ReadonlySet<string>,
) {
  if (!ignoredCharacterSet || ignoredCharacterSet.size === 0) {
    return;
  }

  let next = currentExpectedCharacter(state, token);
  while (next && charIsIgnored(next, ignoredCharacterSet)) {
    state.typed += next;
    next = currentExpectedCharacter(state, token);
  }
}

function expectedText(token: TokenizedWord) {
  return token.word + token.separator;
}

export function isTypingCharacter(key: string) {
  if (key.length === 1) {
    const code = key.charCodeAt(0);
    return code < 0xd800 || code > 0xdfff;
  }
  if (key.length === 2) {
    const hi = key.charCodeAt(0);
    const lo = key.charCodeAt(1);
    return hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff;
  }
  return false;
}

// Persistent offsets use UTF-16. A mistyped scalar still consumes exactly one target scalar.
function targetOffset(state: WordTypingState, token: TokenizedWord) {
  const expected = expectedText(token);
  if (!/[\uD800-\uDFFF]/.test(expected) && !/[\uD800-\uDFFF]/.test(state.typed)) {
    return Math.min(expected.length, state.typed.length);
  }
  let offset = 0;
  for (const _ of state.typed) {
    const code = expected.codePointAt(offset);
    if (code === undefined) break;
    offset += code > 0xffff ? 2 : 1;
  }
  return offset;
}

function currentExpectedCharacter(state: WordTypingState, token: TokenizedWord) {
  const code = expectedText(token).codePointAt(targetOffset(state, token));
  return code === undefined ? undefined : String.fromCodePoint(code);
}

function getMutableWord(snapshot: TypingSnapshot, index: number) {
  const state = snapshot.words[index];
  if (!state) {
    return undefined;
  }

  const clone = { ...state };
  snapshot.words[index] = clone;
  return clone;
}

function unescapeSettingToken(value: string) {
  return value
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t")
    .replace(/\\"/g, "\"")
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, "\\");
}
