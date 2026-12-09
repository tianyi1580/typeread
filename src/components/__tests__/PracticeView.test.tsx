import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { defaultSettings } from "../../store/app-store";
import { PracticeView } from "../PracticeView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  ["atkinson-mono", "Atkinson Hyperlegible Mono Variable"],
  ["open-dyslexic-mono", "OpenDyslexic Mono"],
] as const)("uses %s in Practice when the book preference is Read mode", (font, family) => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const { container } = render(
    <PracticeView
      mode="type-test"
      settings={{ ...defaultSettings, readFont: "open-dyslexic", font, interactionMode: "read" }}
      analytics={null}
      desktopReady={false}
      processBatch={vi.fn()}
      onSettingsChange={vi.fn()}
      onError={vi.fn()}
    />,
  );

  const word = container.querySelector<HTMLElement>("[data-word-index='0']");
  expect(word?.parentElement?.style.fontFamily).toContain(family);
});
