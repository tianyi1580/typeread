import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings } from "../../store/app-store";
import { PracticeView } from "../PracticeView";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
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

function renderPractice(overrides: {
  mode?: "type-test" | "versus";
  settings?: Partial<typeof defaultSettings>;
  disabled?: boolean;
} = {}) {
  return render(
    <PracticeView
      mode={overrides.mode ?? "type-test"}
      settings={{ ...defaultSettings, ...overrides.settings }}
      analytics={null}
      desktopReady={false}
      processBatch={vi.fn()}
      onSettingsChange={vi.fn()}
      onError={vi.fn()}
      disabled={overrides.disabled}
    />,
  );
}

it.each([
  ["atkinson-mono", "Atkinson Hyperlegible Mono Variable"],
  ["open-dyslexic-mono", "OpenDyslexic Mono"],
] as const)("uses %s in Practice when the book preference is Read mode", (font, family) => {
  const { container } = renderPractice({
    settings: { readFont: "open-dyslexic", font, interactionMode: "read" },
  });

  const word = container.querySelector<HTMLElement>("[data-word-index='0']");
  expect(word?.parentElement?.style.fontFamily).toContain(family);
});

describe("PracticeView IME, astral Unicode, and focus guards", () => {
  it("handles dead-key and IME composition without double-firing or committing preedit text", () => {
    const { container } = renderPractice({ mode: "versus" });
    const input = screen.getByRole("textbox", { name: "Typing input" });
    expect(document.activeElement).toBe(input);

    // Preedit composition followed by cancellation must not start session or type characters.
    act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.dispatchEvent(new InputEvent("input", { data: "未", inputType: "insertCompositionText", isComposing: true, bubbles: true }));
      input.dispatchEvent(new CompositionEvent("compositionend", { data: "", bubbles: true }));
    });
    expect(screen.getByText("Ready")).toBeTruthy();

    // Committed composition starts session and applies characters once even if insertFromComposition follows.
    act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.dispatchEvent(new CompositionEvent("compositionend", { data: "caf", bubbles: true }));
      input.dispatchEvent(new InputEvent("input", { data: "caf", inputType: "insertFromComposition", bubbles: true }));
    });
    expect(screen.getByText("Active")).toBeTruthy();

    // Dead-key sequence: keydown 'Dead' + keydown 'e' on hidden textarea yields to input 'é'.
    const deadDown = new KeyboardEvent("keydown", { key: "Dead", altKey: true, bubbles: true, cancelable: true });
    const baseDown = new KeyboardEvent("keydown", { key: "e", bubbles: true, cancelable: true });
    act(() => {
      input.dispatchEvent(deadDown);
      input.dispatchEvent(baseDown);
    });
    expect(baseDown.defaultPrevented).toBe(false);

    act(() => {
      input.dispatchEvent(new InputEvent("input", { data: "é", inputType: "insertText", bubbles: true }));
    });

    // Verify 4 characters were typed total ("c", "a", "f", "é") without duplicating "caf" or inserting "e".
    // Query direct child spans of [data-word-index] so nested mistyped-space dot spans are never double-counted
    // and assertions remain deterministic regardless of random prompt word lengths.
    const typedSpans = container.querySelectorAll("[data-word-index] > span");
    const typedCount = Array.from(typedSpans).filter((el) =>
      el.className.includes("text-[var(--success)]") || el.className.includes("text-[var(--danger)]"),
    ).length;
    expect(typedCount).toBe(4);
  });

  it("accepts astral Unicode characters via both textarea input and direct keydown", () => {
    const { container } = renderPractice({ mode: "versus" });
    const input = screen.getByRole("textbox", { name: "Typing input" });

    act(() => {
      input.dispatchEvent(new InputEvent("input", { data: "😀", inputType: "insertText", bubbles: true }));
    });
    expect(screen.getByText("Active")).toBeTruthy();

    const astralKeyDown = new KeyboardEvent("keydown", { key: "🚀", bubbles: true, cancelable: true });
    act(() => {
      document.body.dispatchEvent(astralKeyDown);
    });
    expect(astralKeyDown.defaultPrevented).toBe(true);

    const typedSpans = container.querySelectorAll("[data-word-index] > span");
    const scoredCount = Array.from(typedSpans).filter((el) =>
      el.className.includes("text-[var(--success)]") || el.className.includes("text-[var(--danger)]"),
    ).length;
    expect(scoredCount).toBe(2);
  });

  it("does not steal focus from toolbar controls, weak keys menu, InfoTooltip, or when disabled", () => {
    const { rerender, container } = renderPractice();
    const input = screen.getByRole("textbox", { name: "Typing input" });
    expect(document.activeElement).toBe(input);

    // 1. Focus a toolbar control and trigger a state update / click on surface guard.
    const punctBtn = screen.getByRole("button", { name: "punctuation" });
    punctBtn.focus();
    expect(document.activeElement).toBe(punctBtn);
    fireEvent.click(punctBtn);
    expect(document.activeElement).toBe(punctBtn);

    // 2. Open weak keys popover and focus its custom target input.
    const weakConfigBtn = screen.getByRole("button", { name: "Configure weak keys" });
    fireEvent.click(weakConfigBtn);
    const weakInput = screen.getByRole("textbox", { name: "Add custom weak key or bigram" });
    weakInput.focus();
    expect(document.activeElement).toBe(weakInput);

    // Clicking the typing surface while weakMenuOpen is true must not steal focus.
    const surface = container.querySelector(".practice-typing-surface")!;
    fireEvent.click(surface);
    expect(document.activeElement).toBe(weakInput);

    // Close weak keys menu.
    fireEvent.click(weakConfigBtn);

    // 3. Open InfoTooltip via click (mock bounding rect so jsdom does not treat trigger as offscreen).
    const infoBtn = screen.getByRole("button", { name: "More information" });
    vi.spyOn(infoBtn, "getBoundingClientRect").mockReturnValue({
      top: 100,
      bottom: 120,
      left: 100,
      right: 120,
      width: 20,
      height: 20,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    });
    infoBtn.focus();
    fireEvent.click(infoBtn);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.click(surface);
    expect(document.activeElement).toBe(infoBtn);

    // Close InfoTooltip via click.
    fireEvent.click(infoBtn);
    expect(screen.queryByRole("tooltip")).toBeNull();

    // 4. When disabled is true, focus must not be stolen.
    const externalButton = document.createElement("button");
    document.body.appendChild(externalButton);
    externalButton.focus();
    rerender(
      <PracticeView
        mode="type-test"
        settings={defaultSettings}
        analytics={null}
        desktopReady={false}
        processBatch={vi.fn()}
        onSettingsChange={vi.fn()}
        onError={vi.fn()}
        disabled={true}
      />,
    );
    expect(document.activeElement).toBe(externalButton);
  });

  it("yields Tab, Enter, and Space on toolbar buttons instead of arming Tab+Enter restart", () => {
    renderPractice({ mode: "versus" });
    const punctBtn = screen.getByRole("button", { name: "punctuation" });
    punctBtn.focus();

    const tabEvent = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    act(() => {
      punctBtn.dispatchEvent(tabEvent);
    });
    expect(tabEvent.defaultPrevented).toBe(false);

    const enterEvent = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    act(() => {
      punctBtn.dispatchEvent(enterEvent);
    });
    expect(enterEvent.defaultPrevented).toBe(false);

    const spaceEvent = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    act(() => {
      punctBtn.dispatchEvent(spaceEvent);
    });
    expect(spaceEvent.defaultPrevented).toBe(false);
    expect(screen.getByText("Ready")).toBeTruthy();
  });
});
