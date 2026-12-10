import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ParsedBook } from "../../types";
import App from "../../App";
import { api } from "../../lib/tauri";
import { demoAnalytics, demoBook } from "../../lib/demo";
import { defaultSettings, useAppStore } from "../../store/app-store";
import fixture from "../../../tests/books/__golden__/Typing Lab UTF-16.txt.json";

vi.mock("../Titlebar", () => ({ Titlebar: () => null }));
vi.mock("../OnboardingTutorial", () => ({ OnboardingTutorial: () => null }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    listen: async () => () => {},
    onDragDropEvent: async () => () => {},
  }),
}));

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
  useAppStore.setState(useAppStore.getInitialState(), true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(["single chapter", "jump to final chapter"] as const)("saves and reopens a finished book: %s", async (route) => {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {configurable: true, value: vi.fn()});
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({
    matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const chapter = fixture.chapters[0];
  const text = chapter.text;
  let book: ParsedBook = {
    ...demoBook, id: 7, title: fixture.title, format: "txt", path: fixture.source,
    currentChapter: 0, currentIndex: 0, readIndex: 0, readChapter: 0, typeProgress: 0, readProgress: 0,
    totalChars: text.length,
    chapters: [{...chapter, id: "1", start: 0, end: text.length,
      chunks: [{id: "1-1", start: 0, end: text.length, text}]}],
  };
  if (route === "jump to final chapter") {
    const opening = "Untouched opening.";
    book.chapters[0].start = opening.length;
    book.chapters[0].end += opening.length;
    book.totalChars += opening.length;
    book.chapters.unshift({
      id: "opening", title: "Opening", text: opening, start: 0, end: opening.length,
      chunks: [{id: "opening-1", start: 0, end: opening.length, text: opening}],
    });
  }
  let imported = false;
  vi.spyOn(api, "isDesktop").mockReturnValue(true);
  vi.spyOn(api, "listBooks").mockImplementation(async () => imported ? [book] : []);
  vi.spyOn(api, "importBooks").mockImplementation(async () => { imported = true; return [book]; });
  vi.spyOn(api, "loadBook").mockImplementation(async () => book);
  vi.spyOn(api, "getSettings").mockResolvedValue({...defaultSettings, effectsIntensity: "off", readerMode: "scroll"});
  vi.spyOn(api, "getAnalytics").mockResolvedValue(demoAnalytics);
  vi.spyOn(api, "setWindowVibrancy").mockResolvedValue(false);
  vi.spyOn(api, "saveSettings").mockImplementation(async settings => settings);
  vi.spyOn(api, "updateReadProgress").mockResolvedValue(undefined);
  vi.spyOn(api, "updateProgress").mockImplementation(async (_id, index, chapterIndex, progress) => {
    book = {...book, currentIndex: index, currentChapter: chapterIndex, typeProgress: progress ?? 0};
  });
  vi.spyOn(api, "processKeystrokeBatch").mockImplementation(async payload => ({bufferedEvents: payload.events.length}));
  render(<App />);
  fireEvent.click(await screen.findByRole("button", {name: "Choose Files"}));
  const openBook = () => screen.findAllByRole("button", {name: `Open ${book.title}`});
  fireEvent.click((await openBook())[0]);
  const input = await screen.findByRole("textbox", {name: "Type the passage"});
  if (route === "jump to final chapter") {
    fireEvent.click(await screen.findByRole("button", {name: "Opening"}));
    fireEvent.click(screen.getByRole("button", {name: new RegExp(chapter.title)}));
    expect(screen.queryByText(`You finished typing ${book.title}!`)).toBeNull();
  }
  for (const char of text) {
    if (char === "\n") {
      fireEvent.keyDown(input, {key: "Enter"});
    } else {
      act(() => { input.dispatchEvent(new InputEvent("input", {data: char, inputType: "insertText", bubbles: true})); });
    }
  }
  await waitFor(() => expect(book.currentIndex).toBe(text.length));
  expect(book.currentChapter).toBe(book.chapters.length - 1);
  expect(book.typeProgress).toBe(1);
  expect(await screen.findByText(`You finished typing ${book.title}!`)).toBeTruthy();
  const finalizations = () => vi.mocked(api.processKeystrokeBatch).mock.calls.filter(([batch]) => batch.finalizeSession);
  expect(finalizations()).toHaveLength(1);
  fireEvent.click(screen.getAllByRole("button", {name: "Library"})[0]);
  fireEvent.click((await openBook())[0]);
  fireEvent.keyDown(await screen.findByRole("textbox", {name: "Type the passage"}), {key: "x"});
  expect(book.currentIndex).toBe(text.length);
  expect(finalizations()).toHaveLength(1);
});
