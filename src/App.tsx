import { prepareKeyboardSound, wakeKeyboardAudio } from "./lib/keyboard-sound";
import { lazy, Suspense, startTransition, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { LibraryView } from "./components/LibraryView";
import { NebulaBackground } from "./components/NebulaBackground";
import { RainyWindowBackground } from "./components/RainyWindowBackground";
import { SatinHeartBackground } from "./components/SatinHeartBackground";
import { CatCafeScene } from "./components/CatCafeScene";
import { LilyPondScene } from "./components/LilyPondScene";
import { EverfrostBackground } from "./components/EverfrostBackground";
import { Button } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { Modal, hasOpenModal, isTopModal } from "./components/ui/modal";
import { ToastViewport } from "./components/ui/toast";
import {
  BookOpenIcon,
  ChartIcon,
  CloseIcon,
  CommandIcon,
  FlameIcon,
  KeyboardIcon,
  SearchIcon,
  SettingsIcon,
  TrophyIcon,
  UploadIcon,
} from "./components/ui/icons";
import { CommandPalette } from "./components/CommandPalette";
import { CatalogModal } from "./components/CatalogModal";
import { api, runBeforeCloseFlushes } from "./lib/tauri";
import { cn, MOD_KEY } from "./lib/utils";
import { applyTheme, DEFAULT_THEME_NAME, themeMap } from "./theme";
import { BOOK_COMPLETE_THRESHOLD, unlocksForLevel } from "./lib/progression";
import { defaultSettings, useAppStore } from "./store/app-store";
import { OnboardingTutorial } from "./components/OnboardingTutorial";
import { Titlebar } from "./components/Titlebar";
import { useEffectiveEffects } from "./hooks/useEffectiveEffects";
import { ShareCardModal } from "./components/ShareCardModal";
import { ProfileEditModal } from "./components/ProfileEditModal";
import { bookPayload, passportPayload, type ShareCardPayload } from "./lib/share/payloads";
import { resolveKeyboardLayout } from "./lib/keyboard-layouts";

const ReaderView = lazy(() => import("./components/ReaderView").then((m) => ({ default: m.ReaderView })));
const AnalyticsView = lazy(() => import("./components/AnalyticsView").then((m) => ({ default: m.AnalyticsView })));
const AchievementsView = lazy(() => import("./components/AchievementsView").then((m) => ({ default: m.AchievementsView })));
const PracticeView = lazy(() => import("./components/PracticeView").then((m) => ({ default: m.PracticeView })));
const SettingsView = lazy(() => import("./components/SettingsView").then((m) => ({ default: m.SettingsView })));

import type {
  ActiveTab,
  AppSettings,
  BookRecord,
  CatalogBook,
  ParsedBook,
  ProcessKeystrokeBatchInput,
  ProcessKeystrokeBatchResult,
  ProfileProgress,
  UnlockState,
} from "./types";

function fileNameFromPath(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}

function sanitizeSettingsForUnlocks(settings: AppSettings, unlocks: UnlockState): AppSettings {
  let theme = settings.theme;
  if (
    (theme === "dracula" && !unlocks.draculaTheme) ||
    (theme === "nord" && !unlocks.nordTheme) ||
    (theme === "rosewood" && !unlocks.rosewoodTheme) ||
    (theme === "mocha-blush" && !unlocks.mochaBlushTheme)
  ) {
    theme = defaultSettings.theme;
  }

  const font = !unlocks.premiumTypography && settings.font === "fira-code" ? defaultSettings.font : settings.font;
  const smoothCaret = unlocks.smoothCaret ? settings.smoothCaret : false;
  const successColor = unlocks.customSuccessColors ? settings.successColor : defaultSettings.successColor;
  const errorColor = unlocks.customErrorColors ? settings.errorColor : defaultSettings.errorColor;

  return {
    ...settings,
    theme,
    font,
    smoothCaret,
    successColor,
    errorColor,
  };
}

function resolveBookToLoad(
  bookList: BookRecord[],
  selectedBookId: number | null,
  preferredBookId: number | null | undefined,
) {
  const fallbackBookId = bookList.find((book) => book.id > 0)?.id ?? null;
  const hasBook = (bookId: number) => bookList.some((book) => book.id === bookId);

  if (preferredBookId === null) {
    return null;
  }

  if (typeof preferredBookId === "number") {
    return preferredBookId > 0 && hasBook(preferredBookId) ? preferredBookId : fallbackBookId;
  }

  if (selectedBookId !== null && selectedBookId > 0 && hasBook(selectedBookId)) {
    return selectedBookId;
  }

  return fallbackBookId;
}

export default function App() {
  const activeTab = useAppStore((state) => state.activeTab);
  const books = useAppStore((state) => state.books);
  const currentBook = useAppStore((state) => state.currentBook);
  const selectedBookId = useAppStore((state) => state.selectedBookId);
  const selectedChapterIndex = useAppStore((state) => state.selectedChapterIndex);
  const readerMode = useAppStore((state) => state.readerMode);
  const interactionMode = useAppStore((state) => state.interactionMode);
  const settings = useAppStore((state) => state.settings);
  const analytics = useAppStore((state) => state.analytics);
  const desktopReady = useAppStore((state) => state.desktopReady);

  const setDesktopReady = useAppStore((state) => state.setDesktopReady);
  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const setBooks = useAppStore((state) => state.setBooks);
  const setCurrentBook = useAppStore((state) => state.setCurrentBook);
  const setSelectedBookId = useAppStore((state) => state.setSelectedBookId);
  const setSelectedChapterIndex = useAppStore((state) => state.setSelectedChapterIndex);
  const setInteractionMode = useAppStore((state) => state.setInteractionMode);
  const setSettings = useAppStore((state) => state.setSettings);
  const setAnalytics = useAppStore((state) => state.setAnalytics);
  const updateBookTypingProgress = useAppStore((state) => state.updateBookTypingProgress);
  const updateBookReadingProgress = useAppStore((state) => state.updateBookReadingProgress);
  const clearChapterProgress = useAppStore((state) => state.clearChapterProgress);
  const chapterProgressMap = useAppStore((state) => state.chapterProgress);
  const chapterReadProgressMap = useAppStore((state) => state.chapterReadProgress);
  const pushToast = useAppStore((state) => state.pushToast);
  const dismissToast = useAppStore((state) => state.dismissToast);
  const setPracticeDrillKeys = useAppStore((state) => state.setPracticeDrillKeys);
  const setPracticeWeakKeysEnabled = useAppStore((state) => state.setPracticeWeakKeysEnabled);

  const effectiveEffects = useEffectiveEffects();

  const [loadingBookId, setLoadingBookId] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [downloadingCatalogIds, setDownloadingCatalogIds] = useState<Record<string, boolean>>({});
  const downloadingCatalogRef = useRef<Set<string>>(new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [vibrancyActive, setVibrancyActive] = useState(false);
  const [smartDrillNonce, setSmartDrillNonce] = useState(0);
  const [sharePayload, setSharePayload] = useState<ShareCardPayload | null>(null);
  const [profileEditOpen, setProfileEditOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(
    () => typeof document !== "undefined" && document.documentElement.dataset.tutorialOpen === "true",
  );
  const mainScrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const loadBookRequestIdRef = useRef(0);
  const [pendingImports, setPendingImports] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  const reportError = useCallback(
    (message: string) => {
      pushToast({
        id: "app-error",
        variant: "error",
        title: "Something went wrong",
        description: message,
      });
    },
    [pushToast],
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const syncFocus = () => {
      document.documentElement.dataset.windowFocused = !document.hidden && document.hasFocus() ? "true" : "false";
    };
    syncFocus();
    window.addEventListener("focus", syncFocus);
    window.addEventListener("blur", syncFocus);
    document.addEventListener("visibilitychange", syncFocus);
    return () => {
      window.removeEventListener("focus", syncFocus);
      window.removeEventListener("blur", syncFocus);
      document.removeEventListener("visibilitychange", syncFocus);
    };
  }, []);

  useEffect(() => {
    let current = true;
    void prepareKeyboardSound(settings.keyboardSound).catch((error) => {
      if (!current) return;
      if (settings.keyboardSound.startsWith("custom:")) {
        void handleSettingsChange({ ...useAppStore.getState().settings, keyboardSound: "off" });
        return;
      }
      reportError(error instanceof Error ? error.message : "Could not load the keyboard sound.");
    });
    if (settings.keyboardSound === "off") return;
    window.addEventListener("pointerdown", wakeKeyboardAudio, true);
    window.addEventListener("keydown", wakeKeyboardAudio, true);
    return () => {
      current = false;
      window.removeEventListener("pointerdown", wakeKeyboardAudio, true);
      window.removeEventListener("keydown", wakeKeyboardAudio, true);
    };
  }, [settings.keyboardSound, reportError]);

  useEffect(() => {
    const ready = api.isDesktop();
    setDesktopReady(ready);

    if (!ready) {
      let cancelled = false;
      void import("./lib/demo").then(({ demoAnalytics, demoBook, demoSettings }) => {
        if (cancelled) return;
        setBooks([demoBook]);
        setCurrentBook(demoBook);
        setSelectedBookId(demoBook.id);
        setSelectedChapterIndex(demoBook.currentChapter);
        setSettings(demoSettings);
        setAnalytics(demoAnalytics);
      });
      return () => {
        cancelled = true;
      };
    }

    void refreshAll();
  }, []);

  useEffect(() => {
    if (!desktopReady || typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    let closing = false;

    void import("@tauri-apps/api/window")
      .then(async ({ getCurrentWindow }) => {
        if (cancelled) return;
        const win = getCurrentWindow();
        const u = await win.onCloseRequested(async (event) => {
          if (closing) return;
          closing = true;
          event.preventDefault();
          await Promise.race([
            runBeforeCloseFlushes(),
            new Promise<void>((resolve) => setTimeout(resolve, 1500)),
          ]);
          try {
            await win.destroy();
          } catch {
            await win.close().catch(() => {});
          }
        });
        if (cancelled) {
          u();
        } else {
          unlisten = u;
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [desktopReady]);

  useEffect(() => {
    if (settings) {
      applyTheme(settings);
    }
  }, [settings]);

  useEffect(() => {
    const activeTheme = settings?.theme ?? DEFAULT_THEME_NAME;
    const wantVibrancy = activeTheme === "frosted-glass";
    let cancelled = false;

    if (!desktopReady || !wantVibrancy) {
      if (desktopReady) {
        void api.setWindowVibrancy(false).catch(() => {});
      }
      document.documentElement.dataset.vibrancy = wantVibrancy ? "fallback" : "off";
      setVibrancyActive(false);
      return;
    }

    document.documentElement.dataset.vibrancy = "active";
    setVibrancyActive(true);

    void api
      .setWindowVibrancy(true)
      .then((supported) => {
        if (cancelled) return;
        document.documentElement.dataset.vibrancy = supported ? "active" : "fallback";
        setVibrancyActive(supported);
      })
      .catch(() => {
        if (cancelled) return;
        document.documentElement.dataset.vibrancy = "fallback";
        setVibrancyActive(false);
      });

    return () => {
      cancelled = true;
    };
  }, [settings?.theme, desktopReady]);

  useEffect(() => {
    const preventBrowserDrop = (event: DragEvent) => {
      event.preventDefault();
    };
    window.addEventListener("dragover", preventBrowserDrop);
    window.addEventListener("drop", preventBrowserDrop);
    return () => {
      window.removeEventListener("dragover", preventBrowserDrop);
      window.removeEventListener("drop", preventBrowserDrop);
    };
  }, []);

  useEffect(() => {
    if (!desktopReady) {
      return;
    }

    let cancelled = false;
    let unlisten: (() => void) | undefined;
    let unlistenStarted: (() => void) | undefined;
    let unlistenFinished: (() => void) | undefined;

    void (async () => {
      try {
        const uStarted = await getCurrentWebview().listen<string>("import-started", (event) => {
          if (cancelled) return;
          setPendingImports((prev) => (prev.includes(event.payload) ? prev : [...prev, event.payload]));
        });
        if (cancelled) {
          uStarted();
        } else {
          unlistenStarted = uStarted;
        }
      } catch (caught) {
        console.error("Failed to attach import-started listener:", caught);
      }
    })();

    void (async () => {
      try {
        const uFinished = await getCurrentWebview().listen<string>("import-finished", (event) => {
          if (cancelled) return;
          setPendingImports((prev) => prev.filter((p) => p !== event.payload));
        });
        if (cancelled) {
          uFinished();
        } else {
          unlistenFinished = uFinished;
        }
      } catch (caught) {
        console.error("Failed to attach import-finished listener:", caught);
      }
    })();

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (cancelled) {
          return;
        }

        if (event.payload.type === "over") {
          setDraggingFiles(true);
          return;
        }

        if (event.payload.type === "drop") {
          setDraggingFiles(false);
          void handleImportBookPaths(event.payload.paths);
          return;
        }

        setDraggingFiles(false);
      })
      .then((listener) => {
        if (cancelled) {
          listener();
        } else {
          unlisten = listener;
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDraggingFiles(false);
        }
      });

    return () => {
      cancelled = true;
      setDraggingFiles(false);
      unlisten?.();
      unlistenStarted?.();
      unlistenFinished?.();
    };
  }, [desktopReady]);

  const actualBooks = useMemo(
    () =>
      books.filter(
        (book) =>
          book.title.toLowerCase() !== "practice mode" &&
          book.title.toLowerCase() !== "type test" &&
          book.path !== "type-test" &&
          book.path !== "practice",
      ),
    [books],
  );

  const filteredBooks = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      return actualBooks;
    }

    return actualBooks.filter((book) =>
      [book.title, book.author ?? "", fileNameFromPath(book.path), book.format].some((value) =>
        value.toLowerCase().includes(query),
      ),
    );
  }, [actualBooks, searchQuery]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => {
      setTutorialOpen(document.documentElement.dataset.tutorialOpen === "true");
    };
    sync();
    if (typeof MutationObserver !== "function") return;
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-tutorial-open"],
    });
    return () => observer.disconnect();
  }, []);

  // Global keyboard shortcuts (⌘K, ⌘,, ⌘O, ⌘1–4, ⌘F / /)
  useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      const target = event.target as HTMLElement | null;
      const inEditable =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT" || target?.isContentEditable;
      const isTutorialActive = tutorialOpen || document.documentElement.dataset.tutorialOpen === "true";

      if (confirmation || isTutorialActive) {
        return;
      }

      const modalOpen = hasOpenModal();

      if (mod && event.key.toLowerCase() === "k") {
        const allowCommandToggle =
          !modalOpen ||
          (commandOpen && isTopModal({ ariaLabel: "Command Palette" })) ||
          (!commandOpen &&
            (isTopModal({ ariaLabelledBy: "settings-title" }) ||
              isTopModal({ ariaLabelledBy: "session-summary-title" })));
        if (!allowCommandToggle) {
          return;
        }
        event.preventDefault();
        setCommandOpen((prev) => !prev);
        return;
      }

      if (modalOpen) {
        if (
          mod &&
          event.key === "," &&
          settingsOpen &&
          !commandOpen &&
          isTopModal({ ariaLabelledBy: "settings-title" })
        ) {
          event.preventDefault();
          setSettingsOpen(false);
        }
        return;
      }

      if (mod && event.key === ",") {
        event.preventDefault();
        setSettingsOpen((prev) => !prev);
        return;
      }

      if (mod && event.key.toLowerCase() === "o" && desktopReady) {
        event.preventDefault();
        void handleImportBooks();
        return;
      }

      if (mod && !event.shiftKey && !event.altKey) {
        if (event.key === "1") {
          event.preventDefault();
          setCommandOpen(false);
          setSettingsOpen(false);
          setActiveTab("library");
          return;
        }
        if (event.key === "2") {
          event.preventDefault();
          setCommandOpen(false);
          setSettingsOpen(false);
          setActiveTab("type-test");
          return;
        }
        if (event.key === "3") {
          event.preventDefault();
          setCommandOpen(false);
          setSettingsOpen(false);
          setActiveTab("analytics");
          return;
        }
        if (event.key === "4") {
          event.preventDefault();
          setCommandOpen(false);
          setSettingsOpen(false);
          setActiveTab("achievements");
          return;
        }
        if (event.key.toLowerCase() === "f" && activeTab === "library") {
          event.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
          return;
        }
      }

      if (!mod && !inEditable && event.key === "/" && activeTab === "library") {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [activeTab, commandOpen, confirmation, desktopReady, setActiveTab, settingsOpen, tutorialOpen]);

  async function refreshAll({ preferredBookId }: { preferredBookId?: number | null } = {}) {
    try {
      const [bookList, nextSettings, nextAnalytics] = await Promise.all([
        api.listBooks(),
        api.getSettings(),
        api.getAnalytics(),
      ]);

      startTransition(() => {
        setBooks(bookList);
        setSettings(nextSettings);
        setAnalytics(nextAnalytics);
      });

      const currentSelectedBookId = useAppStore.getState().selectedBookId;
      const bookToLoad = resolveBookToLoad(bookList, currentSelectedBookId, preferredBookId);

      if (bookToLoad !== null) {
        if (useAppStore.getState().currentBook === null) {
          void loadBook(bookToLoad, false);
        } else {
          await loadBook(bookToLoad, false);
        }
      } else {
        loadBookRequestIdRef.current += 1;
        setLoadingBookId(null);
        setCurrentBook(null);
        setSelectedBookId(null);
        setSelectedChapterIndex(0);
      }
    } catch (caught) {
      reportError(caught instanceof Error ? caught.message : "Failed to load application state.");
    }
  }

  async function loadBook(bookId: number, switchToReader = true, modeOverride?: "type" | "read") {
    const requestId = ++loadBookRequestIdRef.current;

    if (modeOverride && settings) {
      void handleSettingsChange({ ...settings, interactionMode: modeOverride });
      setInteractionMode(modeOverride);
    }

    if (!desktopReady) {
      const { demoBook } = await import("./lib/demo");
      if (loadBookRequestIdRef.current !== requestId) {
        return;
      }
      if (bookId === demoBook.id) {
        const state = useAppStore.getState();
        const liveBook = state.books.find((b) => b.id === bookId) ?? demoBook;
        const resolvedBook: ParsedBook = {
          ...demoBook,
          ...liveBook,
          chapters: demoBook.chapters,
        };
        const mode = modeOverride ?? state.interactionMode;
        const rawChapter =
          mode === "read"
            ? resolvedBook.readChapter > 0 || resolvedBook.readIndex > 0
              ? resolvedBook.readChapter
              : resolvedBook.currentChapter
            : resolvedBook.currentChapter;
        const maxChapter = Math.max(0, resolvedBook.chapters.length - 1);
        setCurrentBook(resolvedBook);
        setSelectedBookId(bookId);
        setSelectedChapterIndex(Math.min(Math.max(0, rawChapter), maxChapter));
        if (switchToReader) {
          setActiveTab("reader");
        }
      }
      return;
    }

    try {
      setLoadingBookId(bookId);
      clearChapterProgress();
      const book = await api.loadBook(bookId);
      if (loadBookRequestIdRef.current !== requestId) {
        return;
      }
      startTransition(() => {
        setCurrentBook(book as ParsedBook);
        setSelectedBookId(book.id);
        const mode = modeOverride ?? useAppStore.getState().interactionMode;
        const rawChapter =
          mode === "read"
            ? book.readChapter > 0 || book.readIndex > 0
              ? book.readChapter
              : book.currentChapter
            : book.currentChapter;
        const maxChapter = Math.max(0, book.chapters.length - 1);
        setSelectedChapterIndex(Math.min(Math.max(0, rawChapter), maxChapter));
        if (switchToReader) {
          setActiveTab("reader");
        }
      });
    } catch (caught) {
      if (loadBookRequestIdRef.current !== requestId) {
        return;
      }
      reportError(caught instanceof Error ? caught.message : "Failed to load book.");
    } finally {
      if (loadBookRequestIdRef.current === requestId) {
        setLoadingBookId(null);
      }
    }
  }

  async function handleImportBooks() {
    if (!desktopReady) {
      return;
    }
    const toastId = pushToast({ variant: "loading", title: "Importing books…" });
    try {
      setBusyAction("Importing books…");
      const imported = await api.importBooks();
      await refreshAll();
      if (imported && imported.length > 0) {
        pushToast({
          variant: "success",
          title: `Imported ${imported.length} ${imported.length === 1 ? "book" : "books"}`,
        });
      }
    } catch (caught) {
      await refreshAll();
      reportError(caught instanceof Error ? caught.message : "Failed to import books.");
    } finally {
      dismissToast(toastId);
      setBusyAction(null);
    }
  }

  async function handleImportBookPaths(paths: string[]) {
    if (!desktopReady || paths.length === 0) {
      return;
    }
    const toastId = pushToast({ variant: "loading", title: "Importing dropped books…" });
    try {
      setBusyAction("Importing dropped books…");
      const imported = await api.importBookPaths(paths);
      await refreshAll();
      setActiveTab("library");
      if (imported && imported.length > 0) {
        pushToast({
          variant: "success",
          title: `Added ${imported.length} ${imported.length === 1 ? "book" : "books"} to your library`,
        });
      }
    } catch (caught) {
      await refreshAll();
      reportError(caught instanceof Error ? caught.message : "Failed to import dropped books.");
    } finally {
      dismissToast(toastId);
      setBusyAction(null);
    }
  }

  async function handleDownloadCatalogBook(entry: CatalogBook) {
    if (!desktopReady || downloadingCatalogRef.current.has(entry.id)) {
      return;
    }

    downloadingCatalogRef.current.add(entry.id);
    setDownloadingCatalogIds((prev) => ({ ...prev, [entry.id]: true }));

    try {
      const imported = await api.downloadCatalogBook(entry.id);
      const nextBooks = await api.listBooks();
      setBooks(nextBooks);
      pushToast({
        variant: "success",
        title: `Added “${imported.title}”`,
        description: "Ready to read and type in your library.",
        actionLabel: "Open",
        onAction: () => {
          setCatalogOpen(false);
          void loadBook(imported.id, true);
        },
      });
    } catch (caught) {
      reportError(caught instanceof Error ? caught.message : `Failed to download “${entry.title}”.`);
    } finally {
      downloadingCatalogRef.current.delete(entry.id);
      setDownloadingCatalogIds((prev) => {
        const next = { ...prev };
        delete next[entry.id];
        return next;
      });
    }
  }

  /** Applies settings optimistically and persists them. Resolves false if saving failed. */
  const handleSettingsChange = useCallback(
    async (nextSettings: AppSettings): Promise<boolean> => {
      setSettings(nextSettings);
      if (!useAppStore.getState().desktopReady) {
        return true;
      }

      try {
        const saved = await api.saveSettings(nextSettings);
        setSettings(saved);
        return true;
      } catch (caught) {
        reportError(caught instanceof Error ? caught.message : "Failed to save settings.");
        return false;
      }
    },
    [reportError, setSettings],
  );

  const handleBackToLibrary = useCallback(() => setActiveTab("library"), [setActiveTab]);
  const handleOpenSettings = useCallback(() => setSettingsOpen(true), []);
  const handleOpenCommandPalette = useCallback(() => setCommandOpen(true), []);
  const handleToggleMenu = useCallback(() => setMenuOpen((current) => !current), []);
  const handleCloseMenu = useCallback(() => setMenuOpen(false), []);
  const handleReaderOpenTab = useCallback(
    (tab: ActiveTab) => {
      setActiveTab(tab);
      setMenuOpen(false);
    },
    [setActiveTab],
  );

  async function syncSettingsWithCurrentUnlocks() {
    const latestState = useAppStore.getState();
    const latestUnlocks = latestState.analytics?.profile.unlocks ?? unlocksForLevel(1);
    const sanitized = sanitizeSettingsForUnlocks(latestState.settings, latestUnlocks);
    if (
      sanitized.theme !== latestState.settings.theme ||
      sanitized.font !== latestState.settings.font ||
      sanitized.smoothCaret !== latestState.settings.smoothCaret ||
      sanitized.successColor !== latestState.settings.successColor ||
      sanitized.errorColor !== latestState.settings.errorColor
    ) {
      await handleSettingsChange(sanitized);
    }
  }

  const openBookShare = useCallback(async (book: BookRecord) => {
    let coverUrl: string | null = null;
    if (book.coverPath && api.isDesktop()) {
      try {
        coverUrl = await api.getBookCover(book.coverPath);
      } catch {
        coverUrl = null;
      }
    }
    setSharePayload(bookPayload(book, useAppStore.getState().analytics, coverUrl));
  }, []);

  const openPassportShare = useCallback(() => {
    const state = useAppStore.getState();
    setSharePayload(passportPayload(state.analytics, state.settings, resolveKeyboardLayout(state.settings)));
  }, []);

  /** Persists the profile; throws on failure so the editor stays open with the draft intact. */
  async function handleProfileSave(profile: { username: string; profileBio: string }) {
    const current = useAppStore.getState().settings;
    const saved = await handleSettingsChange({ ...current, ...profile });
    if (!saved) {
      throw new Error("Failed to save profile.");
    }
    pushToast({ variant: "success", title: "Profile updated", durationMs: 2000 });
  }

  const handleProgress = useCallback(
    async (bookId: number, currentIndex: number, currentChapter: number, progress?: number) => {
      const state = useAppStore.getState();
      const existingBook = state.books.find((b) => b.id === bookId);
      const nextBookProgress = progress ?? existingBook?.typeProgress ?? 0;
      if (
        existingBook &&
        existingBook.typeProgress < BOOK_COMPLETE_THRESHOLD &&
        nextBookProgress >= BOOK_COMPLETE_THRESHOLD
      ) {
        const finishedBook = { ...existingBook, typeProgress: nextBookProgress };
        pushToast({
          id: `book-complete-${bookId}`,
          variant: "success",
          title: `You finished typing ${existingBook.title}!`,
          description: "Celebrate it with a shareable milestone card.",
          actionLabel: "Share",
          onAction: () => {
            const latest = useAppStore.getState().books.find((b) => b.id === bookId) ?? finishedBook;
            void openBookShare(latest);
          },
          durationMs: 12000,
        });
      }
      updateBookTypingProgress(bookId, currentIndex, currentChapter, progress);

      if (!state.desktopReady) {
        return;
      }
      try {
        await api.updateProgress(bookId, currentIndex, currentChapter, progress);
      } catch (caught) {
        reportError(caught instanceof Error ? caught.message : "Failed to save progress.");
      }
    },
    [openBookShare, pushToast, reportError, updateBookTypingProgress],
  );

  const handleReadProgress = useCallback(
    async (bookId: number, readIndex: number, readChapter: number, progress?: number) => {
      const state = useAppStore.getState();
      updateBookReadingProgress(bookId, readIndex, readChapter, progress);

      if (!state.desktopReady) {
        return;
      }
      try {
        await api.updateReadProgress(bookId, readIndex, readChapter, progress);
      } catch (caught) {
        reportError(caught instanceof Error ? caught.message : "Failed to save reading progress.");
      }
    },
    [reportError, updateBookReadingProgress],
  );

  async function handleProcessBatch(payload: ProcessKeystrokeBatchInput): Promise<ProcessKeystrokeBatchResult> {
    if (!desktopReady) {
      return {
        bufferedEvents: payload.events.length,
      };
    }

    try {
      const result = await api.processKeystrokeBatch(payload);
      if (result.savedSession) {
        const [bookList, nextAnalytics] = await Promise.all([api.listBooks(), api.getAnalytics()]);
        startTransition(() => {
          setBooks(bookList);
          setAnalytics(nextAnalytics);
        });
      }
      return result;
    } catch (caught) {
      throw caught;
    }
  }

  async function handleRenameBook(bookId: number, title: string) {
    try {
      await api.renameBook(bookId, title);
      await refreshAll({ preferredBookId: useAppStore.getState().selectedBookId });
      pushToast({ variant: "success", title: "Book renamed" });
    } catch (caught) {
      reportError(caught instanceof Error ? caught.message : "Failed to rename book.");
      throw caught;
    }
  }

  async function handleUpdateCover(bookId: number, imageDataBase64: string) {
    const toastId = pushToast({ variant: "loading", title: "Updating cover…" });
    try {
      setBusyAction("Updating cover…");
      await api.updateBookCover(bookId, imageDataBase64);
      await refreshAll({ preferredBookId: useAppStore.getState().selectedBookId });
      pushToast({ variant: "success", title: imageDataBase64 ? "Cover updated" : "Custom cover removed" });
    } catch (caught) {
      reportError(caught instanceof Error ? caught.message : "Failed to update book cover.");
      throw caught;
    } finally {
      dismissToast(toastId);
      setBusyAction(null);
    }
  }

  async function handleTogglePinned(bookId: number, pinned: boolean) {
    try {
      await api.setBookPinned(bookId, pinned);
      await refreshAll({ preferredBookId: useAppStore.getState().selectedBookId });
    } catch (caught) {
      reportError(caught instanceof Error ? caught.message : "Failed to update pinned state.");
    }
  }

  async function handleDeleteBook(bookId: number) {
    const book = books.find((item) => String(item.id) === String(bookId));
    if (!book) {
      reportError(`Could not find book with ID ${bookId} in the library.`);
      return;
    }

    setConfirmation({
      title: "Delete Book",
      message: `Are you sure you want to remove “${book.title}” from your library? Your lifetime typing stats and achievements will be preserved.`,
      confirmLabel: "Delete Book",
      onConfirm: async () => {
        try {
          setBusyAction("Deleting book…");
          await api.deleteBook(Number(bookId));
          const currentSelected = useAppStore.getState().selectedBookId;
          const deletedActive = String(currentSelected) === String(bookId);
          const nextSelected = deletedActive ? null : currentSelected;
          if (deletedActive) {
            clearChapterProgress();
            setCurrentBook(null);
            setSelectedBookId(null);
            setSelectedChapterIndex(0);
            setActiveTab("library");
          }
          await refreshAll({ preferredBookId: nextSelected });
          pushToast({ variant: "info", title: `Removed “${book.title}”` });
        } catch (caught) {
          reportError(caught instanceof Error ? caught.message : "Failed to delete book.");
        } finally {
          setBusyAction(null);
          setConfirmation(null);
        }
      },
    });
  }

  async function handleExportDatabase() {
    try {
      setBusyAction("Exporting database…");
      if (!(await api.exportDatabase())) return;
      pushToast({ variant: "success", title: "Database backup exported" });
    } catch (caught) {
      reportError(caught instanceof Error ? caught.message : "Failed to export the database.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportDatabase() {
    try {
      setBusyAction("Importing database…");
      if (!(await api.importDatabase())) return;
      setCatalogOpen(false);
      downloadingCatalogRef.current.clear();
      setDownloadingCatalogIds({});
      clearChapterProgress();
      await refreshAll();
      await syncSettingsWithCurrentUnlocks();
      setActiveTab("library");
      pushToast({ variant: "success", title: "Database backup restored" });
    } catch (caught) {
      reportError(caught instanceof Error ? caught.message : "Failed to import the database.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleClearSessionHistory() {
    setConfirmation({
      title: "Clear Session History",
      message: "Are you sure you want to clear all typing session history? Your books will remain, but your stats, achievements, and XP level will reset.",
      confirmLabel: "Clear History",
      onConfirm: async () => {
        try {
          setBusyAction("Clearing session history…");
          await api.clearSessionHistory();
          await refreshAll({ preferredBookId: useAppStore.getState().selectedBookId });
          await syncSettingsWithCurrentUnlocks();
          pushToast({ variant: "info", title: "Session history cleared" });
        } catch (caught) {
          reportError(caught instanceof Error ? caught.message : "Failed to clear session history.");
        } finally {
          setBusyAction(null);
          setConfirmation(null);
        }
      },
    });
  }

  async function handleDeleteLibrary() {
    setConfirmation({
      title: "Delete Entire Library",
      message: "This will permanently remove all books, typing sessions, and analytics. This action cannot be undone.",
      confirmLabel: "Delete Everything",
      onConfirm: async () => {
        try {
          setBusyAction("Deleting library…");
          await api.deleteLibrary();
          setCatalogOpen(false);
          downloadingCatalogRef.current.clear();
          setDownloadingCatalogIds({});
          clearChapterProgress();
          setCurrentBook(null);
          setSelectedBookId(null);
          setSelectedChapterIndex(0);
          setActiveTab("library");
          await refreshAll({ preferredBookId: null });
          await syncSettingsWithCurrentUnlocks();
          pushToast({ variant: "info", title: "Library reset complete" });
        } catch (caught) {
          reportError(caught instanceof Error ? caught.message : "Failed to delete the library.");
        } finally {
          setBusyAction(null);
          setConfirmation(null);
        }
      },
    });
  }

  const handleStartSmartDrill = useCallback(
    (customKeys?: string[]) => {
      setPracticeDrillKeys(customKeys && customKeys.length > 0 ? customKeys : null);
      setPracticeWeakKeysEnabled(true);
      if (settings.practiceWordBankType === "smart") {
        void handleSettingsChange({ ...settings, practiceWordBankType: "medium" });
      }
      setSmartDrillNonce((prev) => prev + 1);
      setActiveTab("type-test");
    },
    [settings, setActiveTab, setPracticeDrillKeys, setPracticeWeakKeysEnabled],
  );

  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [activeTab]);

  const theme = settings ? (themeMap[settings.theme] ?? themeMap[DEFAULT_THEME_NAME]) : themeMap[DEFAULT_THEME_NAME];
  const showWindowShell = activeTab !== "reader";
  const shellBackgroundDensity =
    activeTab === "reader" ? 0 : effectiveEffects === "off" ? 0 : effectiveEffects === "subtle" ? 0.35 : 1;

  return (
    <div
      className={cn(
        vibrancyActive && (settings?.theme ?? DEFAULT_THEME_NAME) === "frosted-glass"
          ? "bg-[var(--window-bg)]"
          : "bg-[var(--bg)]",
        "flex h-screen flex-col overflow-hidden text-[var(--text)] transition-colors duration-500",
      )}
      style={{
        backgroundImage:
          settings?.theme === "cat-cafe" ? 'url("/cat-cafe/wall.png")' :
          settings?.theme === "lily-pond" ? 'url("/lily-pond/wall.png")' :
          settings?.theme === "e-paper" ||
          settings?.theme === "nebula-drift" ||
          settings?.theme === "rainy-window" ||
          settings?.theme === "satin-heart" ||
          settings?.theme === "everfrost-silence"
            ? "var(--paper-desktop, none)"
            : (settings?.theme ?? DEFAULT_THEME_NAME) === "frosted-glass"
              ? vibrancyActive
                ? "linear-gradient(180deg, rgba(255, 255, 255, 0.03) 0%, transparent 18%)"
                : "radial-gradient(circle at 24% 28%, rgba(82, 82, 91, 0.22), transparent 44%), radial-gradient(circle at 78% 76%, rgba(63, 63, 70, 0.18), transparent 42%)"
              : `radial-gradient(circle at top left, ${theme.accentSoft}, transparent 26%), radial-gradient(circle at bottom right, ${theme.panelSoft}, transparent 22%)`,
      }}
    >
      {(settings?.theme ?? DEFAULT_THEME_NAME) === "frosted-glass" && (
        <div className="obsidian-etched-grain" aria-hidden="true" />
      )}
      {settings?.theme === "nebula-drift" && <NebulaBackground density={shellBackgroundDensity} />}
      {settings?.theme === "rainy-window" && (
        <RainyWindowBackground
          density={shellBackgroundDensity}
          showLightning={effectiveEffects === "full" && activeTab !== "reader"}
        />
      )}
      {settings?.theme === "satin-heart" && <SatinHeartBackground density={shellBackgroundDensity} />}
      {settings?.theme === "everfrost-silence" && <EverfrostBackground density={shellBackgroundDensity} />}

      {settings?.theme === "cat-cafe" && <CatCafeScene occluded={activeTab === "reader"} />}
      {settings?.theme === "lily-pond" && <LilyPondScene interactive={activeTab !== "reader"} />}
      <Titlebar />

      <div
        ref={mainScrollRef}
        className={cn(
          "relative z-10 flex-1 min-h-0",
          settings?.theme === "cat-cafe" && "cafe-workspace",
          settings?.theme === "lily-pond" && "pond-workspace",
          activeTab === "reader"
            ? "flex flex-col overflow-hidden"
            : cn(
                "workspace-pages overflow-y-auto overflow-x-hidden overscroll-contain px-4 pb-6 md:px-6 md:pb-8",
                desktopReady ? "pt-2 md:pt-3" : "pt-5",
              ),
        )}
      >
        {showWindowShell && (
          <WindowShell
            activeTab={activeTab}
            themeName={settings?.theme ?? DEFAULT_THEME_NAME}
            profile={analytics?.profile ?? null}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            searchInputRef={searchInputRef}
            onOpenTab={(tab) => setActiveTab(tab)}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenCommandPalette={() => setCommandOpen(true)}
          />
        )}

        <main
          className={cn(
            "relative",
            activeTab === "reader" ? "flex h-full flex-col overflow-hidden" : "mx-auto mt-5 max-w-[1480px]",
          )}
        >
          {activeTab === "library" && (
            <LibraryView
              books={filteredBooks}
              allBooksCount={actualBooks.length}
              currentBookId={selectedBookId}
              loadingBookId={loadingBookId}
              desktopReady={desktopReady}
              draggingFiles={draggingFiles}
              pendingImports={pendingImports}
              searchQuery={searchQuery}
              onClearSearch={() => setSearchQuery("")}
              themeName={settings?.theme ?? DEFAULT_THEME_NAME}
              onImportBooks={() => void handleImportBooks()}
              onBrowseCatalog={() => setCatalogOpen(true)}
              onOpenBook={(bookId, mode) => void loadBook(bookId, true, mode)}
              onRenameBook={handleRenameBook}
              onUpdateCover={handleUpdateCover}
              onTogglePinned={handleTogglePinned}
              onDeleteBook={handleDeleteBook}
              onShareBook={(book) => void openBookShare(book)}
            />
          )}

          <Suspense fallback={null}>
            {activeTab === "analytics" && (
              <AnalyticsView
                analytics={analytics}
                settings={settings}
                onOpenTab={setActiveTab}
                onStartSmartDrill={handleStartSmartDrill}
                onEditProfile={() => setProfileEditOpen(true)}
                onSharePassport={openPassportShare}
              />
            )}

            {activeTab === "achievements" && (
              <AchievementsView
                earnedAwards={analytics?.achievements ?? []}
                analytics={analytics}
                onShare={setSharePayload}
              />
            )}

            {activeTab === "type-test" && settings && (
              <PracticeView
                mode={activeTab}
                settings={settings}
                analytics={analytics}
                desktopReady={desktopReady}
                processBatch={handleProcessBatch}
                onSettingsChange={handleSettingsChange}
                onError={reportError}
                disabled={
                  settingsOpen ||
                  commandOpen ||
                  catalogOpen ||
                  profileEditOpen ||
                  Boolean(sharePayload) ||
                  tutorialOpen ||
                  Boolean(confirmation)
                }
                smartDrillNonce={smartDrillNonce}
              />
            )}

            {activeTab === "reader" && currentBook && settings && (
              <ReaderView
                book={currentBook}
                chapterIndex={selectedChapterIndex}
                readerMode={readerMode}
                interactionMode={interactionMode}
                settings={settings}
                analytics={analytics}
                desktopReady={desktopReady}
                loadingBook={loadingBookId !== null}
                chapterProgressMap={chapterProgressMap}
                chapterReadProgressMap={chapterReadProgressMap}
                onBackToLibrary={handleBackToLibrary}
                onChapterChange={setSelectedChapterIndex}
                onInteractionModeChange={setInteractionMode}
                onSettingsChange={handleSettingsChange}
                onOpenSettings={handleOpenSettings}
                onOpenCommandPalette={handleOpenCommandPalette}
                menuOpen={menuOpen}
                onToggleMenu={handleToggleMenu}
                onCloseMenu={handleCloseMenu}
                onOpenTab={handleReaderOpenTab}
                onProgress={handleProgress}
                onReadProgress={handleReadProgress}
                onProcessBatch={handleProcessBatch}
                onError={reportError}
                disabled={
                  settingsOpen ||
                  commandOpen ||
                  catalogOpen ||
                  profileEditOpen ||
                  Boolean(sharePayload) ||
                  tutorialOpen ||
                  Boolean(confirmation)
                }
              />
            )}
          </Suspense>

          {activeTab === "reader" && !currentBook && (
            <Card className="mx-auto mt-10 max-w-xl p-10 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <BookOpenIcon size={22} />
              </div>
              <h2 className="mt-5 text-2xl font-semibold">No Book Selected</h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-muted)]">
                Choose a book from your library or import an EPUB, Markdown, TXT, or PDF file to start reading and typing.
              </p>
              <div className="mt-6 flex justify-center gap-3">
                <Button onClick={() => setActiveTab("library")}>Open Library</Button>
                {desktopReady && (
                  <Button variant="secondary" onClick={() => void handleImportBooks()}>
                    Import Book
                  </Button>
                )}
              </div>
            </Card>
          )}
        </main>
      </div>

      {/* Global Drag-and-Drop Overlay across all screens */}
      {draggingFiles && (
        <div className="pointer-events-none fixed inset-0 z-[130] flex items-center justify-center bg-[color-mix(in_srgb,var(--bg)_72%,transparent)] p-8 backdrop-blur-md animate-fade-in">
          <div className="flex w-full max-w-lg flex-col items-center rounded-[32px] border-2 border-dashed border-[var(--accent)] bg-[var(--panel-popout)] p-10 text-center shadow-2xl">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <UploadIcon size={26} />
            </div>
            <h3 className="mt-5 text-2xl font-semibold">Drop to Import Books</h3>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              Release EPUB, PDF, Markdown, or TXT files anywhere to add them to your library.
            </p>
          </div>
        </div>
      )}

      {settings && settingsOpen && (
        <Suspense fallback={null}>
          <SettingsView
            isOpen={settingsOpen}
            settings={settings}
            profile={analytics?.profile ?? null}
            desktopReady={desktopReady}
            onClose={() => setSettingsOpen(false)}
            onChange={handleSettingsChange}
            onExportDatabase={() => void handleExportDatabase()}
            onImportDatabase={() => void handleImportDatabase()}
            onClearSessionHistory={() => void handleClearSessionHistory()}
            onDeleteLibrary={() => void handleDeleteLibrary()}
            onRefresh={() => refreshAll()}
            onEditProfile={() => setProfileEditOpen(true)}
          />
        </Suspense>
      )}

      <CommandPalette
        isOpen={commandOpen}
        onClose={() => setCommandOpen(false)}
        books={actualBooks}
        currentBook={currentBook}
        activeTab={activeTab}
        settings={settings}
        profile={analytics?.profile ?? null}
        desktopReady={desktopReady}
        onNavigateTab={(tab) => {
          setSettingsOpen(false);
          setActiveTab(tab);
        }}
        onOpenBook={(bookId) => {
          setSettingsOpen(false);
          void loadBook(bookId, true);
        }}
        onSelectChapter={(idx) => setSelectedChapterIndex(idx)}
        onOpenSettings={() => setSettingsOpen(true)}
        onImportBooks={() => void handleImportBooks()}
        onBrowseCatalog={() => {
          setSettingsOpen(false);
          setCatalogOpen(true);
        }}
        onStartSmartDrill={() => {
          setSettingsOpen(false);
          handleStartSmartDrill();
        }}
        onSettingsChange={handleSettingsChange}
      />

      <CatalogModal
        isOpen={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        desktopReady={desktopReady}
        libraryBooks={actualBooks}
        downloadingIds={downloadingCatalogIds}
        onDownloadBook={handleDownloadCatalogBook}
        onOpenBook={(bookId) => void loadBook(bookId, true)}
      />

      {confirmation && (
        <ConfirmationModal
          title={confirmation.title}
          message={confirmation.message}
          confirmLabel={confirmation.confirmLabel}
          onConfirm={confirmation.onConfirm}
          onCancel={() => setConfirmation(null)}
          isLoading={!!busyAction}
        />
      )}

      <ProfileEditModal
        isOpen={profileEditOpen}
        username={settings?.username ?? ""}
        bio={settings?.profileBio ?? ""}
        onClose={() => setProfileEditOpen(false)}
        onSave={handleProfileSave}
      />

      <ShareCardModal payload={sharePayload} onClose={() => setSharePayload(null)} />

      <ToastViewport />
      <OnboardingTutorial />
    </div>
  );
}

interface WindowShellProps {
  activeTab: ActiveTab;
  themeName: string;
  profile: ProfileProgress | null;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement>;
  onOpenTab: (tab: ActiveTab) => void;
  onOpenSettings: () => void;
  onOpenCommandPalette: () => void;
}

function WindowShell({
  activeTab,
  themeName,
  profile,
  searchQuery,
  setSearchQuery,
  searchInputRef,
  onOpenTab,
  onOpenSettings,
  onOpenCommandPalette,
}: WindowShellProps) {
  return (
    <div className="mx-auto max-w-[1480px]">
      <div className="workspace-navigation relative z-20 rounded-[28px] px-3 py-2.5 backdrop-blur-2xl liquid-glass">
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
          {/* Left: Inline Desktop Pill Navigation */}
          <nav
            id="tutorial-nav-pills"
            aria-label="Primary navigation"
            className="flex max-w-full flex-wrap items-center justify-center gap-1 rounded-[24px] border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_72%,transparent)] p-1 sm:flex-nowrap sm:rounded-full"
          >
            <NavPill
              active={activeTab === "library"}
              onClick={() => onOpenTab("library")}
              icon={<BookOpenIcon size={15} />}
              shortcut={`${MOD_KEY}1`}
            >
              Library
            </NavPill>
            <NavPill
              active={activeTab === "type-test"}
              onClick={() => onOpenTab("type-test")}
              icon={<KeyboardIcon size={15} />}
              shortcut={`${MOD_KEY}2`}
            >
              Practice
            </NavPill>
            <NavPill
              active={activeTab === "analytics"}
              onClick={() => onOpenTab("analytics")}
              icon={<ChartIcon size={15} />}
              shortcut={`${MOD_KEY}3`}
            >
              Analytics
            </NavPill>
            <NavPill
              active={activeTab === "achievements"}
              onClick={() => onOpenTab("achievements")}
              icon={<TrophyIcon size={15} />}
              shortcut={`${MOD_KEY}4`}
            >
              Achievements
            </NavPill>
          </nav>

          {/* Center: Contextual Search in Library */}
          {activeTab === "library" && (
            <label
              className={cn(
                "flex min-w-[220px] flex-1 max-w-[440px] items-center gap-2.5 rounded-full border border-[var(--border)] px-4 py-2 text-sm transition focus-within:border-[var(--accent)]",
                themeName === "frosted-glass"
                  ? "bg-white/[0.045]"
                  : "bg-[color-mix(in_srgb,var(--panel-soft)_78%,transparent)]",
              )}
            >
              <SearchIcon size={15} className="shrink-0 text-[var(--text-muted)]" />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && searchQuery) {
                    event.preventDefault();
                    event.stopPropagation();
                    setSearchQuery("");
                  }
                }}
                placeholder="Search title, author, or format…"
                className="w-full bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--text-muted)]"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="shrink-0 rounded-full p-0.5 text-[var(--text-muted)] transition hover:bg-[var(--panel)] hover:text-[var(--text)]"
                >
                  <CloseIcon size={14} />
                </button>
              ) : (
                <kbd className="hidden shrink-0 rounded-md border border-[var(--border)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)] xl:inline-block">
                  {`${MOD_KEY}F`}
                </kbd>
              )}
            </label>
          )}

          {/* Right: Command Palette + Profile Badge + Settings */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="Command Palette"
              title={`Command Palette (${MOD_KEY}K)`}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_78%,transparent)] px-3 text-xs font-medium text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
            >
              <CommandIcon size={13} />
              <span>K</span>
            </button>

            {profile && (
              <button
                type="button"
                onClick={() => onOpenTab("analytics")}
                title={`${profile.title} · ${Math.round(profile.progressToNextLevel * 100)}% to Level ${profile.level + 1}`}
                className="hidden sm:inline-flex h-9 items-center gap-2.5 rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_78%,transparent)] px-3.5 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)]"
              >
                <span>Lvl {profile.level}</span>
                {profile.streakDays > 0 && (
                  <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                    <FlameIcon size={13} />
                    {profile.streakDays}d
                  </span>
                )}
                {profile.restedWordsAvailable > 0 && (
                  <span
                    title={`${profile.restedWordsAvailable} rested words remaining (2x XP)`}
                    className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]"
                  >
                    2x XP
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              id="tutorial-menu-button"
              onClick={onOpenSettings}
              aria-label={`Open settings (${MOD_KEY},)`}
              title={`Settings (${MOD_KEY},)`}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)] text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <SettingsIcon size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function NavPill({
  active,
  icon,
  shortcut,
  children,
  onClick,
}: {
  active: boolean;
  icon: ReactNode;
  shortcut: string;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${String(children)} (${shortcut})`}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1.5 text-xs font-semibold transition-all duration-200 sm:gap-2 sm:px-3.5",
        active
          ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm"
          : "text-[var(--text-muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]",
      )}
    >
      {icon}
      <span>{children}</span>
    </button>
  );
}

function ConfirmationModal({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  isLoading,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  isLoading?: boolean;
}) {
  return (
    <Modal
      isOpen={true}
      onClose={() => {
        if (!isLoading) onCancel();
      }}
      role="alertdialog"
      ariaLabelledBy="confirm-dialog-title"
      zIndexClassName="z-[120]"
      panelClassName="w-full max-w-md p-7"
    >
      <h3 id="confirm-dialog-title" className="text-xl font-semibold text-[var(--text)]">
        {title}
      </h3>
      <p className="mt-3 break-words text-sm leading-relaxed text-[var(--text-muted)]">{message}</p>
      <div className="mt-7 flex items-center justify-end gap-3">
        <Button variant="ghost" onClick={onCancel} className="h-10 px-5" disabled={isLoading}>
          Cancel
        </Button>
        <Button variant="danger" onClick={() => void onConfirm()} className="h-10 px-5" disabled={isLoading}>
          {isLoading ? "Processing…" : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
