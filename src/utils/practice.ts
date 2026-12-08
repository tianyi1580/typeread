import * as wordBanks from "../lib/word-bank";
import type { AnalyticsSummary, PracticeWordBankType } from "../types";

export type PracticeDifficulty = "easy" | "medium" | "hard";
export type WeakDrillFocus = "all" | "errors" | "slowest";
export type WeakTargetSource = "error-bigram" | "slow-bigram" | "low-accuracy" | "missed-key" | "custom";
export type WeakTargetKind = "letters" | "number" | "punctuation";

export interface WeakTarget {
  pattern: string;
  source: WeakTargetSource;
  kind: WeakTargetKind;
  weight: number;
  detail?: string;
}

export interface StarterDrillPreset {
  id: string;
  label: string;
  patterns: string[];
}

export const STARTER_DRILL_PRESETS: readonly StarterDrillPreset[] = [
  { id: "common-bigrams", label: "Common Bigrams", patterns: ["th", "he", "in", "er", "ou", "ch"] },
  { id: "pinky-keys", label: "Pinky Keys", patterns: ["q", "a", "z", "p"] },
  { id: "home-row", label: "Home Row", patterns: ["a", "s", "d", "f", "j", "k", "l"] },
  { id: "top-row", label: "Top Row", patterns: ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"] },
  { id: "bottom-row", label: "Bottom Row", patterns: ["z", "x", "c", "v", "b", "n", "m"] },
] as const;

const PUNCTUATION_ENDINGS = [".", ",", ";", "!", "?"];
const TRAILING_PUNCTUATION = new Set([".", ",", ";", ":", "!", "?"]);
const TYPEABLE_PUNCTUATION = new Set([".", ",", ";", ":", "!", "?", "'", '"', "-", "(", ")"]);
const WRAPPING_PUNCTUATION: Record<string, [string, string]> = {
  '"': ['"', '"'],
  "(": ["(", ")"],
  ")": ["(", ")"],
  "[": ["[", "]"],
  "]": ["[", "]"],
};
const CONTRACTION_SUFFIXES = ["'s", "'t", "'re", "'ve", "'ll", "'d"];

export function resolvePracticeDifficulty(bankType: PracticeWordBankType): PracticeDifficulty {
  if (bankType === "easy" || bankType === "medium" || bankType === "hard") {
    return bankType;
  }
  return "medium";
}

export function normalizeDrillPattern(raw: string): string {
  return raw.trim().toLowerCase();
}

export function classifyPattern(pattern: string): WeakTargetKind | null {
  if (!pattern || /\s/.test(pattern)) {
    return null;
  }
  if (/^[a-z]+$/.test(pattern)) {
    return "letters";
  }
  if (/^[0-9]+$/.test(pattern)) {
    return "number";
  }
  if (/[^a-z0-9\s]/.test(pattern)) {
    return "punctuation";
  }
  return null;
}

export function parseCustomTargetInput(raw: string): string[] {
  const rawParts = raw.trim().split(/\s+/).filter(Boolean);
  const tokens: string[] = [];

  for (const part of rawParts) {
    if (part === ",") {
      tokens.push(",");
      continue;
    }
    if (part.includes(",") && part.replace(/,/g, "").length > 0) {
      for (const piece of part.split(",")) {
        const trimmed = piece.trim().toLowerCase();
        if (trimmed) tokens.push(trimmed);
      }
      continue;
    }
    tokens.push(part.toLowerCase());
  }

  const deduped: string[] = [];
  for (const token of tokens) {
    const cleaned = token.slice(0, 6);
    if (cleaned && classifyPattern(cleaned) && !deduped.includes(cleaned)) {
      deduped.push(cleaned);
    }
  }
  return deduped;
}

function isAutoDrillableKey(pattern: string): boolean {
  if (pattern.length !== 1) return false;
  return /^[a-z0-9]$/.test(pattern) || TYPEABLE_PUNCTUATION.has(pattern);
}

function isPatternIgnored(pattern: string, ignoredCharacters?: Set<string>): boolean {
  if (!ignoredCharacters || ignoredCharacters.size === 0) {
    return false;
  }
  for (const ch of pattern) {
    if (ignoredCharacters.has(ch) || ignoredCharacters.has(ch.toUpperCase())) {
      return true;
    }
  }
  return false;
}

export interface ComputeWeakTargetsOptions {
  focus?: WeakDrillFocus;
  customPatterns?: string[] | null;
  excludedPatterns?: string[];
  ignoredCharacters?: Set<string>;
}

/**
 * Computes ranked weak-key targets from analytics or explicit custom targets.
 * Respects ignored characters for auto-detected targets and annotates each target
 * with its kind (letters / number / punctuation) and source metric.
 */
export function computeWeakTargets(
  analytics: AnalyticsSummary | null,
  options: ComputeWeakTargetsOptions = {},
): WeakTarget[] {
  const { focus = "all", customPatterns, excludedPatterns = [], ignoredCharacters } = options;
  const excludedSet = new Set(excludedPatterns.map(normalizeDrillPattern));

  if (customPatterns && customPatterns.length > 0) {
    const targets: WeakTarget[] = [];
    const seen = new Set<string>();
    for (const raw of customPatterns) {
      const pattern = normalizeDrillPattern(raw);
      const kind = classifyPattern(pattern);
      if (!kind || seen.has(pattern) || excludedSet.has(pattern)) {
        continue;
      }
      seen.add(pattern);
      targets.push({
        pattern,
        source: "custom",
        kind,
        weight: 4,
        detail: isPatternIgnored(pattern, ignoredCharacters) ? "auto-skipped" : "custom",
      });
    }
    return targets;
  }

  if (!analytics) {
    return [];
  }

  const targets: WeakTarget[] = [];
  const seen = new Set<string>();
  let nonLetterCount = 0;

  const pushTarget = (target: WeakTarget, maxTotal: number) => {
    if (targets.length >= maxTotal) return;
    if (seen.has(target.pattern) || excludedSet.has(target.pattern)) return;
    if (isPatternIgnored(target.pattern, ignoredCharacters)) return;
    if (target.kind !== "letters" && nonLetterCount >= 2) return;
    seen.add(target.pattern);
    if (target.kind !== "letters") nonLetterCount += 1;
    targets.push(target);
  };

  const accuracyLookup = new Map<string, { correct: number; total: number }>();
  for (const acc of analytics.keyAccuracies ?? []) {
    const key = normalizeDrillPattern(acc.key);
    if (key.length !== 1) continue;
    const prev = accuracyLookup.get(key);
    if (prev) {
      prev.correct += acc.correct;
      prev.total += acc.total;
    } else {
      accuracyLookup.set(key, { correct: acc.correct, total: acc.total });
    }
  }

  const includeErrors = focus === "all" || focus === "errors";
  const includeSlowest = focus === "all" || focus === "slowest";

  if (includeErrors) {
    // 1. Error-prone letter bigrams ranked by error rate (then sample count)
    const errorBigrams = [...(analytics.aggregateTransitions?.errorProne ?? [])]
      .filter((item) => {
        const clean = normalizeDrillPattern(item.combo);
        return /^[a-z]{2,}$/.test(clean) && item.samples >= 2 && item.errorRate > 0;
      })
      .sort((a, b) => b.errorRate - a.errorRate || b.samples - a.samples);

    const bigramLimit = focus === "errors" ? 5 : 3;
    for (const item of errorBigrams) {
      const pattern = normalizeDrillPattern(item.combo);
      pushTarget(
        {
          pattern,
          source: "error-bigram",
          kind: "letters",
          weight: 3.5 + Math.min(item.errorRate, 1) * 6,
          detail: `${Math.round(item.errorRate * 100)}% err`,
        },
        bigramLimit,
      );
    }

    // 2. Lowest-accuracy single keys (sorted worst first; letters, digits, or typeable ASCII punctuation)
    const lowAccuracyKeys = Array.from(accuracyLookup.entries())
      .filter(([pattern, stats]) => isAutoDrillableKey(pattern) && stats.total >= 5 && stats.correct / stats.total < 0.96)
      .sort(([, a], [, b]) => {
        const accA = a.correct / a.total;
        const accB = b.correct / b.total;
        if (Math.abs(accA - accB) > 0.001) return accA - accB;
        return b.total - b.correct - (a.total - a.correct);
      });

    const accLimit = focus === "errors" ? 8 : 6;
    for (const [pattern, stats] of lowAccuracyKeys) {
      const kind = classifyPattern(pattern);
      if (!kind) continue;
      const accuracy = stats.correct / stats.total;
      pushTarget(
        {
          pattern,
          source: "low-accuracy",
          kind,
          weight: 2.5 + (1 - accuracy) * 8,
          detail: `${Math.round(accuracy * 100)}% acc`,
        },
        accLimit,
      );
    }

    // 3. Frequent missed keys from confusion pairs (filtering out near-perfect high-volume keys)
    const confusionLimit = focus === "errors" ? 8 : 7;
    for (const pair of analytics.aggregateConfusions ?? []) {
      const pattern = normalizeDrillPattern(pair.expected);
      if (!isAutoDrillableKey(pattern)) continue;
      const kind = classifyPattern(pattern);
      if (!kind) continue;
      const stats = accuracyLookup.get(pattern);
      if (stats && stats.total >= 20 && stats.correct / stats.total >= 0.98) {
        continue;
      }
      pushTarget(
        {
          pattern,
          source: "missed-key",
          kind,
          weight: 2 + Math.min(pair.count / 10, 3),
          detail: `${pair.count} misses`,
        },
        confusionLimit,
      );
    }
  }

  if (includeSlowest) {
    // 4. Slowest letter bigrams ranked by average transition latency
    const slowBigrams = [...(analytics.aggregateTransitions?.slowest ?? [])]
      .filter((item) => {
        const clean = normalizeDrillPattern(item.combo);
        return /^[a-z]{2,}$/.test(clean) && item.samples >= 3 && item.averageMs > 0;
      })
      .sort((a, b) => b.averageMs - a.averageMs || b.samples - a.samples);

    const slowLimit = focus === "slowest" ? 8 : 8;
    for (const item of slowBigrams) {
      const pattern = normalizeDrillPattern(item.combo);
      pushTarget(
        {
          pattern,
          source: "slow-bigram",
          kind: "letters",
          weight: 2.2 + Math.min(item.averageMs / 250, 3),
          detail: `${Math.round(item.averageMs)}ms`,
        },
        slowLimit,
      );
    }
  }

  return targets;
}

function getWordBankOrder(difficulty: PracticeDifficulty): readonly string[][] {
  if (difficulty === "easy") {
    return [wordBanks.easy, wordBanks.medium, wordBanks.hard];
  }
  if (difficulty === "hard") {
    return [wordBanks.hard, wordBanks.medium, wordBanks.easy];
  }
  return [wordBanks.medium, wordBanks.easy, wordBanks.hard];
}

export interface PracticeBuildResult {
  text: string;
  difficulty: PracticeDifficulty;
  activeLetterPatterns: string[];
  activeNumberPatterns: string[];
  activePunctuationPatterns: string[];
  inactiveNumberPatterns: string[];
  inactivePunctuationPatterns: string[];
  matchedWordCount: number;
  targetedWordCount: number;
  expandedDifficultyFallback: boolean;
  unmatchedLetterPatterns: string[];
}

export interface BuildPracticeTextOptions {
  weakKeysEnabled?: boolean;
  weakTargets?: WeakTarget[];
  includePunctuation?: boolean;
  includeNumbers?: boolean;
}

function generateTargetedNumber(pattern: string, nextRand: () => number): string {
  const digits = pattern.replace(/[^0-9]/g, "");
  if (!digits) {
    return String(Math.floor(nextRand() * 990) + 10);
  }
  if (digits.length >= 3) {
    return digits.slice(0, 4);
  }
  const targetLen = digits.length === 1 ? (nextRand() < 0.5 ? 2 : 3) : 3;
  const remaining = targetLen - digits.length;
  const insertPos = Math.floor(nextRand() * (remaining + 1));
  let out = "";
  for (let i = 0; i <= remaining; i += 1) {
    if (i === insertPos) {
      out += digits;
    }
    if (i < remaining) {
      const randDigit = i === 0 && insertPos > 0 ? 1 + Math.floor(nextRand() * 9) : Math.floor(nextRand() * 10);
      out += String(randDigit);
    }
  }
  return out;
}

function applyTargetedPunctuation(
  word: string,
  pattern: string,
  secondaryWord: string,
  nextRand: () => number,
): { text: string; capitalizeNext: boolean } {
  const symbol = pattern.replace(/[a-z0-9]/g, "")[0] ?? pattern[0] ?? ".";

  if (TRAILING_PUNCTUATION.has(symbol)) {
    return {
      text: `${word}${symbol}`,
      capitalizeNext: symbol === "." || symbol === "!" || symbol === "?",
    };
  }

  if (symbol === "'") {
    const suffix = CONTRACTION_SUFFIXES[Math.floor(nextRand() * CONTRACTION_SUFFIXES.length)] ?? "'s";
    return { text: `${word}${suffix}`, capitalizeNext: false };
  }

  if (symbol === "-") {
    return { text: `${word}-${secondaryWord}`, capitalizeNext: false };
  }

  const wrap = WRAPPING_PUNCTUATION[symbol];
  if (wrap) {
    return { text: `${wrap[0]}${word}${wrap[1]}`, capitalizeNext: false };
  }

  // Fallback for other symbols like /, @, #, %, etc.
  return { text: `${word}${symbol}`, capitalizeNext: false };
}

export function buildPracticeText(
  seed: number,
  wordCount: number,
  difficulty: PracticeDifficulty = "easy",
  options: BuildPracticeTextOptions = {},
): PracticeBuildResult {
  let state = (seed || 1) >>> 0;
  const nextRand = () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state / 0x80000000;
  };

  const bankOrder = getWordBankOrder(difficulty);
  const primaryBank = bankOrder[0];
  const weakKeysEnabled = Boolean(options.weakKeysEnabled);
  const weakTargets = weakKeysEnabled ? (options.weakTargets ?? []) : [];
  const includePunctuation = Boolean(options.includePunctuation);
  const includeNumbers = Boolean(options.includeNumbers);

  const letterTargets = weakTargets.filter((t) => t.kind === "letters");
  const allNumberTargets = weakTargets.filter((t) => t.kind === "number");
  const allPunctTargets = weakTargets.filter((t) => t.kind === "punctuation");

  const activeNumberTargets = includeNumbers ? allNumberTargets : [];
  const activePunctTargets = includePunctuation ? allPunctTargets : [];

  // Build per-pattern word buckets from the chosen difficulty first,
  // expanding to adjacent banks only for rare patterns with < 8 matches.
  const bucketMap = new Map<string, string[]>();
  const uniqueMatchedWords = new Set<string>();
  const unmatchedLetterPatterns: string[] = [];
  let expandedDifficultyFallback = false;

  const allLetterPatterns = letterTargets.map((t) => t.pattern);

  for (const target of letterTargets) {
    const seenForPattern = new Set<string>();
    const primaryMatches: string[] = [];
    for (const w of primaryBank) {
      if (w.includes(target.pattern) && !seenForPattern.has(w)) {
        seenForPattern.add(w);
        primaryMatches.push(w);
      }
    }

    const bucket = [...primaryMatches];
    if (bucket.length < 8) {
      for (let tierIdx = 1; tierIdx < bankOrder.length && bucket.length < 18; tierIdx += 1) {
        for (const w of bankOrder[tierIdx]) {
          if (w.includes(target.pattern) && !seenForPattern.has(w)) {
            seenForPattern.add(w);
            bucket.push(w);
            expandedDifficultyFallback = true;
            if (bucket.length >= 24) break;
          }
        }
      }
    }

    if (bucket.length === 0) {
      unmatchedLetterPatterns.push(target.pattern);
      continue;
    }

    // Prioritize words that hit multiple active targets (stored twice for subtle preference)
    const multiHit: string[] = [];
    if (allLetterPatterns.length > 1) {
      for (const w of bucket) {
        let hitCount = 0;
        for (const p of allLetterPatterns) {
          if (w.includes(p)) hitCount += 1;
        }
        if (hitCount >= 2) {
          multiHit.push(w);
        }
      }
    }

    const weightedBucket = multiHit.length > 0 ? [...bucket, ...multiHit] : bucket;
    bucketMap.set(target.pattern, weightedBucket);
    for (const w of bucket) {
      uniqueMatchedWords.add(w);
    }
  }

  const matchedLetterTargets = letterTargets.filter((t) => bucketMap.has(t.pattern));
  const useCountByPattern = new Map<string, number>();
  for (const t of matchedLetterTargets) {
    useCountByPattern.set(t.pattern, 0);
  }

  const pickWeightedLetterTarget = (): WeakTarget | null => {
    if (matchedLetterTargets.length === 0) return null;
    // Anti-starvation weighting: priority weight divided by (1 + uses * 0.25)
    let totalWeight = 0;
    const weights = matchedLetterTargets.map((t) => {
      const uses = useCountByPattern.get(t.pattern) ?? 0;
      const w = Math.max(0.5, t.weight) / (1 + uses * 0.25);
      totalWeight += w;
      return w;
    });
    let roll = nextRand() * totalWeight;
    for (let i = 0; i < matchedLetterTargets.length; i += 1) {
      roll -= weights[i];
      if (roll <= 0) {
        const chosen = matchedLetterTargets[i];
        useCountByPattern.set(chosen.pattern, (useCountByPattern.get(chosen.pattern) ?? 0) + 1);
        return chosen;
      }
    }
    const fallback = matchedLetterTargets[matchedLetterTargets.length - 1];
    useCountByPattern.set(fallback.pattern, (useCountByPattern.get(fallback.pattern) ?? 0) + 1);
    return fallback;
  };

  const pickWordFromPool = (pool: string[], previousBase: string): string => {
    if (pool.length === 0) return "the";
    if (pool.length === 1) return pool[0];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = pool[Math.floor(nextRand() * pool.length)] ?? pool[0];
      if (candidate !== previousBase) {
        return candidate;
      }
    }
    return pool[0];
  };

  const generated: string[] = [];
  let capitalizeNext = includePunctuation;
  let previousBaseWord = "";
  let targetedWordCount = 0;

  const numberProbability = activeNumberTargets.length > 0 ? 0.16 : 0.09;
  const punctuationProbability = activePunctTargets.length > 0 ? 0.24 : 0.16;
  const letterTargetRatio = matchedLetterTargets.length > 0 ? 0.84 : 0;

  for (let index = 0; index < wordCount; index += 1) {
    if (includeNumbers && nextRand() < numberProbability) {
      if (activeNumberTargets.length > 0) {
        const numTarget = activeNumberTargets[Math.floor(nextRand() * activeNumberTargets.length)];
        generated.push(generateTargetedNumber(numTarget.pattern, nextRand));
        targetedWordCount += 1;
      } else {
        generated.push(String(Math.floor(nextRand() * 990) + 10));
      }
      capitalizeNext = false;
      previousBaseWord = "";
      continue;
    }

    let isTargeted = false;
    let baseWord: string;

    if (matchedLetterTargets.length > 0 && nextRand() < letterTargetRatio) {
      const chosenTarget = pickWeightedLetterTarget();
      const bucket = chosenTarget ? bucketMap.get(chosenTarget.pattern) : undefined;
      baseWord = bucket ? pickWordFromPool(bucket, previousBaseWord) : pickWordFromPool(primaryBank, previousBaseWord);
      isTargeted = Boolean(bucket);
    } else {
      baseWord = pickWordFromPool(primaryBank, previousBaseWord);
    }

    previousBaseWord = baseWord;
    let word = baseWord;

    if (capitalizeNext && word.length > 0) {
      word = word.charAt(0).toUpperCase() + word.slice(1);
      capitalizeNext = false;
    }

    if (includePunctuation && nextRand() < punctuationProbability) {
      if (activePunctTargets.length > 0) {
        const punctTarget = activePunctTargets[Math.floor(nextRand() * activePunctTargets.length)];
        const secondary = pickWordFromPool(primaryBank, baseWord);
        const applied = applyTargetedPunctuation(word, punctTarget.pattern, secondary, nextRand);
        word = applied.text;
        capitalizeNext = applied.capitalizeNext;
        isTargeted = true;
      } else {
        const mark = PUNCTUATION_ENDINGS[Math.floor(nextRand() * PUNCTUATION_ENDINGS.length)];
        word += mark;
        if (mark === "." || mark === "!" || mark === "?") {
          capitalizeNext = true;
        }
      }
    }

    if (isTargeted) {
      targetedWordCount += 1;
    }
    generated.push(word);
  }

  return {
    text: generated.join(" "),
    difficulty,
    activeLetterPatterns: matchedLetterTargets.map((t) => t.pattern),
    activeNumberPatterns: activeNumberTargets.map((t) => t.pattern),
    activePunctuationPatterns: activePunctTargets.map((t) => t.pattern),
    inactiveNumberPatterns: includeNumbers ? [] : allNumberTargets.map((t) => t.pattern),
    inactivePunctuationPatterns: includePunctuation ? [] : allPunctTargets.map((t) => t.pattern),
    matchedWordCount: uniqueMatchedWords.size,
    targetedWordCount,
    expandedDifficultyFallback,
    unmatchedLetterPatterns,
  };
}
