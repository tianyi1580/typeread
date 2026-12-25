import { playKeyboardSound } from "../lib/keyboard-sound";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { resolveKeyboardLayout } from "../lib/keyboard-layouts";
import { IS_MAC, MOD_KEY, clamp, cn, formatPercent } from "../lib/utils";
import { useBufferedKeystrokeTransport } from "../hooks/useBufferedKeystrokeTransport";
import { useFontRevision } from "../hooks/useFontRevision";
import { useAppStore } from "../store/app-store";
import { resolveMonoFontStack } from "../theme";
import {
  STARTER_DRILL_PRESETS,
  buildPracticeText,
  classifyPattern,
  computeWeakTargets,
  parseCustomTargetInput,
  resolvePracticeDifficulty,
  type PracticeDifficulty,
  type WeakDrillFocus,
  type WeakTarget,
} from "../utils/practice";
import {
  applyTypingInput,
  computeLiveMetricsFromAccumulator,
  createMetricsAccumulator,
  createTypingSnapshot,
  currentProgress,
  finalizeMetrics,
  isTypingCharacter,
  normalizeTypingText,
  parseIgnoredCharacterSet,
  recordMetricsEvent,
  syncSnapshotIgnoredCharacters,
  tokenizeText,
  wordIndexFromTextIndex,
} from "../utils/typing";
import type {
  AnalyticsSummary,
  AppSettings,
  LiveMetrics,
  ProcessKeystrokeBatchInput,
  ProcessKeystrokeBatchResult,
  SessionSource,
  SessionSummaryResponse,
  TypingSnapshot,
} from "../types";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { InfoTooltip, InfoIcon } from "./ui/InfoTooltip";
import { CapsLockIcon, ChevronDownIcon, CloseIcon, RotateCcwIcon } from "./ui/icons";
import { TypingLayer } from "./TypingLayer";
import { SessionSummaryModal } from "./SessionSummaryModal";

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

function targetsEqual(a: WeakTarget[], b: WeakTarget[]) {
  return (
    a.length === b.length &&
    a.every(
      (item, idx) =>
        item.pattern === b[idx].pattern &&
        item.source === b[idx].source &&
        item.kind === b[idx].kind &&
        item.detail === b[idx].detail,
    )
  );
}

interface PracticeViewProps {
  mode: SessionSource;
  settings: AppSettings;
  analytics: AnalyticsSummary | null;
  desktopReady: boolean;
  processBatch: (payload: ProcessKeystrokeBatchInput) => Promise<ProcessKeystrokeBatchResult>;
  onSettingsChange: (settings: AppSettings) => void;
  onError: (message: string) => void;
  disabled?: boolean;
  smartDrillNonce?: number;
}

export function PracticeView({
  mode,
  settings,
  analytics,
  desktopReady,
  processBatch,
  onSettingsChange,
  onError,
  disabled,
  smartDrillNonce,
}: PracticeViewProps) {
  const fontFamily = resolveMonoFontStack(settings.font);
  const fontRevision = useFontRevision(fontFamily);
  const customDrillKeys = useAppStore((state) => state.practiceDrillKeys);
  const setPracticeDrillKeys = useAppStore((state) => state.setPracticeDrillKeys);
  const weakKeysEnabled = useAppStore((state) => state.practiceWeakKeysEnabled);
  const setWeakKeysEnabled = useAppStore((state) => state.setPracticeWeakKeysEnabled);
  const pushToast = useAppStore((state) => state.pushToast);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1000000));
  const [includePunctuation, setIncludePunctuation] = useState(false);
  const [includeNumbers, setIncludeNumbers] = useState(false);
  const [weakFocus, setWeakFocus] = useState<WeakDrillFocus>("all");
  const [excludedAutoPatterns, setExcludedAutoPatterns] = useState<string[]>([]);
  const [customInput, setCustomInput] = useState("");
  const [weakMenuOpen, setWeakMenuOpen] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [isWindowBlurred, setIsWindowBlurred] = useState(false);
  const weakMenuRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const typingInputRef = useRef<HTMLTextAreaElement>(null);
  const ime = useRef({ active: false, committed: null as string | null });

  const difficulty: PracticeDifficulty = resolvePracticeDifficulty(settings.practiceWordBankType);
  const effectiveWeakKeysEnabled = weakKeysEnabled || settings.practiceWordBankType === "smart";
  const isCustomDrill = Boolean(customDrillKeys && customDrillKeys.length > 0);

  const ignoredCharacterSet = useMemo(
    () => parseIgnoredCharacterSet(settings.ignoredCharacters),
    [settings.ignoredCharacters],
  );

  const latestWeakTargets = useMemo(
    () =>
      computeWeakTargets(analytics, {
        focus: weakFocus,
        customPatterns: customDrillKeys,
        excludedPatterns: isCustomDrill ? [] : excludedAutoPatterns,
        ignoredCharacters: ignoredCharacterSet,
      }),
    [analytics, customDrillKeys, excludedAutoPatterns, ignoredCharacterSet, isCustomDrill, weakFocus],
  );
  // Decouple active/completed test prompts from post-session analytics updates so
  // finishing a Weak-Key Drill run does not wipe SessionSummaryModal or "Run Finished".
  const [weakTargets, setWeakTargets] = useState<WeakTarget[]>(() => latestWeakTargets);
  const weakEditPendingRef = useRef(false);

  const practiceBuild = useMemo(
    () =>
      buildPracticeText(seed, 420, difficulty, {
        weakKeysEnabled: effectiveWeakKeysEnabled,
        weakTargets,
        includePunctuation,
        includeNumbers,
      }),
    [seed, difficulty, effectiveWeakKeysEnabled, weakTargets, includePunctuation, includeNumbers],
  );
  const practiceText = practiceBuild.text;
  const tokens = useMemo(() => tokenizeText(practiceText), [practiceText]);

  const keyboardLayout = useMemo(() => resolveKeyboardLayout(settings), [settings]);
  const compareOptions = useMemo(() => ({ ignoredCharacters: ignoredCharacterSet }), [ignoredCharacterSet]);
  const difficultyLabel = difficulty.charAt(0).toUpperCase() + difficulty.slice(1);
  const label =
    mode === "type-test"
      ? `${effectiveWeakKeysEnabled ? "Weak-Key Drill" : "Timed Practice"} · ${settings.typeTestDuration}s · ${difficultyLabel}`
      : `Versus · ${Math.round(settings.versusBotCpm / 5)} WPM`;

  const [status, setStatus] = useState<"idle" | "active" | "completed">("idle");
  const [snapshot, setSnapshot] = useState<TypingSnapshot>(() => createTypingSnapshot(tokens, 0, ignoredCharacterSet));
  const [metrics, setMetrics] = useState<LiveMetrics>(EMPTY_METRICS);
  const [sessionStartAt, setSessionStartAt] = useState<number | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [completedTimeRemaining, setCompletedTimeRemaining] = useState<number | null>(null);
  const [summary, setSummary] = useState<SessionSummaryResponse | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [botCursorIndex, setBotCursorIndex] = useState(0);

  const [prevTokens, setPrevTokens] = useState(tokens);

  const snapshotRef = useRef(snapshot);
  const eventsRef = useRef<ProcessKeystrokeBatchInput["events"]>([]);
  const metricsAccRef = useRef(createMetricsAccumulator());
  const sessionStartRef = useRef<number | null>(sessionStartAt);
  const lastInputRef = useRef<number | null>(null);
  const botPausedRef = useRef(false);
  const botCursorRef = useRef(botCursorIndex);
  const statusRef = useRef(status);
  const runVersionRef = useRef(0);
  const restartArmedAtRef = useRef<number>(0);
  const mountedRef = useRef(true);
  const pauseStartedAtRef = useRef<number | null>(null);
  const pausedTotalMsRef = useRef(0);
  const uncommittedPauseMsRef = useRef(0);
  const pausedIntervalsRef = useRef<Array<{ start: number; end: number }>>([]);
  const prevSmartDrillNonceRef = useRef(smartDrillNonce);

  if (tokens !== prevTokens) {
    setPrevTokens(tokens);
    setSnapshot(createTypingSnapshot(tokens, 0, ignoredCharacterSet));
    setMetrics(EMPTY_METRICS);
    setSessionStartAt(null);
    setCompletedTimeRemaining(null);
    setBotCursorIndex(0);
    setSummary(null);
    setSummaryOpen(false);
    setStatus("idle");
  }

  useLayoutEffect(() => {
    snapshotRef.current = snapshot;
    sessionStartRef.current = sessionStartAt;
    botCursorRef.current = botCursorIndex;
    statusRef.current = status;
  }, [botCursorIndex, sessionStartAt, snapshot, status]);

  useEffect(() => {
    if (
      (status === "idle" || weakEditPendingRef.current) &&
      !summaryOpen &&
      !targetsEqual(weakTargets, latestWeakTargets)
    ) {
      weakEditPendingRef.current = false;
      setWeakTargets(latestWeakTargets);
    } else if (weakEditPendingRef.current) {
      weakEditPendingRef.current = false;
    }
  }, [latestWeakTargets, status, summaryOpen, weakTargets]);

  // If custom drill targets explicitly include digits or punctuation (e.g. from Analytics),
  // automatically enable the corresponding toggle so those targets are immediately drilled.
  useEffect(() => {
    if (!customDrillKeys || customDrillKeys.length === 0) {
      return;
    }
    const hasDigit = customDrillKeys.some((pat) => classifyPattern(pat.trim().toLowerCase()) === "number");
    const hasPunct = customDrillKeys.some((pat) => classifyPattern(pat.trim().toLowerCase()) === "punctuation");
    if (hasDigit) setIncludeNumbers(true);
    if (hasPunct) setIncludePunctuation(true);
  }, [customDrillKeys]);

  const transport = useBufferedKeystrokeTransport({
    desktopReady,
    context: {
      bookId: null,
      source: mode,
      sourceLabel: label,
      keyboardLayout,
    },
    processBatch,
    onError,
  });

  const restart = useCallback(() => {
    runVersionRef.current += 1;
    restartArmedAtRef.current = 0;
    setWeakTargets(latestWeakTargets);
    setSeed((prev) => prev + 1 + Math.floor(Math.random() * 1000));
  }, [latestWeakTargets]);

  useEffect(() => {
    if (!weakMenuOpen) return;
    if (status === "active") {
      setWeakMenuOpen(false);
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (weakMenuRef.current && !weakMenuRef.current.contains(event.target as Node)) {
        setWeakMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setWeakMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [status, weakMenuOpen]);

  const handleToggleWeakKeys = useCallback(() => {
    const nextEnabled = !effectiveWeakKeysEnabled;
    setWeakKeysEnabled(nextEnabled);
    if (!nextEnabled) {
      setWeakMenuOpen(false);
      if (settings.practiceWordBankType === "smart") {
        onSettingsChange({ ...settings, practiceWordBankType: "medium" });
      }
    }
  }, [effectiveWeakKeysEnabled, onSettingsChange, setWeakKeysEnabled, settings]);

  const handleSelectDifficulty = useCallback(
    (nextDifficulty: PracticeDifficulty) => {
      if (settings.practiceWordBankType === "smart") {
        setWeakKeysEnabled(true);
      }
      if (settings.practiceWordBankType !== nextDifficulty) {
        onSettingsChange({ ...settings, practiceWordBankType: nextDifficulty });
      }
    },
    [onSettingsChange, setWeakKeysEnabled, settings],
  );

  const handleRemoveTarget = useCallback(
    (pattern: string) => {
      weakEditPendingRef.current = true;
      if (isCustomDrill && customDrillKeys) {
        const next = customDrillKeys.filter((item) => item.trim().toLowerCase() !== pattern);
        setPracticeDrillKeys(next.length > 0 ? next : null);
      } else {
        setExcludedAutoPatterns((prev) => (prev.includes(pattern) ? prev : [...prev, pattern]));
      }
    },
    [customDrillKeys, isCustomDrill, setPracticeDrillKeys],
  );

  const handleAddCustomTargets = useCallback(() => {
    const parsed = parseCustomTargetInput(customInput);
    if (parsed.length === 0) {
      return;
    }
    weakEditPendingRef.current = true;
    const base = isCustomDrill && customDrillKeys ? customDrillKeys : weakTargets.map((t) => t.pattern);
    const merged = [...base];
    for (const pat of parsed) {
      if (!merged.includes(pat)) {
        merged.push(pat);
      }
    }
    if (parsed.some((pat) => classifyPattern(pat) === "number")) {
      setIncludeNumbers(true);
    }
    if (parsed.some((pat) => classifyPattern(pat) === "punctuation")) {
      setIncludePunctuation(true);
    }
    if (!effectiveWeakKeysEnabled) {
      setWeakKeysEnabled(true);
    }
    setPracticeDrillKeys(merged);
    setCustomInput("");
  }, [
    customDrillKeys,
    customInput,
    effectiveWeakKeysEnabled,
    isCustomDrill,
    setPracticeDrillKeys,
    setWeakKeysEnabled,
    weakTargets,
  ]);

  const handleResetWeakTargets = useCallback(() => {
    weakEditPendingRef.current = true;
    setPracticeDrillKeys(null);
    setExcludedAutoPatterns([]);
    setWeakFocus("all");
  }, [setPracticeDrillKeys]);

  useEffect(() => {
    if (smartDrillNonce !== undefined && smartDrillNonce !== prevSmartDrillNonceRef.current) {
      prevSmartDrillNonceRef.current = smartDrillNonce;
      restart();
    }
  }, [smartDrillNonce, restart]);

  useLayoutEffect(() => {
    runVersionRef.current += 1;
    eventsRef.current = [];
    metricsAccRef.current = createMetricsAccumulator();
    sessionStartRef.current = null;
    lastInputRef.current = null;
    statusRef.current = "idle";
    pauseStartedAtRef.current = null;
    pausedTotalMsRef.current = 0;
    uncommittedPauseMsRef.current = 0;
    pausedIntervalsRef.current = [];
    botCursorRef.current = 0;
    botPausedRef.current = false;
    transport.resetTransport();
  }, [tokens, transport]);

  useEffect(() => {
    setSnapshot((prev) => {
      const synced = syncSnapshotIgnoredCharacters(prev, tokens, ignoredCharacterSet);
      snapshotRef.current = synced;
      return synced;
    });
  }, [ignoredCharacterSet, tokens]);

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

  const isClockPaused = status === "active" && (Boolean(disabled) || isWindowBlurred || summaryOpen);

  useEffect(() => {
    if (status !== "active") {
      pauseStartedAtRef.current = null;
      return;
    }

    if (isClockPaused) {
      if (pauseStartedAtRef.current === null) {
        pauseStartedAtRef.current = Date.now();
      }
      return;
    }

    if (pauseStartedAtRef.current !== null) {
      const pauseEnd = Date.now();
      const pauseDelta = Math.max(0, pauseEnd - pauseStartedAtRef.current);
      pausedIntervalsRef.current.push({ start: pauseStartedAtRef.current, end: pauseEnd });
      pausedTotalMsRef.current += pauseDelta;
      uncommittedPauseMsRef.current += pauseDelta;
      pauseStartedAtRef.current = null;
      setClock(pauseEnd);
      lastInputRef.current = pauseEnd;
    }
  }, [isClockPaused, status]);

  const activeThresholdMs = mode === "type-test" ? Number.POSITIVE_INFINITY : 10000;

  useEffect(() => {
    if (status !== "active" || isClockPaused || !sessionStartAt) {
      return;
    }
    const tick = () => {
      const now = Date.now();
      setClock(now);
      setMetrics(
        computeLiveMetricsFromAccumulator(
          metricsAccRef.current,
          sessionStartAt,
          now,
          snapshotRef.current,
          tokens,
          activeThresholdMs,
          uncommittedPauseMsRef.current,
        ),
      );
      if (mode === "type-test") {
        const activeElapsedMs = Math.max(0, now - sessionStartAt - pausedTotalMsRef.current);
        if (activeElapsedMs >= settings.typeTestDuration * 1000) {
          void flushSessionRef.current({ reason: "expired" });
          return;
        }
      }
      if (lastInputRef.current && now - lastInputRef.current >= 30_000) {
        void flushSessionRef.current({ reason: "manual" });
      }
    };

    const interval = window.setInterval(tick, 250);
    let expiryTimer: number | null = null;
    if (mode === "type-test") {
      const remainingMs = Math.max(
        0,
        settings.typeTestDuration * 1000 - (Date.now() - sessionStartAt - pausedTotalMsRef.current),
      );
      expiryTimer = window.setTimeout(tick, remainingMs);
    }
    return () => {
      window.clearInterval(interval);
      if (expiryTimer !== null) window.clearTimeout(expiryTimer);
    };
  }, [activeThresholdMs, isClockPaused, mode, sessionStartAt, settings.typeTestDuration, status, tokens]);

  const flushSession = useCallback(
    async (options?: { reason?: "expired" | "manual" | "completed"; silent?: boolean }) => {
      const startAt = sessionStartRef.current;
      if (!startAt || statusRef.current === "completed") {
        return;
      }

      const now = Date.now();
      if (pauseStartedAtRef.current !== null) {
        const pauseDelta = Math.max(0, now - pauseStartedAtRef.current);
        pausedIntervalsRef.current.push({ start: pauseStartedAtRef.current, end: now });
        pausedTotalMsRef.current += pauseDelta;
        uncommittedPauseMsRef.current += pauseDelta;
        pauseStartedAtRef.current = null;
      }

      const activeElapsedMs = Math.max(0, now - startAt - pausedTotalMsRef.current);
      const remainingAtFinish =
        options?.reason === "expired"
          ? 0
          : clamp(settings.typeTestDuration - Math.floor(activeElapsedMs / 1000), 0, settings.typeTestDuration);

      const sessionEvents = eventsRef.current;
      const sessionPausedIntervals = pausedIntervalsRef.current;
      const result = finalizeMetrics(
        sessionEvents,
        startAt,
        now,
        sessionPausedIntervals,
        mode === "type-test" ? Number.POSITIVE_INFINITY : 10000,
      );

      statusRef.current = "completed";
      sessionStartRef.current = null;
      lastInputRef.current = null;
      eventsRef.current = [];
      metricsAccRef.current = createMetricsAccumulator();
      pausedTotalMsRef.current = 0;
      uncommittedPauseMsRef.current = 0;
      pausedIntervalsRef.current = [];

      if (options?.silent || !mountedRef.current) {
        if (result.wordsTyped < 5) {
          transport.resetTransport();
          return;
        }
        try {
          await transport.flushPending({
            bookId: null,
            source: mode,
            sourceLabel: label,
            startTime: new Date(startAt).toISOString(),
            endTime: new Date(result.effectiveEndTimeMs).toISOString(),
            wordsTyped: result.wordsTyped,
            charsTyped: result.charsTyped,
            errors: result.errors,
            wpm: result.wpm,
            accuracy: result.accuracy,
            durationSeconds: result.durationSeconds,
          });
        } catch (err) {
          console.error("Session flush failed:", err);
        }
        return;
      }

      setStatus("completed");
      setCompletedTimeRemaining(remainingAtFinish);
      setMetrics({
        wpm: result.wpm,
        accuracy: result.accuracy,
        elapsedSeconds: result.durationSeconds,
        typedWords: result.wordsTyped,
        typedChars: result.charsTyped,
        errors: result.errors,
        progress: currentProgress(snapshotRef.current, tokens),
        chapterProgress: currentProgress(snapshotRef.current, tokens),
      });
      setSessionStartAt(null);

      if (result.wordsTyped < 5) {
        transport.resetTransport();
        pushToast({
          id: "practice-min-words",
          variant: "info",
          title: "Type at least 5 words to save a session",
          durationMs: 3500,
        });
        setStatus("idle");
        statusRef.current = "idle";
        restart();
        return;
      }

      try {
        const flushRunVersion = runVersionRef.current;
        const saved = await transport.flushPending({
          bookId: null,
          source: mode,
          sourceLabel: label,
          startTime: new Date(startAt).toISOString(),
          endTime: new Date(result.effectiveEndTimeMs).toISOString(),
          wordsTyped: result.wordsTyped,
          charsTyped: result.charsTyped,
          errors: result.errors,
          wpm: result.wpm,
          accuracy: result.accuracy,
          durationSeconds: result.durationSeconds,
        });

        if (saved && mountedRef.current && flushRunVersion === runVersionRef.current) {
          setSummary(saved);
          setSummaryOpen(true);
        }
      } catch (err) {
        console.error("Session flush failed:", err);
      }
    },
    [label, mode, pushToast, restart, settings.typeTestDuration, tokens.length, transport],
  );

  const flushSessionRef = useRef(flushSession);
  useEffect(() => {
    flushSessionRef.current = flushSession;
  }, [flushSession]);

  useEffect(() => {
    mountedRef.current = true;
    const handleBeforeUnload = () => {
      if (statusRef.current === "active" && sessionStartRef.current !== null) {
        void flushSessionRef.current({ silent: true });
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      mountedRef.current = false;
      window.removeEventListener("beforeunload", handleBeforeUnload);
      if (statusRef.current === "active" && sessionStartRef.current !== null) {
        void flushSessionRef.current({ silent: true });
      }
    };
  }, []);

  useEffect(() => {
    if (mode !== "versus" || status !== "active" || isClockPaused || !sessionStartAt) {
      return;
    }

    let lastTick = Date.now();
    const tick = () => {
      const now = Date.now();
      const elapsedMs = now - lastTick;
      lastTick = now;
      const currentSnapshot = snapshotRef.current;
      const userWordIndex = currentSnapshot.currentWordIndex;
      const nextBotWordIndex = wordIndexFromTextIndex(tokens, botCursorRef.current);

      if (!botPausedRef.current && nextBotWordIndex > userWordIndex + 30) {
        botPausedRef.current = true;
      } else if (botPausedRef.current && nextBotWordIndex <= userWordIndex + 10) {
        botPausedRef.current = false;
      }

      if (!botPausedRef.current) {
        const cps = settings.versusBotCpm / 60;
        const prevFloor = Math.floor(botCursorRef.current);
        const nextCursor = Math.min(botCursorRef.current + cps * (elapsedMs / 1000), practiceText.length);
        botCursorRef.current = nextCursor;
        if (Math.floor(nextCursor) !== prevFloor || nextCursor >= practiceText.length) {
          setBotCursorIndex(Math.floor(nextCursor));
        }
      }
    };

    const interval = window.setInterval(tick, 100);
    return () => window.clearInterval(interval);
  }, [isClockPaused, mode, practiceText.length, status, sessionStartAt, settings.versusBotCpm, tokens]);

  useEffect(() => {
    if (status !== "active") {
      return;
    }
    const lastWord = snapshot.words[tokens.length - 1];
    if (lastWord?.completed || (mode === "versus" && botCursorIndex >= practiceText.length)) {
      void flushSession({ reason: "completed" });
    }
  }, [botCursorIndex, flushSession, mode, practiceText.length, snapshot.words, status, tokens.length]);

  useEffect(() => {
    if (disabled || summaryOpen || weakMenuOpen || status === "completed") {
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    if (
      active &&
      active !== typingInputRef.current &&
      (toolbarRef.current?.contains(active) ||
        weakMenuRef.current?.contains(active) ||
        Boolean(active.closest('[role="dialog"], [role="tooltip"]')))
    ) {
      return;
    }
    if (document.querySelector('[role="tooltip"], [role="dialog"]')) {
      return;
    }
    typingInputRef.current?.focus({ preventScroll: true });
  }, [disabled, status, summaryOpen, weakMenuOpen]);

  useEffect(() => {
    if (disabled || summaryOpen || weakMenuOpen) {
      return;
    }

    const applyKey = (key: string, isWordDeletion = false) => {
      if (statusRef.current === "completed") {
        return;
      }
      if (
        statusRef.current === "idle" &&
        (isWordDeletion || key === "Backspace" || key === "Enter" || key === " ")
      ) {
        return;
      }
      if (key !== "Tab") {
        restartArmedAtRef.current = 0;
      }

      const now = Date.now();
      let activeStart = sessionStartRef.current;

      if (statusRef.current === "idle" || !activeStart) {
        activeStart = now;
        setStatus("active");
        statusRef.current = "active";
        setSessionStartAt(now);
        sessionStartRef.current = now;
        setClock(now);
        setCompletedTimeRemaining(null);
        pausedIntervalsRef.current = [];
        pausedTotalMsRef.current = 0;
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

      const result = applyTypingInput(nextSnapshot, tokens, { key, ctrlKey: isWordDeletion }, now, 0, {
        tabToSkip: settings.tabToSkip,
        ignoredCharacterSet,
        layoutId: keyboardLayout.id,
      });

      setSnapshot(result.snapshot);
      snapshotRef.current = result.snapshot;
      const nextEvent = result.event;
      if (nextEvent) {
        eventsRef.current.push(nextEvent);
        recordMetricsEvent(
          metricsAccRef.current,
          nextEvent,
          activeStart,
          activeThresholdMs,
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
          activeThresholdMs,
          uncommittedPauseMsRef.current,
        ),
      );
      lastInputRef.current = now;
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (typeof event.getModifierState === "function") {
        setCapsLockOn(event.getModifierState("CapsLock"));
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

      const mod = event.metaKey || event.ctrlKey;

      // Cmd/Ctrl + R -> Instant Restart
      if (mod && event.key.toLowerCase() === "r") {
        event.preventDefault();
        restart();
        return;
      }

      if (target?.closest?.('button, a, [role="button"]') && ["Enter", " ", "Tab"].includes(event.key)) {
        return;
      }

      // Tab + Enter quick-restart sequence (Monkeytype standard)
      if (event.key === "Tab" && !event.shiftKey && !mod && !event.altKey) {
        const now = Date.now();
        restartArmedAtRef.current = now;
        if (statusRef.current !== "active" || !settings.tabToSkip) {
          event.preventDefault();
          return;
        }
      }

      if (event.key === "Enter" && Date.now() - restartArmedAtRef.current < 1500) {
        event.preventDefault();
        restart();
        return;
      }

      if (statusRef.current === "completed") {
        return;
      }

      const isWordDeletion =
        event.key === "Backspace" && (IS_MAC ? event.metaKey || event.altKey : event.ctrlKey);

      if (event.key === "Escape") {
        event.preventDefault();
        if (statusRef.current === "active") {
          void flushSession({ reason: "manual" });
        } else {
          restart();
        }
        return;
      }

      const isPrintableAlt =
        event.altKey && isTypingCharacter(event.key) && !event.metaKey && (IS_MAC ? !event.ctrlKey : true);

      if (
        (event.altKey && !isWordDeletion && !isPrintableAlt) ||
        (IS_MAC && event.metaKey && !isWordDeletion) ||
        (!IS_MAC && event.ctrlKey && !isWordDeletion && !isPrintableAlt) ||
        (!IS_MAC && event.metaKey)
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

      const idleIgnored =
        statusRef.current === "idle" &&
        (isWordDeletion || event.key === "Backspace" || event.key === "Enter" || event.key === " ");

      if (!idleIgnored && !event.repeat) {
        playKeyboardSound(settings.keyboardSound, event.code || event.key);
      }

      // If focus drifted onto a toolbar button after a mouse click, reclaim focus
      // so the next Spacebar types into the session instead of clicking that button.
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
        if (statusRef.current === "completed" || snapshotRef.current.words[tokens.length - 1]?.completed) {
          break;
        }
        if (isTypingCharacter(character)) {
          applyKey(character === "\n" ? "Enter" : character);
        }
      }
    };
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
      if (
        value !== ime.current.committed &&
        ["insertText", "insertReplacementText", "insertFromComposition", "insertCompositionText"].includes(change.inputType)
      ) {
        commitText(value);
      }
      ime.current.committed = null;
      input.value = "";
    };
    const clearCommit = () => {
      ime.current.committed = null;
    };

    input?.addEventListener("compositionstart", startComposition);
    input?.addEventListener("compositionend", endComposition);
    input?.addEventListener("input", inserted);
    input?.addEventListener("keydown", clearCommit);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      ime.current.active = false;
      ime.current.committed = null;
      input?.removeEventListener("compositionstart", startComposition);
      input?.removeEventListener("compositionend", endComposition);
      input?.removeEventListener("input", inserted);
      input?.removeEventListener("keydown", clearCommit);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [disabled, flushSession, ignoredCharacterSet, keyboardLayout.id, restart, settings.keyboardSound, settings.tabToSkip, summaryOpen, tokens, transport, weakMenuOpen]);

  const activePauseMs =
    pauseStartedAtRef.current !== null ? Math.max(0, clock - pauseStartedAtRef.current) : 0;
  const activeElapsedMs = sessionStartAt
    ? Math.max(0, clock - sessionStartAt - pausedTotalMsRef.current - activePauseMs)
    : 0;
  const timeRemaining =
    mode === "type-test"
      ? status === "completed" && completedTimeRemaining !== null
        ? completedTimeRemaining
        : sessionStartAt
          ? clamp(settings.typeTestDuration - Math.floor(activeElapsedMs / 1000), 0, settings.typeTestDuration)
          : settings.typeTestDuration
      : 0;

  return (
    <>
      <div className="space-y-5">
        <Card className="p-5 sm:p-6">
          {/* Unified Minimal Practice Toolbar */}
            <div ref={toolbarRef} className="relative !z-30 flex flex-wrap items-center justify-center gap-2">
              <div className="inline-flex flex-wrap items-center justify-center gap-1 rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-2 py-1.5">
                {/* Modifiers */}
                <div className="flex items-center gap-0.5">
                  <ToolbarToggle
                    active={includePunctuation}
                    onClick={() => setIncludePunctuation((v) => !v)}
                    disabled={status === "active"}
                  >
                    punctuation
                  </ToolbarToggle>
                  <ToolbarToggle
                    active={includeNumbers}
                    onClick={() => setIncludeNumbers((v) => !v)}
                    disabled={status === "active"}
                  >
                    numbers
                  </ToolbarToggle>

                  {/* Split Weak Keys toggle + settings dropdown */}
                  <div ref={weakMenuRef} className="relative">
                    <div
                      className={cn(
                        "inline-flex items-center rounded-xl transition",
                        effectiveWeakKeysEnabled
                          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "text-[var(--text-muted)] hover:bg-[var(--panel)]/60 hover:text-[var(--text)]",
                        status === "active" && "opacity-50",
                      )}
                    >
                      <button
                        type="button"
                        onClick={handleToggleWeakKeys}
                        disabled={status === "active"}
                        className="inline-flex items-center gap-1.5 rounded-l-xl py-1.5 pl-2.5 pr-1.5 text-xs font-semibold capitalize transition disabled:cursor-not-allowed"
                      >
                        <span>weak keys</span>
                        {effectiveWeakKeysEnabled && weakTargets.length > 0 && (
                          <span className="rounded-md bg-[var(--accent)]/15 px-1.5 py-[2px] font-mono text-[10px] font-bold leading-none tabular-nums">
                            {weakTargets.length}
                          </span>
                        )}
                      </button>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "h-3.5 w-px",
                          effectiveWeakKeysEnabled ? "bg-[var(--accent)]/25" : "bg-[var(--border)]",
                        )}
                      />
                      <button
                        type="button"
                        disabled={status === "active"}
                        onClick={() => setWeakMenuOpen((prev) => !prev)}
                        aria-label="Configure weak keys"
                        aria-expanded={weakMenuOpen}
                        aria-haspopup="dialog"
                        title="Configure weak keys"
                        className="inline-flex items-center justify-center rounded-r-xl px-1.5 py-1.5 transition hover:bg-[var(--accent)]/15 disabled:cursor-not-allowed"
                      >
                        <ChevronDownIcon
                          size={13}
                          className={cn("transition-transform duration-150", weakMenuOpen && "rotate-180")}
                        />
                      </button>
                    </div>

                    {weakMenuOpen && (
                      <div
                        role="dialog"
                        aria-label="Weak keys settings"
                        className="absolute left-0 top-full z-[60] mt-2.5 w-[344px] max-w-[calc(100vw-2rem)] rounded-2xl border border-[color-mix(in_srgb,var(--accent)_34%,var(--border))] bg-[color-mix(in_srgb,var(--panel-popout)_94%,var(--accent)_6%)] p-4 text-xs shadow-[0_24px_60px_-12px_rgba(0,0,0,0.68),0_8px_24px_-6px_rgba(0,0,0,0.38),0_0_0_1px_rgba(255,255,255,0.06)_inset] backdrop-blur-2xl animate-in"
                      >
                        {/* Popover Header */}
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-1.5">
                              <p className="text-xs font-semibold text-[var(--text)]">Weak Keys</p>
                              {isCustomDrill && (
                                <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                                  Custom
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                              {!effectiveWeakKeysEnabled
                                ? "Off · enable to prioritize weak targets"
                                : weakTargets.length > 0
                                  ? `${difficultyLabel} · ${Math.round((practiceBuild.targetedWordCount / Math.max(1, tokens.length)) * 100)}% targeted`
                                  : "Pick a preset or add keys below"}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={handleToggleWeakKeys}
                            className={cn(
                              "rounded-full border px-2.5 py-1 text-[11px] font-semibold transition",
                              effectiveWeakKeysEnabled
                                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                                : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] hover:text-[var(--text)]",
                            )}
                          >
                            {effectiveWeakKeysEnabled ? "On" : "Off"}
                          </button>
                        </div>

                        {/* Focus Filter */}
                        <div className="mt-3.5 space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-[var(--text-muted)]">Source</span>
                            {(isCustomDrill || excludedAutoPatterns.length > 0) && (
                              <button
                                type="button"
                                onClick={handleResetWeakTargets}
                                className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
                              >
                                Reset to auto
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--border)] bg-[var(--panel-soft)] p-1">
                            {(
                              [
                                ["all", "All Weak"],
                                ["errors", "Errors"],
                                ["slowest", "Slowest"],
                              ] as Array<[WeakDrillFocus, string]>
                            ).map(([focusKey, focusLabel]) => {
                              const selected = !isCustomDrill && weakFocus === focusKey;
                              return (
                                <button
                                  key={focusKey}
                                  type="button"
                                  onClick={() => {
                                    weakEditPendingRef.current = true;
                                    if (isCustomDrill) {
                                      setPracticeDrillKeys(null);
                                    }
                                    setWeakFocus(focusKey);
                                    if (!effectiveWeakKeysEnabled) {
                                      setWeakKeysEnabled(true);
                                    }
                                  }}
                                  className={cn(
                                    "rounded-lg py-1 text-[11px] font-semibold transition",
                                    selected
                                      ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm"
                                      : "text-[var(--text-muted)] hover:text-[var(--text)]",
                                  )}
                                >
                                  {focusLabel}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Active Targets */}
                        <div className="mt-3.5 space-y-2">
                          <span className="block text-[11px] font-semibold text-[var(--text-muted)]">Targets</span>
                          {weakTargets.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {weakTargets.map((target) => {
                                const isPausedByToggle =
                                  (target.kind === "number" && !includeNumbers) ||
                                  (target.kind === "punctuation" && !includePunctuation);
                                return (
                                  <span
                                    key={target.pattern}
                                    title={
                                      isPausedByToggle
                                        ? `Enable ${target.kind === "number" ? "numbers" : "punctuation"} to drill "${target.pattern}"`
                                        : target.detail
                                          ? `${target.pattern} (${target.detail})`
                                          : target.pattern
                                    }
                                    className={cn(
                                      "inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 transition",
                                      isPausedByToggle
                                        ? "border-dashed border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] opacity-75"
                                        : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text)]",
                                    )}
                                  >
                                    <span
                                      className={cn(
                                        "font-mono text-[11px] font-bold",
                                        !isPausedByToggle && "text-[var(--accent)]",
                                      )}
                                    >
                                      {target.pattern}
                                    </span>
                                    {target.detail && target.detail !== "custom" && (
                                      <span className="text-[10px] text-[var(--text-muted)]">{target.detail}</span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveTarget(target.pattern)}
                                      aria-label={`Remove ${target.pattern}`}
                                      className="rounded p-0.5 text-[var(--text-muted)] transition hover:bg-[var(--panel)] hover:text-[var(--text)]"
                                    >
                                      <CloseIcon size={10} />
                                    </button>
                                  </span>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="text-[11px] text-[var(--text-muted)]">
                              No weak keys recorded yet. Add keys below or choose a starter set.
                            </p>
                          )}

                          {/* Custom Target Input */}
                          <form
                            onSubmit={(event) => {
                              event.preventDefault();
                              handleAddCustomTargets();
                            }}
                            className="flex items-center gap-1.5 pt-0.5"
                          >
                            <input
                              type="text"
                              value={customInput}
                              onChange={(event) => setCustomInput(event.target.value)}
                              placeholder="Add keys or bigrams (e.g. qu, z, ;)"
                              aria-label="Add custom weak key or bigram"
                              className="h-8 flex-1 rounded-xl border border-[var(--border)] bg-[var(--panel-soft)] px-2.5 font-mono text-[11px] text-[var(--text)] placeholder:font-sans placeholder:text-[var(--text-muted)] outline-none transition focus:border-[var(--accent)]"
                            />
                            <button
                              type="submit"
                              disabled={!customInput.trim()}
                              className="h-8 rounded-xl border border-[var(--border)] bg-[var(--panel-soft)] px-3 text-[11px] font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              Add
                            </button>
                          </form>
                        </div>

                        {/* Contextual Toggle Prompts / Warnings */}
                        {(practiceBuild.inactivePunctuationPatterns.length > 0 ||
                          practiceBuild.inactiveNumberPatterns.length > 0 ||
                          practiceBuild.unmatchedLetterPatterns.length > 0) && (
                            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[var(--border)] pt-3 text-[11px]">
                              {practiceBuild.inactivePunctuationPatterns.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setIncludePunctuation(true)}
                                  className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-2.5 py-1 font-medium text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                                >
                                  Enable punctuation ({practiceBuild.inactivePunctuationPatterns.join(" ")})
                                </button>
                              )}
                              {practiceBuild.inactiveNumberPatterns.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setIncludeNumbers(true)}
                                  className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-2.5 py-1 font-medium text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                                >
                                  Enable numbers ({practiceBuild.inactiveNumberPatterns.join(" ")})
                                </button>
                              )}
                              {practiceBuild.unmatchedLetterPatterns.length > 0 && (
                                <p className="text-[var(--text-muted)]">
                                  No words match:{" "}
                                  <span className="font-mono font-semibold text-[var(--text)]">
                                    {practiceBuild.unmatchedLetterPatterns.join(", ")}
                                  </span>
                                </p>
                              )}
                            </div>
                          )}

                        {/* Starter Presets */}
                        <div className="mt-3.5 border-t border-[var(--border)] pt-3">
                          <span className="block text-[11px] font-semibold text-[var(--text-muted)]">Presets</span>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {STARTER_DRILL_PRESETS.map((preset) => (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => {
                                  weakEditPendingRef.current = true;
                                  setPracticeDrillKeys(preset.patterns);
                                  if (!effectiveWeakKeysEnabled) {
                                    setWeakKeysEnabled(true);
                                  }
                                }}
                                className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-[var(--border)] sm:inline-block" />

                {/* Duration */}
                <div className="flex items-center gap-0.5">
                  {[15, 30, 60, 120].map((seconds) => (
                    <ToolbarToggle
                      key={seconds}
                      active={settings.typeTestDuration === seconds}
                      onClick={() => onSettingsChange({ ...settings, typeTestDuration: seconds as 15 | 30 | 60 | 120 })}
                      disabled={status === "active"}
                      compact
                    >
                      {seconds}s
                    </ToolbarToggle>
                  ))}
                </div>

                <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-[var(--border)] sm:inline-block" />

                {/* Vocabulary Difficulty */}
                <div className="flex items-center gap-0.5">
                  {(
                    [
                      ["easy", "easy"],
                      ["medium", "medium"],
                      ["hard", "hard"],
                    ] as Array<[PracticeDifficulty, string]>
                  ).map(([bank, name]) => (
                    <ToolbarToggle
                      key={bank}
                      active={difficulty === bank}
                      onClick={() => handleSelectDifficulty(bank)}
                      disabled={status === "active"}
                      compact
                    >
                      {name}
                    </ToolbarToggle>
                  ))}
                </div>

                <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-[var(--border)] sm:inline-block" />

                {/* Actions */}
                <div className="flex items-center gap-0.5">
                  <InfoTooltip
                    content="Combine punctuation, numbers, and weak keys with any duration and Easy, Medium, or Hard vocabulary. Click the arrow on Weak Keys to customize targets."
                    trigger="click"
                  >
                    <InfoIcon className="h-7 w-7 p-1.5" />
                  </InfoTooltip>

                  <button
                    type="button"
                    onClick={restart}
                    title={`Restart practice (${MOD_KEY}R or Tab + Enter)`}
                    aria-label="Restart practice"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-xl text-[var(--text-muted)] transition hover:bg-[var(--panel)]/60 hover:text-[var(--accent)]"
                  >
                    <RotateCcwIcon size={14} />
                  </button>
                </div>
              </div>
            </div>

            {/* Caps Lock Warning */}
            {capsLockOn && (
              <div className="mt-4 flex items-center justify-center">
                <div className="typing-caps-lock inline-flex items-center gap-2 rounded-full border px-4 py-1 text-xs font-semibold">
                  <CapsLockIcon size={14} />
                  <span>Caps Lock is ON</span>
                </div>
              </div>
            )}

            {/* Typing Canvas */}
            <div
              onPointerDown={(event) => {
                if (typeof event.getModifierState === "function") {
                  setCapsLockOn(event.getModifierState("CapsLock"));
                }
              }}
              onClick={(event) => {
                const target = event.target as Element;
                if (
                  !disabled &&
                  !summaryOpen &&
                  !weakMenuOpen &&
                  status !== "completed" &&
                  !target.closest('button, input, textarea, select, a, [contenteditable], [role="button"], [role="dialog"], [role="tooltip"]') &&
                  !document.querySelector('[role="tooltip"], [role="dialog"]')
                ) {
                  typingInputRef.current?.focus({ preventScroll: true });
                }
              }}
              className={cn(
                "practice-typing-surface relative mt-5 h-[400px] rounded-[30px]",
                settings.theme === "frosted-glass"
                  ? "frosted-reading-surface"
                  : settings.theme === "nebula-drift" ||
                    settings.theme === "rainy-window" ||
                    settings.theme === "satin-heart" ||
                    settings.theme === "everfrost-silence"
                    ? "liquid-glass-soft"
                    : "border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_74%,transparent)]",
              )}
            >
              <textarea
                ref={typingInputRef}
                aria-label="Typing input"
                className="sr-only"
                tabIndex={-1}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                onPaste={(event) => event.preventDefault()}
                onBlur={() => {
                  ime.current.active = false;
                  ime.current.committed = null;
                }}
              />
              <div className="no-scrollbar absolute inset-0 overflow-hidden px-6 py-8 md:px-10 md:py-10">
                <TypingLayer
                  tokens={tokens}
                  snapshot={snapshot}
                  chapterText={practiceText}
                  fontFamily={fontFamily}
                  fontRevision={fontRevision}
                  className={cn(
                    "mx-auto max-w-[68ch] text-lg leading-9 md:text-[1.35rem] md:leading-[2.5rem] transition-opacity duration-300",
                    status === "completed" && "pointer-events-none opacity-35",
                  )}
                  interactionMode="type"
                  smoothCaret={Boolean(settings.smoothCaret && analytics?.profile.unlocks.smoothCaret)}
                  botCursorIndex={mode === "versus" ? botCursorIndex : null}
                  compareOptions={compareOptions}
                />
              </div>

              {status === "completed" && !summaryOpen && (
                <div className="absolute inset-0 z-40 flex items-center justify-center rounded-[30px] bg-[color-mix(in_srgb,var(--bg)_62%,transparent)] backdrop-blur-md">
                  <div className="max-w-sm px-6 text-center animate-in">
                    <p className="text-xl font-bold">Practice Complete</p>
                    <div className="mt-4 grid grid-cols-2 gap-3">
                      <div className="rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] p-3.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">WPM</p>
                        <p className="mt-1 text-2xl font-bold tabular-nums">{metrics.wpm.toFixed(1)}</p>
                      </div>
                      <div className="rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] p-3.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          Accuracy
                        </p>
                        <p className="mt-1 text-2xl font-bold tabular-nums">{formatPercent(metrics.accuracy)}</p>
                      </div>
                    </div>
                    <div className="mt-5 flex items-center justify-center gap-2.5">
                      {summary && (
                        <Button variant="secondary" onClick={() => setSummaryOpen(true)}>
                          View Report
                        </Button>
                      )}
                      <Button onClick={restart} className="gap-2">
                        <RotateCcwIcon size={14} />
                        New Practice
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Live Metrics Row */}
            <div className="mt-5 grid grid-cols-2 gap-3.5 md:grid-cols-4">
              <Metric label="WPM" value={metrics.wpm.toFixed(1)} />
              <Metric label="Accuracy" value={formatPercent(metrics.accuracy)} />
              <Metric
                label={mode === "type-test" ? "Time Remaining" : "Status"}
                value={
                  mode === "type-test"
                    ? `${timeRemaining}s`
                    : status === "completed"
                      ? "Finished"
                      : status === "idle"
                        ? "Ready"
                        : "Active"
                }
              />
              <Metric label="Words Typed" value={metrics.typedWords.toLocaleString()} />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-xs text-[var(--text-muted)]">
              <span>
                <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px]">Tab</kbd> +{" "}
                <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px]">Enter</kbd> or{" "}
                <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px]">{MOD_KEY}R</kbd> to restart
              </span>
              <span className="opacity-40">·</span>
              <span>
                <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px]">Esc</kbd> to finish early
              </span>
            </div>
        </Card>
      </div>

      <SessionSummaryModal
        summary={summaryOpen ? summary : null}
        onClose={() => setSummaryOpen(false)}
        onRestart={restart}
      />
    </>
  );
}

function ToolbarToggle({
  active,
  children,
  onClick,
  disabled = false,
  compact = false,
}: {
  active: boolean;
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={cn(
        "practice-toggle inline-flex items-center gap-1 rounded-xl py-1.5 text-xs font-semibold capitalize transition",
        compact ? "px-2" : "px-2.5",
        active
          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
          : "text-[var(--text-muted)] hover:bg-[var(--panel)]/60 hover:text-[var(--text)]",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      {children}
    </button>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-3.5">
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]">{label}</p>
      <p className="mt-2 text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}
