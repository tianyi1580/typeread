import { playKeyboardSound } from "../lib/keyboard-sound";
import { progressPercent } from "../lib/progression";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useBufferedKeystrokeTransport } from "../hooks/useBufferedKeystrokeTransport";
import { useEffectiveEffects } from "../hooks/useEffectiveEffects";
import { useFontRevision } from "../hooks/useFontRevision";
import { resolveKeyboardLayout } from "../lib/keyboard-layouts";
import { ALT_KEY_LABEL, MOD_KEY, clamp, cn, formatPercent } from "../lib/utils";
import { registerBeforeCloseFlush } from "../lib/tauri";
import { paginateText } from "../utils/pagination";
import { readingFontLabels, resolveReaderFontStack, themeMap, typingFontLabels } from "../theme";
import { APP_FONTS, READ_FONTS } from "../types";
import { useAppStore } from "../store/app-store";
import {
  applyTypingInput,
  computeLiveMetricsFromAccumulator,
  createMetricsAccumulator,
  createSnapshotFromWordStart,
  createTypingSnapshot,
  currentCursorIndex,
  currentProgress,
  isTypingCharacter,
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
  EffectsIntensity,
  InteractionMode,
  KeystrokeEvent,
  LiveMetrics,
  ParsedBook,
  ProcessKeystrokeBatchInput,
  ProcessKeystrokeBatchResult,
  ReaderMode,
  SessionSummaryResponse,
  ThemeName,
  TypingSnapshot,
  VersusRaceResult,
} from "../types";
import { SessionSummaryModal } from "./SessionSummaryModal";
import { TypingLayer } from "./TypingLayer";
import { Button } from "./ui/button";
import {
  CapsLockIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CommandIcon,
  MenuIcon,
  TypeAaIcon,
} from "./ui/icons";
import { VersusConfigModal } from "./VersusConfigModal";
import { CelestialParticles } from "./NebulaBackground";
import { RainParticles } from "./RainyWindowBackground";
import { SatinHeartParticles } from "./SatinHeartBackground";
import { EverfrostParticles } from "./EverfrostBackground";

interface ReaderViewProps {
  book: ParsedBook;
  chapterIndex: number;
  readerMode: ReaderMode;
  interactionMode: InteractionMode;
  settings: AppSettings;
  analytics: AnalyticsSummary | null;
  desktopReady: boolean;
  loadingBook: boolean;
  onBackToLibrary: () => void;
  onChapterChange: (index: number) => void;
  onInteractionModeChange: (mode: InteractionMode) => void;
  onSettingsChange: (settings: AppSettings) => void;
  onOpenSettings: () => void;
  onOpenCommandPalette?: () => void;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onOpenTab: (tab: ActiveTab) => void;
  onProgress: (bookId: number, currentIndex: number, currentChapter: number, progress?: number) => Promise<void>;
  onReadProgress: (bookId: number, readIndex: number, readChapter: number, progress?: number) => Promise<void>;
  onProcessBatch: (payload: ProcessKeystrokeBatchInput) => Promise<ProcessKeystrokeBatchResult>;
  onError: (message: string) => void;
  chapterProgressMap: Record<string, number>;
  chapterReadProgressMap: Record<string, number>;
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
  duration: 0.35,
  ease: [0.23, 1, 0.32, 1],
} as const;

const READER_CHROME_SURFACE_CLASS =
  "reader-chrome border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-popout)_84%,transparent)] shadow-[0_8px_32px_rgba(0,0,0,0.22)] backdrop-blur-2xl transform-gpu";

const READER_CHROME_BUTTON_CLASS =
  "pointer-events-auto flex items-center justify-center rounded-full font-medium text-[var(--text)] transition-colors duration-200 hover:border-[var(--accent)] hover:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed";

function readerPageSurface(theme: ThemeName) {
  if (theme === "cat-cafe") return "cafe-reader-page";
  if (theme === "lily-pond") return "pond-reader-page";
  if (theme === "e-paper") return "reader-paper-page";
  if (theme === "frosted-glass") return "frosted-reading-surface";
  if (theme === "rainy-window" || theme === "satin-heart" || theme === "everfrost-silence") {
    return "liquid-glass-soft";
  }
  return cn(
    "border border-[var(--border)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]",
    theme === "nebula-drift"
      ? "bg-[color-mix(in_srgb,var(--panel-soft)_21%,transparent)]"
      : "bg-[color-mix(in_srgb,var(--panel-soft)_68%,transparent)]",
  );
}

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
  onOpenCommandPalette,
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
  const pushToast = useAppStore((state) => state.pushToast);
  const effectiveEffects = useEffectiveEffects();
  const effectiveReaderMode: ReaderMode = settings.readerMode ?? readerMode ?? "spread";
  const isEPaper = settings.theme === "e-paper";

  const fontFamily = resolveReaderFontStack(settings, interactionMode);
  const fontRevision = useFontRevision(fontFamily);
  const useMeasuredPages = interactionMode === "read"
    ? true
    : settings.font === "atkinson-mono" || settings.font === "open-dyslexic-mono";

  const safeChapterIndex =
    book.chapters.length > 0 ? clamp(chapterIndex, 0, book.chapters.length - 1) : 0;
  const chapter = book.chapters[safeChapterIndex];
  const chapterTitle = chapter?.title ?? "Untitled Chapter";
  const normalizedText = useMemo(() => normalizeTypingText(chapter?.text ?? ""), [chapter?.text]);
  const tokens = useMemo(() => tokenizeText(normalizedText), [normalizedText]);
  const ignoredCharacterSet = useMemo(
    () => parseIgnoredCharacterSet(settings.ignoredCharacters),
    [settings.ignoredCharacters],
  );
  const compareOptions = useMemo(() => ({ ignoredCharacters: ignoredCharacterSet }), [ignoredCharacterSet]);
  const hasChapter = Boolean(chapter);
  const keyboardLayout = useMemo(() => resolveKeyboardLayout(settings), [settings]);

  const chapterLayoutOffsets = useMemo(() => {
    const starts: number[] = [];
    const lengths: number[] = [];
    let cumulative = 0;
    for (const ch of book.chapters) {
      starts.push(cumulative);
      const len = ch.text.length;
      lengths.push(len);
      cumulative += len;
    }
    return { starts, lengths, total: Math.max(1, cumulative) };
  }, [book.chapters]);

  const resumeCursorIndex = useMemo(() => {
    const cached = chapterProgressMap[`${book.id}-${safeChapterIndex}`];
    if (cached !== undefined) {
      return cached;
    }
    return safeChapterIndex === book.currentChapter ? book.currentIndex : 0;
  }, [book.id, book.currentChapter, book.currentIndex, safeChapterIndex, chapterProgressMap]);

  const resumeReadIndex = useMemo(() => {
    const cached = chapterReadProgressMap[`${book.id}-${safeChapterIndex}`];
    if (cached !== undefined) {
      return cached;
    }
    if (safeChapterIndex === book.readChapter) {
      return book.readIndex;
    }
    if (safeChapterIndex === book.currentChapter) {
      return book.currentIndex;
    }
    return 0;
  }, [
    book.id,
    book.readChapter,
    book.readIndex,
    book.currentChapter,
    book.currentIndex,
    safeChapterIndex,
    chapterReadProgressMap,
  ]);

  const typingInputRef = useRef<HTMLTextAreaElement>(null);
  const ime = useRef({ active: false, committed: null as string | null });
  const [snapshot, setSnapshot] = useState<TypingSnapshot>(() =>
    createTypingSnapshot(tokens, resumeCursorIndex, ignoredCharacterSet),
  );
  const [metrics, setMetrics] = useState<LiveMetrics>(EMPTY_METRICS);
  const [sessionStartAt, setSessionStartAt] = useState<number | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [mouseActive, setMouseActive] = useState<boolean>(true);
  const [clock, setClock] = useState(Date.now());
  const [typingPageIndex, setTypingPageIndex] = useState(0);
  const [readIndex, setReadIndex] = useState(resumeReadIndex);
  const [summary, setSummary] = useState<SessionSummaryResponse | null>(null);
  const [versusResult, setVersusResult] = useState<VersusRaceResult | null>(null);
  const [botCursorIndex, setBotCursorIndex] = useState(0);
  const [versusConfigOpen, setVersusConfigOpen] = useState(false);
  const [pendingNav, setPendingNav] = useState<(() => void) | null>(null);
  const [chapterMenuOpen, setChapterMenuOpen] = useState(false);
  const [aaMenuOpen, setAaMenuOpen] = useState(false);

  const snapshotRef = useRef(snapshot);
  const eventsRef = useRef<KeystrokeEvent[]>([]);
  const metricsAccRef = useRef(createMetricsAccumulator());
  const sessionStartRef = useRef<number | null>(sessionStartAt);
  const lastInputRef = useRef<number | null>(null);
  const isPausedRef = useRef(isPaused);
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
  const aaMenuRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const spreadSlotRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const readIndexRef = useRef(resumeReadIndex);
  const updateReadIndex = useCallback((index: number) => {
    readIndexRef.current = index;
    setReadIndex(index);
  }, []);
  const isProgrammaticScrollRef = useRef(false);
  const prevEffectiveReaderModeRef = useRef(effectiveReaderMode);
  const pauseStartedAtRef = useRef<number | null>(null);
  const pausedIntervalsRef = useRef<Array<{ start: number; end: number }>>([]);
  const uncommittedPauseMsRef = useRef(0);
  const prevInteractionModeRef = useRef(interactionMode);
  const interactionModeRef = useRef(interactionMode);
  interactionModeRef.current = interactionMode;
  const tabToSkipRef = useRef(settings.tabToSkip);
  tabToSkipRef.current = settings.tabToSkip;
  const [controlFocused, setControlFocused] = useState(false);
  const [isHoveringHud, setIsHoveringHud] = useState(false);
  const [availableHeight, setAvailableHeight] = useState(0);
  const [availableWidth, setAvailableWidth] = useState(0);
  const [spreadSlotSize, setSpreadSlotSize] = useState({ width: 0, height: 0 });
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280,
  );
  const [isWindowBlurred, setIsWindowBlurred] = useState(false);

  snapshotRef.current = snapshot;
  sessionStartRef.current = sessionStartAt;
  isPausedRef.current = isPaused;
  onProgressRef.current = onProgress;
  onReadProgressRef.current = onReadProgress;

  const flushPendingProgressSaves = useCallback((options?: { skipReadIpc?: boolean }) => {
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
      if (options?.skipReadIpc) {
        useAppStore
          .getState()
          .setChapterReadProgress(pendingRead.bookId, pendingRead.chapterIndex, pendingRead.readIndex);
      } else {
        void onReadProgressRef.current(
          pendingRead.bookId,
          pendingRead.readIndex,
          pendingRead.chapterIndex,
          pendingRead.progress,
        );
      }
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
      source: interactionMode === "versus" ? "versus" : "book",
      sourceLabel:
        interactionMode === "versus"
          ? `Versus · ${book.title} · ${chapterTitle}`
          : `${book.title} · ${chapterTitle}`,
      keyboardLayout,
    },
    processBatch: onProcessBatch,
    onError,
  });

  useEffect(() => {
    const handleWindowResize = () => {
      setViewportWidth(window.innerWidth);
    };
    window.addEventListener("resize", handleWindowResize, { passive: true });
    return () => window.removeEventListener("resize", handleWindowResize);
  }, []);

  useEffect(() => {
    const handleBlur = () => setIsWindowBlurred(true);
    const handleFocus = () => setIsWindowBlurred(false);
    const handleVisibility = () => {
      if (document.hidden) {
        setIsWindowBlurred(true);
      } else if (document.hasFocus()) {
        setIsWindowBlurred(false);
      }
    };
    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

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
  }, [hasChapter]);

  useEffect(() => {
    const slotEl = spreadSlotRef.current;
    if (!slotEl || effectiveReaderMode !== "spread") {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSpreadSlotSize((size) => size.width === width && size.height === height ? size : { width, height });
    });
    observer.observe(slotEl);
    return () => observer.disconnect();
  }, [hasChapter, effectiveReaderMode]);

  const pagesPerSpread = viewportWidth >= 1024 ? 2 : 1;

  // Measure constrained to optimal reading/typing width
  const { maxLines, boxHeightPx, lineHeightPx, charsPerLine, maxMeasurePx } = useMemo(() => {
    const fontSize = settings.baseFontSize;
    const lineHeight = settings.lineHeight;
    const lineHeightPx = Math.round(fontSize * lineHeight);

    const measuredHeight = availableHeight || (typeof window !== "undefined" ? window.innerHeight : 800);
    // Fallback overhead: outer pt-[76px]+pb-[72px] (148) + card pt-6+pb-5 (44) + header h-4+mb-3 (28) + border (2) = 222
    const fallbackUsable = Math.max(lineHeightPx, measuredHeight - 224);
    const slotHeight = spreadSlotSize.height || fallbackUsable;
    const safeSlotHeight = Math.floor(slotHeight);
    const fittingLines = Math.max(1, Math.floor(slotHeight / lineHeightPx));
    // Reserve 1 line when >= 3 lines fit so trailing paragraph newlines or sub-pixel font variance never clip.
    // When only 2 lines fit, require >= 8px slack in slotHeight before allowing 2 lines; otherwise reserve 1 line.
    const maxLines =
      fittingLines >= 3
        ? fittingLines - 1
        : fittingLines === 2 && safeSlotHeight - 2 * lineHeightPx >= 8
          ? 2
          : 1;
    const boxHeightPx =
      fittingLines <= 2 && maxLines === fittingLines
        ? safeSlotHeight
        : Math.min(safeSlotHeight, fittingLines * lineHeightPx + 8);

    const effectiveWidth = availableWidth || viewportWidth || 1200;
    const outerHorizontalPad = viewportWidth >= 768 ? 160 : 128; // md:px-20 vs px-16
    const rawPageWidth =
      pagesPerSpread === 2
        ? (effectiveWidth - outerHorizontalPad - 24 - 112) / 2
        : effectiveWidth - outerHorizontalPad - 56;
    const multiplier = interactionMode === "read" ? 0.6 : 0.68;
    const maxMeasurePx = Math.round(fontSize * multiplier * 68);
    const constrainedWidth = Math.min(Math.max(160, rawPageWidth), maxMeasurePx);
    const charsPerLine = Math.min(68, Math.max(16, Math.floor(constrainedWidth / (fontSize * multiplier))));

    return {
      maxLines,
      boxHeightPx,
      lineHeightPx,
      charsPerLine,
      maxMeasurePx,
    };
  }, [
    settings.baseFontSize,
    settings.lineHeight,
    availableHeight,
    availableWidth,
    spreadSlotSize.height,
    viewportWidth,
    pagesPerSpread,
    interactionMode,
  ]);

  const measureContextAndCache = useMemo(() => {
    const context = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
    if (!context) return null;
    context.font = settings.baseFontSize + "px " + fontFamily;
    const widths = new Map<string, number>();
    const measure = (value: string) => {
      const cached = widths.get(value);
      if (cached !== undefined) return cached;
      const width = context.measureText(value).width;
      widths.set(value, width);
      return width;
    };
    return { measure, newlineWidth: measure("↵") };
  }, [fontFamily, settings.baseFontSize, fontRevision]);

  const pageRanges = useMemo(() => {
    if (!useMeasuredPages || effectiveReaderMode !== "spread" || spreadSlotSize.width <= 0 || !measureContextAndCache) {
      return paginateText(normalizedText, maxLines, charsPerLine, tokens);
    }
    const newlineMarkerWidth = interactionMode === "read" ? 0 : measureContextAndCache.newlineWidth;
    return paginateText(normalizedText, maxLines, charsPerLine, tokens, {
      width: spreadSlotSize.width,
      measure: measureContextAndCache.measure,
      newlineMarkerWidth,
    });
  }, [
    normalizedText, maxLines, charsPerLine, tokens, useMeasuredPages, effectiveReaderMode,
    spreadSlotSize.width, measureContextAndCache, interactionMode,
  ]);
  const maxSpreadStart = Math.max(0, Math.floor((pageRanges.length - 1) / pagesPerSpread) * pagesPerSpread);
  const spreadForIndex = useCallback((index: number) => {
    const page = findPageIndexForCursor(pageRanges, index);
    return page < 0 ? 0 : page - (page % pagesPerSpread);
  }, [pageRanges, pagesPerSpread]);

  // In Read mode the character offset survives reflow. The visible spread is derived from it.
  const pageIndex = interactionMode === "read" ? spreadForIndex(readIndex) : typingPageIndex;
  const turnSpread = useCallback((direction: number) => {
    if (interactionMode !== "read") {
      setTypingPageIndex((current) => clamp(current + direction * pagesPerSpread, 0, maxSpreadStart));
      return;
    }
    const current = spreadForIndex(readIndexRef.current);
    const next = clamp(current + direction * pagesPerSpread, 0, maxSpreadStart);
    if (next === current) return;
    hasDirtyReadProgressRef.current = true;
    updateReadIndex(pageRanges[next].start);
  }, [interactionMode, pagesPerSpread, maxSpreadStart, spreadForIndex, updateReadIndex, pageRanges]);

  const isExternallyPaused = Boolean(sessionStartAt) && (Boolean(disabled) || isWindowBlurred || Boolean(summary) || versusConfigOpen);
  const effectivePaused = isPaused || isExternallyPaused;

  useEffect(() => {
    if (!sessionStartAt) {
      pauseStartedAtRef.current = null;
      return;
    }

    if (effectivePaused) {
      if (pauseStartedAtRef.current === null) {
        pauseStartedAtRef.current = Date.now();
      }
      return;
    }

    if (pauseStartedAtRef.current !== null) {
      const pauseEnd = Date.now();
      const pauseDelta = Math.max(0, pauseEnd - pauseStartedAtRef.current);
      pausedIntervalsRef.current.push({ start: pauseStartedAtRef.current, end: pauseEnd });
      uncommittedPauseMsRef.current += pauseDelta;
      pauseStartedAtRef.current = null;
      setClock(pauseEnd);
      lastInputRef.current = pauseEnd;
    }
  }, [effectivePaused, sessionStartAt]);

  const scrollToReadIndex = useCallback(
    (targetCharIndex: number) => {
      const scrollEl = scrollContainerRef.current;
      if (!scrollEl || tokens.length === 0) return;
      isProgrammaticScrollRef.current = true;
      const wordIdx = wordIndexFromTextIndex(tokens, targetCharIndex);
      const wordEl = scrollEl.querySelector<HTMLElement>(`[data-word-index="${wordIdx}"]`);
      if (wordEl) {
        const targetTop = Math.max(0, wordEl.offsetTop - 8);
        scrollEl.scrollTop = targetTop;
      } else {
        scrollEl.scrollTop = 0;
      }
      window.requestAnimationFrame(() => {
        isProgrammaticScrollRef.current = false;
      });
    },
    [tokens],
  );

  useEffect(() => {
    flushPendingProgressSaves();
    const wasAutoAdvance = isAutoAdvancingRef.current;
    const nextSnapshot = createTypingSnapshot(tokens, wasAutoAdvance ? 0 : resumeCursorIndex, ignoredCharacterSet);
    setSnapshot(nextSnapshot);
    snapshotRef.current = nextSnapshot;
    hasDirtyTypingProgressRef.current = wasAutoAdvance;
    hasDirtyReadProgressRef.current = false;
    setIsPaused(false);
    isPausedRef.current = false;

    if (!wasAutoAdvance) {
      eventsRef.current = [];
      metricsAccRef.current = createMetricsAccumulator();
      pausedIntervalsRef.current = [];
      uncommittedPauseMsRef.current = 0;
      pauseStartedAtRef.current = null;
      setMetrics({
        ...EMPTY_METRICS,
        progress: currentProgress(nextSnapshot, tokens),
        chapterProgress: currentProgress(nextSnapshot, tokens),
      });
      setSessionStartAt(null);
      sessionStartRef.current = null;
      setSummary(null);
      setVersusResult(null);
      setBotCursorIndex(0);
      botCursorRef.current = 0;
      transport.resetTransport();
    }
    isAutoAdvancingRef.current = false;

    const initialTarget = interactionMode === "read" ? resumeReadIndex : wasAutoAdvance ? 0 : resumeCursorIndex;
    updateReadIndex(initialTarget);
    setTypingPageIndex(spreadForIndex(initialTarget));

    let rafId: number | null = null;
    if (effectiveReaderMode === "scroll" && interactionMode === "read") {
      rafId = window.requestAnimationFrame(() => scrollToReadIndex(initialTarget));
    }
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [book.id, safeChapterIndex, tokens]);

  useEffect(() => {
    const prevMode = prevInteractionModeRef.current;
    prevInteractionModeRef.current = interactionMode;
    let rafId: number | null = null;
    if (interactionMode === "read" && prevMode !== "read") {
      const target = resumeReadIndex;
      updateReadIndex(target);
      if (effectiveReaderMode === "scroll") {
        rafId = window.requestAnimationFrame(() => scrollToReadIndex(target));
      }
    }
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [effectiveReaderMode, interactionMode, resumeReadIndex, scrollToReadIndex, updateReadIndex]);

  useLayoutEffect(() => {
    if (effectiveReaderMode === "scroll" && interactionMode === "read") {
      scrollToReadIndex(readIndexRef.current);
    }
  }, [
    effectiveReaderMode, interactionMode, scrollToReadIndex, fontFamily, fontRevision,
    settings.baseFontSize, settings.lineHeight, availableWidth, availableHeight,
  ]);

  useEffect(() => {
    const prevLayout = prevEffectiveReaderModeRef.current;
    prevEffectiveReaderModeRef.current = effectiveReaderMode;
    if (prevLayout !== effectiveReaderMode && interactionMode === "read") {
      flushPendingProgressSaves();
    }
  }, [effectiveReaderMode, flushPendingProgressSaves, interactionMode]);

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
      }, 1800);
    };

    scheduleHide();

    const interval = window.setInterval(() => {
      if (sessionStartRef.current !== null && !isPausedRef.current && !summary) {
        const now = Date.now();
        setClock(now);
        // Freeze live HUD WPM decay after 2.5s of idle so WPM does not sag and snap back at 10s.
        const effectiveNow =
          lastInputRef.current !== null && now - lastInputRef.current > 2500
            ? lastInputRef.current
            : now;
        setMetrics(
          computeLiveMetricsFromAccumulator(
            metricsAccRef.current,
            sessionStartRef.current,
            effectiveNow,
            snapshotRef.current,
            tokens,
            10000,
            uncommittedPauseMsRef.current,
          ),
        );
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

    const showKeyboardControls = (event: KeyboardEvent) => {
      if (event.key === "Tab" && (interactionModeRef.current === "read" || !tabToSkipRef.current || event.shiftKey)) {
        mouseActiveRef.current = true;
        setMouseActive(true);
        scheduleHide();
      }
    };
    window.addEventListener("keydown", showKeyboardControls);
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    return () => {
      window.clearInterval(interval);
      if (mouseHideTimeoutRef.current !== null) {
        window.clearTimeout(mouseHideTimeoutRef.current);
      }
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("keydown", showKeyboardControls);
    };
  }, []);

  const flushSession = useCallback(
    async (revealSummary: boolean): Promise<SessionSummaryResponse | undefined> => {
      const startAt = sessionStartRef.current;
      if (!startAt) {
        return undefined;
      }

      const now = Date.now();
      if (pauseStartedAtRef.current !== null) {
        pausedIntervalsRef.current.push({ start: pauseStartedAtRef.current, end: now });
        pauseStartedAtRef.current = null;
      }

      const botWordAtEnd = wordIndexFromTextIndex(tokens, botCursorRef.current);
      const lastWordState = snapshotRef.current.words[snapshotRef.current.currentWordIndex];
      const userWordAtEnd =
        snapshotRef.current.currentWordIndex + (lastWordState?.completed ? 1 : 0);
      const wordDelta = userWordAtEnd - botWordAtEnd;

      const sessionEvents = eventsRef.current;
      const sessionPausedIntervals = pausedIntervalsRef.current;
      const result = finalizeMetrics(sessionEvents, startAt, now, sessionPausedIntervals);

      setSessionStartAt(null);
      sessionStartRef.current = null;
      lastInputRef.current = null;
      setIsPaused(false);
      isPausedRef.current = false;
      eventsRef.current = [];
      metricsAccRef.current = createMetricsAccumulator();
      pausedIntervalsRef.current = [];
      uncommittedPauseMsRef.current = 0;

      if (result.wordsTyped < 5) {
        transport.resetTransport();
        if (revealSummary && sessionEvents.some((e) => e.type === "char" || e.type === "space" || e.type === "enter")) {
          pushToast({
            id: "reader-min-words",
            variant: "info",
            title: "Type at least 5 words to save a session",
            durationMs: 3500,
          });
        }
        return undefined;
      }

      const saved = await transport.flushPending({
        bookId: book.id,
        source: interactionMode === "versus" ? "versus" : "book",
        sourceLabel:
          interactionMode === "versus"
            ? `Versus · ${book.title} · ${chapterTitle}`
            : `${book.title} · ${chapterTitle}`,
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
        if (interactionMode === "versus") {
          setVersusResult({
            won: wordDelta > 0 && result.wpm > 0 && result.accuracy >= 50,
            tied: wordDelta === 0 && result.wpm > 0 && result.accuracy >= 50,
            botWpm: Math.round((settings.versusBotCpm || 300) / 5),
            wordDelta,
          });
        } else {
          setVersusResult(null);
        }
        setSummary(saved);
      }
      return saved;
    },
    [book.id, book.title, chapterTitle, interactionMode, pushToast, settings.versusBotCpm, tokens, transport],
  );

  const flushSessionRef = useRef(flushSession);
  useEffect(() => {
    flushSessionRef.current = flushSession;
  }, [flushSession]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      flushPendingProgressSaves();
      void flushSessionRef.current(false);
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    const unregisterCloseFlush = registerBeforeCloseFlush(async () => {
      flushPendingProgressSaves();
      await flushSessionRef.current(false);
    });
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      unregisterCloseFlush();
    };
  }, [flushPendingProgressSaves]);

  useEffect(() => {
    if (interactionMode === "versus" && !sessionStartAt) {
      const userStartIndex = tokens[snapshot.currentWordIndex]?.start ?? 0;
      setBotCursorIndex(userStartIndex);
      botCursorRef.current = userStartIndex;
      botPausedRef.current = false;
    }
  }, [interactionMode, sessionStartAt, snapshot.currentWordIndex, tokens]);

  useEffect(() => {
    if (interactionMode !== "versus" || !sessionStartAt || effectivePaused) {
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
        const cps = (settings.versusBotCpm || 300) / 60;
        const next = Math.min(botCursorRef.current + cps * delta, normalizedText.length);
        const prevFloor = Math.floor(botCursorRef.current);
        const nextFloor = Math.floor(next);

        botCursorRef.current = next;
        if (nextFloor !== prevFloor || next >= normalizedText.length) {
          setBotCursorIndex(next);
        }

        if (next >= normalizedText.length) {
          void flushSessionRef.current(true);
          return;
        }
      }

      frameId = window.requestAnimationFrame(animate);
    };

    frameId = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frameId);
  }, [effectivePaused, interactionMode, normalizedText.length, sessionStartAt, settings.versusBotCpm, tokens]);

  useEffect(() => {
    if (disabled) {
      return;
    }

    const syncCaps = (event: KeyboardEvent) => {
      if (typeof event.getModifierState === "function") {
        setCapsLockOn(event.getModifierState("CapsLock"));
      }
    };

    window.addEventListener("keyup", syncCaps);
    return () => window.removeEventListener("keyup", syncCaps);
  }, [disabled]);

  useEffect(() => {
    if (disabled || summary || versusConfigOpen) {
      return;
    }

    const applyKey = (key: string, isWordDeletion = false) => {
      const now = Date.now();
      if (isPausedRef.current) {
        if (pauseStartedAtRef.current !== null) {
          const pauseDelta = Math.max(0, now - pauseStartedAtRef.current);
          pausedIntervalsRef.current.push({ start: pauseStartedAtRef.current, end: now });
          uncommittedPauseMsRef.current += pauseDelta;
          pauseStartedAtRef.current = null;
        }
        setIsPaused(false);
        isPausedRef.current = false;
      }
      if (chapterMenuOpen) setChapterMenuOpen(false);
      if (aaMenuOpen) setAaMenuOpen(false);
      if (menuOpen) onCloseMenu();

      let activeStart = sessionStartRef.current;
      if (!activeStart) {
        activeStart = now;
        setSessionStartAt(now);
        sessionStartRef.current = now;
        setClock(now);
        pausedIntervalsRef.current = [];
        uncommittedPauseMsRef.current = 0;
        pauseStartedAtRef.current = null;
      }

      const previousSnapshot = snapshotRef.current;
      const nextSnapshot: TypingSnapshot = {
        ...previousSnapshot,
        words: [...previousSnapshot.words],
      };
      nextSnapshot.words[nextSnapshot.currentWordIndex] = {
        ...nextSnapshot.words[nextSnapshot.currentWordIndex],
      };

      const result = applyTypingInput(
        nextSnapshot,
        tokens,
        { key, ctrlKey: isWordDeletion },
        now,
        safeChapterIndex,
        {
          tabToSkip: settings.tabToSkip,
          ignoredCharacterSet,
          layoutId: keyboardLayout.id,
        },
      );

      hasDirtyTypingProgressRef.current = true;
      setSnapshot(result.snapshot);
      snapshotRef.current = result.snapshot;
      const nextEvent = result.event;
      if (nextEvent) {
        eventsRef.current.push(nextEvent);
        recordMetricsEvent(
          metricsAccRef.current,
          nextEvent,
          activeStart,
          10000,
          uncommittedPauseMsRef.current,
        );
        uncommittedPauseMsRef.current = 0;
        transport.pushEvent(nextEvent);
      }
      setMetrics(
        computeLiveMetricsFromAccumulator(
          metricsAccRef.current,
          activeStart,
          now,
          result.snapshot,
          tokens,
          10000,
          uncommittedPauseMsRef.current,
        ),
      );
      lastInputRef.current = now;
      if (interactionMode !== "read") {
        const nextPage = spreadForIndex(currentCursorIndex(result.snapshot, tokens));
        setTypingPageIndex((current) => (current === nextPage ? current : nextPage));
      }

      if (currentProgress(result.snapshot, tokens) === 1 && sessionStartRef.current !== null) {
        if (safeChapterIndex >= book.chapters.length - 1 || interactionMode === "versus") {
          void flushSession(true);
        }
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || ime.current.active || event.key === "Process") {
        return;
      }
      if (typeof event.getModifierState === "function") {
        setCapsLockOn(event.getModifierState("CapsLock"));
      }

      const target = event.target as HTMLElement;
      if (
        target?.tagName === "INPUT" ||
        (target?.tagName === "TEXTAREA" && target !== typingInputRef.current) ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }

      if (event.key === "Escape") {
        if (chapterMenuOpen) {
          event.preventDefault();
          setChapterMenuOpen(false);
          return;
        }
        if (aaMenuOpen) {
          event.preventDefault();
          setAaMenuOpen(false);
          aaMenuRef.current?.querySelector("button")?.focus();
          return;
        }
        if (menuOpen) {
          event.preventDefault();
          onCloseMenu();
          return;
        }

        if (interactionMode !== "read" && sessionStartRef.current !== null) {
          event.preventDefault();
          if (!isPausedRef.current) {
            pauseStartedAtRef.current = Date.now();
            setIsPaused(true);
            isPausedRef.current = true;
            setMouseActive(true);
            mouseActiveRef.current = true;
          } else {
            void flushSession(true);
          }
        }
        return;
      }

      // Reader shortcuts must yield to native button activation and focus traversal.
      if (target?.closest?.("button, a") && ["Enter", " ", "Tab"].includes(event.key)) return;
      const inTypographyControl = aaMenuRef.current?.contains(target);
      if (
        ((aaMenuOpen || inTypographyControl) && event.key === "Tab") ||
        (inTypographyControl && (event.key === "Enter" || event.key === " "))
      ) {
        return;
      }

      if (interactionMode === "read" || tokens.length === 0) {
        return;
      }

      const isMac =
        typeof navigator !== "undefined" &&
        /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");

      const isWordDeletion =
        event.key === "Backspace" && (isMac ? event.metaKey || event.altKey : event.ctrlKey);

      // If chapter is already finished, move to next chapter on non-final chapters or ignore extra typing on final chapter.
      if (currentProgress(snapshotRef.current, tokens) === 1) {
        if (isTypingCharacter(event.key) && !event.ctrlKey && !event.metaKey) {
          if (safeChapterIndex < book.chapters.length - 1) {
            event.preventDefault();
            isAutoAdvancingRef.current = true;
            onChapterChange(safeChapterIndex + 1);
            return;
          }
          event.preventDefault();
          return;
        }
        if (event.key !== "Backspace") {
          return;
        }
      }

      const isPrintableAlt =
        event.altKey && isTypingCharacter(event.key) && !event.metaKey && (isMac ? !event.ctrlKey : true);

      if (
        (event.altKey && !isWordDeletion && !isPrintableAlt) ||
        (isMac && (event.metaKey || event.ctrlKey) && !isWordDeletion) ||
        (!isMac && event.ctrlKey && !isWordDeletion && !isPrintableAlt) ||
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
        (isTypingCharacter(event.key) && event.key !== " " && event.key !== "\t" && event.key !== "\n");

      if (!relevant) {
        return;
      }

      if (!event.repeat) playKeyboardSound(settings.keyboardSound, event.code || event.key);

      // Reclaim focus from toolbar buttons after mouse clicks so Space types normally.
      if (target !== typingInputRef.current && (event.key === "Backspace" || isTypingCharacter(event.key))) {
        typingInputRef.current?.focus({ preventScroll: true });
      }

      // The native editor resolves dead keys and IME candidates. Its input event
      // carries the committed text, which can differ from the printable keydown.
      if (target === typingInputRef.current && isTypingCharacter(event.key)) return;
      event.preventDefault();
      applyKey(event.key, isWordDeletion);
    };

    const input = typingInputRef.current;
    const commitText = (text: string) => {
      if (text === "—" || text === "…") {
        const snap = snapshotRef.current;
        const tok = tokens[snap.currentWordIndex];
        const word = snap.words[snap.currentWordIndex];
        const normalized = normalizeTypingText(text);
        if (tok && word && (tok.word + tok.separator).slice(word.typed.length).startsWith(normalized)) {
          applyKey(text);
          return;
        }
      }
      for (const character of normalizeTypingText(text)) {
        if (currentProgress(snapshotRef.current, tokens) === 1) break;
        if (isTypingCharacter(character)) applyKey(character === "\n" ? "Enter" : character);
      }
    };
    // WebKit may deliver the final input before or after compositionend.
    const startComposition = () => {
      ime.current.active = true;
      ime.current.committed = null;
    };
    const endComposition = (event: CompositionEvent) => {
      ime.current.active = false;
      ime.current.committed = event.data;
      commitText(event.data);
      if (input) input.value = "";
      window.setTimeout(() => {
        if (ime.current.committed === event.data) ime.current.committed = null;
      }, 0);
    };
    const inserted = (event: Event) => {
      const change = event as InputEvent;
      if (!input || ime.current.active || change.isComposing) return;
      const value = change.data ?? input.value;
      if (value !== ime.current.committed && ["insertText", "insertReplacementText", "insertFromComposition", "insertCompositionText"].includes(change.inputType)) {
        commitText(value);
      }
      ime.current.committed = null;
      input.value = "";
    };
    const clearCommit = () => { ime.current.committed = null; };
    input?.addEventListener("compositionstart", startComposition);
    input?.addEventListener("compositionend", endComposition);
    input?.addEventListener("input", inserted);
    input?.addEventListener("keydown", clearCommit);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      input?.removeEventListener("compositionstart", startComposition);
      input?.removeEventListener("compositionend", endComposition);
      input?.removeEventListener("input", inserted);
      input?.removeEventListener("keydown", clearCommit);
    };
  }, [
    aaMenuOpen,
    book.chapters.length,
    safeChapterIndex,
    chapterMenuOpen,
    disabled,
    flushSession,
    ignoredCharacterSet,
    interactionMode,
    keyboardLayout.id,
    menuOpen,
    onChapterChange,
    onCloseMenu,
    settings.tabToSkip,
    settings.keyboardSound,
    summary,
    tokens,
    transport,
    versusConfigOpen,
  ]);

  useEffect(() => {
    const handleNav = (event: KeyboardEvent) => {
      if (disabled || summary || versusConfigOpen || effectiveReaderMode !== "spread") return;
      const target = event.target as HTMLElement | null;
      if (event.isComposing || ime.current.active || aaMenuRef.current?.contains(target)) return;
      if (target?.tagName === "INPUT" || (target?.tagName === "TEXTAREA" && target !== typingInputRef.current) || target?.tagName === "SELECT") {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (event.key === "ArrowRight") {
        turnSpread(1);
      } else if (event.key === "ArrowLeft") {
        turnSpread(-1);
      }
    };

    window.addEventListener("keydown", handleNav);
    return () => window.removeEventListener("keydown", handleNav);
  }, [disabled, effectiveReaderMode, summary, turnSpread, versusConfigOpen]);

  useEffect(() => {
    if (!hasDirtyTypingProgressRef.current) {
      return;
    }
    const cursorIdx = currentCursorIndex(snapshot, tokens);
    const chapterBase = chapterLayoutOffsets.starts[safeChapterIndex] ?? 0;
    const wholeBookProgress = Math.min(1, Math.max(0, (chapterBase + cursorIdx) / chapterLayoutOffsets.total));
    pendingTypingSaveRef.current = {
      bookId: book.id,
      cursorIdx,
      chapterIndex: safeChapterIndex,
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
  }, [book.id, book.readProgress, safeChapterIndex, chapterLayoutOffsets, interactionMode, snapshot, tokens]);

  useEffect(() => {
    if (!hasDirtyReadProgressRef.current) {
      return;
    }

    const position = interactionMode === "read" ? readIndex : currentCursorIndex(snapshot, tokens);
    const chapterBase = chapterLayoutOffsets.starts[safeChapterIndex] ?? 0;
    const rawReadProgress = Math.min(1, Math.max(0, (chapterBase + position) / chapterLayoutOffsets.total));
    const wholeReadProgress = Math.max(book.readProgress, rawReadProgress);
    if (interactionMode !== "read" && wholeReadProgress <= book.readProgress) {
      hasDirtyReadProgressRef.current = false;
      pendingReadSaveRef.current = null;
      return;
    }

    pendingReadSaveRef.current = {
      bookId: book.id,
      readIndex: position,
      chapterIndex: safeChapterIndex,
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
  }, [
    book.id,
    book.readProgress,
    safeChapterIndex,
    chapterLayoutOffsets,
    interactionMode,
    readIndex,
    snapshot,
    tokens,
  ]);

  useEffect(() => {
    return () => {
      if (!isAutoAdvancingRef.current) {
        void flushSessionRef.current(false);
      }
    };
  }, [book.id, chapter?.id]);

  // Outside click handlers for HUD popovers
  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onCloseMenu();
      }
    };
    const timeout = setTimeout(() => document.addEventListener("click", handleClickOutside), 0);
    return () => {
      clearTimeout(timeout);
      document.removeEventListener("click", handleClickOutside);
    };
  }, [menuOpen, onCloseMenu]);

  useEffect(() => {
    if (!chapterMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (chapterMenuRef.current && !chapterMenuRef.current.contains(event.target as Node)) {
        setChapterMenuOpen(false);
      }
    };
    const timeout = setTimeout(() => document.addEventListener("click", handleClickOutside), 0);
    return () => {
      clearTimeout(timeout);
      document.removeEventListener("click", handleClickOutside);
    };
  }, [chapterMenuOpen]);

  useEffect(() => {
    if (!aaMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (aaMenuRef.current && !aaMenuRef.current.contains(event.target as Node)) {
        setAaMenuOpen(false);
      }
    };
    const timeout = setTimeout(() => document.addEventListener("click", handleClickOutside), 0);
    return () => {
      clearTimeout(timeout);
      document.removeEventListener("click", handleClickOutside);
    };
  }, [aaMenuOpen]);

  useEffect(() => {
    if (interactionMode !== "read") {
      const target = spreadForIndex(currentCursorIndex(snapshot, tokens));
      setTypingPageIndex((current) => (current === target ? current : target));
    }
  }, [interactionMode, snapshot, spreadForIndex, tokens]);

  const navigate = useCallback(
    async (action: () => void) => {
      const startAt = sessionStartRef.current;
      if (startAt) {
        const result = finalizeMetrics(eventsRef.current, startAt, Date.now(), pausedIntervalsRef.current);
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
    },
    [flushSession],
  );

  const jumpToWord = useCallback(
    (wordIndex: number) => {
      void flushSession(false);
      hasDirtyTypingProgressRef.current = true;
      const nextSnapshot = createSnapshotFromWordStart(tokens, wordIndex, ignoredCharacterSet);
      setSnapshot(nextSnapshot);
      snapshotRef.current = nextSnapshot;
      const progress = currentProgress(nextSnapshot, tokens);
      setMetrics({ ...EMPTY_METRICS, progress, chapterProgress: progress });
      const nextPage = spreadForIndex(currentCursorIndex(nextSnapshot, tokens));
      setTypingPageIndex((current) => (current === nextPage ? current : nextPage));
    },
    [flushSession, ignoredCharacterSet, spreadForIndex, tokens],
  );

  const handleWordSelect = useCallback(
    (wordIndex: number, event: React.MouseEvent<HTMLSpanElement>) => {
      // In Read mode, protect against accidental clicks mutating mode or cursor unless Alt/Option is held
      if (interactionMode === "read") {
        if (!event.altKey) {
          return;
        }
        flushPendingProgressSaves();
        onSettingsChange({ ...settings, interactionMode: "type" });
      }

      const previousWordIndex = snapshotRef.current.currentWordIndex;
      if (previousWordIndex === wordIndex && interactionMode !== "read") {
        return;
      }

      jumpToWord(wordIndex);

      if (Math.abs(wordIndex - previousWordIndex) > 1) {
        pushToast({
          id: "reader-word-jump",
          variant: "info",
          title: `Moved cursor to word ${wordIndex + 1}`,
          actionLabel: "Undo Jump",
          onAction: () => jumpToWord(previousWordIndex),
          durationMs: 6000,
        });
      }
    },
    [flushPendingProgressSaves, interactionMode, jumpToWord, onSettingsChange, pushToast, settings],
  );

  function handleChapterJump(nextIndex: number) {
    const targetIndex = book.chapters.length > 0 ? clamp(nextIndex, 0, book.chapters.length - 1) : 0;
    const jumpingReadChapter = interactionMode === "read" && targetIndex !== safeChapterIndex;
    flushPendingProgressSaves({ skipReadIpc: jumpingReadChapter });
    void flushSession(false);
    if (jumpingReadChapter) {
      const cachedTargetRead = chapterReadProgressMap[`${book.id}-${targetIndex}`];
      const targetReadIndex =
        cachedTargetRead !== undefined
          ? cachedTargetRead
          : targetIndex === book.readChapter
            ? book.readIndex
            : targetIndex === book.currentChapter
              ? book.currentIndex
              : 0;
      const chapterBase = chapterLayoutOffsets.starts[targetIndex] ?? 0;
      const targetProgress = Math.min(1, Math.max(0, (chapterBase + targetReadIndex) / chapterLayoutOffsets.total));
      void onReadProgressRef.current(book.id, targetReadIndex, targetIndex, targetProgress);
    }
    onChapterChange(targetIndex);
  }

  function handleSwitchInteractionMode(nextMode: InteractionMode) {
    if (nextMode === interactionMode) return;
    flushPendingProgressSaves();
    if (sessionStartRef.current !== null) {
      void flushSession(false);
    }
    onSettingsChange({ ...settings, interactionMode: nextMode });
  }

  const scrollReadRafRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (scrollReadRafRef.current !== null) {
        window.cancelAnimationFrame(scrollReadRafRef.current);
      }
    };
  }, []);

  const handleScrollRead = useCallback(() => {
    if (scrollReadRafRef.current !== null) return;
    scrollReadRafRef.current = window.requestAnimationFrame(() => {
      scrollReadRafRef.current = null;
      const scrollEl = scrollContainerRef.current;
      if (!scrollEl || isProgrammaticScrollRef.current || interactionMode !== "read" || tokens.length === 0) return;

      const atBottom = scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 4;
      let nextReadChar: number;
      if (atBottom) {
        nextReadChar = tokens[tokens.length - 1]?.end ?? 0;
      } else {
        const containerRect = scrollEl.getBoundingClientRect();
        let foundIdx: number | null = null;
        const doc = document as Document & {
          caretRangeFromPoint?: (x: number, y: number) => Range | null;
          caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node } | null;
        };
        const sampleX = containerRect.left + Math.min(80, containerRect.width / 3);
        const sampleY = containerRect.top + 16;
        const node =
          doc.caretPositionFromPoint?.(sampleX, sampleY)?.offsetNode ??
          doc.caretRangeFromPoint?.(sampleX, sampleY)?.startContainer ??
          null;
        const wordEl = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-word-index]");
        if (wordEl?.dataset.wordIndex !== undefined) {
          const parsed = Number(wordEl.dataset.wordIndex);
          if (Number.isInteger(parsed)) foundIdx = parsed;
        }
        if (foundIdx === null) {
          const ratio = Math.max(0, Math.min(1, scrollEl.scrollTop / Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight)));
          foundIdx = Math.floor(ratio * (tokens.length - 1));
        }
        nextReadChar = tokens[clamp(foundIdx, 0, tokens.length - 1)]?.start ?? 0;
      }

      if (nextReadChar !== readIndexRef.current) {
        hasDirtyReadProgressRef.current = true;
        updateReadIndex(nextReadChar);
      }
    });
  }, [interactionMode, tokens, updateReadIndex]);

  useEffect(() => {
    if (!disabled && !summary && !versusConfigOpen && !menuOpen && !aaMenuOpen && !chapterMenuOpen) {
      typingInputRef.current?.focus({ preventScroll: true });
    }
  }, [disabled, summary, versusConfigOpen, menuOpen, aaMenuOpen, chapterMenuOpen, interactionMode, safeChapterIndex]);

  if (!chapter) {
    return (
      <div className="flex h-full flex-1 items-center justify-center p-8">
        <div className="max-w-md rounded-[28px] border border-[var(--border)] bg-[var(--panel-popout)] p-8 text-center">
          <h2 className="text-xl font-semibold text-[var(--text)]">No Chapters Available</h2>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            “{book.title}” does not contain any readable chapters.
          </p>
          <Button className="mt-6" onClick={onBackToLibrary}>
            Back to Library
          </Button>
        </div>
      </div>
    );
  }

  // Context-aware HUD visibility: stay visible when idle, paused, popover open, or focusMode disabled
  const anyPopoverOpen = menuOpen || chapterMenuOpen || aaMenuOpen;
  const shouldAutoHideHud =
    (interactionMode === "read" ? settings.focusMode : Boolean(sessionStartAt) && !isPaused && settings.focusMode) &&
    !anyPopoverOpen;
  const headerVisible = !shouldAutoHideHud || mouseActive || isHoveringHud || controlFocused;

  const visibleLeft = pageRanges[pageIndex];
  const visibleRight = pagesPerSpread === 2 ? pageRanges[pageIndex + 1] : undefined;
  const panelMaxWidth = "max-w-[1600px]";

  const botWordIndex = interactionMode === "versus" ? wordIndexFromTextIndex(tokens, botCursorIndex) : 0;
  const versusWordDelta = snapshot.currentWordIndex - botWordIndex;

  return (
    <>
      <div
        onFocusCapture={event => setControlFocused(event.target.matches("button:focus-visible, input:focus-visible, select:focus-visible"))}
        onBlurCapture={() => setControlFocused(false)}
        onPointerDown={(event) => {
          if (typeof event.getModifierState === "function") {
            setCapsLockOn(event.getModifierState("CapsLock"));
          }
        }}
        onClick={(event) => {
          if (!(event.target as Element).closest("button, input, textarea, select, a, [contenteditable]")) {
            typingInputRef.current?.focus({ preventScroll: true });
          }
        }}
        className={cn(
          "relative flex h-full min-h-0 flex-1 flex-col overflow-hidden",
          isEPaper && "paper-reader",
          isEPaper || settings.theme === "frosted-glass"
            ? "bg-transparent"
            : cn(
              "rounded-[34px] border border-white/5 shadow-panel",
              settings.theme === "nebula-drift" ||
                settings.theme === "satin-heart" ||
                settings.theme === "everfrost-silence"
                ? "bg-[color-mix(in_srgb,var(--panel)_18%,transparent)]"
                : "bg-[color-mix(in_srgb,var(--panel)_40%,transparent)]",
            ),
        )}
      >
        {interactionMode !== "read" && (
          <textarea ref={typingInputRef} aria-label="Type the passage" className="sr-only" tabIndex={-1}
            autoCapitalize="off" autoCorrect="off" spellCheck={false}
            onPaste={event => event.preventDefault()}
            onBlur={() => { ime.current.active = false; ime.current.committed = null; }}
          />
        )}
        {!isEPaper && (
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.08),transparent_36%)]" />
        )}

        {/* Theme Ambient Particles (scaled by effectiveEffects) */}
        {effectiveEffects !== "off" && settings.theme === "nebula-drift" && (
          <div className="pointer-events-none absolute inset-0 z-0">
            <CelestialParticles
              count={effectiveEffects === "subtle" ? 28 : 70}
              size={2}
              opacity={effectiveEffects === "subtle" ? 0.45 : 0.65}
              speed={120}
              twinkle
            />
          </div>
        )}

        {effectiveEffects !== "off" && settings.theme === "rainy-window" && (
          <RainParticles
            density={effectiveEffects === "subtle" ? 0.08 : 0.2}
            splatDensity={effectiveEffects === "subtle" ? 0.08 : 0.2}
            speed={0.7}
            bgOpacity={0.6}
            midOpacity={0.5}
            fgOpacity={0.4}
            showLightning={false}
            className="z-0"
          />
        )}

        {effectiveEffects !== "off" && settings.theme === "satin-heart" && (
          <div className="pointer-events-none absolute inset-0 z-0">
            <SatinHeartParticles isSubtle opacity={effectiveEffects === "subtle" ? 0.5 : 0.9} />
          </div>
        )}

        {effectiveEffects !== "off" && settings.theme === "everfrost-silence" && (
          <div className="pointer-events-none absolute inset-0 z-0">
            <EverfrostParticles isSubtle opacity={effectiveEffects === "subtle" ? 0.32 : 0.55} />
          </div>
        )}

        {/* Top Floating Reader Chrome */}
        <AnimatePresence>
          {headerVisible && (
            <motion.div
              initial={{ y: -16, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -16, opacity: 0 }}
              transition={READER_CHROME_TRANSITION}
              onMouseEnter={() => setIsHoveringHud(true)}
              onMouseLeave={() => setIsHoveringHud(false)}
              className={cn(
                "reader-chrome pointer-events-auto absolute left-4 right-4 top-3 z-40 mx-auto flex items-center justify-between gap-3 rounded-full px-3.5 py-2 md:left-6 md:right-6 transform-gpu",
                panelMaxWidth,
                settings.theme === "frosted-glass"
                  ? "border border-[var(--border)] bg-[rgba(26,26,28,0.78)] shadow-[inset_0_1px_0_rgba(255,255,255,0.10),0_8px_28px_rgba(0,0,0,0.42)] backdrop-blur-2xl"
                  : "border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-popout)_94%,transparent)] shadow-[0_8px_32px_rgba(0,0,0,0.3)] backdrop-blur-3xl",
              )}
            >
              {/* Left: Back + Mode Switcher + Versus */}
              <div className="flex flex-1 items-center justify-start gap-2.5">
                <Button
                  variant="ghost"
                  className="h-9 gap-1.5 rounded-full px-3 text-xs font-semibold text-[var(--text)]"
                  onClick={() => void navigate(onBackToLibrary)}
                >
                  <ChevronLeftIcon size={15} />
                  <span>Library</span>
                </Button>

                <div className="inline-flex rounded-full border border-[var(--border)] bg-[var(--panel-soft)] p-0.5">
                  <ModePill
                    active={interactionMode === "read"}
                    onClick={() => handleSwitchInteractionMode("read")}
                  >
                    Read
                  </ModePill>
                  <ModePill
                    active={interactionMode === "type"}
                    onClick={() => handleSwitchInteractionMode("type")}
                  >
                    Type
                  </ModePill>
                  <ModePill
                    active={interactionMode === "versus"}
                    onClick={() => {
                      if (interactionMode === "versus") {
                        handleSwitchInteractionMode("type");
                      } else {
                        setVersusConfigOpen(true);
                      }
                    }}
                  >
                    Versus
                  </ModePill>
                </div>
              </div>

              {/* Center: Book & Chapter Picker */}
              <div className="relative min-w-0 flex-1 text-center">
                <p className="truncate text-xs font-semibold text-[var(--text)]">{book.title}</p>
                <button
                  type="button"
                  onClick={() => {
                    setAaMenuOpen(false);
                    onCloseMenu();
                    setChapterMenuOpen((cur) => !cur);
                  }}
                  aria-expanded={chapterMenuOpen}
                  className="mx-auto mt-0.5 inline-flex max-w-full items-center gap-1 truncate text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)] transition hover:text-[var(--text)]"
                >
                  <span className="truncate">{chapterTitle}</span>
                  <ChevronDownIcon size={12} className="shrink-0 opacity-75" />
                </button>

                {chapterMenuOpen && (
                  <div
                    ref={chapterMenuRef}
                    className="no-scrollbar absolute left-1/2 top-full z-50 mt-3 max-h-[360px] w-[300px] -translate-x-1/2 overflow-y-auto rounded-[24px] border border-[var(--border)] bg-[var(--panel-popout)] p-2 shadow-2xl backdrop-blur-3xl"
                  >
                    <div className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--text-muted)]">
                      Chapters ({book.chapters.length})
                    </div>
                    {book.chapters.map((ch, idx) => {
                      const chLen = Math.max(1, chapterLayoutOffsets.lengths[idx] ?? ch.text.length);
                      const cachedCursor = chapterProgressMap[`${book.id}-${idx}`];
                      let progress = 0;
                      if (idx === safeChapterIndex) {
                        const currentIdx = currentCursorIndex(snapshot, tokens);
                        progress = currentIdx / Math.max(1, normalizedText.length);
                      } else if (cachedCursor !== undefined) {
                        progress = cachedCursor / chLen;
                      } else if (idx < book.currentChapter) {
                        progress = 1;
                      } else if (idx === book.currentChapter) {
                        progress = book.currentIndex / chLen;
                      }

                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => {
                            handleChapterJump(idx);
                            setChapterMenuOpen(false);
                          }}
                          className={cn(
                            "flex w-full items-center rounded-2xl px-3.5 py-2.5 text-left text-xs transition",
                            idx === safeChapterIndex
                              ? "bg-[var(--accent-soft)] font-semibold text-[var(--text)]"
                              : "text-[var(--text-muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]",
                          )}
                        >
                          <span className="mr-2.5 tabular-nums opacity-50">{idx + 1}.</span>
                          <span className="truncate">{ch.title}</span>
                          {progress > 0 && (
                            <span className="ml-auto pl-3 text-[11px] tabular-nums text-[var(--accent)]">
                              {progressPercent(progress)}%
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Right: Quick Aa Popover + End Session + Command Palette + Menu */}
              <div className="flex flex-1 items-center justify-end gap-2">
                {sessionStartAt && (
                  <button
                    type="button"
                    onClick={() => void flushSession(true)}
                    className="h-9 rounded-full border border-[var(--border)] bg-[var(--panel-soft)] px-3.5 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)]"
                  >
                    End Session
                  </button>
                )}

                {/* Inline Aa Reader Appearance Popover */}
                <div className="relative" ref={aaMenuRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setChapterMenuOpen(false);
                      onCloseMenu();
                      setAaMenuOpen((cur) => !cur);
                    }}
                    aria-label="Reader typography & theme"
                    aria-expanded={aaMenuOpen}
                    title="Typography & Theme"
                    className={cn(
                      "inline-flex h-9 w-9 items-center justify-center rounded-full border transition",
                      aaMenuOpen
                        ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                        : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text)] hover:border-[var(--accent)]",
                    )}
                  >
                    <TypeAaIcon size={16} />
                  </button>

                  {aaMenuOpen && (
                    <ReaderAppearancePopover
                      settings={settings}
                      interactionMode={interactionMode}
                      unlocks={analytics?.profile.unlocks}
                      onChange={onSettingsChange}
                      onOpenAllSettings={() => {
                        setAaMenuOpen(false);
                        onOpenSettings();
                      }}
                    />
                  )}
                </div>

                {onOpenCommandPalette && (
                  <button
                    type="button"
                    onClick={onOpenCommandPalette}
                    aria-label="Open Command Palette"
                    title={`Command Palette (${MOD_KEY}K)`}
                    className="hidden h-9 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--panel-soft)] px-2.5 text-xs font-medium text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)] sm:inline-flex"
                  >
                    <CommandIcon size={13} />
                    <span>K</span>
                  </button>
                )}

                <div className="relative" ref={menuRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setChapterMenuOpen(false);
                      setAaMenuOpen(false);
                      onToggleMenu();
                    }}
                    aria-label="Open navigation menu"
                    aria-expanded={menuOpen}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text)] transition hover:border-[var(--accent)]"
                  >
                    <MenuIcon size={16} />
                  </button>
                  {menuOpen && (
                    <div className="absolute right-0 top-11 z-50 min-w-[220px] rounded-[22px] border border-[var(--border)] bg-[var(--panel-popout)] p-1.5 shadow-2xl backdrop-blur-3xl">
                      <MenuButton onClick={() => void navigate(() => onOpenTab("library"))}>Library</MenuButton>
                      <MenuButton onClick={() => void navigate(() => onOpenTab("type-test"))}>Practice</MenuButton>
                      <MenuButton onClick={() => void navigate(() => onOpenTab("analytics"))}>Analytics</MenuButton>
                      <MenuButton onClick={() => void navigate(() => onOpenTab("achievements"))}>Achievements</MenuButton>
                      <div className="my-1 h-px bg-[var(--border)]" />
                      <MenuButton
                        onClick={() => {
                          onCloseMenu();
                          onOpenSettings();
                        }}
                      >
                        All Settings…
                      </MenuButton>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Caps Lock & Pause Indicators */}
        <div className="pointer-events-none absolute inset-x-0 top-[68px] z-30 flex flex-col items-center gap-2">
          {interactionMode !== "read" && capsLockOn && (
            <div className="typing-caps-lock pointer-events-auto inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-semibold shadow-lg backdrop-blur-xl animate-fade-in">
              <CapsLockIcon size={14} />
              <span>Caps Lock is ON</span>
            </div>
          )}
          {isPaused && sessionStartAt && (
            <div className="pointer-events-auto inline-flex items-center gap-3 rounded-full border border-[var(--accent)]/40 bg-[var(--panel-popout)] px-4 py-1.5 text-xs font-medium text-[var(--text)] shadow-xl backdrop-blur-xl animate-fade-in">
              <span className="font-semibold text-[var(--accent)]">Paused</span>
              <span className="text-[var(--text-muted)]">Type any key to resume · Press Esc again to finish</span>
              <button
                type="button"
                onClick={() => void flushSession(true)}
                className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-fg)]"
              >
                Finish
              </button>
            </div>
          )}
        </div>

        {/* Spread Page Navigation Arrows */}
        <AnimatePresence>
          {effectiveReaderMode === "spread" && headerVisible && (
            <>
              <motion.button
                type="button"
                aria-label="Previous spread"
                initial={{ x: -16, y: "-50%", opacity: 0 }}
                animate={{ x: 0, y: "-50%", opacity: pageIndex === 0 ? 0.25 : 1 }}
                exit={{ x: -16, y: "-50%", opacity: 0 }}
                transition={READER_CHROME_TRANSITION}
                onMouseEnter={() => setIsHoveringHud(true)}
                onMouseLeave={() => setIsHoveringHud(false)}
                onClick={() => turnSpread(-1)}
                disabled={pageIndex === 0}
                className={cn(
                  "absolute left-3 top-1/2 z-40 h-11 w-11 md:left-4 group",
                  READER_CHROME_SURFACE_CLASS,
                  READER_CHROME_BUTTON_CLASS,
                )}
              >
                <ChevronLeftIcon size={20} className="transition group-hover:-translate-x-0.5" />
              </motion.button>

              <motion.button
                type="button"
                aria-label="Next spread"
                initial={{ x: 16, y: "-50%", opacity: 0 }}
                animate={{ x: 0, y: "-50%", opacity: pageIndex >= maxSpreadStart ? 0.25 : 1 }}
                exit={{ x: 16, y: "-50%", opacity: 0 }}
                transition={READER_CHROME_TRANSITION}
                onMouseEnter={() => setIsHoveringHud(true)}
                onMouseLeave={() => setIsHoveringHud(false)}
                onClick={() => turnSpread(1)}
                disabled={pageIndex >= maxSpreadStart}
                className={cn(
                  "absolute right-3 top-1/2 z-40 h-11 w-11 md:right-4 group",
                  READER_CHROME_SURFACE_CLASS,
                  READER_CHROME_BUTTON_CLASS,
                )}
              >
                <ChevronRightIcon size={20} className="transition group-hover:translate-x-0.5" />
              </motion.button>
            </>
          )}
        </AnimatePresence>

        {/* Spread or Scroll Reading & Typing Canvas */}
        <div ref={containerRef} className={cn("relative mx-auto flex w-full flex-1 flex-col overflow-hidden", panelMaxWidth)}>
          {loadingBook && <p className="px-6 pt-3 text-xs text-[var(--text-muted)]">Loading book…</p>}

          {effectiveReaderMode === "scroll" ? (
            <div className="flex h-full w-full justify-center px-6 pt-[76px] pb-[72px] md:px-20">
              <div
                className={cn(
                  "font-reader flex h-full w-full max-w-[820px] flex-col overflow-hidden rounded-[34px] px-7 py-6",
                  readerPageSurface(settings.theme),
                )}
                style={{ fontSize: `${settings.baseFontSize}px`, lineHeight: `${lineHeightPx}px` }}
              >
                <p className="reader-page-label mb-3 h-4 leading-4 shrink-0 font-sans text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)] opacity-80">
                  {chapterTitle} · Scroll
                </p>
                {interactionMode === "read" ? (
                  <div
                    ref={scrollContainerRef}
                    onScroll={handleScrollRead}
                    className="no-scrollbar min-h-0 flex-1 overflow-y-auto pr-1 [overflow-anchor:none]"
                  >
                    <TypingLayer
                      key={`scroll-read-${chapter.id}`}
                      tokens={tokens}
                      snapshot={snapshot}
                      chapterText={normalizedText}
                      fontFamily={fontFamily}
                      fontRevision={fontRevision}
                      wrapLongWords={useMeasuredPages}
                      noScroll={true}
                      faded={false}
                      interactionMode="read"
                      compareOptions={compareOptions}
                      onWordClick={handleWordSelect}
                    />
                  </div>
                ) : (
                  <div className="relative min-h-0 flex-1 overflow-hidden">
                    <TypingLayer
                      key={`scroll-type-${chapter.id}`}
                      tokens={tokens}
                      snapshot={snapshot}
                      chapterText={normalizedText}
                      fontFamily={fontFamily}
                      fontRevision={fontRevision}
                      wrapLongWords={useMeasuredPages}
                      noScroll={false}
                      faded={true}
                      interactionMode={interactionMode}
                      smoothCaret={Boolean(settings.smoothCaret && analytics?.profile.unlocks.smoothCaret)}
                      botCursorIndex={interactionMode === "versus" ? botCursorIndex : null}
                      compareOptions={compareOptions}
                      onWordClick={handleWordSelect}
                    />
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div
              className={cn(
                isEPaper && (pagesPerSpread === 2 ? "paper-spread paper-spread-open" : "paper-spread"),
                "grid h-full w-full gap-6 px-16 pt-[76px] pb-[72px] transition-all duration-300 md:px-20",
                pagesPerSpread === 2 ? "grid-cols-2" : "grid-cols-1",
              )}
            >
              <SpreadPage
                runningHead={pagesPerSpread === 2 ? book.title : chapterTitle}
                title={`Page ${pageIndex + 1} of ${Math.max(1, pageRanges.length)}`}
                style={settings}
                boxHeightPx={boxHeightPx}
                lineHeightPx={lineHeightPx}
                maxMeasurePx={maxMeasurePx}
                allowOverflow={useMeasuredPages}
                slotRef={spreadSlotRef}
              >
                {visibleLeft && (
                  <TypingLayer
                    key={`spread-left-${pageIndex}`}
                    tokens={tokens}
                    snapshot={snapshot}
                    chapterText={normalizedText}
                    fontFamily={fontFamily}
                    fontRevision={fontRevision}
                    wrapLongWords={useMeasuredPages}
                    visibleRange={visibleLeft}
                    noScroll={true}
                    faded={false}
                    interactionMode={interactionMode}
                    smoothCaret={Boolean(settings.smoothCaret && analytics?.profile.unlocks.smoothCaret)}
                    botCursorIndex={interactionMode === "versus" ? botCursorIndex : null}
                    compareOptions={compareOptions}
                    onWordClick={handleWordSelect}
                  />
                )}
              </SpreadPage>

              {pagesPerSpread === 2 && (
                <SpreadPage
                  runningHead={chapterTitle}
                  title={pageIndex + 2 <= pageRanges.length ? `Page ${pageIndex + 2} of ${pageRanges.length}` : ""}
                  style={settings}
                  boxHeightPx={boxHeightPx}
                  lineHeightPx={lineHeightPx}
                  maxMeasurePx={maxMeasurePx}
                  allowOverflow={useMeasuredPages}
                >
                  {visibleRight && (
                    <TypingLayer
                      key={`spread-right-${pageIndex}`}
                      tokens={tokens}
                      snapshot={snapshot}
                      chapterText={normalizedText}
                      fontFamily={fontFamily}
                      fontRevision={fontRevision}
                      wrapLongWords={useMeasuredPages}
                      visibleRange={visibleRight}
                      noScroll={true}
                      faded={false}
                      interactionMode={interactionMode}
                      smoothCaret={Boolean(settings.smoothCaret && analytics?.profile.unlocks.smoothCaret)}
                      botCursorIndex={interactionMode === "versus" ? botCursorIndex : null}
                      compareOptions={compareOptions}
                      onWordClick={handleWordSelect}
                    />
                  )}
                </SpreadPage>
              )}
            </div>
          )}
        </div>

        {/* Bottom HUD Tracker & Chapter Navigation */}
        <AnimatePresence>
          {(headerVisible || interactionMode !== "read") && (
            <motion.div
              initial={{ y: 16, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 16, opacity: 0 }}
              transition={READER_CHROME_TRANSITION}
              className="pointer-events-none absolute inset-x-0 bottom-4 z-40 px-16 md:px-20"
            >
              <div className={cn("mx-auto grid grid-cols-2 items-center gap-3 sm:grid-cols-[1fr_auto_1fr] sm:gap-6", panelMaxWidth)}>
                {interactionMode !== "read" ? (
                  <motion.div
                    initial={false}
                    animate={{ opacity: shouldAutoHideHud && !mouseActive && !isHoveringHud ? 0.72 : 1 }}
                    transition={READER_CHROME_TRANSITION}
                    onMouseEnter={() => setIsHoveringHud(true)}
                    onMouseLeave={() => setIsHoveringHud(false)}
                    className={cn(
                      "pointer-events-auto relative col-span-2 justify-self-center overflow-hidden rounded-full px-5 py-2 text-xs font-semibold tabular-nums text-[var(--text)] sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:px-6",
                      READER_CHROME_SURFACE_CLASS,
                    )}
                  >
                    <div className="flex items-center justify-center gap-2.5 truncate">
                      <span>{Math.round(metrics.wpm)} WPM</span>
                      <span className="opacity-40">·</span>
                      <span>{formatPercent(metrics.accuracy)} Acc</span>
                      {interactionMode === "versus" && (
                        <>
                          <span className="opacity-40">·</span>
                          <span
                            className={cn(
                              "font-bold",
                              versusWordDelta > 0
                                ? "text-[var(--success)]"
                                : versusWordDelta < 0
                                  ? "text-[var(--danger)]"
                                  : "text-[var(--text-muted)]",
                            )}
                          >
                            {versusWordDelta > 0
                              ? `+${versusWordDelta}w ahead`
                              : versusWordDelta < 0
                                ? `${Math.abs(versusWordDelta)}w behind`
                                : "Tied"}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden rounded-b-full bg-[var(--panel-soft)]">
                      <div
                        className="h-full bg-[var(--accent)] transition-[width] duration-300"
                        style={{ width: `${metrics.chapterProgress * 100}%` }}
                      />
                    </div>
                  </motion.div>
                ) : (
                  <div className="pointer-events-auto col-span-2 justify-self-center rounded-full px-4 py-1.5 text-xs font-medium text-[var(--text-muted)] sm:col-span-1 sm:col-start-2 sm:row-start-1">
                    {ALT_KEY_LABEL} + Click any word to start typing from there
                  </div>
                )}

                <motion.button
                  type="button"
                  initial={false}
                  animate={{ opacity: headerVisible ? (safeChapterIndex === 0 ? 0.45 : 1) : 0 }}
                  transition={READER_CHROME_TRANSITION}
                  onMouseEnter={() => setIsHoveringHud(true)}
                  onMouseLeave={() => setIsHoveringHud(false)}
                  className={cn(
                    "justify-self-start whitespace-nowrap px-4 py-2 text-xs sm:col-start-1 sm:row-start-1",
                    READER_CHROME_SURFACE_CLASS,
                    READER_CHROME_BUTTON_CLASS,
                    !headerVisible && "pointer-events-none",
                  )}
                  onClick={() => handleChapterJump(Math.max(safeChapterIndex - 1, 0))}
                  disabled={safeChapterIndex === 0}
                >
                  <ChevronLeftIcon size={14} className="mr-1" />
                  Previous Chapter
                </motion.button>

                <motion.button
                  type="button"
                  initial={false}
                  animate={{ opacity: headerVisible ? (safeChapterIndex >= book.chapters.length - 1 ? 0.45 : 1) : 0 }}
                  transition={READER_CHROME_TRANSITION}
                  onMouseEnter={() => setIsHoveringHud(true)}
                  onMouseLeave={() => setIsHoveringHud(false)}
                  className={cn(
                    "justify-self-end whitespace-nowrap px-4 py-2 text-xs sm:col-start-3 sm:row-start-1",
                    READER_CHROME_SURFACE_CLASS,
                    READER_CHROME_BUTTON_CLASS,
                    !headerVisible && "pointer-events-none",
                  )}
                  onClick={() => handleChapterJump(Math.min(safeChapterIndex + 1, book.chapters.length - 1))}
                  disabled={safeChapterIndex >= book.chapters.length - 1}
                >
                  Next Chapter
                  <ChevronRightIcon size={14} className="ml-1" />
                </motion.button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <SessionSummaryModal
        summary={summary}
        versusResult={versusResult}
        onClose={() => {
          setSummary(null);
          setVersusResult(null);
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
          flushPendingProgressSaves();
          void flushSession(false);
          const progress = currentProgress(snapshotRef.current, tokens);
          setMetrics({ ...EMPTY_METRICS, progress, chapterProgress: progress });
          const startIdx = tokens[snapshotRef.current.currentWordIndex]?.start ?? 0;
          setBotCursorIndex(startIdx);
          botCursorRef.current = startIdx;
          botPausedRef.current = false;
          onSettingsChange({ ...settings, versusBotCpm: nextCpm, interactionMode: "versus" });
          onInteractionModeChange("versus");
          setVersusConfigOpen(false);
        }}
        currentCpm={settings.versusBotCpm}
        averageWpm={analytics?.averageWpm ?? 60}
      />
    </>
  );
}

function ReaderAppearancePopover({
  settings,
  interactionMode,
  unlocks,
  onChange,
  onOpenAllSettings,
}: {
  settings: AppSettings;
  interactionMode: InteractionMode;
  unlocks?: AnalyticsSummary["profile"]["unlocks"];
  onChange: (next: AppSettings) => void;
  onOpenAllSettings: () => void;
}) {
  const isRead = interactionMode === "read";
  const themes = Object.entries(themeMap) as Array<[ThemeName, (typeof themeMap)[ThemeName]]>;

  return (
    <div className="absolute right-0 top-11 z-50 w-[310px] space-y-4 rounded-[24px] border border-[var(--border)] bg-[var(--panel-popout)] p-4 shadow-2xl backdrop-blur-3xl">
      {/* Layout Mode (Spread vs Scroll) */}
      <div className="space-y-1.5">
        <span className="text-xs font-semibold text-[var(--text-muted)]">Layout</span>
        <div className="grid grid-cols-2 gap-1.5">
          {([
            ["spread", "Spread"],
            ["scroll", "Scroll"],
          ] as Array<[ReaderMode, string]>).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => onChange({ ...settings, readerMode: val })}
              className={cn(
                "rounded-xl border py-1.5 text-xs font-medium transition",
                settings.readerMode === val
                  ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] hover:text-[var(--text)]",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Font Size */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-[var(--text-muted)]">Font Size</span>
          <span className="font-semibold tabular-nums text-[var(--text)]">{settings.baseFontSize}px</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onChange({ ...settings, baseFontSize: clamp(settings.baseFontSize - 1, 14, 24) })}
            className="flex h-8 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--panel-soft)] text-xs font-bold hover:border-[var(--accent)]"
          >
            A−
          </button>
          <input
            type="range"
            min={14}
            max={24}
            step={1}
            value={settings.baseFontSize}
            onChange={(e) => onChange({ ...settings, baseFontSize: clamp(Number(e.target.value), 14, 24) })}
            aria-label="Font size"
            className="h-1.5 flex-1 cursor-pointer accent-[var(--accent)]"
          />
          <button
            type="button"
            onClick={() => onChange({ ...settings, baseFontSize: clamp(settings.baseFontSize + 1, 14, 24) })}
            className="flex h-8 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--panel-soft)] text-xs font-bold hover:border-[var(--accent)]"
          >
            A+
          </button>
        </div>
      </div>

      {/* Line Spacing */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-[var(--text-muted)]">Line Spacing</span>
          <span className="font-semibold tabular-nums text-[var(--text)]">{settings.lineHeight.toFixed(2)}</span>
        </div>
        <input
          type="range"
          min={1.2}
          max={2}
          step={0.05}
          value={settings.lineHeight}
          onChange={(e) => onChange({ ...settings, lineHeight: clamp(Number(e.target.value), 1.2, 2) })}
          aria-label="Line spacing"
          className="h-1.5 w-full cursor-pointer accent-[var(--accent)]"
        />
      </div>

      {/* Typeface */}
      <div className="space-y-1.5">
        <span className="text-xs font-semibold text-[var(--text-muted)]">
          {isRead ? "Reading Font" : "Typing Font"}
        </span>
        {isRead ? (
          <div className="grid grid-cols-2 gap-1.5">
            {READ_FONTS.map((val) => (
              <button
                key={val}
                type="button"
                aria-label={readingFontLabels[val].full}
                aria-pressed={settings.readFont === val}
                onClick={() => onChange({ ...settings, readFont: val })}
                className={cn(
                  "rounded-xl border py-1.5 text-xs font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]",
                  settings.readFont === val
                    ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                    : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] hover:text-[var(--text)]",
                )}
              >
                {readingFontLabels[val].short}
              </button>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {APP_FONTS.map((val) => {
              const locked = val === "fira-code" && !unlocks?.premiumTypography;
              return (
                <button
                  key={val}
                  type="button"
                  disabled={locked}
                  aria-label={typingFontLabels[val].full}
                  aria-pressed={settings.font === val}
                  title={locked ? "Unlocks at Level 15" : typingFontLabels[val].full}
                  onClick={() => onChange({ ...settings, font: val })}
                  className={cn(
                    "rounded-xl border py-1.5 text-xs font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45",
                    settings.font === val
                      ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] hover:text-[var(--text)]",
                  )}
                >
                  {typingFontLabels[val].short}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Effects Intensity */}
      <div className="space-y-1.5">
        <span className="text-xs font-semibold text-[var(--text-muted)]">Effects Intensity</span>
        <div className="grid grid-cols-3 gap-1.5">
          {(["full", "subtle", "off"] as EffectsIntensity[]).map((level) => (
            <button
              key={level}
              type="button"
              onClick={() => onChange({ ...settings, effectsIntensity: level })}
              className={cn(
                "rounded-xl border py-1.5 text-xs font-medium capitalize transition",
                settings.effectsIntensity === level
                  ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] hover:text-[var(--text)]",
              )}
            >
              {level}
            </button>
          ))}
        </div>
      </div>

      {/* Quick Theme Swatches */}
      <div className="space-y-1.5">
        <span className="text-xs font-semibold text-[var(--text-muted)]">Theme</span>
        <div className="flex flex-wrap gap-2">
          {themes.map(([key, def]) => {
            const locked =
              (key === "dracula" && !unlocks?.draculaTheme) ||
              (key === "nord" && !unlocks?.nordTheme) ||
              (key === "rosewood" && !unlocks?.rosewoodTheme) ||
              (key === "mocha-blush" && !unlocks?.mochaBlushTheme);
            if (locked) return null;
            const active = settings.theme === key;
            return (
              <button
                key={key}
                type="button"
                title={def.name}
                aria-label={def.name}
                aria-pressed={active}
                onClick={() => onChange({ ...settings, theme: key })}
                className={cn(
                  "h-7 w-7 rounded-full border transition hover:scale-110",
                  active ? "ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--panel-popout)]" : "border-white/20",
                )}
                style={{ backgroundColor: def.background, borderColor: key === "e-paper" ? def.border : undefined }}
              >
                <span
                  className="mx-auto block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: def.accent }}
                />
              </button>
            );
          })}
        </div>
      </div>

      <div className="border-t border-[var(--border)] pt-2.5 text-right">
        <button
          type="button"
          onClick={onOpenAllSettings}
          className="text-xs font-semibold text-[var(--accent)] transition hover:underline"
        >
          More Typography & Typing Settings →
        </button>
      </div>
    </div>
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
      aria-pressed={active}
      className={cn(
        "rounded-full px-3.5 py-1.5 text-xs font-semibold transition",
        active
          ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm"
          : "text-[var(--text-muted)] hover:text-[var(--text)]",
      )}
    >
      {children}
    </button>
  );
}

function SpreadPage({
  title,
  runningHead,
  style,
  boxHeightPx,
  lineHeightPx,
  maxMeasurePx,
  allowOverflow,
  slotRef,
  children,
}: {
  title: string;
  runningHead: string;
  style: AppSettings;
  boxHeightPx: number;
  lineHeightPx: number;
  maxMeasurePx: number;
  allowOverflow: boolean;
  slotRef?: React.RefObject<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "font-reader flex h-full min-h-0 flex-col overflow-hidden rounded-[34px] px-7 pb-5 pt-6",
        readerPageSurface(style.theme),
      )}
      style={{ fontSize: `${style.baseFontSize}px`, lineHeight: `${lineHeightPx}px` }}
    >
      <div className="mx-auto flex h-full min-h-0 w-full flex-col" style={{ maxWidth: `${maxMeasurePx}px` }}>
        <p className="reader-page-label mb-3 h-4 leading-4 shrink-0 font-sans text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)] opacity-80">
          {style.theme === "e-paper" && title ? runningHead : title}
        </p>
        {style.theme === "e-paper" && title && <span className="paper-folio">{title}</span>}
        <div ref={slotRef} className="min-h-0 flex-1 overflow-hidden">
          <div
            className={cn(
              "shrink-0 whitespace-pre-wrap",
              allowOverflow ? "overflow-x-hidden overflow-y-auto" : "overflow-hidden",
            )}
            style={{
              height: `${boxHeightPx}px`,
            }}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

function MenuButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center rounded-2xl px-3.5 py-2.5 text-left text-xs font-medium text-[var(--text)] transition hover:bg-[var(--accent-soft)]"
    >
      {children}
    </button>
  );
}
