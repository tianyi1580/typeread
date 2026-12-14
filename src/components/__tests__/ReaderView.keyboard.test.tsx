import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOK_COMPLETE_THRESHOLD, progressPercent } from "../../lib/progression";
import { normalizeTypingText } from "../../utils/typing";
import { defaultSettings } from "../../store/app-store";
import type {
  AppSettings,
  InteractionMode,
  ParsedBook,
  ProcessKeystrokeBatchInput,
  ProcessKeystrokeBatchResult,
  SessionSummaryResponse,
  TypingSnapshot,
} from "../../types";

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
  convertFileSrc: (path: string) => path,
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => undefined) }));
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));

// TypingLayer does heavy layout work; replace it with a probe that exposes the typing snapshot.
vi.mock("../TypingLayer", () => ({
  TypingLayer: (props: { snapshot: TypingSnapshot; chapterText: string; interactionMode?: string }) => (
    <div
      data-testid="typing-layer"
      data-mode={props.interactionMode}
      data-text={props.chapterText}
      data-word={String(props.snapshot.currentWordIndex)}
      data-passage={props.snapshot.words.map(w => w.typed).join("")}
      data-typed={props.snapshot.words.map((w) => w.typed).join("|")}
      data-skipped={props.snapshot.words.map((w) => (w.skipped ? "1" : "0")).join("")}
    />
  ),
}));

vi.mock("../SessionSummaryModal", () => ({
  SessionSummaryModal: ({ summary }: { summary: unknown }) =>
    summary ? <div data-testid="session-summary" /> : null,
}));

// Imported after mocks are registered (vi.mock is hoisted anyway).
import { ReaderView } from "../ReaderView";

// ---------------------------------------------------------------------------
// Environment stubs
// ---------------------------------------------------------------------------

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const WIN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)";

function setUserAgent(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  if (typeof window.matchMedia !== "function") {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
  }
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => null);
  setUserAgent(WIN_UA);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // Remove the own-property override so the jsdom prototype getter is used again.
  delete (window.navigator as unknown as Record<string, unknown>).userAgent;
  document.body.innerHTML = "";
});

// ---------------------------------------------------------------------------
// Fixtures & harness
// ---------------------------------------------------------------------------

function makeBook(chapterTexts: string[]): ParsedBook {
  const total = chapterTexts.reduce((sum, t) => sum + t.length, 0);
  return {
    id: 7,
    title: "Keyboard Test Book",
    author: "Vitest",
    path: "/test/book.md",
    format: "md",
    coverPath: null,
    currentIndex: 0,
    currentChapter: 0,
    readIndex: 0,
    readChapter: 0,
    typeProgress: 0,
    readProgress: 0,
    totalChars: total,
    pinned: false,
    averageWpm: 0,
    addedAt: new Date("2026-01-01T00:00:00Z").toISOString(),
    chapters: chapterTexts.map((text, index) => ({
      id: `ch-${index}`,
      title: `Chapter ${index + 1}`,
      start: 0,
      end: text.length,
      text,
      chunks: [{ id: `ch-${index}-0`, start: 0, end: text.length, text }],
    })),
  } as ParsedBook;
}

const fakeSummary = { sessionId: 1 } as unknown as SessionSummaryResponse;

interface RenderOptions {
  chapters: string[];
  chapterIndex?: number;
  interactionMode?: InteractionMode;
  settings?: Partial<AppSettings>;
  menuOpen?: boolean;
  disabled?: boolean;
  savedIndex?: number;
  /** When true, onProcessBatch returns a saved session (which opens the summary modal). */
  returnSavedSession?: boolean;
}

function renderReader(options: RenderOptions) {
  const onChapterChange = vi.fn();
  const onCloseMenu = vi.fn();
  const onProcessBatch = vi.fn(
    async (payload: ProcessKeystrokeBatchInput): Promise<ProcessKeystrokeBatchResult> => ({
      bufferedEvents: payload.events.length,
      savedSession: payload.finalizeSession && options.returnSavedSession ? fakeSummary : undefined,
    }),
  );
  const onProgress = vi.fn(async () => undefined);
  const onReadProgress = vi.fn(async () => undefined);
  const onError = vi.fn();
  const book = makeBook(options.chapters);
  book.currentIndex = options.savedIndex ?? 0;
  book.currentChapter = options.chapterIndex ?? 0;
  const settings: AppSettings = {
    ...defaultSettings,
    readerMode: "scroll",
    ...options.settings,
  };
  const interactionMode = options.interactionMode ?? "type";

  function Harness() {
    const [chapterIndex, setChapterIndex] = useState(options.chapterIndex ?? 0);
    return (
      <ReaderView
        book={book}
        chapterIndex={chapterIndex}
        readerMode={settings.readerMode}
        interactionMode={interactionMode}
        settings={settings}
        analytics={null}
        desktopReady={true}
        loadingBook={false}
        onBackToLibrary={vi.fn()}
        onChapterChange={(index) => {
          onChapterChange(index);
          setChapterIndex(index);
        }}
        onInteractionModeChange={vi.fn()}
        onSettingsChange={vi.fn()}
        onOpenSettings={vi.fn()}
        menuOpen={options.menuOpen ?? false}
        onToggleMenu={vi.fn()}
        onCloseMenu={onCloseMenu}
        onOpenTab={vi.fn()}
        onProgress={onProgress}
        onReadProgress={onReadProgress}
        onProcessBatch={onProcessBatch}
        onError={onError}
        chapterProgressMap={{}}
        chapterReadProgressMap={{}}
        disabled={options.disabled}
      />
    );
  }

  const utils = render(<Harness />);
  return { ...utils, onChapterChange, onCloseMenu, onProcessBatch, onProgress, onError };
}

function layer() {
  return screen.getByTestId("typing-layer");
}

function typedState() {
  return layer().dataset.typed ?? "";
}

function wordIndex() {
  return Number(layer().dataset.word);
}

type Mods = Partial<Pick<KeyboardEventInit, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing">>;

/**
 * Dispatches a keydown on document.body (it bubbles to the window listener). We target the body
 * rather than `window` itself because ReaderView calls `aaMenuRef.current.contains(target)`, which
 * only accepts Nodes — exactly like a real browser, where key events target an element.
 */
function key(k: string, mods: Mods = {}, target: EventTarget = document.body) {
  const event = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods });
  if (mods.isComposing && !event.isComposing) {
    Object.defineProperty(event, "isComposing", { value: true });
  }
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function typeText(text: string) {
  for (const ch of text) {
    key(ch === "\n" ? "Enter" : ch);
  }
}

/** Lets pending promise chains (transport flush → processBatch) settle. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("ReaderView keyboard handling", () => {
  it("printable keys advance the typing cursor and are prevented from default", () => {
    renderReader({ chapters: ["ab cd", "next chapter"] });
    expect(layer().dataset.text).toBe("ab cd");
    expect(typedState()).toBe("|");
    const ev = key("a");
    expect(ev.defaultPrevented).toBe(true);
    key("b");
    key(" ");
    expect(typedState()).toBe("ab |");
    expect(wordIndex()).toBe(1);
    key("x");
    expect(typedState()).toBe("ab |x");
    key("Backspace");
    expect(typedState()).toBe("ab |");
  });

  it("Enter or Space advances cleanly across newline separators", () => {
    renderReader({ chapters: ["ab\ncd\nef", "x"] });
    typeText("ab");
    key("Enter");
    expect(wordIndex()).toBe(1);
    expect(typedState()).toBe("ab\n||");
    typeText("cd");
    key(" ");
    expect(wordIndex()).toBe(2);
    expect(typedState()).toBe("ab\n|cd |");
  });

  it("ignores keys whose name is longer than one character", () => {
    renderReader({ chapters: ["ab cd", "x"] });
    for (const k of ["ArrowLeft", "ArrowRight", "F5", "Shift", "CapsLock", "Meta", "Alt", "Control", "Dead", "Unidentified"]) {
      const ev = key(k);
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(typedState()).toBe("|");
  });

  it("ignores IME composition events and the 'Process' key", () => {
    renderReader({ chapters: ["ab cd", "x"] });
    key("a", { isComposing: true });
    key("Process");
    expect(typedState()).toBe("|");
    key("a");
    expect(typedState()).toBe("a|");
  });

  it("ignores keys targeted at INPUT / TEXTAREA / contentEditable elements", () => {
    renderReader({ chapters: ["ab cd", "x"] });
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    // jsdom does not implement isContentEditable; emulate the browser.
    Object.defineProperty(editable, "isContentEditable", { value: true });
    document.body.append(input, textarea, editable);
    key("a", {}, input);
    key("a", {}, textarea);
    key("a", {}, editable);
    expect(typedState()).toBe("|");
  });

  it("in read interaction mode, typing keys consume nothing", () => {
    const { onProcessBatch } = renderReader({ chapters: ["ab cd", "x"], interactionMode: "read" });
    expect(layer().dataset.mode).toBe("read");
    for (const k of ["a", "b", " ", "Enter", "Tab", "Backspace"]) {
      expect(key(k).defaultPrevented).toBe(false);
    }
    expect(typedState()).toBe("|");
    expect(onProcessBatch).not.toHaveBeenCalled();
  });

  it("ignores all typing while disabled", () => {
    renderReader({ chapters: ["ab cd", "x"], disabled: true });
    key("a");
    expect(typedState()).toBe("|");
  });

  describe("Tab", () => {
    it("does nothing when settings.tabToSkip is false", () => {
      renderReader({ chapters: ["skip me", "x"], settings: { tabToSkip: false } });
      const ev = key("Tab");
      expect(ev.defaultPrevented).toBe(false);
      expect(wordIndex()).toBe(0);
      expect(layer().dataset.skipped).toBe("00");
    });

    it("skips the current word when settings.tabToSkip is true", () => {
      renderReader({ chapters: ["skip me", "x"], settings: { tabToSkip: true } });
      const ev = key("Tab");
      expect(ev.defaultPrevented).toBe(true);
      expect(wordIndex()).toBe(1);
      expect(layer().dataset.skipped).toBe("10");
    });

    it("Tab on the final word completes the chapter so the next key advances", () => {
      const { onChapterChange } = renderReader({ chapters: ["ab cd", "next"], settings: { tabToSkip: true } });
      typeText("ab ");
      key("Tab");
      key("x");
      expect(onChapterChange).toHaveBeenCalledWith(1);
    });
  });

  describe("modifier shortcuts (non-mac)", () => {
    beforeEach(() => setUserAgent(WIN_UA));

    it("Ctrl+v, Ctrl+c, Meta+c and Alt+ArrowLeft add no characters", () => {
      renderReader({ chapters: ["vc ab", "x"] });
      key("v", { ctrlKey: true });
      key("c", { ctrlKey: true });
      key("v", { metaKey: true });
      key("c", { metaKey: true });
      key("ArrowLeft", { altKey: true });
      key("Backspace", { metaKey: true });
      expect(typedState()).toBe("|");
    });

    it("Ctrl+Backspace deletes the current word", () => {
      renderReader({ chapters: ["hello world", "x"] });
      typeText("hello wo");
      expect(typedState()).toBe("hello |wo");
      key("Backspace", { ctrlKey: true });
      expect(typedState()).toBe("hello |");
      key("Backspace", { ctrlKey: true });
      expect(typedState()).toBe("|");
    });

    it("Alt+Backspace is not word deletion off mac (plain chars only)", () => {
      renderReader({ chapters: ["hello world", "x"] });
      typeText("hel");
      key("Backspace", { altKey: true });
      // altKey without a printable key and without word-deletion semantics is ignored entirely.
      expect(typedState()).toBe("hel|");
    });

    it("AltGr (Ctrl+Alt) printable characters are accepted", () => {
      renderReader({ chapters: ["@x", "y"] });
      key("@", { ctrlKey: true, altKey: true });
      expect(typedState()).toBe("@");
    });
  });

  describe("modifier shortcuts (mac)", () => {
    beforeEach(() => setUserAgent(MAC_UA));

    it("Meta+c / Meta+v and Alt+ArrowLeft add no characters", () => {
      renderReader({ chapters: ["cv ab", "x"] });
      key("c", { metaKey: true });
      key("v", { metaKey: true });
      key("ArrowLeft", { altKey: true });
      key("ArrowLeft", { metaKey: true });
      expect(typedState()).toBe("|");
    });

    it("Option+printable (altKey with key 'é') IS accepted", () => {
      renderReader({ chapters: ["é ok", "x"] });
      const ev = key("é", { altKey: true });
      expect(ev.defaultPrevented).toBe(true);
      expect(typedState()).toBe("é|");
    });

    it("Option+Backspace and Cmd+Backspace delete the current word", () => {
      renderReader({ chapters: ["hello world", "x"] });
      typeText("hello wo");
      key("Backspace", { altKey: true });
      expect(typedState()).toBe("hello |");
      typeText("wor");
      key("Backspace", { metaKey: true });
      expect(typedState()).toBe("hello |");
    });

    it("Ctrl+Option+printable is not accepted on mac", () => {
      renderReader({ chapters: ["é ok", "x"] });
      key("é", { altKey: true, ctrlKey: true });
      expect(typedState()).toBe("|");
    });

    it("Ctrl+v on mac adds no characters", () => {
      renderReader({ chapters: ["vc ab", "x"] });
      key("v", { ctrlKey: true });
      expect(typedState()).toBe("|");
    });
  });

  describe("Escape / session lifecycle", () => {
    it("Escape pauses, a second Escape ends the session; onProcessBatch is finalized exactly once", async () => {
      let now = 1_700_000_000_000;
      vi.spyOn(Date, "now").mockImplementation(() => now);
      const { onProcessBatch } = renderReader({ chapters: ["one two three four five six seven", "x"] });

      for (const ch of "one two three four five ") {
        now += 100;
        key(ch);
      }
      expect(wordIndex()).toBe(5);

      const pauseEv = key("Escape");
      expect(pauseEv.defaultPrevented).toBe(true);
      await settle();
      expect(onProcessBatch).not.toHaveBeenCalled();

      // A long pause (still under the 10s idle threshold) must not count as active time.
      now += 8_000;
      key("Escape");
      await waitFor(() => expect(onProcessBatch).toHaveBeenCalledTimes(1));

      const payload = onProcessBatch.mock.calls[0][0];
      expect(payload.finalizeSession).toBeDefined();
      expect(payload.finalizeSession?.wordsTyped).toBe(5);
      expect(payload.finalizeSession?.durationSeconds).toBeLessThanOrEqual(3);
      expect(payload.events.filter((e) => e.type === "space")).toHaveLength(5);

      // Session is over: further Escapes do nothing.
      const after = key("Escape");
      expect(after.defaultPrevented).toBe(false);
      await settle();
      expect(onProcessBatch).toHaveBeenCalledTimes(1);
      // Typing state is kept after the session ends.
      expect(wordIndex()).toBe(5);
    });

    it("typing while paused resumes the session instead of ending it", async () => {
      const { onProcessBatch } = renderReader({ chapters: ["one two three four five six seven", "x"] });
      typeText("one two ");
      key("Escape");
      key("t");
      expect(typedState().split("|")[2]).toBe("t");
      key("Escape");
      await settle();
      expect(onProcessBatch).not.toHaveBeenCalled();
    });

    it("Escape before any typing does nothing", async () => {
      const { onProcessBatch } = renderReader({ chapters: ["one two", "x"] });
      expect(key("Escape").defaultPrevented).toBe(false);
      key("Escape");
      await settle();
      expect(onProcessBatch).not.toHaveBeenCalled();
    });

    it("Escape closes an open menu before touching the session", async () => {
      const { onCloseMenu, onProcessBatch } = renderReader({
        chapters: ["one two three four five six", "x"],
        menuOpen: true,
      });
      key("Escape");
      expect(onCloseMenu).toHaveBeenCalledTimes(1);
      await settle();
      expect(onProcessBatch).not.toHaveBeenCalled();
    });

    it("sessions with fewer than 5 words are discarded without calling onProcessBatch", async () => {
      const { onProcessBatch } = renderReader({ chapters: ["one two three four five six", "x"] });
      typeText("one two ");
      key("Escape");
      key("Escape");
      await settle();
      expect(onProcessBatch).not.toHaveBeenCalled();
    });
  });

  describe("chapter completion", () => {
    it("after a non-final chapter is complete, the next printable key advances and is consumed", async () => {
      const { onChapterChange } = renderReader({ chapters: ["ab cd", "ef gh", "ij"] });
      typeText("ab cd");
      expect(typedState()).toBe("ab |cd");
      expect(onChapterChange).not.toHaveBeenCalled();

      const ev = key("x");
      expect(ev.defaultPrevented).toBe(true);
      expect(onChapterChange).toHaveBeenCalledTimes(1);
      expect(onChapterChange).toHaveBeenCalledWith(1);

      await settle();
      expect(layer().dataset.text).toBe("ef gh");
      // The advancing key is not typed into the next chapter.
      expect(typedState()).toBe("|");

      key("e");
      expect(typedState()).toBe("e|");
      expect(onChapterChange).toHaveBeenCalledTimes(1);
    });

    it("non-printable keys on a completed chapter do not advance", () => {
      const { onChapterChange } = renderReader({ chapters: ["ab", "cd"] });
      typeText("ab");
      key("Enter");
      key("ArrowRight");
      key("v", { ctrlKey: true });
      expect(onChapterChange).not.toHaveBeenCalled();
    });

    it("Backspace on a completed chapter re-opens it instead of advancing", () => {
      const { onChapterChange } = renderReader({ chapters: ["ab", "cd"] });
      typeText("ab");
      key("Backspace");
      expect(typedState()).toBe("a");
      expect(onChapterChange).not.toHaveBeenCalled();
    });

    it("on the final chapter, extra keys do nothing and the session is finalized exactly once (summary shown)", async () => {
      const text = "one two three four five";
      const { onProcessBatch, onChapterChange } = renderReader({
        chapters: ["intro", text],
        chapterIndex: 1,
        returnSavedSession: true,
      });
      typeText(text);
      await waitFor(() => expect(onProcessBatch).toHaveBeenCalledTimes(1));
      expect(onProcessBatch.mock.calls[0][0].finalizeSession?.wordsTyped).toBe(5);
      await waitFor(() => expect(screen.getByTestId("session-summary")).toBeTruthy());

      const before = typedState();
      for (const k of ["x", "y", " ", "Enter", "Tab"]) {
        key(k);
      }
      await settle();
      expect(typedState()).toBe(before);
      expect(onProcessBatch).toHaveBeenCalledTimes(1);
      expect(onChapterChange).not.toHaveBeenCalled();
      expect(screen.getAllByTestId("session-summary")).toHaveLength(1);
    });

    it("on the final chapter without a summary, extra printable keys are swallowed and nothing is re-finalized", async () => {
      const text = "one two three four five";
      const { onProcessBatch, onChapterChange } = renderReader({ chapters: ["intro", text], chapterIndex: 1 });
      typeText(text);
      await waitFor(() => expect(onProcessBatch).toHaveBeenCalledTimes(1));

      const before = typedState();
      for (const k of ["x", "y", "z"]) {
        expect(key(k).defaultPrevented).toBe(true);
      }
      await settle();
      expect(typedState()).toBe(before);
      expect(onProcessBatch).toHaveBeenCalledTimes(1);
      expect(onChapterChange).not.toHaveBeenCalled();
    });
  });
});

describe("native text input and persisted progress", () => {
  function send(input: Element, event: Event) {
    act(() => { input.dispatchEvent(event); });
  }

  it("accepts a committed composition once, ignores preedit and cancellation, and keeps paste out", () => {
    renderReader({chapters: ["山😀ab"]});
    const input = screen.getByRole("textbox", {name: "Type the passage"});
    expect(document.activeElement).toBe(input);
    const composition = (type: string, data = "") => send(input, new CompositionEvent(type, {data, bubbles: true}));
    const insert = (data: string, inputType: string, isComposing = false) =>
      send(input, new InputEvent("input", {data, inputType, isComposing, bubbles: true}));
    composition("compositionstart");
    insert("未", "insertCompositionText", true);
    key("Enter", {isComposing: true}, input);
    composition("compositionend");
    expect(typedState()).toBe("");
    composition("compositionstart");
    composition("compositionend", "山😀");
    insert("山😀", "insertFromComposition");
    expect(typedState()).toBe("山😀");
    insert("bad clipboard", "insertFromPaste");
    expect(key("a", {}, input).defaultPrevented).toBe(false);
    insert("a", "insertText");
    insert("b", "insertText");
    expect(typedState()).toBe("山😀ab");
  });

  it("scores the native dead-key result without also entering its base key", () => {
    renderReader({chapters: ["café noir"]});
    const input = screen.getByRole("textbox", {name: "Type the passage"});
    send(input, new InputEvent("input", {data: "caf", inputType: "insertText", bubbles: true}));
    key("Dead", {altKey: true}, input);
    expect(key("e", {}, input).defaultPrevented).toBe(false);
    send(input, new InputEvent("input", {data: "é", inputType: "insertText", bubbles: true}));
    expect(typedState()).toBe("café|");
  });

  it("saves the exact endpoint only after the last character and restores it on reopen", () => {
    const text = "a".repeat(200) + "😀Z";
    const view = renderReader({chapters: [text]});
    const input = screen.getByRole("textbox", {name: "Type the passage"});
    send(input, new InputEvent("input", {data: text.slice(0,-1), inputType: "insertText", bubbles: true}));
    view.unmount();
    const cursor = text.length - 1;
    expect(view.onProgress).toHaveBeenCalledWith(7, cursor, 0, cursor / text.length);
    expect(cursor / text.length).toBeLessThan(BOOK_COMPLETE_THRESHOLD);
    expect(progressPercent(cursor / text.length)).toBe(99);
    expect(progressPercent(1)).toBe(100);
    const resumed = renderReader({chapters: [text], savedIndex: cursor});
    expect(typedState()).toBe(text.slice(0, -1));
    key("Z");
    resumed.unmount();
    expect(resumed.onProgress).toHaveBeenCalledWith(7, text.length, 0, 1);
    renderReader({chapters: [text], savedIndex: text.length});
    key("x");
    expect(typedState()).toBe(text);
  });

  const fixtures = import.meta.glob<{source: string; chapters: Array<{text: string}>}>(
    "../../../tests/books/__golden__/*.json", {eager: true, import: "default"}
  );
  it.each(Object.values(fixtures).map(book => [book.source, book] as const))(
    "types every parsed chapter of %s in order and persists the endpoint", (_source, book) => {
      const chapters = book.chapters.map(chapter => chapter.text);
      const view = renderReader({chapters});
      for (const [index, chapter] of chapters.entries()) {
        const input = screen.getByRole("textbox", {name: "Type the passage"});
        expect(layer().dataset.text).toBe(normalizeTypingText(chapter));
        send(input, new InputEvent("input", {data: chapter, inputType: "insertText", bubbles: true}));
        expect(layer().dataset.passage).toBe(normalizeTypingText(chapter).trimStart());
        if (index < chapters.length - 1) key(" ");
      }
      view.unmount();
      expect(view.onChapterChange).toHaveBeenCalledTimes(chapters.length - 1);
      expect(view.onProgress).toHaveBeenCalledWith(7, normalizeTypingText(chapters[chapters.length-1]).length, chapters.length-1, 1);
    }
  );
});

describe("spread pagination in type and versus modes", () => {
  it("stays on the navigated spread on ArrowRight until the typing cursor advances", async () => {
    const longChapter = Array.from({ length: 120 }, (_, index) => `word${index}`).join("\n");
    renderReader({
      chapters: [longChapter],
      interactionMode: "type",
      settings: { readerMode: "spread" },
    });

    expect(screen.getByText(/^Page 1 of /)).toBeTruthy();

    key("ArrowRight");
    await settle();

    expect(screen.queryByText(/^Page 1 of /)).toBeNull();
    expect(screen.getByText(/^Page 3 of /)).toBeTruthy();

    key("ArrowLeft");
    await settle();
    expect(screen.getByText(/^Page 1 of /)).toBeTruthy();

    key("ArrowRight");
    await settle();
    expect(screen.getByText(/^Page 3 of /)).toBeTruthy();

    // Typing advances the cursor on page 1, syncing the spread back to the cursor.
    key("w");
    await settle();
    expect(screen.getByText(/^Page 1 of /)).toBeTruthy();
  });

  it("stays on the navigated spread in versus mode as well", async () => {
    const longChapter = Array.from({ length: 120 }, (_, index) => `word${index}`).join("\n");
    renderReader({
      chapters: [longChapter],
      interactionMode: "versus",
      settings: { readerMode: "spread" },
    });

    expect(screen.getByText(/^Page 1 of /)).toBeTruthy();

    key("ArrowRight");
    await settle();

    expect(screen.getByText(/^Page 3 of /)).toBeTruthy();
  });
});
