/**
 * @file demo.ts
 * @description Mock data and settings used for onboarding, testing, and fallback states.
 */

import type { AnalyticsSummary, AppSettings, ParsedBook } from "../types";

import { buildProfileProgress } from "./progression";

export const demoSettings: AppSettings = {
  theme: "sepia",
  font: "jetbrains-mono",
  readFont: "atkinson",
  readerMode: "spread",
  interactionMode: "type",
  baseFontSize: 19,
  lineHeight: 1.75,
  tabToSkip: true,
  ignoreQuotationMarks: false,
  ignoredCharacters: "",
  focusMode: true,
  keyboardSound: "off",
  keyboardLayout: "qwerty-us",
  customKeyboardLayout: "",
  smoothCaret: false,
  typeTestDuration: 60,
  versusBotCpm: 300,
  practiceWordBankType: "easy",
  errorColor: "#ed8796",
  successColor: "#a6da95",
  effectsIntensity: "full",
  username: "",
  profileBio: "",
};

const demoText = `Chapter One

When I wrote the following pages, or rather the bulk of them, I lived alone, in the woods, a mile from any neighbor, in a house which I had built myself, on the shore of Walden Pond, in Concord, Massachusetts, and earned my living by the labor of my hands only. I lived there two years and two months. At present I am a sojourner in civilized life again.

I went to the woods because I wished to live deliberately, to front only the essential facts of life, and see if I could not learn what it had to teach, and not, when I came to die, discover that I had not lived.

Chapter Two

Morning is when I am awake and there is a dawn in me. Moral reform is the effort to throw off sleep. To be awake is to be alive. I have never yet met a man who was quite awake. How could I have looked him in the face?

Chapter Three

In the midst of this chopping sea of civilized life, such are the clouds and storms and quicksands and thousand-and-one items to be allowed for, that a man has to live, if he would not founder and go to the bottom and not make his port at all, by dead reckoning, and he must be a great calculator indeed who succeeds.`;

const chapterRanges = demoText.split(/\n\n(?=Chapter )/);

export const demoBook: ParsedBook = {
  id: 1,
  title: "Walden (Excerpt)",
  author: "Henry David Thoreau",
  path: "/demo/walden-excerpt.md",
  format: "md",
  coverPath: null,
  currentIndex: 0,
  currentChapter: 0,
  readIndex: 0,
  readChapter: 0,
  typeProgress: 0,
  readProgress: 0,
  totalChars: demoText.length,
  pinned: true,
  averageWpm: 64.2,
  addedAt: new Date("2026-04-24T00:00:00Z").toISOString(),
  chapters: chapterRanges.map((chapter, index) => ({
    id: `demo-${index}`,
    title: chapter.split("\n")[0] || `Chapter ${index + 1}`,
    start: 0,
    end: chapter.length,
    text: chapter,
    chunks: [
      {
        id: `demo-${index}-chunk-0`,
        start: 0,
        end: chapter.length,
        text: chapter,
      },
    ],
  })),
};

export const demoAnalytics: AnalyticsSummary = {
  totalWordsTyped: 12480,
  totalCharsTyped: 64320,
  totalTimeSeconds: 16420,
  averageWpm: 62.4,
  averageAccuracy: 96.3,
  sessions: 42,
  history: [
    { day: "2026-04-18", wpm: 54, accuracy: 93.9, sessions: 4, wordsTyped: 860 },
    { day: "2026-04-19", wpm: 57.2, accuracy: 95.1, sessions: 5, wordsTyped: 1045 },
    { day: "2026-04-20", wpm: 59.6, accuracy: 95.7, sessions: 6, wordsTyped: 1180 },
    { day: "2026-04-21", wpm: 61.3, accuracy: 96.1, sessions: 7, wordsTyped: 1290 },
    { day: "2026-04-22", wpm: 63.9, accuracy: 96.5, sessions: 8, wordsTyped: 1415 },
    { day: "2026-04-23", wpm: 64.5, accuracy: 97.2, sessions: 6, wordsTyped: 1322 },
    { day: "2026-04-24", wpm: 66.1, accuracy: 96.8, sessions: 6, wordsTyped: 1840 },
  ],
  sessionPoints: [
    {
      id: 1,
      bookId: 1,
      title: "Walden (Excerpt)",
      source: "book",
      startTime: "2026-04-24T13:15:00.000Z",
      endTime: "2026-04-24T13:42:00.000Z",
      durationSeconds: 1620,
      wordsTyped: 1840,
      charsTyped: 9270,
      wpm: 68.1,
      accuracy: 97.4,
      xpGained: 2878,
      rhythmScore: 88,
      focusScore: 92,
    },
    {
      id: 2,
      bookId: 1,
      title: "Walden (Excerpt)",
      source: "book",
      startTime: "2026-04-23T20:04:00.000Z",
      endTime: "2026-04-23T20:26:00.000Z",
      durationSeconds: 1320,
      wordsTyped: 1322,
      charsTyped: 6815,
      wpm: 60.1,
      accuracy: 95.9,
      xpGained: 1904,
      rhythmScore: 81,
      focusScore: 89,
    },
    {
      id: 3,
      bookId: 1,
      title: "Walden (Excerpt)",
      source: "book",
      startTime: "2026-04-22T17:20:00.000Z",
      endTime: "2026-04-22T17:40:00.000Z",
      durationSeconds: 1200,
      wordsTyped: 1185,
      charsTyped: 6120,
      wpm: 58.4,
      accuracy: 95.1,
      xpGained: 1692,
      rhythmScore: 78,
      focusScore: 86,
    },
    {
      id: 4,
      bookId: 1,
      title: "Walden (Excerpt)",
      source: "book",
      startTime: "2026-04-21T11:00:00.000Z",
      endTime: "2026-04-21T11:23:00.000Z",
      durationSeconds: 1380,
      wordsTyped: 1260,
      charsTyped: 6450,
      wpm: 59.7,
      accuracy: 96.1,
      xpGained: 1824,
      rhythmScore: 82,
      focusScore: 90,
    },
    {
      id: 5,
      bookId: 1,
      title: "Walden (Excerpt)",
      source: "book",
      startTime: "2026-04-20T09:28:00.000Z",
      endTime: "2026-04-20T09:47:00.000Z",
      durationSeconds: 1140,
      wordsTyped: 980,
      charsTyped: 5180,
      wpm: 55.3,
      accuracy: 94.8,
      xpGained: 980,
      rhythmScore: 73,
      focusScore: 84,
    },
  ],
  profile: buildProfileProgress(42750, 6, 1200),
  achievements: [
    { key: "speed-30", earnedAt: "2026-04-18T10:00:00.000Z" },
    { key: "speed-50", earnedAt: "2026-04-19T10:00:00.000Z" },
    { key: "duration-5", earnedAt: "2026-04-20T10:00:00.000Z" },
    { key: "words-1000", earnedAt: "2026-04-23T10:00:00.000Z" },
    { key: "accuracy-100", earnedAt: "2026-04-24T10:00:00.000Z" },
  ],
  latestDeepAnalytics: {
    macroWpm: Array.from({ length: 24 }, (_, index) => ({
      at: 1713964500000 + index * 4000,
      value: 44 + Math.sin(index / 3) * 7 + index,
    })),
    macroAccuracy: Array.from({ length: 24 }, (_, index) => ({
      at: 1713964500000 + index * 4000,
      value: 94 + Math.cos(index / 5) * 4,
    })),
    recentWpm: Array.from({ length: 12 }, (_, index) => ({
      at: 1713964530000 + index * 2500,
      value: 60 + Math.cos(index / 2) * 5,
    })),
    confusionPairs: [
      { expected: "a", typed: "s", count: 18 },
      { expected: "o", typed: "i", count: 11 },
      { expected: "n", typed: "m", count: 9 },
      { expected: "e", typed: "r", count: 7 },
    ],
    transitions: {
      fastest: [
        { combo: "th", samples: 22, averageMs: 118, deviationMs: 18, errorRate: 0.02 },
        { combo: "st", samples: 18, averageMs: 124, deviationMs: 19, errorRate: 0.03 },
      ],
      slowest: [
        { combo: "io", samples: 11, averageMs: 246, deviationMs: 34, errorRate: 0.09 },
        { combo: "gn", samples: 9, averageMs: 238, deviationMs: 41, errorRate: 0.11 },
      ],
      errorProne: [
        { combo: "ou", samples: 8, averageMs: 210, deviationMs: 36, errorRate: 0.18 },
        { combo: "ea", samples: 12, averageMs: 202, deviationMs: 28, errorRate: 0.14 },
      ],
    },
    rhythmScore: 88,
    cadenceCv: 0.14,
    focusScore: 92,
    activeTypingSeconds: 1490,
    keyAccuracies: [
      { key: "a", correct: 245, total: 263 },
      { key: "e", correct: 312, total: 346 },
      { key: "o", correct: 184, total: 231 },
      { key: "n", correct: 165, total: 194 },
    ],
  },
  aggregateConfusions: [
    { expected: "a", typed: "s", count: 64 },
    { expected: "o", typed: "i", count: 47 },
    { expected: "e", typed: "r", count: 34 },
    { expected: "n", typed: "m", count: 29 },
  ],
  aggregateTransitions: {
    fastest: [
      { combo: "th", samples: 122, averageMs: 116, deviationMs: 17, errorRate: 0.02 },
      { combo: "st", samples: 98, averageMs: 124, deviationMs: 21, errorRate: 0.03 },
    ],
    slowest: [
      { combo: "io", samples: 54, averageMs: 242, deviationMs: 35, errorRate: 0.08 },
      { combo: "gn", samples: 41, averageMs: 238, deviationMs: 38, errorRate: 0.1 },
    ],
    errorProne: [
      { combo: "ou", samples: 48, averageMs: 208, deviationMs: 29, errorRate: 0.17 },
      { combo: "ea", samples: 53, averageMs: 198, deviationMs: 24, errorRate: 0.13 },
    ],
  },
  keyAccuracies: [
    { key: "a", correct: 1245, total: 1309 },
    { key: "e", correct: 1812, total: 1846 },
    { key: "o", correct: 1084, total: 1131 },
    { key: "n", correct: 965, total: 994 },
  ],
};
