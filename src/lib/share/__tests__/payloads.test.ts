import { describe, expect, it } from "vitest";
import { achievementDefinitions } from "../../achievements";
import { keyboardLayoutPresets } from "../../keyboard-layouts";
import { demoAnalytics } from "../../demo";
import type { AnalyticsSummary, BookRecord, SessionPoint, SessionSummaryResponse } from "../../../types";
import {
  achievementPayload,
  achievementProgressPayload,
  bookPayload,
  isThemeUnlocked,
  passportPayload,
  sessionPayload,
  shareFileName,
  shareText,
  SHARE_SITE_HREF,
} from "../payloads";

function makePoint(overrides: Partial<SessionPoint> = {}): SessionPoint {
  return {
    id: 1,
    bookId: 7,
    title: "Dracula",
    source: "book",
    startTime: "2026-12-08T10:00:00Z",
    endTime: "2026-12-08T10:10:00Z",
    durationSeconds: 600,
    wordsTyped: 900,
    charsTyped: 4500,
    wpm: 90,
    accuracy: 98.4,
    xpGained: 120,
    rhythmScore: 80,
    focusScore: 85,
    ...overrides,
  };
}

function makeSummary(overrides: Partial<SessionSummaryResponse> = {}, point: Partial<SessionPoint> = {}): SessionSummaryResponse {
  return {
    sessionId: 1,
    xpGained: 240,
    restedBonusXp: 0,
    accuracyMultiplier: 1,
    cadenceMultiplier: 1,
    enduranceMultiplier: 1,
    levelBefore: 4,
    levelAfter: 4,
    unlockedRewards: [],
    newlyEarnedAchievements: [],
    profile: demoAnalytics.profile,
    deepAnalytics: {
      macroWpm: [
        { at: 0, value: 80 },
        { at: 1000, value: 95 },
      ],
      macroAccuracy: [],
      recentWpm: [],
      confusionPairs: [],
      transitions: { fastest: [], slowest: [], errorProne: [] },
      rhythmScore: 80,
      cadenceCv: 0.2,
      focusScore: 85,
      activeTypingSeconds: 540,
      keyAccuracies: [],
    },
    sessionPoint: makePoint(point),
    ...overrides,
  };
}

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    id: 7,
    title: "Dracula",
    author: "Bram Stoker",
    path: "/books/dracula.epub",
    format: "epub",
    coverPath: null,
    currentIndex: 0,
    currentChapter: 0,
    readIndex: 0,
    readChapter: 0,
    typeProgress: 1,
    readProgress: 0,
    totalChars: 50_000,
    pinned: false,
    averageWpm: 70,
    addedAt: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

describe("sessionPayload", () => {
  it("builds a book session payload with active typing time, level-up and achievement names", () => {
    const payload = sessionPayload(
      makeSummary({ levelAfter: 5, newlyEarnedAchievements: [{ key: "speed-70", earnedAt: "2026-12-08" }] }),
    );
    expect(payload.source).toBe("book");
    expect(payload.title).toBe("Dracula");
    expect(payload.seconds).toBe(540);
    expect(payload.levelUp).toBe(5);
    expect(payload.achievements).toEqual(["70 WPM"]);
    expect(payload.curve).toHaveLength(2);
  });

  it("drops the title for type tests and marks versus races", () => {
    expect(sessionPayload(makeSummary({}, { source: "type-test", title: "60s test" })).title).toBeNull();
    const versus = sessionPayload(makeSummary(), { won: true, botWpm: 95, wordDelta: 14 });
    expect(versus.source).toBe("versus");
    expect(versus.versus?.won).toBe(true);
  });

  it("sanitizes non-finite numbers", () => {
    const payload = sessionPayload(makeSummary({ xpGained: Number.NaN }, { wpm: Number.POSITIVE_INFINITY }));
    expect(payload.wpm).toBe(0);
    expect(payload.xp).toBe(0);
  });
});

describe("bookPayload", () => {
  it("aggregates only sessions for the book and uses a duration-weighted average", () => {
    const analytics: AnalyticsSummary = {
      ...demoAnalytics,
      sessionPoints: [
        makePoint({ id: 1, wordsTyped: 1000, durationSeconds: 600, wpm: 100 }),
        makePoint({ id: 2, wordsTyped: 500, durationSeconds: 300, wpm: 70 }),
        makePoint({ id: 3, bookId: 99, wordsTyped: 9999 }),
        makePoint({ id: 4, source: "type-test", wordsTyped: 9999 }),
      ],
    };
    const payload = bookPayload(makeBook(), analytics, "data:image/png;base64,AAA");
    expect(payload.words).toBe(1500);
    expect(payload.sessions).toBe(2);
    expect(payload.totalSeconds).toBe(900);
    expect(payload.avgWpm).toBeCloseTo(90);
    expect(payload.coverUrl).toBe("data:image/png;base64,AAA");
  });

  it("falls back to book stats when history is empty", () => {
    const payload = bookPayload(makeBook(), null);
    expect(payload.words).toBe(10_000);
    expect(payload.avgWpm).toBe(70);
    expect(payload.sessions).toBe(0);
  });
});

describe("achievement payloads", () => {
  it("builds a single badge payload", () => {
    const def = achievementDefinitions.find((d) => d.key === "accuracy-100")!;
    const payload = achievementPayload(def, "2026-12-08T00:00:00Z", 3);
    expect(payload).toMatchObject({ name: "Flawless", category: "precision", earnedCount: 3, isProgress: false });
    expect(payload.totalCount).toBe(achievementDefinitions.length);
  });

  it("features the most recent award in the progress payload", () => {
    const payload = achievementProgressPayload([
      { key: "speed-30", earnedAt: "2026-01-01T00:00:00Z" },
      { key: "words-1000", earnedAt: "2026-06-01T00:00:00Z" },
    ]);
    expect(payload.isProgress).toBe(true);
    expect(payload.earnedCount).toBe(2);
    expect(payload.description).toBe("Latest: 1,000 Words");
  });
});

describe("passportPayload", () => {
  it("includes username, bio, best WPM and layout", () => {
    const analytics: AnalyticsSummary = {
      ...demoAnalytics,
      sessionPoints: [makePoint({ wpm: 120, wordsTyped: 3 }), makePoint({ wpm: 101, wordsTyped: 50 })],
    };
    const payload = passportPayload(
      analytics,
      { username: "  quickfox ", profileBio: '"So it goes."' },
      keyboardLayoutPresets["qwerty-us"],
    );
    expect(payload.username).toBe("quickfox");
    expect(payload.bio).toBe('"So it goes."');
    // Sessions under 5 words don't count toward best WPM.
    expect(payload.bestWpm).toBe(101);
    expect(payload.layout?.id).toBe("qwerty-us");
  });

  it("handles missing analytics", () => {
    const payload = passportPayload(null, { username: "", profileBio: "" }, null);
    expect(payload.level).toBe(1);
    expect(payload.totalWords).toBe(0);
  });
});

describe("shareText", () => {
  it("respects the hide-title option and always includes the site link", () => {
    const session = sessionPayload(makeSummary());
    expect(shareText(session)).toContain('"Dracula"');
    expect(shareText(session, { hideTitle: true })).not.toContain("Dracula");
    expect(shareText(session)).toContain(SHARE_SITE_HREF);
  });

  it("describes versus wins, books and passports", () => {
    expect(shareText(sessionPayload(makeSummary(), { won: true, botWpm: 95, wordDelta: 3 }))).toMatch(/^Beat the 95 WPM pace bot/);
    expect(shareText(bookPayload(makeBook(), null))).toContain('finished typing "Dracula" by Bram Stoker');
    expect(
      shareText(passportPayload(demoAnalytics, { username: "fox", profileBio: "" }, null)),
    ).toMatch(/^fox · Level/);
  });
});

describe("helpers", () => {
  it("formats file names by kind and date", () => {
    expect(shareFileName(bookPayload(makeBook(), null), new Date(2026, 11, 8))).toBe("typeread-book-2026-12-08.png");
  });

  it("gates locked themes", () => {
    expect(isThemeUnlocked("sepia", null)).toBe(true);
    expect(isThemeUnlocked("dracula", null)).toBe(false);
    expect(isThemeUnlocked("dracula", { ...demoAnalytics.profile.unlocks, draculaTheme: true })).toBe(true);
  });
});
