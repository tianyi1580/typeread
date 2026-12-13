import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useBufferedKeystrokeTransport } from "../useBufferedKeystrokeTransport";
import type {
  KeystrokeEvent,
  ProcessKeystrokeBatchInput,
  ProcessKeystrokeBatchResult,
  SessionContext,
  SessionSummaryResponse,
  TypingSessionInput,
} from "../../types";

function makeEvent(char: string, at: number): KeystrokeEvent {
  return {
    type: "char",
    char,
    expected: char,
    isCorrect: true,
    at,
    cursorIndex: 0,
  };
}

function makeContext(label: string, bookId = 1): SessionContext {
  return {
    bookId,
    source: "book",
    sourceLabel: label,
    keyboardLayout: { id: "qwerty", name: "QWERTY", rows: [] },
  };
}

function makeFinalize(label: string, bookId = 1): TypingSessionInput {
  return {
    bookId,
    source: "book",
    sourceLabel: label,
    startTime: new Date(1_700_000_000_000).toISOString(),
    endTime: new Date(1_700_000_010_000).toISOString(),
    wordsTyped: 10,
    charsTyped: 50,
    errors: 0,
    wpm: 60,
    accuracy: 100,
    durationSeconds: 10,
  };
}

describe("useBufferedKeystrokeTransport", () => {
  it("preserves failed batch prefix when flushPending is followed immediately by resetTransport()", async () => {
    const savedSummary = { sessionId: 42 } as unknown as SessionSummaryResponse;
    let rejectFirst = true;
    const processBatch = vi.fn(async (payload: ProcessKeystrokeBatchInput): Promise<ProcessKeystrokeBatchResult> => {
      if (rejectFirst) {
        rejectFirst = false;
        throw new Error("transient failure");
      }
      return {
        bufferedEvents: payload.events.length,
        savedSession: payload.finalizeSession ? savedSummary : undefined,
      };
    });
    const onError = vi.fn();

    const { result } = renderHook(() =>
      useBufferedKeystrokeTransport({
        desktopReady: true,
        context: makeContext("Chapter 1"),
        processBatch,
        onError,
      }),
    );

    const e1 = makeEvent("a", 100);
    const e2 = makeEvent("b", 200);

    act(() => {
      result.current.pushEvent(e1);
    });
    await act(async () => {
      await result.current.flushPending();
    });
    expect(onError).toHaveBeenCalledWith("transient failure");

    act(() => {
      result.current.pushEvent(e2);
    });

    let flushPromise!: Promise<SessionSummaryResponse | undefined>;
    act(() => {
      flushPromise = result.current.flushPending(makeFinalize("Chapter 1"));
      result.current.resetTransport();
    });

    const saved = await act(async () => flushPromise);
    expect(saved).toBe(savedSummary);
    expect(processBatch).toHaveBeenCalledTimes(2);
    expect(processBatch.mock.calls[1][0].events).toEqual([e1, e2]);
    expect(processBatch.mock.calls[1][0].finalizeSession?.sourceLabel).toBe("Chapter 1");
  });

  it("isolates an in-flight batch rejection during chapter switch so it neither corrupts the new session nor drops the old session retry", async () => {
    let rejectFirstDeferred!: (err: Error) => void;
    let callCount = 0;
    const processBatch = vi.fn((payload: ProcessKeystrokeBatchInput): Promise<ProcessKeystrokeBatchResult> => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((_resolve, reject) => {
          rejectFirstDeferred = reject;
        });
      }
      return Promise.resolve({
        bufferedEvents: payload.events.length,
        savedSession: payload.finalizeSession
          ? ({ sessionId: 99 } as unknown as SessionSummaryResponse)
          : undefined,
      });
    });
    const onError = vi.fn();

    const { result, rerender } = renderHook(
      ({ context }) =>
        useBufferedKeystrokeTransport({
          desktopReady: true,
          context,
          processBatch,
          onError,
        }),
      { initialProps: { context: makeContext("Chapter A", 1) } },
    );

    const eA1 = makeEvent("a", 100);
    const eA2 = makeEvent("b", 200);
    const eB1 = makeEvent("c", 300);

    // Chapter A starts an in-flight batch, then enqueues finalization before chapter switch resets transport.
    let pA1!: Promise<SessionSummaryResponse | undefined>;
    let pA2!: Promise<SessionSummaryResponse | undefined>;
    act(() => {
      result.current.pushEvent(eA1);
      pA1 = result.current.flushPending();
      result.current.pushEvent(eA2);
      pA2 = result.current.flushPending(makeFinalize("Chapter A", 1));
      result.current.resetTransport();
    });

    // Switch context to Chapter B and flush Chapter B events while pA1 is still in flight.
    rerender({ context: makeContext("Chapter B", 1) });
    let pB1!: Promise<SessionSummaryResponse | undefined>;
    act(() => {
      result.current.pushEvent(eB1);
      pB1 = result.current.flushPending();
    });

    // Allow queued pA1 execute() to invoke processBatch before rejecting it.
    await act(async () => {
      await Promise.resolve();
    });

    // Reject the in-flight batch from Chapter A.
    await act(async () => {
      rejectFirstDeferred(new Error("chapter A batch failed"));
      await Promise.all([pA1, pA2, pB1]);
    });

    expect(processBatch).toHaveBeenCalledTimes(3);
    const finalACall = processBatch.mock.calls[1][0];
    const batchBCall = processBatch.mock.calls[2][0];

    expect(finalACall.context.sourceLabel).toBe("Chapter A");
    expect(finalACall.events).toEqual([eA1, eA2]);
    expect(finalACall.finalizeSession?.sourceLabel).toBe("Chapter A");
    expect(finalACall.sessionKey).toBe(processBatch.mock.calls[0][0].sessionKey);

    expect(batchBCall.context.sourceLabel).toBe("Chapter B");
    expect(batchBCall.events).toEqual([eB1]);
    expect(batchBCall.sessionKey).not.toBe(finalACall.sessionKey);
  });

  it("preserves combinedEvents and finalizeSession on finalization failure for subsequent flushPending retry", async () => {
    const savedSummary = { sessionId: 77 } as unknown as SessionSummaryResponse;
    let attempt = 0;
    const processBatch = vi.fn(async (payload: ProcessKeystrokeBatchInput): Promise<ProcessKeystrokeBatchResult> => {
      attempt += 1;
      if (attempt <= 2) {
        throw new Error(`network down ${attempt}`);
      }
      return {
        bufferedEvents: payload.events.length,
        savedSession: payload.finalizeSession ? savedSummary : undefined,
      };
    });
    const onError = vi.fn();

    const { result } = renderHook(() =>
      useBufferedKeystrokeTransport({
        desktopReady: true,
        context: makeContext("Chapter 1"),
        processBatch,
        onError,
      }),
    );

    const e1 = makeEvent("x", 100);
    const e2 = makeEvent("y", 200);
    const finalize = makeFinalize("Chapter 1");

    // First batch fails (attempt 1)
    act(() => {
      result.current.pushEvent(e1);
    });
    await act(async () => {
      await result.current.flushPending();
    });

    // Finalization fails too (attempt 2)
    act(() => {
      result.current.pushEvent(e2);
    });
    const failedResult = await act(async () => result.current.flushPending(finalize));
    expect(failedResult).toBeUndefined();
    expect(onError).toHaveBeenCalledWith("network down 2");

    // Subsequent flushPending() with no new events retries the failed finalization with combinedEvents + context.
    const retriedResult = await act(async () => result.current.flushPending());
    expect(retriedResult).toBe(savedSummary);
    expect(processBatch).toHaveBeenCalledTimes(3);
    expect(processBatch.mock.calls[2][0].events).toEqual([e1, e2]);
    expect(processBatch.mock.calls[2][0].context.sourceLabel).toBe("Chapter 1");
    expect(processBatch.mock.calls[2][0].finalizeSession).toEqual(finalize);
  });

  it("does not leak prior session summaryA when finalizeA succeeds on retry during a failing finalizeB", async () => {
    const summaryA = { sessionId: 101 } as unknown as SessionSummaryResponse;
    const summaryB = { sessionId: 202 } as unknown as SessionSummaryResponse;
    const finalizeA = makeFinalize("Session A", 1);
    const finalizeB = makeFinalize("Session B", 2);

    let callIndex = 0;
    const processBatch = vi.fn(async (payload: ProcessKeystrokeBatchInput): Promise<ProcessKeystrokeBatchResult> => {
      callIndex += 1;
      // Call 1: initial finalizeA fails
      if (callIndex === 1) {
        throw new Error("finalizeA failed");
      }
      // Call 2: retried finalizeA succeeds and returns summaryA
      if (callIndex === 2) {
        return { bufferedEvents: payload.events.length, savedSession: summaryA };
      }
      // Call 3: finalizeB fails
      if (callIndex === 3) {
        throw new Error("finalizeB failed");
      }
      // Call 4: retried finalizeB succeeds and returns summaryB
      return { bufferedEvents: payload.events.length, savedSession: summaryB };
    });
    const onError = vi.fn();

    const { result, rerender } = renderHook(
      ({ context }) =>
        useBufferedKeystrokeTransport({
          desktopReady: true,
          context,
          processBatch,
          onError,
        }),
      { initialProps: { context: makeContext("Session A", 1) } },
    );

    const eA = makeEvent("a", 100);
    const eB = makeEvent("b", 200);

    // Session A finalization fails
    act(() => {
      result.current.pushEvent(eA);
    });
    const failedA = await act(async () => result.current.flushPending(finalizeA));
    expect(failedA).toBeUndefined();

    // Switch to Session B; flushPending(finalizeB) retries finalizeA (succeeds) and runs finalizeB (fails)
    rerender({ context: makeContext("Session B", 2) });
    act(() => {
      result.current.pushEvent(eB);
    });
    const resultB = await act(async () => result.current.flushPending(finalizeB));
    expect(resultB).toBeUndefined();

    // Subsequent flushPending() retries finalizeB and returns summaryB
    const retriedB = await act(async () => result.current.flushPending());
    expect(retriedB).toBe(summaryB);
    expect(processBatch).toHaveBeenCalledTimes(4);
    expect(processBatch.mock.calls[1][0].finalizeSession).toEqual(finalizeA);
    expect(processBatch.mock.calls[3][0].finalizeSession).toEqual(finalizeB);
    expect(processBatch.mock.calls[3][0].events).toEqual([eB]);
  });
});
