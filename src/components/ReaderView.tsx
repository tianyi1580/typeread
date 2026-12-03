import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useBufferedKeystrokeTransport } from "../hooks/useBufferedKeystrokeTransport";
import { resolveKeyboardLayout } from "../lib/keyboard-layouts";
import { cn, formatPercent } from "../lib/utils";
import { paginateText } from "../utils/pagination";
import {
  applyTypingInput,
  computeLiveMetricsFromAccumulator,
  createMetricsAccumulator,
  createSnapshotFromWordStart,
  createTypingSnapshot,
  currentCursorIndex,
  currentProgress,
  finalizeMetrics,
  normalizeTypingText,
  parseIgnoredCharacterSet,
  recordMetricsEvent,
  syncSnapshotIgnoredCharacters,
  tokenizeText,
  wordIndexFromTextIndex,
} from "../utils/typing";
import type {
  ActiveTab,
  AnalyticsSummary,
  AppSettings,
  InteractionMode,
  KeystrokeEvent,
  LiveMetrics,
  ParsedBook,
  ProcessKeystrokeBatchInput,
  ProcessKeystrokeBatchResult,
  ReaderMode,
  SessionSummaryResponse,
  TypingSnapshot,
} from "../types";
import { SessionSummaryModal } from "./SessionSummaryModal";
import { TypingLayer } from "./TypingLayer";
import { Button } from "./ui/button";
import { VersusConfigModal } from "./VersusConfigModal";
import { CelestialParticles } from "./NebulaBackground";
import { RainParticles } from "./RainyWindowBackground";
import { SatinHeartParticles } from "./SatinHeartBackground";
import { EverfrostParticles } from "./EverfrostBackground";

/**
 * Properties for the ReaderView component.
 */
interface ReaderViewProps {
  /** The book being read/typed. */
  book: ParsedBook;
  /** Index of the active chapter. */
  chapterIndex: number;
  /** Current display mode (spread or scroll). */
  readerMode: ReaderMode;
  /** Current interaction mode (read, type, versus). */
  interactionMode: InteractionMode;
  /** Current application settings. */
  settings: AppSettings;
  /** User's analytics summary. */
  analytics: AnalyticsSummary | null;
  /** Whether the desktop environment is ready. */
  desktopReady: boolean;
  /** Whether the book is currently loading. */
  loadingBook: boolean;
  /** Callback to return to the library view. */
  onBackToLibrary: () => void;
  /** Callback when the chapter is changed. */
  onChapterChange: (index: number) => void;
  /** Callback when the interaction mode is changed. */
  onInteractionModeChange: (mode: InteractionMode) => void;
  /** Callback when settings are modified. */
  onSettingsChange: (settings: AppSettings) => void;
  /** Callback to open settings. */
  onOpenSettings: () => void;
  /** Whether the side menu is open. */
  menuOpen: boolean;
  /** Callback to toggle the side menu. */
  onToggleMenu: () => void;
  /** Callback to close the side menu. */
  onCloseMenu: () => void;
  /** Callback to open a specific tab in the menu. */
  onOpenTab: (tab: ActiveTab) => void;
  /** Callback to save typing progress. */
  onProgress: (bookId: number, currentIndex: number, currentChapter: number, progress?: number) => Promise<void>;
  /** Callback to save reading progress. */
  onReadProgress: (bookId: number, readIndex: number, readChapter: number, progress?: number) => Promise<void>;
  /** API function to process a batch of keystrokes. */
  onProcessBatch: (payload: ProcessKeystrokeBatchInput) => Promise<ProcessKeystrokeBatchResult>;
  /** Callback to report errors. */
  onError: (message: string) => void;
  /** Map of per-chapter typing cursor offsets. */
  chapterProgressMap: Record<string, number>;
  /** Map of per-chapter reading cursor offsets. */
  chapterReadProgressMap: Record<string, number>;
  /** Whether typing interaction is disabled (e.g. when settings are open). */
  disabled?: boolean;
}


const EMPTY_METRICS: LiveMetrics = {
  wpm: 0,
  accuracy: 100,
  elapsedSeconds: 0,
  typedWords: 0,
  typedChars: 0,
  errors: 0,
  progress: 0,
  chapterProgress: 0,
};

const READER_CHROME_TRANSITION = {
  duration: 0.4,
  ease: [0.23, 1, 0.32, 1],
} as const;

const READER_CHROME_SURFACE_CLASS =
  "border border-white/20 bg-gradient-to-b from-white/10 to-white/2 shadow-[0_8px_32px_rgba(0,0,0,0.15)] transform-gpu";

const READER_CHROME_BUTTON_CLASS =
  "pointer-events-auto flex items-center justify-center rounded-full font-medium text-[var(--text)] transition-colors duration-300 hover:border-[var(--accent)] hover:from-white/15 hover:to-white/5 hover:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed";

function findPageIndexForCursor(ranges: Array<{ start: number; end: number }>, cursorIndex: number) {
  if (ranges.length === 0) return -1;
  return ranges.findIndex(
    (range, idx) =>
      cursorIndex >= range.start &&
      (cursorIndex < range.end || (idx === ranges.length - 1 && cursorIndex <= range.end)),
  );
}

export function ReaderView({
  book,
  chapterIndex,
  readerMode,
  interactionMode,
  settings,
  analytics,
  desktopReady,
  loadingBook,
  onBackToLibrary,
  onChapterChange,
  onInteractionModeChange,
  onSettingsChange,
  onOpenSettings,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  onOpenTab,
  onProgress,
  onReadProgress,
  onProcessBatch,
  onError,
  chapterProgressMap,
  chapterReadProgressMap,
  disabled,
}: ReaderViewProps) {
  const chapter = book.chapters[chapterIndex];
  const normalizedText = useMemo(() => normalizeTypingText(chapter.text), [chapter.text]);
  const tokens = useMemo(() => tokenizeText(normalizedText), [normalizedText]);
  const ignoredCharacterSet = useMemo(() => parseIgnoredCharacterSet(settings.ignoredCharacters), [settings.ignoredCharacters]);
  const keyboardLayout = useMemo(() => resolveKeyboardLayout(settings), [settings]);

  const chapterLayoutOffsets = useMemo(() => {
    const starts: number[] = [];
    let cumulative = 0;
    for (const ch of book.chapters) {
      starts.push(cumulative);
      cumulative += normalizeTypingText(ch.text).length;
    }
    return { starts, total: Math.max(1, cumulative) };
  }, [book.chapters]);

  const resumeCursorIndex = useMemo(() => {
    const cached = chapterProgressMap[`${book.id}-${chapterIndex}`];
    if (cached !== undefined) {
      return cached;
    }
    return chapterIndex === book.currentChapter ? book.currentIndex : 0;
  }, [book.id, book.currentChapter, book.currentIndex, chapterIndex, chapterProgressMap]);

  const resumeReadIndex = useMemo(() => {
    const cached = chapterReadProgressMap[`${book.id}-${chapterIndex}`];
    if (cached !== undefined) {
      return cached;
    }
    if (chapterIndex === book.readChapter) {
      return book.readIndex;
    }
    if (chapterIndex === book.currentChapter) {
      return book.currentIndex;
    }
    return 0;
  }, [book.id, book.readChapter, book.readIndex, book.currentChapter, book.currentIndex, chapterIndex, chapterReadProgressMap]);

  const [snapshot, setSnapshot] = useState<TypingSnapshot>(() =>
    createTypingSnapshot(tokens, resumeCursorIndex, ignoredCharacterSet),
  );
  const [metrics, setMetrics] = useState<LiveMetrics>(EMPTY_METRICS);
  const [sessionStartAt, setSessionStartAt] = useState<number | null>(null);
  const [lastInputAt, setLastInputAt] = useState<number | null>(null);
  const [mouseActive, setMouseActive] = useState<boolean>(true);
  const [clock, setClock] = useState(Date.now());
  const [pageIndex, setPageIndex] = useState(0);
  const [summary, setSummary] = useState<SessionSummaryResponse | null>(null);
  const [botCursorIndex, setBotCursorIndex] = useState(0);
  const [versusConfigOpen, setVersusConfigOpen] = useState(false);
  const [pendingNav, setPendingNav] = useState<(() => void) | null>(null);
  const [chapterMenuOpen, setChapterMenuOpen] = useState(false);

  const snapshotRef = useRef(snapshot);
  const eventsRef = useRef<KeystrokeEvent[]>([]);
  const metricsAccRef = useRef(createMetricsAccumulator());
  const sessionStartRef = useRef<number | null>(sessionStartAt);
  const lastInputRef = useRef<number | null>(lastInputAt);
  const mouseActiveRef = useRef(true);
  const mouseHideTimeoutRef = useRef<number | null>(null);
  const hasDirtyTypingProgressRef = useRef(false);
  const hasDirtyReadProgressRef = useRef(false);
  const pendingTypingSaveRef = useRef<{
    bookId: number;
    cursorIdx: number;
    chapterIndex: number;
    progress: number;
  } | null>(null);
  const pendingReadSaveRef = useRef<{
    bookId: number;
    readIndex: number;
    chapterIndex: number;
    progress: number;
  } | null>(null);
  const onProgressRef = useRef(onProgress);
  const onReadProgressRef = useRef(onReadProgress);
  const botCursorRef = useRef(0);
  const botPausedRef = useRef(false);
  const isAutoAdvancingRef = useRef(false);
  const chapterMenuRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [scrollReadIndex, setScrollReadIndex] = useState<number | null>(null);
  const [isHoveringHud, setIsHoveringHud] = useState(false);

  snapshotRef.current = snapshot;
  sessionStartRef.current = sessionStartAt;
  lastInputRef.current = lastInputAt;
  onProgressRef.current = onProgress;
  onReadProgressRef.current = onReadProgress;

  const flushPendingProgressSaves = useCallback(() => {
    const pendingTyping = pendingTypingSaveRef.current;
    if (pendingTyping) {
      pendingTypingSaveRef.current = null;
      hasDirtyTypingProgressRef.current = false;
      void onProgressRef.current(
        pendingTyping.bookId,
        pendingTyping.cursorIdx,
        pendingTyping.chapterIndex,
        pendingTyping.progress,
      );
    }
    const pendingRead = pendingReadSaveRef.current;
    if (pendingRead) {
      pendingReadSaveRef.current = null;
      hasDirtyReadProgressRef.current = false;
      void onReadProgressRef.current(
        pendingRead.bookId,
        pendingRead.readIndex,
        pendingRead.chapterIndex,
        pendingRead.progress,
      );
    }
  }, []);

  useEffect(() => {
    return () => {
      flushPendingProgressSaves();
    };
  }, [flushPendingProgressSaves]);

  const transport = useBufferedKeystrokeTransport({
    desktopReady,
    context: {
      bookId: book.id,
      source: "book",
      sourceLabel: `${book.title} · ${chapter.title}`,
      keyboardLayout,
    },
    processBatch: onProcessBatch,
    onError,
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [availableHeight, setAvailableHeight] = useState(0);
  const [availableWidth, setAvailableWidth] = useState(0);

  useEffect(() => {
    if (!containerRef.current) {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setAvailableHeight(entry.contentRect.height);
        setAvailableWidth(entry.contentRect.width);
      }
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  const { maxLines, lineHeightPx, charsPerLine } = useMemo(() => {
    const fontSize = settings.baseFontSize;
    const lineHeight = settings.lineHeight;
    const lineHeightPx = Math.round(fontSize * lineHeight);

    // Internal overhead accounts for:
    // 1. ReaderView top/bottom padding: pt-12 (48px) + pb-4 (16px) = 64px
    // 2. SpreadPage top/bottom padding: pt-6 (24px) + pb-0 (0px) = 24px
    // 3. SpreadPage title: approx 14px height + mb-3 (12px) = 26px
    // Total vertical overhead: 64 (grid) + 24 (page pt) + 26 (title) = 114px
    // We'll use 120px to be safe in read mode, and 160px in type mode.
    const verticalOverhead = interactionMode === "read" ? 110 : 160;
    const measuredHeight = availableHeight || (typeof window !== "undefined" ? window.innerHeight : 800);
    const usableHeight = measuredHeight - verticalOverhead;
    const maxLines = Math.max(5, Math.floor(usableHeight / lineHeightPx));

    // Horizontal overhead:
    // 1. ReaderView side padding: px-4 or px-6 (max 24px each side) = 48px total
    // 2. Grid gap: gap-6 = 24px
    // 3. SpreadPage side padding: px-6 = 24px each side = 48px total
    // Per page horizontal overhead: (48 + 24 + 48*2) / 2 = 84px
    // Horizontal overhead: approx 64px per page
    const horizontalOverhead = 64;
    const usableWidth = (availableWidth || (typeof window !== "undefined" ? window.innerWidth : 1200)) / 2 - horizontalOverhead;

    // Use a narrower multiplier for proportional reading fonts to allow more characters per line.
    const multiplier = interactionMode === "read" ? 0.52 : 0.68;
    const charsPerLine = Math.max(20, Math.floor(usableWidth / (fontSize * multiplier)));

    return {
      maxLines,
      lineHeightPx,
      charsPerLine,
    };
  }, [settings.baseFontSize, settings.lineHeight, availableHeight, availableWidth, interactionMode]);

  const pageRanges = useMemo(() => paginateText(normalizedText, maxLines, charsPerLine, tokens), [normalizedText, maxLines, charsPerLine, tokens]);
  const pages = useMemo(() => pageRanges.map((range) => normalizedText.substring(range.start, range.end)), [normalizedText, pageRanges]);

  useEffect(() => {
    if (!sessionStartAt || summary) return;
    setMetrics(
      computeLiveMetricsFromAccumulator(metricsAccRef.current, sessionStartAt, clock, snapshotRef.current, tokens),
    );
  }, [clock, sessionStartAt, summary, tokens]);

  useEffect(() => {
    flushPendingProgressSaves();
    const wasAutoAdvance = isAutoAdvancingRef.current;
    const nextSnapshot = createTypingSnapshot(tokens, wasAutoAdvance ? 0 : resumeCursorIndex, ignoredCharacterSet);
    setSnapshot(nextSnapshot);
    snapshotRef.current = nextSnapshot;
    hasDirtyTypingProgressRef.current = wasAutoAdvance;
    hasDirtyReadProgressRef.current = false;

    if (!wasAutoAdvance) {
      eventsRef.current = [];
      metricsAccRef.current = createMetricsAccumulator();
      setMetrics({
        ...EMPTY_METRICS,
        progress: currentProgress(nextSnapshot, tokens),
        chapterProgress: currentProgress(nextSnapshot, tokens),
      });
      setSessionStartAt(null);
      sessionStartRef.current = null;
      setSummary(null);
      setBotCursorIndex(0);
      botCursorRef.current = 0;
      transport.resetTransport();
    }
    isAutoAdvancingRef.current = false;

    const initialTarget = interactionMode === "read" ? resumeReadIndex : (wasAutoAdvance ? 0 : resumeCursorIndex);
    const activePage = findPageIndexForCursor(pageRanges, initialTarget);
    setPageIndex(activePage >= 0 ? activePage - (activePage % 2) : 0);
    setScrollReadIndex(null);
  }, [tokens]);

  useEffect(() => {
    setSnapshot((prev) => {
      const synced = syncSnapshotIgnoredCharacters(prev, tokens, ignoredCharacterSet);
      snapshotRef.current = synced;
      return synced;
    });
  }, [ignoredCharacterSet, tokens]);

  useEffect(() => {
    const scheduleHide = () => {
      if (mouseHideTimeoutRef.current !== null) {
        window.clearTimeout(mouseHideTimeoutRef.current);
      }
      mouseHideTimeoutRef.current = window.setTimeout(() => {
        mouseActiveRef.current = false;
        setMouseActive(false);
      }, 1600);
    };

    scheduleHide();

    const interval = window.setInterval(() => {
      if (sessionStartRef.current !== null) {
        setClock(Date.now());
      }
    }, 1000);

    let lastX = -1;
    let lastY = -1;
    const onMouseMove = (event: MouseEvent) => {
      if (event.clientX !== lastX || event.clientY !== lastY) {
        lastX = event.clientX;
        lastY = event.clientY;
        if (!mouseActiveRef.current) {
          mouseActiveRef.current = true;
          setMouseActive(true);
        }
        scheduleHide();
      }
    };

    window.addEventListener("mousemove", onMouseMove, { passive: true });
    return () => {
      window.clearInterval(interval);
      if (mouseHideTimeoutRef.current !== null) {
        window.clearTimeout(mouseHideTimeoutRef.current);
      }
      window.removeEventListener("mousemove", onMouseMove);
    };
  }, []);

  // Auto-pause is now handled implicitly by calculateActiveDuration in liveMetrics.
  // The session no longer flushes on inactivity, it only 'pauses' the clock.

  useEffect(() => {
    const handleBeforeUnload = () => {
      void flushSession(false);
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  useEffect(() => {
    if (interactionMode === "versus" && !sessionStartAt) {
      const userStartIndex = tokens[snapshot.currentWordIndex]?.start ?? 0;
      setBotCursorIndex(userStartIndex);
      botCursorRef.current = userStartIndex;
      botPausedRef.current = false;
    }
  }, [interactionMode, sessionStartAt, snapshot.currentWordIndex, tokens]);

  useEffect(() => {
    if (interactionMode !== "versus" || !sessionStartAt) {
      return;
    }

    let frameId: number;
    let lastTick = performance.now();

    const animate = (time: number) => {
      const delta = (time - lastTick) / 1000;
      lastTick = time;

      const userWordIndex = snapshotRef.current.currentWordIndex;
      const botWordIndex = wordIndexFromTextIndex(tokens, botCursorRef.current);

      if (!botPausedRef.current && botWordIndex > userWordIndex + 30) {
        botPausedRef.current = true;
      } else if (botPausedRef.current && botWordIndex <= userWordIndex + 10) {
        botPausedRef.current = false;
      }

      if (!botPausedRef.current) {
        const cps = (settings.versusBotCpm || 200) / 60;
        const next = Math.min(botCursorRef.current + cps * delta, normalizedText.length);

        const prevFloor = Math.floor(botCursorRef.current);
        const nextFloor = Math.floor(next);

        botCursorRef.current = next;

        if (nextFloor !== prevFloor) {
          setBotCursorIndex(next);
        }

        if (next >= normalizedText.length) {
          return;
        }
      }

      frameId = window.requestAnimationFrame(animate);
    };

    frameId = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frameId);
  }, [interactionMode, normalizedText.length, sessionStartAt, settings.versusBotCpm, tokens]);

  useEffect(() => {
    if (interactionMode === "read" || disabled) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const isMac = navigator.userAgent.toLowerCase().includes("mac");
      const isWordDeletion =
        event.key === "Backspace" && (isMac ? event.metaKey || event.altKey : event.ctrlKey);

      const target = event.target as HTMLElement;
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        void flushSession(true);
        return;
      }

      // If chapter is already finished, any character key press moves to the next chapter immediately.
      if (currentProgress(snapshotRef.current, tokens) === 1 && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
        if (chapterIndex < book.chapters.length - 1) {
          event.preventDefault();
          isAutoAdvancingRef.current = true;
          onChapterChange(chapterIndex + 1);
          return;
        }
      }

      if (
        (event.altKey && !isWordDeletion) ||
        (isMac && event.metaKey && !isWordDeletion) ||
        (!isMac && event.ctrlKey && !isWordDeletion) ||
        (!isMac && event.metaKey)
      ) {
        return;
      }

      const relevant =
        isWordDeletion ||
        event.key === "Backspace" ||
        (settings.tabToSkip && event.key === "Tab") ||
        event.key === "Enter" ||
        event.key === " " ||
        (event.key.length === 1 && !event.key.match(/\s/) ? true : false);

      if (!relevant) {
        return;
      }

      event.preventDefault();
      const now = Date.now();
      let activeStart = sessionStartRef.current;
      if (!activeStart) {
        activeStart = now;
        setSessionStartAt(now);
        sessionStartRef.current = now;
      }

      const previousSnapshot = snapshotRef.current;
      const nextSnapshot: TypingSnapshot = {
        ...previousSnapshot,
        words: [...previousSnapshot.words],
      };
      nextSnapshot.words[nextSnapshot.currentWordIndex] = {
        ...nextSnapshot.words[nextSnapshot.currentWordIndex],
      };

      const result = applyTypingInput(nextSnapshot, tokens, { key: event.key, ctrlKey: isWordDeletion }, now, chapterIndex, {
        tabToSkip: settings.tabToSkip,
        ignoredCharacterSet,
        layoutId: keyboardLayout.id,
      });

      hasDirtyTypingProgressRef.current = true;
      setSnapshot(result.snapshot);
      snapshotRef.current = result.snapshot;
      const nextEvent = result.event;
      if (nextEvent) {
        eventsRef.current.push(nextEvent);
        recordMetricsEvent(metricsAccRef.current, nextEvent, activeStart, 10000);
        transport.pushEvent(nextEvent);
      }
      setMetrics(
        computeLiveMetricsFromAccumulator(metricsAccRef.current, activeStart, now, result.snapshot, tokens),
      );
      setLastInputAt(now);
      lastInputRef.current = now;
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [book.chapters.length, chapterIndex, disabled, ignoredCharacterSet, interactionMode, keyboardLayout.id, onChapterChange, settings.tabToSkip, tokens, transport]);

  useEffect(() => {
    const handleNav = (event: KeyboardEvent) => {
      if (readerMode !== "spread") {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (event.key === "ArrowRight") {
        hasDirtyReadProgressRef.current = true;
        setPageIndex((current) => {
          const next = current + 2;
          return next < pages.length ? next : current;
        });
      } else if (event.key === "ArrowLeft") {
        hasDirtyReadProgressRef.current = true;
        setPageIndex((current) => Math.max(0, current - 2));
      }
    };

    window.addEventListener("keydown", handleNav);
    return () => window.removeEventListener("keydown", handleNav);
  }, [pages.length, readerMode]);

  useEffect(() => {
    if (!hasDirtyTypingProgressRef.current) {
      return;
    }
    const cursorIdx = currentCursorIndex(snapshot, tokens);
    const chapterBase = chapterLayoutOffsets.starts[chapterIndex] ?? 0;
    const wholeBookProgress = Math.min(1, Math.max(0, (chapterBase + cursorIdx) / chapterLayoutOffsets.total));
    pendingTypingSaveRef.current = {
      bookId: book.id,
      cursorIdx,
      chapterIndex,
      progress: wholeBookProgress,
    };

    const timer = window.setTimeout(() => {
      const pending = pendingTypingSaveRef.current;
      pendingTypingSaveRef.current = null;
      hasDirtyTypingProgressRef.current = false;
      if (pending) {
        void onProgressRef.current(pending.bookId, pending.cursorIdx, pending.chapterIndex, pending.progress);
      }
    }, 500);

    if (interactionMode !== "read" && wholeBookProgress > book.readProgress) {
      hasDirtyReadProgressRef.current = true;
    }

    return () => window.clearTimeout(timer);
  }, [book.id, book.readProgress, chapterIndex, chapterLayoutOffsets, interactionMode, snapshot, tokens]);

  useEffect(() => {
    if (!hasDirtyReadProgressRef.current) {
      return;
    }

    let readIndex = 0;
    if (interactionMode === "read") {
      if (readerMode === "spread") {
        const endSpreadRange = pageRanges[Math.min(pageIndex + 1, pageRanges.length - 1)];
        readIndex = endSpreadRange?.end ?? pageRanges[pageIndex]?.start ?? 0;
      } else {
        readIndex = scrollReadIndex ?? resumeReadIndex;
      }
    } else {
      readIndex = currentCursorIndex(snapshot, tokens);
    }

    const chapterBase = chapterLayoutOffsets.starts[chapterIndex] ?? 0;
    const wholeReadProgress = Math.min(1, Math.max(0, (chapterBase + readIndex) / chapterLayoutOffsets.total));
    if (interactionMode !== "read" && wholeReadProgress <= book.readProgress) {
      hasDirtyReadProgressRef.current = false;
      pendingReadSaveRef.current = null;
      return;
    }

    pendingReadSaveRef.current = {
      bookId: book.id,
      readIndex,
      chapterIndex,
      progress: wholeReadProgress,
    };

    const timer = window.setTimeout(() => {
      const pending = pendingReadSaveRef.current;
      pendingReadSaveRef.current = null;
      hasDirtyReadProgressRef.current = false;
      if (pending) {
        void onReadProgressRef.current(pending.bookId, pending.readIndex, pending.chapterIndex, pending.progress);
      }
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [book.id, book.readProgress, chapterIndex, chapterLayoutOffsets, interactionMode, pageIndex, pageRanges, readerMode, resumeReadIndex, scrollReadIndex, snapshot, tokens]);

  const handleScroll = useCallback(() => {
    if (readerMode !== "scroll" || !scrollContainerRef.current) return;

    const container = scrollContainerRef.current;
    const scrollTop = container.scrollTop;

    // Find the word element closest to the top of the container
    // We can use the container's children (which is the TypingLayer's div)
    const layer = container.firstElementChild as HTMLElement;
    if (!layer) return;

    const words = Array.from(layer.children) as HTMLElement[];
    // Find the first word whose bottom is below the top of the container
    const topWord = words.find((word) => word.hasAttribute("data-word-index") && word.offsetTop + word.offsetHeight > scrollTop);

    if (topWord) {
      const indexAttr = topWord.getAttribute("data-word-index");
      if (indexAttr) {
        const wordIndex = parseInt(indexAttr, 10);
        if (!isNaN(wordIndex)) {
          const textIndex = tokens[wordIndex]?.start ?? 0;
          hasDirtyReadProgressRef.current = true;
          setScrollReadIndex((current) => (current === textIndex ? current : textIndex));
        }
      }
    }
  }, [readerMode, tokens]);

  useEffect(() => {
    return () => {
      void flushSession(false);
    };
  }, [book.id, chapter.id]);

  useEffect(() => {
    if (readerMode === "spread") {
      window.scrollTo(0, 0);
    }
  }, [readerMode]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onCloseMenu();
      }
    };

    // Use a small timeout to avoid immediate closure if the click that opened the menu bubbles up
    const timeout = setTimeout(() => {
      document.addEventListener("click", handleClickOutside);
    }, 0);

    return () => {
      clearTimeout(timeout);
      document.removeEventListener("click", handleClickOutside);
    };
  }, [menuOpen, onCloseMenu]);

  useEffect(() => {
    if (!chapterMenuOpen) {
      return;
    }

    const handleClickOutside = (event: MouseEvent) => {
      if (chapterMenuRef.current && !chapterMenuRef.current.contains(event.target as Node)) {
        setChapterMenuOpen(false);
      }
    };

    const timeout = setTimeout(() => {
      document.addEventListener("click", handleClickOutside);
    }, 0);

    return () => {
      clearTimeout(timeout);
      document.removeEventListener("click", handleClickOutside);
    };
  }, [chapterMenuOpen]);

  useEffect(() => {
    // Only auto-snap the page if the user is in typing mode or versus mode.
    // In read mode, we let the user navigate freely with arrows/buttons.
    if (interactionMode === "read") {
      return;
    }
    const currentIndex = currentCursorIndex(snapshot, tokens);
    const activePage = findPageIndexForCursor(pageRanges, currentIndex);
    if (activePage >= 0) {
      const targetPageIndex = activePage - (activePage % 2);
      if (targetPageIndex !== pageIndex) {
        setPageIndex(targetPageIndex);
      }
    }
  }, [pageRanges, snapshot, tokens, interactionMode, pageIndex]);

  const flushSession = useCallback(async (revealSummary: boolean): Promise<SessionSummaryResponse | undefined> => {
    const startAt = sessionStartRef.current;
    if (!startAt) {
      return undefined;
    }

    const result = finalizeMetrics(eventsRef.current, startAt, Date.now());
    setSessionStartAt(null);
    sessionStartRef.current = null;
    setLastInputAt(null);
    lastInputRef.current = null;
    eventsRef.current = [];
    metricsAccRef.current = createMetricsAccumulator();

    // Only save if meaningful work was done.
    if (result.wordsTyped < 5) {
      transport.resetTransport();
      return undefined;
    }

    const saved = await transport.flushPending({
      bookId: book.id,
      source: interactionMode === "versus" ? "versus" : "book",
      sourceLabel: interactionMode === "versus"
        ? `Versus · ${book.title} · ${chapter.title}`
        : `${book.title} · ${chapter.title}`,
      startTime: new Date(startAt).toISOString(),
      endTime: new Date(result.effectiveEndTimeMs).toISOString(),
      wordsTyped: result.wordsTyped,
      charsTyped: result.charsTyped,
      errors: result.errors,
      wpm: result.wpm,
      accuracy: result.accuracy,
      durationSeconds: Math.round(result.durationSeconds),
    });

    if (revealSummary && saved) {
      setSummary(saved);
    }
    return saved;
  }, [book.id, book.title, chapter.title, interactionMode, transport]);

  const navigate = useCallback(async (action: () => void) => {
    const startAt = sessionStartRef.current;
    if (startAt) {
      // Create a snapshot of current progress to check word count
      const result = finalizeMetrics(eventsRef.current, startAt, Date.now());
      if (result.wordsTyped >= 5) {
        setPendingNav(() => action);
        const saved = await flushSession(true);
        if (!saved) {
          setPendingNav(null);
          action();
        }
        return;
      }
    }
    action();
  }, [flushSession]);

  const handleWordSelect = useCallback((wordIndex: number) => {
    if (interactionMode === "read") {
      onSettingsChange({ ...settings, interactionMode: "type" });
    }

    void flushSession(false);
    hasDirtyTypingProgressRef.current = true;
    const nextSnapshot = createSnapshotFromWordStart(tokens, wordIndex, ignoredCharacterSet);
    setSnapshot(nextSnapshot);
    snapshotRef.current = nextSnapshot;
    const progress = currentProgress(nextSnapshot, tokens);
    setMetrics({ ...EMPTY_METRICS, progress, chapterProgress: progress });
  }, [flushSession, ignoredCharacterSet, interactionMode, onSettingsChange, settings, tokens]);

  function handleChapterJump(nextIndex: number) {
    void flushSession(false);
    onChapterChange(nextIndex);
  }

  const headerVisible = mouseActive || isHoveringHud;
  const readerFontClass = "font-[var(--font-main)]";
  const visibleLeft = pageRanges[pageIndex];
  const visibleRight = pageRanges[pageIndex + 1];
  const compareOptions = useMemo(() => ({ ignoredCharacters: ignoredCharacterSet }), [ignoredCharacterSet]);
  const panelMaxWidth = readerMode === "spread" ? "max-w-[1600px]" : "max-w-[1360px]";
  const pageMaxWidth = readerMode === "spread" ? "max-w-[1600px]" : "max-w-5xl";

  return (
    <>
      <div
        className={cn(
          "relative flex flex-col backdrop-blur-2xl",
          settings.theme === "frosted-glass"
            ? "bg-transparent"
            : cn(
                "rounded-[34px] border border-white/5 shadow-panel",
                settings.theme === "nebula-drift" || settings.theme === "satin-heart" || settings.theme === "everfrost-silence"
                  ? "bg-[color-mix(in_srgb,var(--panel)_18%,transparent)]"
                  : "bg-[color-mix(in_srgb,var(--panel)_40%,transparent)]",
              ),
          "h-full flex-1 min-h-0 overflow-hidden",
          readerFontClass,
        )}
      >
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.08),transparent_36%)]" />

        {/* Foreground Celestial Particles for Nebula Drift Theme */}
        {settings.theme === "nebula-drift" && (
          <div className="absolute inset-0 z-0 pointer-events-none">
            <CelestialParticles count={70} size={2} opacity={0.65} speed={120} twinkle />
          </div>
        )}

        {/* Persisted Rain for Rainy Window Theme */}
        {settings.theme === "rainy-window" && (
          <RainParticles
            density={0.2}
            splatDensity={0.2}
            speed={0.7}
            bgOpacity={0.6}
            midOpacity={0.5}
            fgOpacity={0.4}
            className="z-0"
          />
        )}

        {/* Subtle Heart Swarm for Satin Heart Theme */}
        {settings.theme === "satin-heart" && (
          <div className="absolute inset-0 z-0 pointer-events-none">
            <SatinHeartParticles isSubtle opacity={0.9} />
          </div>
        )}

        {/* Subtle Crystal Snowfall for Everfrost Silence Theme */}
        {settings.theme === "everfrost-silence" && (
          <div className="absolute inset-0 z-0 pointer-events-none">
            <EverfrostParticles isSubtle opacity={0.55} />
          </div>
        )}


        <AnimatePresence>
          {headerVisible && (
            <motion.div
              initial={{ y: -20, opacity: 0 }}
              animate={{ y: 0, z: 0, opacity: 1 }}
              exit={{ y: -20, opacity: 0 }}
              transition={READER_CHROME_TRANSITION}
              onMouseEnter={() => setIsHoveringHud(true)}
              onMouseLeave={() => setIsHoveringHud(false)}
              className={cn(
                "fixed left-4 right-4 top-12 z-40 mx-auto flex items-center justify-between gap-4 rounded-full px-4 py-3 md:left-6 md:right-6 pointer-events-auto transform-gpu",
                panelMaxWidth,
                settings.theme === "frosted-glass"
                  ? "border border-[var(--border)] bg-[rgba(26,26,28,0.72)] shadow-[inset_0_1px_0_rgba(255,255,255,0.10),0_8px_28px_rgba(0,0,0,0.42)] backdrop-blur-2xl"
                  : "border border-[var(--border)] bg-[color-mix(in_srgb,var(--bg)_95%,transparent)] shadow-[0_8px_32px_rgba(0,0,0,0.3)] backdrop-blur-3xl",
              )}
            >
              <div className="flex flex-1 items-center justify-start gap-4">
                <Button variant="ghost" className="rounded-full px-3 py-2" onClick={() => navigate(onBackToLibrary)}>
                  &lt; Library
                </Button>

                <div className="inline-flex rounded-full border border-white/5 bg-white/[0.03] p-1">
                  <ModePill active={interactionMode === "read"} onClick={() => onSettingsChange({ ...settings, interactionMode: "read" })}>
                    Read
                  </ModePill>
                  <ModePill active={interactionMode !== "read"} onClick={() => onSettingsChange({ ...settings, interactionMode: "type" })}>
                    Type
                  </ModePill>
                </div>

                <button
                  type="button"
                  disabled={interactionMode === "read"}
                  onClick={() => {
                    if (interactionMode === "versus") {
                      onSettingsChange({ ...settings, interactionMode: "type" });
                    } else {
                      setVersusConfigOpen(true);
                    }
                  }}
                  className={cn(
                    "rounded-full border border-[var(--border)] px-4 py-2 text-sm font-medium transition duration-300",
                    interactionMode === "versus"
                      ? "bg-[var(--accent)] text-black border-[var(--accent)] shadow-[0_0_15px_var(--accent-soft)]"
                      : "bg-white/[0.03] text-[var(--text)] hover:border-[var(--accent)] hover:bg-white/[0.08]",
                    interactionMode === "read" ? "opacity-30 cursor-not-allowed" : "cursor-pointer"
                  )}
                >
                  Versus
                </button>
              </div>

              <div className="relative min-w-0 flex-1 text-center">
                <p className="truncate text-sm font-medium">{book.title}</p>
                <button
                  type="button"
                  onClick={() => setChapterMenuOpen(!chapterMenuOpen)}
                  className="mx-auto flex items-center gap-1.5 truncate text-xs uppercase tracking-[0.24em] text-[var(--text-muted)] transition hover:text-[var(--text)]"
                >
                  {chapter.title}
                  <span className="text-[10px] opacity-60">▼</span>
                </button>

                {chapterMenuOpen && (
                  <div
                    ref={chapterMenuRef}
                    className="no-scrollbar absolute left-1/2 top-full z-50 mt-4 max-h-[360px] w-[280px] -translate-x-1/2 overflow-y-auto rounded-[28px] border border-[var(--border)] bg-[color-mix(in_srgb,var(--bg)_95%,transparent)] p-2 shadow-2xl backdrop-blur-3xl transform-gpu"
                  >
                    <div className="px-3 py-2 text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--text-muted)]">
                      Chapters
                    </div>
                    {book.chapters.map((ch, idx) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          handleChapterJump(idx);
                          setChapterMenuOpen(false);
                        }}
                        className={cn(
                          "flex w-full items-center rounded-[20px] px-4 py-3 text-left text-sm transition",
                          idx === chapterIndex
                            ? "bg-[var(--accent-soft)] font-semibold text-[var(--text)]"
                            : "text-[var(--text-muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]",
                        )}
                      >
                        <span className="mr-3 tabular-nums opacity-40">{idx + 1}</span>
                        <span className="truncate">{ch.title}</span>

                        {(() => {
                          let progress = 0;
                          if (idx < book.currentChapter) {
                            progress = 1;
                          } else if (idx === book.currentChapter) {
                            progress = book.currentIndex / Math.max(1, ch.text.length);
                          }

                          // If this is the chapter currently being viewed/typed in, show live progress
                          if (idx === chapterIndex) {
                            const currentIdx = currentCursorIndex(snapshot, tokens);
                            progress = currentIdx / Math.max(1, normalizedText.length);
                          }

                          if (progress <= 0) return null;

                          return (
                            <div className="ml-auto flex items-center gap-2 pl-4">
                              <div className="h-1 w-10 overflow-hidden rounded-full bg-[var(--panel-soft)]">
                                <div
                                  className="h-full bg-[var(--accent)] transition-all duration-300"
                                  style={{ width: `${Math.min(1, progress) * 100}%` }}
                                />
                              </div>
                              <span className="min-w-[28px] text-right text-[10px] tabular-nums opacity-40">
                                {Math.round(Math.min(1, progress) * 100)}%
                              </span>
                            </div>
                          );
                        })()}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-1 items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void flushSession(true)}
                  disabled={!sessionStartAt}
                  className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-[var(--text)] transition duration-300 hover:border-[var(--accent)] hover:bg-white/[0.08] disabled:opacity-40"
                >
                  End Session
                </button>
                <div className="relative">
                  <button
                    type="button"
                    onClick={onToggleMenu}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--panel-soft)] text-lg text-[var(--text)] transition hover:border-[var(--accent)]"
                  >
                    ≡
                  </button>
                  {menuOpen && (
                    <div
                      ref={menuRef}
                      className="absolute right-0 top-12 z-50 min-w-[240px] rounded-[24px] border border-[var(--border)] bg-[color-mix(in_srgb,var(--bg)_95%,transparent)] p-2 shadow-2xl backdrop-blur-3xl transform-gpu"
                    >
                      <MenuButton
                        onClick={() => {
                          navigate(() => onOpenTab("library"));
                        }}
                      >
                        Library
                      </MenuButton>
                      <MenuButton
                        onClick={() => {
                          navigate(() => onOpenTab("analytics"));
                        }}
                      >
                        Profile & Analytics
                      </MenuButton>
                      <MenuButton
                        onClick={() => {
                          navigate(() => onOpenTab("achievements"));
                        }}
                      >
                        Achievements
                      </MenuButton>
                      <MenuButton
                        onClick={() => {
                          navigate(() => onOpenTab("shop"));
                        }}
                      >
                        Shop
                      </MenuButton>
                      <MenuButton
                        onClick={() => {
                          navigate(() => onOpenTab("type-test"));
                        }}
                      >
                        Type Test
                      </MenuButton>
                      <MenuButton
                        onClick={() => {
                          onOpenSettings();
                        }}
                      >
                        Settings
                      </MenuButton>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {headerVisible && readerMode === "spread" && (
            <>
              <motion.button
                type="button"
                initial={{ x: -20, y: "-50%", opacity: 0 }}
                animate={{ x: 0, y: "-50%", z: 0, opacity: pageIndex === 0 ? 0.2 : 1 }}
                exit={{ x: -20, y: "-50%", opacity: 0 }}
                transition={READER_CHROME_TRANSITION}
                onMouseEnter={() => setIsHoveringHud(true)}
                onMouseLeave={() => setIsHoveringHud(false)}
                onClick={() => {
                  hasDirtyReadProgressRef.current = true;
                  setPageIndex((current) => Math.max(0, current - 2));
                }}
                disabled={pageIndex === 0}
                className={cn(
                  "fixed left-4 top-1/2 z-50 md:left-8 group h-14 w-14",
                  READER_CHROME_SURFACE_CLASS,
                  READER_CHROME_BUTTON_CLASS,
                )}
              >
                <span className="text-2xl transition group-hover:-translate-x-0.5">‹</span>
              </motion.button>

              <motion.button
                type="button"
                initial={{ x: 20, y: "-50%", opacity: 0 }}
                animate={{ x: 0, y: "-50%", z: 0, opacity: pageIndex >= pages.length - 2 ? 0.2 : 1 }}
                exit={{ x: 20, y: "-50%", opacity: 0 }}
                transition={READER_CHROME_TRANSITION}
                onMouseEnter={() => setIsHoveringHud(true)}
                onMouseLeave={() => setIsHoveringHud(false)}
                onClick={() => {
                  hasDirtyReadProgressRef.current = true;
                  setPageIndex((current) => Math.min(Math.max(pages.length - 2, 0), current + 2));
                }}
                disabled={pageIndex >= pages.length - 2}
                className={cn(
                  "fixed right-4 top-1/2 z-50 md:right-8 group h-14 w-14",
                  READER_CHROME_SURFACE_CLASS,
                  READER_CHROME_BUTTON_CLASS,
                )}
              >
                <span className="text-2xl transition group-hover:translate-x-0.5">›</span>
              </motion.button>
            </>
          )}
        </AnimatePresence>

        <div
          ref={containerRef}
          className={cn(
            "relative mx-auto flex-1 w-full overflow-hidden flex flex-col",
            panelMaxWidth
          )}
        >

          {loadingBook && <p className="mb-4 text-sm text-[var(--text-muted)]">Loading book…</p>}

          {readerMode === "scroll" ? (
            <div className={cn(
              "mx-auto flex-1 w-full max-w-5xl overflow-hidden flex flex-col px-4 md:px-6 pt-16 transition-all duration-500",
              interactionMode === "read" ? "pb-12" : "pb-24",
              readerFontClass
            )}>
              <div
                ref={scrollContainerRef}
                onScroll={handleScroll}
                className={cn(
                  "flex-1 no-scrollbar rounded-[36px] px-6 py-8 md:px-10 md:py-12",
                  interactionMode === "read" ? "overflow-y-auto" : "overflow-hidden",
                  settings.theme === "frosted-glass"
                    ? "frosted-reading-surface"
                    : settings.theme === "rainy-window" || settings.theme === "satin-heart" || settings.theme === "everfrost-silence"
                      ? "liquid-glass-soft"
                      : cn(
                        "border border-[var(--border)]",
                        settings.theme === "nebula-drift"
                          ? "bg-[color-mix(in_srgb,var(--panel-soft)_21%,transparent)]"
                          : "bg-[color-mix(in_srgb,var(--panel-soft)_68%,transparent)]"
                      )
                )}
                style={{ fontSize: `${settings.baseFontSize}px`, lineHeight: settings.lineHeight }}
              >
                <TypingLayer
                  key="scroll-layer"
                  tokens={tokens}
                  snapshot={snapshot}
                  chapterText={normalizedText}
                  interactionMode={interactionMode}
                  smoothCaret={settings.smoothCaret && analytics?.profile.unlocks.smoothCaret}
                  botCursorIndex={interactionMode === "versus" ? botCursorIndex : null}
                  compareOptions={compareOptions}
                  onWordClick={handleWordSelect}
                />
              </div>
            </div>
          ) : (
            <div className={cn(
              "grid h-full w-full gap-6 lg:grid-cols-2 px-4 md:px-6 transition-all duration-500",
              interactionMode === "read" ? "pt-4 pb-4" : "pt-14 pb-10"
            )}>
              <SpreadPage title={`Page ${pageIndex + 1}`} style={settings} maxLines={maxLines} lineHeightPx={lineHeightPx}>
                {visibleLeft && (
                  <TypingLayer
                    key={`spread-left-${pageIndex}`}
                    tokens={tokens}
                    snapshot={snapshot}
                    chapterText={normalizedText}
                    visibleRange={visibleLeft}
                    noScroll={true}
                    faded={false}
                    interactionMode={interactionMode}
                    smoothCaret={settings.smoothCaret && analytics?.profile.unlocks.smoothCaret}
                    botCursorIndex={interactionMode === "versus" ? botCursorIndex : null}
                    compareOptions={compareOptions}
                    onWordClick={handleWordSelect}
                  />
                )}
              </SpreadPage>

              <SpreadPage title={`Page ${pageIndex + 2}`} style={settings} maxLines={maxLines} lineHeightPx={lineHeightPx}>
                {visibleRight && (
                  <TypingLayer
                    key={`spread-right-${pageIndex}`}
                    tokens={tokens}
                    snapshot={snapshot}
                    chapterText={normalizedText}
                    visibleRange={visibleRight}
                    noScroll={true}
                    faded={false}
                    interactionMode={interactionMode}
                    smoothCaret={settings.smoothCaret && analytics?.profile.unlocks.smoothCaret}
                    botCursorIndex={interactionMode === "versus" ? botCursorIndex : null}
                    compareOptions={compareOptions}
                    onWordClick={handleWordSelect}
                  />
                )}
              </SpreadPage>
            </div>
          )}
        </div>

        <AnimatePresence>
          {(headerVisible || interactionMode !== "read") && (
            <motion.div
              initial={{ y: 20, opacity: 0 }}
              animate={{ y: 0, z: 0, opacity: 1 }}
              exit={{ y: 20, opacity: 0 }}
              transition={READER_CHROME_TRANSITION}
              className="pointer-events-none fixed inset-x-0 bottom-6 z-40 px-4 md:px-6"
            >
              {/* Stack the tracker above the chapter buttons on narrow widths so the floating chrome settles into the same layout it animates toward. */}
              <div className={cn(
                "mx-auto grid grid-cols-2 items-center gap-3 sm:grid-cols-[1fr_auto_1fr] sm:gap-6",
                pageMaxWidth
              )}>
                {interactionMode !== "read" && (
                  <motion.div
                    initial={false}
                    animate={{ opacity: 1 }}
                    transition={READER_CHROME_TRANSITION}
                    onMouseEnter={() => setIsHoveringHud(true)}
                    onMouseLeave={() => setIsHoveringHud(false)}
                    className={cn(
                      "pointer-events-auto relative col-span-2 justify-self-center overflow-hidden rounded-full px-5 py-2.5 text-sm font-medium text-[var(--text)] sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:px-6",
                      READER_CHROME_SURFACE_CLASS,
                    )}
                  >
                    <div className="truncate text-center">
                      {Math.round(metrics.wpm)} WPM • {formatPercent(metrics.accuracy)} Acc
                    </div>
                    <div className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden rounded-b-full bg-[var(--panel-soft)]">
                      <div
                        className="h-full bg-[var(--accent)] transition-[width] duration-300"
                        style={{ width: `${metrics.chapterProgress * 100}%` }}
                      />
                    </div>
                  </motion.div>
                )}

                <motion.button
                  type="button"
                  initial={false}
                  animate={{ opacity: headerVisible ? (chapterIndex === 0 ? 0.5 : 1) : 0 }}
                  transition={READER_CHROME_TRANSITION}
                  onMouseEnter={() => setIsHoveringHud(true)}
                  onMouseLeave={() => setIsHoveringHud(false)}
                  className={cn(
                    "justify-self-start w-44 whitespace-nowrap px-5 py-2 text-sm sm:col-start-1 sm:row-start-1 sm:px-6",
                    READER_CHROME_SURFACE_CLASS,
                    READER_CHROME_BUTTON_CLASS,
                    !headerVisible && "pointer-events-none"
                  )}
                  onClick={() => handleChapterJump(Math.max(chapterIndex - 1, 0))}
                  disabled={chapterIndex === 0}
                >
                  Previous Chapter
                </motion.button>

                <motion.button
                  type="button"
                  initial={false}
                  animate={{ opacity: headerVisible ? (chapterIndex >= book.chapters.length - 1 ? 0.5 : 1) : 0 }}
                  transition={READER_CHROME_TRANSITION}
                  onMouseEnter={() => setIsHoveringHud(true)}
                  onMouseLeave={() => setIsHoveringHud(false)}
                  className={cn(
                    "justify-self-end w-44 whitespace-nowrap px-5 py-2 text-sm sm:col-start-3 sm:row-start-1 sm:px-6",
                    READER_CHROME_SURFACE_CLASS,
                    READER_CHROME_BUTTON_CLASS,
                    !headerVisible && "pointer-events-none"
                  )}
                  onClick={() => handleChapterJump(Math.min(chapterIndex + 1, book.chapters.length - 1))}
                  disabled={chapterIndex >= book.chapters.length - 1}
                >
                  Next Chapter
                </motion.button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <SessionSummaryModal
        summary={summary}
        onClose={() => {
          setSummary(null);
          if (pendingNav) {
            pendingNav();
            setPendingNav(null);
          }
        }}
      />

      <VersusConfigModal
        isOpen={versusConfigOpen}
        onClose={() => setVersusConfigOpen(false)}
        onStart={(nextCpm) => {
          onSettingsChange({ ...settings, versusBotCpm: nextCpm, interactionMode: "versus" });
          onInteractionModeChange("versus");
          setSessionStartAt(null);
          sessionStartRef.current = null;
          setVersusConfigOpen(false);
        }}
        currentCpm={settings.versusBotCpm}
        averageWpm={analytics?.averageWpm ?? 60}
      />
    </>
  );
}

function ModePill({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("rounded-full px-4 py-2 text-sm transition", active ? "bg-[var(--accent)] text-black" : "text-[var(--text-muted)]")}
    >
      {children}
    </button>
  );
}

function SpreadPage({
  title,
  style,
  maxLines,
  lineHeightPx,
  children,
}: {
  title: string;
  style: AppSettings;
  maxLines: number;
  lineHeightPx: number;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex h-full flex-col overflow-hidden rounded-[34px] px-6 pb-0 pt-6 font-[var(--font-main)]",
        style.theme === "frosted-glass"
          ? "frosted-reading-surface"
          : style.theme === "rainy-window" || style.theme === "satin-heart" || style.theme === "everfrost-silence"
            ? "liquid-glass-soft"
            : cn(
              "border border-[var(--border)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]",
              (style.theme === "nebula-drift")
                ? "bg-[color-mix(in_srgb,var(--panel-soft)_21%,transparent)]"
                : "bg-[color-mix(in_srgb,var(--panel-soft)_68%,transparent)]"
            )
      )}
      style={{ fontSize: `${style.baseFontSize}px`, lineHeight: `${lineHeightPx}px` }}
    >
      <p className="mb-3 shrink-0 text-[10px] font-black uppercase tracking-[0.24em] text-[var(--text-muted)] opacity-80">{title}</p>
      <div
        className="overflow-hidden whitespace-pre-wrap"
        style={{
          height: `${maxLines * lineHeightPx}px`,
        }}
      >
        {children}
      </div>
      <div className="flex-1" />
    </div>
  );
}

function MenuButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center rounded-[18px] px-4 py-3 text-left text-sm text-[var(--text)] transition hover:bg-[var(--accent-soft)]"
    >
      {children}
    </button>
  );
}
