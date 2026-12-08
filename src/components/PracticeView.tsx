import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { resolveKeyboardLayout } from "../lib/keyboard-layouts";
import { clamp, cn, formatPercent } from "../lib/utils";
import * as wordBanks from "../lib/word-bank";
import { useBufferedKeystrokeTransport } from "../hooks/useBufferedKeystrokeTransport";
import { useAppStore } from "../store/app-store";
import {
  applyTypingInput,
  computeLiveMetricsFromAccumulator,
  createMetricsAccumulator,
  createTypingSnapshot,
  finalizeMetrics,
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
  PracticeWordBankType,
  ProcessKeystrokeBatchInput,
  ProcessKeystrokeBatchResult,
  SessionSource,
  SessionSummaryResponse,
  TypingSnapshot,
} from "../types";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { InfoTooltip, InfoIcon } from "./ui/InfoTooltip";
import { CapsLockIcon, RotateCcwIcon, SparklesIcon } from "./ui/icons";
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

function arraysEqual(a: string[], b: string[]) {
  return a.length === b.length && a.every((val, idx) => val === b[idx]);
}

function computeWeakPatterns(analytics: AnalyticsSummary | null, customDrillKeys: string[] | null) {
  if (customDrillKeys && customDrillKeys.length > 0) {
    return customDrillKeys;
  }
  const patterns: string[] = [];
  for (const item of analytics?.aggregateTransitions.errorProne ?? []) {
    const clean = item.combo.trim().toLowerCase();
    if (clean.length >= 2 && !clean.includes(" ") && !patterns.includes(clean)) {
      patterns.push(clean);
    }
    if (patterns.length >= 4) break;
  }
  for (const pair of analytics?.aggregateConfusions ?? []) {
    const k = pair.expected.trim().toLowerCase();
    if (k && k.length === 1 && !patterns.includes(k)) {
      patterns.push(k);
    }
    if (patterns.length >= 7) break;
  }
  for (const acc of analytics?.keyAccuracies ?? []) {
    if (acc.total >= 5 && acc.correct / acc.total < 0.95) {
      const k = acc.key.trim().toLowerCase();
      if (k && k.length === 1 && !patterns.includes(k)) {
        patterns.push(k);
      }
    }
    if (patterns.length >= 8) break;
  }
  return patterns;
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
  const customDrillKeys = useAppStore((state) => state.practiceDrillKeys);
  const setPracticeDrillKeys = useAppStore((state) => state.setPracticeDrillKeys);
  const pushToast = useAppStore((state) => state.pushToast);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1000000));
  const [includePunctuation, setIncludePunctuation] = useState(false);
  const [includeNumbers, setIncludeNumbers] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [isWindowBlurred, setIsWindowBlurred] = useState(false);

  const latestWeakPatterns = useMemo(
    () => computeWeakPatterns(analytics, customDrillKeys),
    [analytics, customDrillKeys],
  );
  // Decouple active/completed test prompts from post-session analytics updates so
  // finishing a Smart Drill run does not wipe SessionSummaryModal or "Run Finished".
  const [weakPatterns, setWeakPatterns] = useState<string[]>(() => latestWeakPatterns);

  const practiceBuild = useMemo(
    () =>
      buildPracticeText(seed, 420, settings.practiceWordBankType, {
        weakPatterns,
        includePunctuation,
        includeNumbers,
      }),
    [seed, settings.practiceWordBankType, weakPatterns, includePunctuation, includeNumbers],
  );
  const practiceText = practiceBuild.text;
  const tokens = useMemo(() => tokenizeText(practiceText), [practiceText]);

  const ignoredCharacterSet = useMemo(
    () => parseIgnoredCharacterSet(settings.ignoredCharacters),
    [settings.ignoredCharacters],
  );
  const keyboardLayout = useMemo(() => resolveKeyboardLayout(settings), [settings]);
  const compareOptions = useMemo(() => ({ ignoredCharacters: ignoredCharacterSet }), [ignoredCharacterSet]);
  const label =
    mode === "type-test"
      ? `Type Test · ${settings.typeTestDuration}s${settings.practiceWordBankType === "smart" ? " (Smart Drill)" : ""}`
      : `Versus · ${Math.round(settings.versusBotCpm / 5)} WPM`;

  const [status, setStatus] = useState<"idle" | "active" | "completed">("idle");
  const [snapshot, setSnapshot] = useState<TypingSnapshot>(() => createTypingSnapshot(tokens, 0, ignoredCharacterSet));
  const [metrics, setMetrics] = useState<LiveMetrics>(EMPTY_METRICS);
  const [sessionStartAt, setSessionStartAt] = useState<number | null>(null);
  const [lastInputAt, setLastInputAt] = useState<number | null>(null);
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
  const lastInputRef = useRef<number | null>(lastInputAt);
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
    setLastInputAt(null);
    setCompletedTimeRemaining(null);
    setBotCursorIndex(0);
    setSummary(null);
    setSummaryOpen(false);
    setStatus("idle");
  }

  useLayoutEffect(() => {
    snapshotRef.current = snapshot;
    sessionStartRef.current = sessionStartAt;
    lastInputRef.current = lastInputAt;
    botCursorRef.current = botCursorIndex;
    statusRef.current = status;
  }, [botCursorIndex, lastInputAt, sessionStartAt, snapshot, status]);

  useEffect(() => {
    if (status === "idle" && !summaryOpen && !arraysEqual(weakPatterns, latestWeakPatterns)) {
      setWeakPatterns(latestWeakPatterns);
    }
  }, [latestWeakPatterns, status, summaryOpen, weakPatterns]);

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
    setWeakPatterns(latestWeakPatterns);
    setSeed((prev) => prev + 1 + Math.floor(Math.random() * 1000));
  }, [latestWeakPatterns]);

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
      setLastInputAt(pauseEnd);
      lastInputRef.current = pauseEnd;
    }
  }, [isClockPaused, status]);

  useEffect(() => {
    if (status !== "active" || isClockPaused) {
      return;
    }
    const interval = window.setInterval(() => setClock(Date.now()), 100);
    return () => window.clearInterval(interval);
  }, [isClockPaused, status]);

  useEffect(() => {
    if (status !== "active" || !sessionStartAt || isClockPaused) {
      return;
    }
    setMetrics(
      computeLiveMetricsFromAccumulator(
        metricsAccRef.current,
        sessionStartAt,
        clock,
        snapshotRef.current,
        tokens,
        10000,
        uncommittedPauseMsRef.current,
      ),
    );
  }, [clock, isClockPaused, sessionStartAt, status, tokens]);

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
      const result = finalizeMetrics(sessionEvents, startAt, now, sessionPausedIntervals);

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
        progress: snapshotRef.current.currentWordIndex / Math.max(1, tokens.length),
        chapterProgress: snapshotRef.current.currentWordIndex / Math.max(1, tokens.length),
      });
      setSessionStartAt(null);
      setLastInputAt(null);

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
    const effectiveLastInput = lastInputRef.current ?? lastInputAt;
    if (status !== "active" || isClockPaused || !sessionStartAt || !effectiveLastInput) {
      return;
    }
    if (Date.now() - effectiveLastInput >= 30_000) {
      void flushSession({ reason: "manual" });
    }
  }, [clock, flushSession, isClockPaused, lastInputAt, sessionStartAt, status]);

  useEffect(() => {
    if (mode !== "type-test" || status !== "active" || isClockPaused || !sessionStartAt) {
      return;
    }
    const activeElapsedMs = Math.max(0, clock - sessionStartAt - pausedTotalMsRef.current);
    if (activeElapsedMs >= settings.typeTestDuration * 1000) {
      void flushSession({ reason: "expired" });
    }
  }, [clock, flushSession, isClockPaused, mode, sessionStartAt, settings.typeTestDuration, status]);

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
        const nextCursor = Math.min(botCursorRef.current + cps * (elapsedMs / 1000), practiceText.length);
        botCursorRef.current = nextCursor;
        setBotCursorIndex(nextCursor);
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
    if (disabled || summaryOpen) {
      return;
    }

    const handleKeyUp = (event: KeyboardEvent) => {
      if (typeof event.getModifierState === "function") {
        setCapsLockOn(event.getModifierState("CapsLock"));
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") {
        return;
      }
      if (typeof event.getModifierState === "function") {
        setCapsLockOn(event.getModifierState("CapsLock"));
      }

      const target = event.target as HTMLElement;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }

      const isMac = navigator.userAgent.toLowerCase().includes("mac");
      const mod = event.metaKey || event.ctrlKey;

      // Cmd/Ctrl + R -> Instant Restart
      if (mod && event.key.toLowerCase() === "r") {
        event.preventDefault();
        restart();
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
        event.key === "Backspace" && (isMac ? event.metaKey || event.altKey : event.ctrlKey);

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
        event.altKey && event.key.length === 1 && !event.metaKey && (isMac ? !event.ctrlKey : true);

      if (
        (event.altKey && !isWordDeletion && !isPrintableAlt) ||
        (isMac && event.metaKey && !isWordDeletion) ||
        (!isMac && event.ctrlKey && !isWordDeletion && !isPrintableAlt) ||
        (!isMac && event.metaKey)
      ) {
        return;
      }

      if (
        statusRef.current === "idle" &&
        (isWordDeletion || event.key === "Backspace" || event.key === "Enter" || event.key === " ")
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

      if (event.key !== "Tab") {
        restartArmedAtRef.current = 0;
      }

      event.preventDefault();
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

      const result = applyTypingInput(nextSnapshot, tokens, { key: event.key, ctrlKey: isWordDeletion }, now, 0, {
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
      setLastInputAt(now);
      lastInputRef.current = now;
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [disabled, flushSession, ignoredCharacterSet, keyboardLayout.id, restart, settings.tabToSkip, summaryOpen, tokens, transport]);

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
          {/* Unified Segmented Practice Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--panel-soft)] p-1">
                {[15, 30, 60, 120].map((seconds) => (
                  <ModeChip
                    key={seconds}
                    active={settings.typeTestDuration === seconds}
                    onClick={() => onSettingsChange({ ...settings, typeTestDuration: seconds as 15 | 30 | 60 | 120 })}
                    disabled={status === "active"}
                  >
                    {seconds}s
                  </ModeChip>
                ))}
              </div>

              <div className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--panel-soft)] p-1">
                <ModeChip
                  active={includePunctuation}
                  onClick={() => setIncludePunctuation((v) => !v)}
                  disabled={status === "active"}
                >
                  @ Punctuation
                </ModeChip>
                <ModeChip
                  active={includeNumbers}
                  onClick={() => setIncludeNumbers((v) => !v)}
                  disabled={status === "active"}
                >
                  # Numbers
                </ModeChip>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--panel-soft)] p-1">
                {(
                  [
                    ["easy", "Easy"],
                    ["medium", "Medium"],
                    ["hard", "Hard"],
                    ["smart", "Smart Drill"],
                  ] as Array<[PracticeWordBankType, string]>
                ).map(([bank, name]) => (
                  <ModeChip
                    key={bank}
                    active={settings.practiceWordBankType === bank}
                    onClick={() => onSettingsChange({ ...settings, practiceWordBankType: bank })}
                    disabled={status === "active"}
                  >
                    {bank === "smart" && <SparklesIcon size={12} className="mr-1 inline" />}
                    {name}
                  </ModeChip>
                ))}
              </div>

              <InfoTooltip
                content="Easy: top 200 common words. Medium: top 2,000 words. Hard: 10,000 complex words. Smart Drill: targets your personal missed keys and error-prone transitions from Analytics."
                trigger="click"
              >
                <InfoIcon className="h-6 w-6 p-1" />
              </InfoTooltip>

              <button
                type="button"
                onClick={restart}
                title="Restart test (⌘R or Tab + Enter)"
                aria-label="Restart test"
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--panel-soft)] px-3.5 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <RotateCcwIcon size={14} />
                <span>Restart</span>
              </button>
            </div>
          </div>

          {/* Smart Drill Target Strip */}
          {settings.practiceWordBankType === "smart" && (
            <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)] px-4 py-2 text-xs">
              <SparklesIcon size={14} className="text-[var(--accent)]" />
              <span className="font-semibold text-[var(--text)]">Smart Drill:</span>
              {weakPatterns.length > 0 ? (
                <>
                  <span className="text-[var(--text-muted)]">
                    {practiceBuild.matchedCount === 0
                      ? "No dictionary words matched — using balanced vocabulary for:"
                      : practiceBuild.mixedFallback
                        ? "Targeting weak keys & transitions (mixed with balanced words):"
                        : "Targeting weak keys & transitions"}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {weakPatterns.map((pat) => (
                      <span
                        key={pat}
                        className="rounded-md border border-[var(--border)] bg-[var(--panel-popout)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--accent)]"
                      >
                        {pat}
                      </span>
                    ))}
                  </div>
                  {customDrillKeys && customDrillKeys.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPracticeDrillKeys(null)}
                      className="ml-auto font-semibold text-[var(--accent)] hover:underline"
                    >
                      Reset to auto
                    </button>
                  )}
                </>
              ) : (
                <span className="text-[var(--text-muted)]">
                  Complete a session first to personalize drills to your weakest keys (using balanced vocabulary for now).
                </span>
              )}
            </div>
          )}

          {/* Caps Lock Warning */}
          {capsLockOn && (
            <div className="mt-4 flex items-center justify-center">
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/40 bg-amber-500/20 px-4 py-1 text-xs font-semibold text-amber-200">
                <CapsLockIcon size={14} />
                <span>Caps Lock is ON</span>
              </div>
            </div>
          )}

          {/* Typing Canvas */}
          <div
            className={cn(
              "relative mt-5 h-[400px] rounded-[30px]",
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
            <div className="no-scrollbar absolute inset-0 overflow-hidden px-6 py-8 md:px-10 md:py-10">
              <TypingLayer
                tokens={tokens}
                snapshot={snapshot}
                chapterText={practiceText}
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
                  <p className="text-xl font-bold">Run Finished</p>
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
                      New Test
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
              <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px]">⌘R</kbd> to restart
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

function ModeChip({
  active,
  children,
  onClick,
  disabled = false,
}: {
  active: boolean;
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "rounded-full px-3.5 py-1.5 text-xs font-semibold transition",
        active
          ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm"
          : "text-[var(--text-muted)] hover:text-[var(--text)]",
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

const PUNCTUATION_ENDINGS = [".", ",", ";", "!", "?"];

function buildPracticeText(
  seed: number,
  words: number,
  bankType: PracticeWordBankType = "easy",
  options: { weakPatterns?: string[]; includePunctuation?: boolean; includeNumbers?: boolean } = {},
) {
  let state = seed || 1;
  const nextRand = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };

  let pool: string[];
  let matchedCount = 0;
  let mixedFallback = false;

  if (bankType === "smart" && options.weakPatterns && options.weakPatterns.length > 0) {
    const combined = [...wordBanks.medium, ...wordBanks.hard];
    const matched = combined.filter((w) => options.weakPatterns!.some((pat) => w.includes(pat)));
    matchedCount = matched.length;
    if (matched.length >= 25) {
      pool = matched;
    } else if (matched.length > 0) {
      pool = [...matched, ...matched, ...wordBanks.medium.slice(0, 120)];
      mixedFallback = true;
    } else {
      pool = wordBanks.medium;
      mixedFallback = true;
    }
  } else if (bankType === "hard") {
    pool = wordBanks.hard;
  } else if (bankType === "medium" || bankType === "smart") {
    pool = wordBanks.medium;
  } else {
    pool = wordBanks.easy;
  }

  const generated: string[] = [];
  let capitalizeNext = options.includePunctuation ?? false;

  for (let index = 0; index < words; index += 1) {
    if (options.includeNumbers && nextRand() < 0.09) {
      generated.push(String(Math.floor(nextRand() * 990) + 10));
      capitalizeNext = false;
      continue;
    }

    let word = pool[Math.floor(nextRand() * pool.length)] ?? pool[0] ?? "the";
    if (capitalizeNext && word.length > 0) {
      word = word.charAt(0).toUpperCase() + word.slice(1);
      capitalizeNext = false;
    }

    if (options.includePunctuation && nextRand() < 0.16) {
      const mark = PUNCTUATION_ENDINGS[Math.floor(nextRand() * PUNCTUATION_ENDINGS.length)];
      word += mark;
      if (mark === "." || mark === "!" || mark === "?") {
        capitalizeNext = true;
      }
    }

    generated.push(word);
  }

  return {
    text: generated.join(" "),
    matchedCount,
    mixedFallback,
  };
}
