import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { CatalogModal } from "../CatalogModal";
import { ColorPicker } from "../ui/color-picker";
import { Modal, hasOpenModal, isTopModal } from "../ui/modal";
import { api } from "../../lib/tauri";
import { demoAnalytics, demoBook } from "../../lib/demo";
import { defaultSettings, useAppStore } from "../../store/app-store";
import type { BookRecord, CatalogBook, CatalogManifest } from "../../types";

vi.mock("../Titlebar", () => ({ Titlebar: () => null }));
vi.mock("../OnboardingTutorial", () => ({
  OnboardingTutorial: () => null,
  triggerOnboardingReplay: vi.fn(),
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    listen: async () => () => {},
    onDragDropEvent: async () => () => {},
  }),
}));

const sampleCatalogBook: CatalogBook = {
  id: "pride-and-prejudice",
  title: "Pride and Prejudice",
  author: "Jane Austen",
  form: "Novel",
  genre: "Classics",
  language: "en",
  year: 1813,
  description: "A classic Regency novel.",
  source: "Standard Ebooks",
  filename: "pride-and-prejudice.epub",
  path: "books/pride-and-prejudice.epub",
  sizeBytes: 412_345,
  sha256: "a".repeat(64),
  wordCount: 122_189,
  charCount: 684_210,
  chapterCount: 61,
};

const sampleLibraryBook: BookRecord = {
  id: 42,
  title: "Pride and Prejudice",
  author: "Jane Austen",
  path: "/tmp/pride-and-prejudice.epub",
  format: "epub",
  coverPath: null,
  currentIndex: 0,
  currentChapter: 0,
  readIndex: 0,
  readChapter: 0,
  typeProgress: 0,
  readProgress: 0,
  totalChars: 1000,
  pinned: false,
  averageWpm: 0,
  addedAt: "2026-12-08T00:00:00Z",
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }));
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  delete document.documentElement.dataset.tutorialOpen;
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  useAppStore.setState(useAppStore.getInitialState(), true);
  delete document.documentElement.dataset.tutorialOpen;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("Modal stack, shortcuts, focus restoration & ColorPicker trap", () => {
  it("tracks top modal accurately and prevents ⌘K / ⌘, from firing over higher modals (P1-9)", async () => {
    vi.spyOn(api, "isDesktop").mockReturnValue(true);
    vi.spyOn(api, "listBooks").mockResolvedValue([
      {
        id: demoBook.id,
        title: demoBook.title,
        author: demoBook.author,
        path: demoBook.path,
        format: demoBook.format,
        coverPath: null,
        currentIndex: 0,
        currentChapter: 0,
        readIndex: 0,
        readChapter: 0,
        typeProgress: 0,
        readProgress: 0,
        totalChars: demoBook.totalChars,
        pinned: false,
        averageWpm: 0,
        addedAt: demoBook.addedAt,
      },
    ]);
    vi.spyOn(api, "loadBook").mockResolvedValue(demoBook);
    vi.spyOn(api, "getSettings").mockResolvedValue({ ...defaultSettings, effectsIntensity: "off" });
    vi.spyOn(api, "getAnalytics").mockResolvedValue(demoAnalytics);
    vi.spyOn(api, "setWindowVibrancy").mockResolvedValue(false);
    vi.spyOn(api, "saveSettings").mockImplementation(async (s) => s);

    render(<App />);

    // Open Settings via button
    const settingsBtn = await screen.findByRole("button", { name: /Open settings/i });
    fireEvent.click(settingsBtn);
    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(isTopModal({ ariaLabelledBy: "settings-title" })).toBe(true);

    // ⌘K opens CommandPalette over SettingsView when SettingsView is top modal
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(await screen.findByRole("dialog", { name: "Command Palette" })).toBeTruthy();
    expect(isTopModal({ ariaLabel: "Command Palette" })).toBe(true);

    // ⌘K toggles CommandPalette closed again
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Command Palette" })).toBeNull());
    expect(isTopModal({ ariaLabelledBy: "settings-title" })).toBe(true);

    // Open Data & Storage -> Delete Entire Library ConfirmationModal (z-[120]) above SettingsView (z-[90])
    fireEvent.click(screen.getByRole("button", { name: "Data & Storage" }));
    fireEvent.click(screen.getByRole("button", { name: /Delete Entire Library/i }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(isTopModal({ ariaLabelledBy: "settings-title" })).toBe(false);
    expect(isTopModal({ ariaLabelledBy: "confirm-dialog-title" })).toBe(true);

    // ⌘, MUST NOT close SettingsView while ConfirmationModal sits above it
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("alertdialog")).toBeTruthy();

    // Cancel ConfirmationModal -> SettingsView is top again -> ⌘, closes SettingsView
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(isTopModal({ ariaLabelledBy: "settings-title" })).toBe(true);
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());

    // Open ProfileEditModal from Analytics tab; ⌘K MUST NOT open CommandPalette over it, and PracticeView/ReaderView stay disabled while Share/Profile/Tutorial are open
    fireEvent.click(screen.getAllByRole("button", { name: "Analytics" })[0]);
    fireEvent.click(await screen.findByRole("button", { name: /Edit Profile/i }));
    expect(await screen.findByRole("dialog", { name: "Edit Profile" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.queryByRole("dialog", { name: "Command Palette" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close profile editor" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit Profile" })).toBeNull());

    // Open ShareCardModal -> ⌘K MUST NOT open CommandPalette over ShareCardModal
    fireEvent.click(screen.getByRole("button", { name: /Share/i }));
    expect(await screen.findByRole("dialog", { name: /Share Typing Passport/i })).toBeTruthy();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.queryByRole("dialog", { name: "Command Palette" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close share dialog" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Share Typing Passport/i })).toBeNull());

    // Switch to Practice tab and verify tutorialOpen disables typing input handling
    fireEvent.click(screen.getAllByRole("button", { name: "Practice" })[0]);
    const practiceInput = await screen.findByRole("textbox", { name: "Typing input" });
    const countScoredChars = () =>
      Array.from(document.querySelectorAll("[data-word-index='0'] span")).filter(
        (el) => el.className.includes("text-[var(--success)]") || el.className.includes("text-[var(--danger)]"),
      ).length;
    expect(countScoredChars()).toBe(0);

    act(() => {
      document.documentElement.dataset.tutorialOpen = "true";
    });
    // Flush MutationObserver microtask + React state commit
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.keyDown(document.body, { key: "a" });
    expect(countScoredChars()).toBe(0);

    // Also verify ⌘K is blocked during tutorial
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.queryByRole("dialog", { name: "Command Palette" })).toBeNull();

    // Closing tutorial re-enables PracticeView typing
    act(() => {
      delete document.documentElement.dataset.tutorialOpen;
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.keyDown(practiceInput, { key: "a" });
    act(() => {
      practiceInput.dispatchEvent(new InputEvent("input", { data: "a", inputType: "insertText", bubbles: true }));
    });
    expect(countScoredChars()).toBeGreaterThan(0);
  });

  it("restores focus to the original opener when simultaneous nested Modals close (P1-10)", async () => {
    const manifest: CatalogManifest = {
      version: 1,
      generatedAt: "2026-12-08T00:00:00Z",
      books: [sampleCatalogBook],
    };
    vi.spyOn(api, "isDesktop").mockReturnValue(true);
    vi.spyOn(api, "fetchCatalog").mockResolvedValue(manifest);

    const onOpenBook = vi.fn();

    function CatalogHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Browse Classics
          </button>
          <CatalogModal
            isOpen={open}
            onClose={() => setOpen(false)}
            desktopReady={true}
            libraryBooks={[sampleLibraryBook]}
            downloadingIds={{}}
            onDownloadBook={vi.fn()}
            onOpenBook={onOpenBook}
          />
        </div>
      );
    }

    render(<CatalogHarness />);
    const opener = screen.getByRole("button", { name: "Browse Classics" });
    opener.focus();
    expect(document.activeElement).toBe(opener);

    fireEvent.click(opener);
    const catalogCard = await screen.findByRole("button", { name: /Pride and Prejudice/i });
    catalogCard.focus();
    fireEvent.click(catalogCard);

    // Detail modal is now open over CatalogModal; click "Open" to close both nested modals simultaneously
    const openBtn = await screen.findByRole("button", { name: "Open" });
    fireEvent.click(openBtn);

    expect(onOpenBook).toHaveBeenCalledWith(42);
    await waitFor(() => expect(hasOpenModal()).toBe(false));
    expect(document.activeElement).toBe(opener);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("moves focus into ColorPicker popover, traps Tab/Shift+Tab inside it, restores on Escape without closing parent Modal, and does not steal focus on outside click (P1-11)", async () => {
    const onModalClose = vi.fn();

    function PickerInModalHarness() {
      const [color, setColor] = useState("#A6DA95");
      return (
        <div>
          <Modal isOpen={true} onClose={onModalClose} ariaLabel="Picker Modal">
            <button type="button">Outside Sibling</button>
            <ColorPicker label="Success Color" value={color} onChange={setColor} />
          </Modal>
        </div>
      );
    }

    render(<PickerInModalHarness />);

    const swatchBtn = screen.getByRole("button", { name: "Choose success color swatch" });
    swatchBtn.focus();
    fireEvent.click(swatchBtn);

    // Opening ColorPicker moves focus into popoverRef (first focusable slider inside popover)
    const svSlider = await screen.findByRole("slider", { name: "Color saturation and brightness" });
    expect(document.activeElement).toBe(svSlider);

    const popover = svSlider.closest('[data-modal-popover="true"]') as HTMLElement;
    const hueSlider = screen.getByRole("slider", { name: "Color hue" });
    const hexInputs = screen.getAllByRole("textbox");
    const popoverHexInput = hexInputs.find((el) => popover.contains(el)) as HTMLInputElement;
    expect(popoverHexInput).toBeTruthy();

    // Shift+Tab on first focusable wraps to last focusable inside popover (hex input)
    fireEvent.keyDown(svSlider, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(popoverHexInput);
    expect(popover.contains(document.activeElement)).toBe(true);

    // Tab on last focusable wraps back to first focusable inside popover (svSlider)
    fireEvent.keyDown(popoverHexInput, { key: "Tab" });
    expect(document.activeElement).toBe(svSlider);

    // Non-edge Tab stays within popover (move to HueSlider manually to verify focus remains trapped)
    hueSlider.focus();
    expect(popover.contains(document.activeElement)).toBe(true);

    // Escape closes ColorPicker popover ONLY (parent Modal stays open!) and restores focus to swatchBtn
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("slider", { name: "Color saturation and brightness" })).toBeNull());
    expect(onModalClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(swatchBtn);

    // Re-open ColorPicker, then click Outside Sibling button -> closes popover WITHOUT stealing focus back to swatchBtn
    fireEvent.click(swatchBtn);
    await screen.findByRole("slider", { name: "Color saturation and brightness" });

    const outsideSibling = screen.getByRole("button", { name: "Outside Sibling" });
    fireEvent.mouseDown(outsideSibling);
    outsideSibling.focus();
    fireEvent.click(outsideSibling);

    await waitFor(() => expect(screen.queryByRole("slider", { name: "Color saturation and brightness" })).toBeNull());
    expect(document.activeElement).toBe(outsideSibling);
    expect(document.activeElement).not.toBe(swatchBtn);
  });

  it("clears data-dismiss-on-escape immediately during ColorPicker AnimatePresence exit so a second Escape closes the parent Modal", async () => {
    const onModalClose = vi.fn();

    function ExitHarness() {
      const [color, setColor] = useState("#A6DA95");
      return (
        <Modal isOpen={true} onClose={onModalClose} ariaLabel="Parent Modal" zIndexClassName="z-[90]">
          <ColorPicker label="Accent Color" value={color} onChange={setColor} />
        </Modal>
      );
    }

    render(<ExitHarness />);

    const swatchBtn = screen.getByRole("button", { name: "Choose accent color swatch" });
    fireEvent.click(swatchBtn);
    await screen.findByRole("slider", { name: "Color saturation and brightness" });
    expect(document.querySelector('[data-dismiss-on-escape="true"]')).not.toBeNull();

    // First Escape closes ColorPicker and must immediately clear data-dismiss-on-escape even while exiting.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onModalClose).not.toHaveBeenCalled();
    expect(document.querySelector('[data-dismiss-on-escape="true"]')).toBeNull();

    // Immediate second Escape (before exit animation finishes) must close the parent Modal.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onModalClose).toHaveBeenCalledTimes(1);
  });

  it("prevents an underlying open ColorPicker (z-[100]) from hijacking Tab or Escape from a higher Modal (z-[120])", async () => {
    const onBaseClose = vi.fn();
    const onHigherClose = vi.fn();

    function LayeredModalHarness() {
      const [color, setColor] = useState("#A6DA95");
      const [higherOpen, setHigherOpen] = useState(false);

      return (
        <div>
          <button type="button" onClick={() => setHigherOpen(true)}>
            Trigger Higher Modal
          </button>
          <Modal isOpen={true} onClose={onBaseClose} ariaLabel="Settings Modal" zIndexClassName="z-[90]">
            <ColorPicker label="Success Color" value={color} onChange={setColor} />
          </Modal>
          <Modal
            isOpen={higherOpen}
            onClose={() => {
              onHigherClose();
              setHigherOpen(false);
            }}
            role="alertdialog"
            ariaLabel="Higher Confirmation"
            zIndexClassName="z-[120]"
          >
            <button type="button">Cancel Action</button>
            <button type="button">Confirm Action</button>
          </Modal>
        </div>
      );
    }

    render(<LayeredModalHarness />);

    // Open ColorPicker inside the z-[90] Modal
    const swatchBtn = screen.getByRole("button", { name: "Choose success color swatch" });
    fireEvent.click(swatchBtn);
    const svSlider = await screen.findByRole("slider", { name: "Color saturation and brightness" });
    expect(document.activeElement).toBe(svSlider);

    // Open the higher z-[120] Modal while ColorPicker is still open underneath
    fireEvent.click(screen.getByRole("button", { name: "Trigger Higher Modal" }));
    const higherDialog = await screen.findByRole("alertdialog", { name: "Higher Confirmation" });

    // Even immediately (and after focusTimer), Tab must NOT be trapped back into ColorPicker
    fireEvent.keyDown(window, { key: "Tab" });
    expect(higherDialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(svSlider);

    // Wait for initial focus timer inside higherDialog and confirm Tab remains inside higherDialog
    await waitFor(() => expect(higherDialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Tab" });
    expect(higherDialog.contains(document.activeElement)).toBe(true);

    // Escape must close the higher z-[120] Modal instead of yielding to ColorPicker underneath
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onHigherClose).toHaveBeenCalledTimes(1);
    expect(onBaseClose).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Higher Confirmation" })).toBeNull());
    // ColorPicker underneath remained open and now regains Escape priority
    expect(screen.getByRole("slider", { name: "Color saturation and brightness" })).toBeTruthy();
  });
});
