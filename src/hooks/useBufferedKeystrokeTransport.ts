import { useCallback, useEffect, useMemo, useRef } from "react";
import { buildProfileProgress, rewardMessagesForLevelRange } from "../lib/progression";
import { clamp } from "../lib/utils";
import { useAppStore } from "../store/app-store";
import type {
  ConfusionPair,
  DeepAnalytics,
  KeyAccuracy,
  KeystrokeEvent,
  ProcessKeystrokeBatchInput,
  ProcessKeystrokeBatchResult,
  SessionContext,
  SessionSummaryResponse,
  TransitionStat,
  TypingSessionInput,
  WpmSample,
} from "../types";

const MAX_DEMO_BUFFERED_EVENTS = 10_000;
const PERIODIC_FLUSH_MS = 5_000;

/**
 * Options for the useBufferedKeystrokeTransport hook.
 */
interface BufferedKeystrokeTransportOptions {
  /** Whether the desktop environment is ready. */
  desktopReady: boolean;
  /** Context for the current typing session. */
  context: SessionContext;
  /** API function to process a batch of keystrokes. */
  processBatch: (payload: ProcessKeystrokeBatchInput) => Promise<ProcessKeystrokeBatchResult>;
  /** Optional error callback. */
  onError?: (message: string) => void;
}

export function buildLocalSessionSummary(
  finalizeSession: TypingSessionInput,
  events: KeystrokeEvent[],
): SessionSummaryResponse {
  const typingEvents = events.filter(
    (event) => event.type === "char" || event.type === "space" || event.type === "enter",
  );

  const intervals: number[] = [];
  for (let i = 1; i < typingEvents.length; i += 1) {
    const gap = typingEvents[i].at - typingEvents[i - 1].at;
    if (gap > 0 && gap < 10_000) {
      intervals.push(gap);
    }
  }

  const meanInterval =
    intervals.length > 0 ? intervals.reduce((sum, v) => sum + v, 0) / intervals.length : 0;
  const variance =
    intervals.length > 1
      ? intervals.reduce((sum, v) => sum + (v - meanInterval) ** 2, 0) / intervals.length
      : 0;
  const cadenceCv = meanInterval > 0 ? Math.sqrt(variance) / meanInterval : 0;
  const rhythmScore =
    intervals.length > 0 ? clamp(Math.round((1 - Math.min(cadenceCv, 1)) * 100), 0, 100) : 100;
  const longPauses = intervals.filter((gap) => gap >= 2000).length;
  const focusScore =
    intervals.length > 0
      ? clamp(Math.round(100 - (longPauses / intervals.length) * 100), 0, 100)
      : 100;

  const macroWpm: WpmSample[] = [];
  const macroAccuracy: WpmSample[] = [];
  if (typingEvents.length >= 2) {
    const startAt = typingEvents[0].at;
    const endAt = typingEvents[typingEvents.length - 1].at;
    const span = Math.max(1000, endAt - startAt);
    const bucketCount = Math.min(12, Math.max(2, Math.floor(typingEvents.length / 4)));
    const bucketWidth = span / bucketCount;

    for (let b = 0; b < bucketCount; b += 1) {
      const lo = startAt + b * bucketWidth;
      const hi = b === bucketCount - 1 ? endAt + 1 : startAt + (b + 1) * bucketWidth;
      const slice = typingEvents.filter((e) => e.at >= lo && e.at < hi);
      if (slice.length === 0) continue;
      const correct = slice.filter((e) => e.isCorrect).length;
      const minutes = Math.max(bucketWidth / 60_000, 1 / 60);
      macroWpm.push({
        at: Math.round(lo),
        value: Math.min(350, Number(((correct / 5) / minutes).toFixed(1))),
      });
      macroAccuracy.push({
        at: Math.round(lo),
        value: Number(((correct / slice.length) * 100).toFixed(1)),
      });
    }
  }

  const keyAccMap = new Map<string, { correct: number; total: number }>();
  const confusionMap = new Map<string, ConfusionPair>();
  const transitionMap = new Map<string, { samples: number[]; errors: number }>();

  for (let i = 0; i < typingEvents.length; i += 1) {
    const ev = typingEvents[i];
    const exp = ev.expected ?? "";
    if ([...exp].length === 1 && ev.char && [...ev.char].length === 1) {
      const expectedKey = exp.toLowerCase();
      const correct = ev.isCorrect ?? ev.char === exp;
      const entry = keyAccMap.get(expectedKey) ?? { correct: 0, total: 0 };
      entry.total += 1;
      if (correct) entry.correct += 1;
      keyAccMap.set(expectedKey, entry);

      if (!correct && ev.char !== exp) {
        const key = `${expectedKey}->${ev.char}`;
        const existing = confusionMap.get(key) ?? { expected: expectedKey, typed: ev.char, count: 0 };
        existing.count += 1;
        confusionMap.set(key, existing);
      }
    }

    if (i > 0 && typingEvents[i - 1].expected && exp) {
      const gap = ev.at - typingEvents[i - 1].at;
      if (gap > 0 && gap < 2500) {
        const combo = `${typingEvents[i - 1].expected}${exp}`;
        const tEntry = transitionMap.get(combo) ?? { samples: [], errors: 0 };
        tEntry.samples.push(gap);
        if (!ev.isCorrect) tEntry.errors += 1;
        transitionMap.set(combo, tEntry);
      }
    }
  }

  const transitionStats: TransitionStat[] = Array.from(transitionMap.entries())
    .filter(([, v]) => v.samples.length >= 2)
    .map(([combo, v]) => {
      const avg = v.samples.reduce((s, x) => s + x, 0) / v.samples.length;
      const dev = Math.sqrt(
        v.samples.reduce((s, x) => s + (x - avg) ** 2, 0) / v.samples.length,
      );
      return {
        combo,
        samples: v.samples.length,
        averageMs: avg,
        deviationMs: dev,
        errorRate: v.errors / v.samples.length,
      };
    });

  const fastest = [...transitionStats].sort((a, b) => a.averageMs - b.averageMs).slice(0, 5);
  const slowest = [...transitionStats].sort((a, b) => b.averageMs - a.averageMs).slice(0, 5);
  const errorProne = [...transitionStats]
    .filter((t) => t.errorRate > 0)
    .sort((a, b) => b.errorRate - a.errorRate || b.averageMs - a.averageMs)
    .slice(0, 5);

  const keyAccuracies: KeyAccuracy[] = Array.from(keyAccMap.entries()).map(([key, v]) => ({
    key,
    correct: v.correct,
    total: v.total,
  }));

  const deepAnalytics: DeepAnalytics = {
    macroWpm,
    macroAccuracy,
    recentWpm: macroWpm.slice(-12),
    confusionPairs: Array.from(confusionMap.values()).sort((a, b) => b.count - a.count),
    transitions: { fastest, slowest, errorProne },
    rhythmScore,
    cadenceCv: Number(cadenceCv.toFixed(2)),
    focusScore,
    activeTypingSeconds: Math.max(1, Math.round(finalizeSession.durationSeconds)),
    keyAccuracies,
  };

  const isPractice = finalizeSession.source === "type-test";
  const accuracyMultiplier =
    finalizeSession.accuracy >= 98 ? 1.2 : finalizeSession.accuracy >= 95 ? 1.1 : 1;
  const cadenceMultiplier = rhythmScore >= 85 ? 1.15 : rhythmScore >= 70 ? 1.05 : 1;
  const enduranceMultiplier = finalizeSession.wordsTyped >= 100 ? 1.15 : 1;
  const xpGained = isPractice
    ? 0
    : Math.max(
        10,
        Math.round(finalizeSession.wordsTyped * 1.4 * accuracyMultiplier * cadenceMultiplier * enduranceMultiplier),
      );

  const currentProfile = useAppStore.getState().analytics?.profile;
  const baseTotalXp = currentProfile?.totalXp ?? 0;
  const levelBefore = currentProfile?.level ?? 1;
  const nextProfile = buildProfileProgress(
    baseTotalXp + xpGained,
    currentProfile?.streakDays ?? 1,
    isPractice
      ? (currentProfile?.restedWordsAvailable ?? 0)
      : Math.max(0, (currentProfile?.restedWordsAvailable ?? 0) - finalizeSession.wordsTyped),
  );
  const unlockedRewards = rewardMessagesForLevelRange(levelBefore, nextProfile.level);
  const sessionId = Date.now();

  return {
    sessionId,
    xpGained,
    restedBonusXp: 0,
    accuracyMultiplier,
    cadenceMultiplier,
    enduranceMultiplier,
    levelBefore,
    levelAfter: nextProfile.level,
    unlockedRewards,
    newlyEarnedAchievements: [],
    profile: nextProfile,
    deepAnalytics,
    sessionPoint: {
      id: sessionId,
      bookId: finalizeSession.bookId,
      title: finalizeSession.sourceLabel,
      source: finalizeSession.source,
      startTime: finalizeSession.startTime,
      endTime: finalizeSession.endTime,
      durationSeconds: finalizeSession.durationSeconds,
      wordsTyped: finalizeSession.wordsTyped,
      charsTyped: finalizeSession.charsTyped,
      wpm: finalizeSession.wpm,
      accuracy: finalizeSession.accuracy,
      xpGained,
      rhythmScore,
      focusScore,
    },
  };
}

export function useBufferedKeystrokeTransport({
  desktopReady,
  context,
  processBatch,
  onError,
}: BufferedKeystrokeTransportOptions) {
  const desktopReadyRef = useRef(desktopReady);
  const contextRef = useRef(context);
  const processBatchRef = useRef(processBatch);
  const onErrorRef = useRef(onError);
  const sessionKeyRef = useRef<string | null>(null);
  const pendingEventsRef = useRef<KeystrokeEvent[]>([]);
  const failedPrefixesRef = useRef<Map<string, KeystrokeEvent[]>>(new Map());
  const failedFinalizationsRef = useRef<
    Array<{
      sessionKey: string;
      events: KeystrokeEvent[];
      context: SessionContext;
      finalizeSession: TypingSessionInput;
    }>
  >([]);
  const flushQueueRef = useRef(Promise.resolve<ProcessKeystrokeBatchResult | undefined>(undefined));
  const periodicFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPeriodicFlushTimer = useCallback(() => {
    if (periodicFlushTimerRef.current !== null) {
      clearTimeout(periodicFlushTimerRef.current);
      periodicFlushTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    desktopReadyRef.current = desktopReady;
    contextRef.current = context;
    processBatchRef.current = processBatch;
    onErrorRef.current = onError;
  }, [desktopReady, context, processBatch, onError]);

  useEffect(() => () => clearPeriodicFlushTimer(), [clearPeriodicFlushTimer]);

  const ensureSessionKey = useCallback(() => {
    if (!sessionKeyRef.current) {
      sessionKeyRef.current = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    return sessionKeyRef.current;
  }, []);

  const resetTransport = useCallback(() => {
    clearPeriodicFlushTimer();
    const currentKey = sessionKeyRef.current;
    if (currentKey) {
      failedPrefixesRef.current.delete(currentKey);
    }
    sessionKeyRef.current = null;
    pendingEventsRef.current = [];
  }, [clearPeriodicFlushTimer]);

  // Keep these callbacks stable so Reader/Practice listeners do not rebind every render.
  const flushPending = useCallback(
    async (finalizeSession?: TypingSessionInput): Promise<SessionSummaryResponse | undefined> => {
      if (!desktopReadyRef.current) {
        if (!finalizeSession) {
          return undefined;
        }
        const capturedEvents = pendingEventsRef.current;
        pendingEventsRef.current = [];
        sessionKeyRef.current = null;
        return buildLocalSessionSummary(finalizeSession, capturedEvents);
      }

      const currentKey = sessionKeyRef.current;
      const hasPendingFinalizationRetry = failedFinalizationsRef.current.length > 0;
      const hasMatchingFailedPrefix = Boolean(currentKey && failedPrefixesRef.current.has(currentKey));

      if (!currentKey && !finalizeSession && !hasPendingFinalizationRetry) {
        return undefined;
      }

      const capturedEvents = pendingEventsRef.current;
      if (
        capturedEvents.length === 0 &&
        !finalizeSession &&
        !hasPendingFinalizationRetry &&
        !hasMatchingFailedPrefix
      ) {
        return undefined;
      }

      // Capture session identity, context, failed prefixes, and buffered events synchronously
      // at enqueue time so an immediate resetTransport() or a newly started session never
      // wipes or collides with this flush.
      const pendingFinalizationsToRetry = failedFinalizationsRef.current.splice(0);
      const shouldFlushCurrent = Boolean(
        finalizeSession || capturedEvents.length > 0 || hasMatchingFailedPrefix,
      );
      const capturedSessionKey = shouldFlushCurrent ? ensureSessionKey() : null;
      const capturedContext = contextRef.current;
      const enqueueRetryEvents =
        capturedSessionKey && failedPrefixesRef.current.has(capturedSessionKey)
          ? (failedPrefixesRef.current.get(capturedSessionKey) ?? [])
          : [];
      if (capturedSessionKey && enqueueRetryEvents.length > 0) {
        failedPrefixesRef.current.delete(capturedSessionKey);
      }

      if (shouldFlushCurrent) {
        clearPeriodicFlushTimer();
        pendingEventsRef.current = [];
        if (finalizeSession) {
          sessionKeyRef.current = null;
        }
      }

      const execute = async () => {
        const queuedFinalizationRetries = failedFinalizationsRef.current.splice(0);
        const allFinalizationsToRetry = [...pendingFinalizationsToRetry, ...queuedFinalizationRetries];
        let retriedResult: ProcessKeystrokeBatchResult | undefined;

        for (let i = 0; i < allFinalizationsToRetry.length; i += 1) {
          const item = allFinalizationsToRetry[i];
          try {
            retriedResult = await processBatchRef.current({
              sessionKey: item.sessionKey,
              context: item.context,
              events: item.events,
              finalizeSession: item.finalizeSession,
            });
          } catch (caught) {
            const remaining = allFinalizationsToRetry.slice(i);
            failedFinalizationsRef.current = [...remaining, ...failedFinalizationsRef.current].slice(-8);
            const message =
              typeof caught === "string"
                ? caught
                : caught instanceof Error
                  ? caught.message
                  : "Failed to sync keystroke analytics.";
            onErrorRef.current?.(message);
            retriedResult = undefined;
            break;
          }
        }

        if (!shouldFlushCurrent || !capturedSessionKey) {
          return retriedResult;
        }

        const inQueueRetryEvents = failedPrefixesRef.current.get(capturedSessionKey) ?? [];
        if (inQueueRetryEvents.length > 0) {
          failedPrefixesRef.current.delete(capturedSessionKey);
        }
        const combinedEvents =
          enqueueRetryEvents.length > 0 || inQueueRetryEvents.length > 0
            ? [...enqueueRetryEvents, ...inQueueRetryEvents, ...capturedEvents]
            : capturedEvents;

        try {
          return await processBatchRef.current({
            sessionKey: capturedSessionKey,
            context: capturedContext,
            events: combinedEvents,
            finalizeSession,
          });
        } catch (caught) {
          if (finalizeSession) {
            failedFinalizationsRef.current.push({
              sessionKey: capturedSessionKey,
              events: combinedEvents,
              context: capturedContext,
              finalizeSession,
            });
            if (failedFinalizationsRef.current.length > 8) {
              failedFinalizationsRef.current.shift();
            }
          } else if (combinedEvents.length > 0) {
            const existing = failedPrefixesRef.current.get(capturedSessionKey) ?? [];
            failedPrefixesRef.current.set(capturedSessionKey, [...existing, ...combinedEvents]);
            if (failedPrefixesRef.current.size > 8) {
              const oldestKey = failedPrefixesRef.current.keys().next().value;
              if (oldestKey !== undefined) {
                failedPrefixesRef.current.delete(oldestKey);
              }
            }
          }
          const message =
            typeof caught === "string"
              ? caught
              : caught instanceof Error
                ? caught.message
                : "Failed to sync keystroke analytics.";
          onErrorRef.current?.(message);
          return undefined;
        }
      };

      const queued = flushQueueRef.current.then(execute, execute);
      flushQueueRef.current = queued.then(
        () => undefined,
        () => undefined,
      );
      const result = await queued;
      return result?.savedSession;
    },
    [clearPeriodicFlushTimer, ensureSessionKey],
  );

  const pushEvent = useCallback(
    (event: KeystrokeEvent) => {
      if (!desktopReadyRef.current) {
        if (pendingEventsRef.current.length >= MAX_DEMO_BUFFERED_EVENTS) {
          pendingEventsRef.current.shift();
        }
        pendingEventsRef.current.push(event);
        ensureSessionKey();
        return;
      }

      pendingEventsRef.current.push(event);
      ensureSessionKey();

      if (pendingEventsRef.current.length >= 100) {
        clearPeriodicFlushTimer();
        void flushPending();
      } else if (periodicFlushTimerRef.current === null) {
        periodicFlushTimerRef.current = setTimeout(() => {
          periodicFlushTimerRef.current = null;
          if (pendingEventsRef.current.length > 0 && desktopReadyRef.current) {
            void flushPending();
          }
        }, PERIODIC_FLUSH_MS);
      }
    },
    [clearPeriodicFlushTimer, ensureSessionKey, flushPending],
  );

  return useMemo(
    () => ({
      pushEvent,
      flushPending,
      resetTransport,
    }),
    [pushEvent, flushPending, resetTransport],
  );
}
