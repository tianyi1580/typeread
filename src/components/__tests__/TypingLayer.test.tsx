import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TypingLayer } from "../TypingLayer";
import { createTypingSnapshot, tokenizeText } from "../../utils/typing";
import type { TypingSnapshot } from "../../types";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function snapshotAtWord(tokens: ReturnType<typeof tokenizeText>, wordIndex: number): TypingSnapshot {
  const base = createTypingSnapshot(tokens, 0);
  const words = base.words.map((w, idx) =>
    idx < wordIndex
      ? { typed: tokens[idx].word + tokens[idx].separator, completed: true, skipped: false }
      : { ...w },
  );
  return { currentWordIndex: wordIndex, words };
}

describe("TypingLayer window shift transition", () => {
  it("disables CSS transition before updating transform when windowStart shifts across word 220 -> 221", () => {
    const chapterText = Array.from({ length: 350 }, (_, i) => `word${i}`).join(" ");
    const tokens = tokenizeText(chapterText);

    // Mock layout geometry so offsetTop changes across words and across the window shift.
    const offsetTopDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
    const offsetHeightDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");

    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) {
        const wordEl = this.closest?.("[data-word-index]") as HTMLElement | null;
        if (!wordEl) return 0;
        const wordIndex = Number(wordEl.dataset.wordIndex);
        const container = wordEl.parentElement;
        const firstWordEl = container?.querySelector<HTMLElement>("[data-word-index]");
        const firstVisibleIndex = firstWordEl ? Number(firstWordEl.dataset.wordIndex) : 0;
        return (wordIndex - firstVisibleIndex) * 20;
      },
    });

    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get() {
        return 24;
      },
    });

    const parent = document.createElement("div");
    Object.defineProperty(parent, "clientHeight", { value: 600, configurable: true });
    document.body.appendChild(parent);

    try {
      const { rerender, container } = render(
        <TypingLayer
          tokens={tokens}
          snapshot={snapshotAtWord(tokens, 0)}
          chapterText={chapterText}
          fontFamily="monospace"
          fontRevision={0}
          interactionMode="type"
        />,
        { container: parent },
      );

      const layerEl = container.firstElementChild as HTMLDivElement;
      expect(layerEl).toBeTruthy();

      // Jump to 219 (still within initial windowStart=0 since 219 <= 300 - 80 = 220).
      rerender(
        <TypingLayer
          tokens={tokens}
          snapshot={snapshotAtWord(tokens, 219)}
          chapterText={chapterText}
          fontFamily="monospace"
          fontRevision={0}
          interactionMode="type"
        />,
      );

      // Normal typing step: 219 -> 220 (no window shift yet; BUFFER=80, WINDOW_SIZE=300 => threshold 220)
      rerender(
        <TypingLayer
          tokens={tokens}
          snapshot={snapshotAtWord(tokens, 220)}
          chapterText={chapterText}
          fontFamily="monospace"
          fontRevision={0}
          interactionMode="type"
        />,
      );

      expect(layerEl.style.transition).toBe("transform 300ms cubic-bezier(0.25, 1, 0.5, 1)");

      // Record order of style mutations on the window shift (220 -> 221).
      const operations: Array<{ prop: string; value: string }> = [];
      const protoStyle = Object.getPrototypeOf(layerEl.style) as CSSStyleDeclaration;
      const origTransitionDesc = Object.getOwnPropertyDescriptor(protoStyle, "transition");
      const origTransformDesc = Object.getOwnPropertyDescriptor(protoStyle, "transform");

      Object.defineProperty(layerEl.style, "transition", {
        configurable: true,
        get() {
          return origTransitionDesc?.get?.call(this) ?? "";
        },
        set(val: string) {
          operations.push({ prop: "transition", value: val });
          origTransitionDesc?.set?.call(this, val);
        },
      });
      Object.defineProperty(layerEl.style, "transform", {
        configurable: true,
        get() {
          return origTransformDesc?.get?.call(this) ?? "";
        },
        set(val: string) {
          operations.push({ prop: "transform", value: val });
          origTransformDesc?.set?.call(this, val);
        },
      });

      // Crossing 220 -> 221 shifts windowStart from 0 to 71.
      rerender(
        <TypingLayer
          tokens={tokens}
          snapshot={snapshotAtWord(tokens, 221)}
          chapterText={chapterText}
          fontFamily="monospace"
          fontRevision={0}
          interactionMode="type"
        />,
      );

      expect(layerEl.style.transition).toBe("none");
      expect(operations.slice(-2)).toEqual([
        { prop: "transition", value: "none" },
        { prop: "transform", value: expect.stringContaining("translate3d(0,") },
      ]);
    } finally {
      if (offsetTopDescriptor) {
        Object.defineProperty(HTMLElement.prototype, "offsetTop", offsetTopDescriptor);
      } else {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetTop;
      }
      if (offsetHeightDescriptor) {
        Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeightDescriptor);
      } else {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight;
      }
    }
  });

  it("renders Space typed on a newline target as correct rather than a mistyped newline", () => {
    const chapterText = "ab\ncd\nef";
    const tokens = tokenizeText(chapterText);
    const snapshot: TypingSnapshot = {
      currentWordIndex: 2,
      words: [
        { typed: "ab ", completed: true, skipped: false },
        { typed: "cdx", completed: true, skipped: false },
        { typed: "", completed: false, skipped: false },
      ],
    };

    const { container } = render(
      <TypingLayer
        tokens={tokens}
        snapshot={snapshot}
        chapterText={chapterText}
        fontFamily="monospace"
        fontRevision={0}
        interactionMode="type"
      />,
    );

    const firstWord = container.querySelector('[data-word-index="0"]');
    const secondWord = container.querySelector('[data-word-index="1"]');
    expect(firstWord?.querySelector(".typing-newline-error")).toBeNull();
    expect(secondWord?.querySelector(".typing-newline-error")).not.toBeNull();
  });
});
