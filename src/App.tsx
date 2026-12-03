import { lazy, Suspense, startTransition, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { LibraryView } from "./components/LibraryView";
import { NebulaBackground } from "./components/NebulaBackground";
import { RainyWindowBackground } from "./components/RainyWindowBackground";
import { SatinHeartBackground } from "./components/SatinHeartBackground";
import { EverfrostBackground } from "./components/EverfrostBackground";
import { Button } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { demoAnalytics, demoBook, demoSettings } from "./lib/demo";
import { api } from "./lib/tauri";
import { cn } from "./lib/utils";
import { applyTheme, DEFAULT_THEME_NAME, themeMap } from "./theme";
import { useAppStore } from "./store/app-store";
import { OnboardingTutorial } from "./components/OnboardingTutorial";
import { Titlebar } from "./components/Titlebar";

const ReaderView = lazy(() => import("./components/ReaderView").then((m) => ({ default: m.ReaderView })));
const AnalyticsView = lazy(() => import("./components/AnalyticsView").then((m) => ({ default: m.AnalyticsView })));
const AchievementsView = lazy(() => import("./components/AchievementsView").then((m) => ({ default: m.AchievementsView })));
const PracticeView = lazy(() => import("./components/PracticeView").then((m) => ({ default: m.PracticeView })));
const SettingsView = lazy(() => import("./components/SettingsView").then((m) => ({ default: m.SettingsView })));
const ShopView = lazy(() => import("./components/ShopView").then((m) => ({ default: m.ShopView })));

import type { ActiveTab, AppSettings, BookRecord, ParsedBook, ProcessKeystrokeBatchInput, ProcessKeystrokeBatchResult } from "./types";

function resolveBookToLoad(
  bookList: BookRecord[],
  selectedBookId: number | null,
  preferredBookId: number | null | undefined,
) {
  const fallbackBookId = bookList.find((book) => book.id > 0)?.id ?? null;
  const hasBook = (bookId: number) => bookList.some((book) => book.id === bookId);

  // `null` is an explicit "clear selection" signal; `undefined` means "keep the current selection if it still exists."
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
  const setChapterProgress = useAppStore((state) => state.setChapterProgress);
  const setChapterReadProgress = useAppStore((state) => state.setChapterReadProgress);
  const clearChapterProgress = useAppStore((state) => state.clearChapterProgress);
  const chapterProgressMap = useAppStore((state) => state.chapterProgress);
  const chapterReadProgressMap = useAppStore((state) => state.chapterReadProgress);

  const [loadingBookId, setLoadingBookId] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [vibrancyActive, setVibrancyActive] = useState(false);
  const mainScrollRef = useRef<HTMLDivElement>(null);
  const [pendingImports, setPendingImports] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  useEffect(() => {
    const ready = api.isDesktop();
    setDesktopReady(ready);

    if (!ready) {
      setBooks([demoBook]);
      setCurrentBook(demoBook);
      setSelectedBookId(demoBook.id);
      setSelectedChapterIndex(demoBook.currentChapter);
      setSettings(demoSettings);
      setAnalytics(demoAnalytics);
      return;
    }

    void refreshAll();
  }, []);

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
          setPendingImports((prev) => [...prev, event.payload]);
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

  const theme = settings ? (themeMap[settings.theme] ?? themeMap[DEFAULT_THEME_NAME]) : themeMap[DEFAULT_THEME_NAME];
  const filteredBooks = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    // Filter out virtual books that might have been created for practice modes in older versions
    const actualBooks = books.filter(
      (book) =>
        book.title.toLowerCase() !== "practice mode" &&
        book.title.toLowerCase() !== "type test" &&
        book.path !== "type-test" &&
        book.path !== "practice"
    );

    if (!query) {
      return actualBooks;
    }

    return actualBooks.filter((book) =>
      [book.title, book.author ?? "", book.path, book.format].some((value) => value.toLowerCase().includes(query)),
    );
  }, [books, searchQuery]);

  async function refreshAll({ preferredBookId }: { preferredBookId?: number | null } = {}) {
    try {
      setError(null);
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

      const bookToLoad = resolveBookToLoad(bookList, selectedBookId, preferredBookId);

      if (bookToLoad !== null) {
        await loadBook(bookToLoad, false);
      } else {
        setCurrentBook(null);
        setSelectedBookId(null);
        setSelectedChapterIndex(0);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to load application state.");
    }
  }

  async function loadBook(bookId: number, switchToReader = true) {
    if (!desktopReady) {
      if (bookId === demoBook.id) {
        setCurrentBook(demoBook);
        setSelectedBookId(bookId);
        setSelectedChapterIndex(demoBook.currentChapter);
        if (switchToReader) {
          setActiveTab("reader");
        }
      }
      return;
    }

    try {
      setError(null);
      setLoadingBookId(bookId);
      clearChapterProgress();
      const book = await api.loadBook(bookId);
      startTransition(() => {
        setCurrentBook(book as ParsedBook);
        setSelectedBookId(book.id);
        const mode = useAppStore.getState().interactionMode;
        const rawChapter =
          mode === "read"
            ? (book.readChapter > 0 || book.readIndex > 0 ? book.readChapter : book.currentChapter)
            : book.currentChapter;
        const maxChapter = Math.max(0, book.chapters.length - 1);
        setSelectedChapterIndex(Math.min(Math.max(0, rawChapter), maxChapter));
        if (switchToReader) {
          setActiveTab("reader");
        }
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to load book.");
    } finally {
      setLoadingBookId(null);
    }
  }

  async function handleImportBooks() {
    try {
      setError(null);
      if (!desktopReady) {
        return;
      }
      setBusyAction("Importing books…");
      await api.importBooks();
      await refreshAll();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to import books.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportBookPaths(paths: string[]) {
    try {
      setError(null);
      if (!desktopReady || paths.length === 0) {
        return;
      }
      setBusyAction("Importing dropped books…");
      await api.importBookPaths(paths);
      await refreshAll();
      setActiveTab("library");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to import dropped books.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSettingsChange(nextSettings: AppSettings) {
    setSettings(nextSettings);
    if (!desktopReady) {
      return;
    }

    try {
      const saved = await api.saveSettings(nextSettings);
      setSettings(saved);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to save settings.");
    }
  }

  const handleProgress = useCallback(
    async (
      bookId: number,
      currentIndex: number,
      currentChapter: number,
      progress?: number,
    ) => {
      const state = useAppStore.getState();
      const chapterKey = `${bookId}-${Math.max(0, currentChapter)}`;
      if (state.chapterProgress[chapterKey] !== Math.max(0, currentIndex)) {
        setChapterProgress(bookId, currentChapter, currentIndex);
      }

      const existingBook = state.books.find((b) => b.id === bookId);
      const nextBookProgress = progress ?? existingBook?.typeProgress ?? 0;
      if (
        existingBook &&
        (existingBook.currentIndex !== currentIndex ||
          existingBook.currentChapter !== currentChapter ||
          Math.abs(existingBook.typeProgress - nextBookProgress) > 1e-6)
      ) {
        setBooks(
          state.books.map((b) =>
            b.id === bookId
              ? {
                ...b,
                currentIndex,
                currentChapter,
                typeProgress: progress ?? b.typeProgress,
              }
              : b,
          ),
        );
      }

      const active = state.currentBook;
      if (active && active.id === bookId) {
        const nextActiveProgress = progress ?? active.typeProgress;
        if (
          active.currentIndex !== currentIndex ||
          active.currentChapter !== currentChapter ||
          Math.abs(active.typeProgress - nextActiveProgress) > 1e-6
        ) {
          setCurrentBook({
            ...active,
            currentIndex,
            currentChapter,
            typeProgress: nextActiveProgress,
          });
        }
      }

      if (!state.desktopReady) {
        return;
      }
      try {
        await api.updateProgress(bookId, currentIndex, currentChapter, progress);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Failed to save progress.");
      }
    },
    [setBooks, setChapterProgress, setCurrentBook],
  );

  const handleReadProgress = useCallback(
    async (
      bookId: number,
      readIndex: number,
      readChapter: number,
      progress?: number,
    ) => {
      const state = useAppStore.getState();
      const chapterKey = `${bookId}-${Math.max(0, readChapter)}`;
      if (state.chapterReadProgress[chapterKey] !== Math.max(0, readIndex)) {
        setChapterReadProgress(bookId, readChapter, readIndex);
      }

      const existingBook = state.books.find((b) => b.id === bookId);
      const nextBookProgress = progress ?? existingBook?.readProgress ?? 0;
      if (
        existingBook &&
        (existingBook.readIndex !== readIndex ||
          existingBook.readChapter !== readChapter ||
          Math.abs(existingBook.readProgress - nextBookProgress) > 1e-6)
      ) {
        setBooks(
          state.books.map((b) =>
            b.id === bookId
              ? {
                ...b,
                readIndex,
                readChapter,
                readProgress: progress ?? b.readProgress,
              }
              : b,
          ),
        );
      }

      const active = state.currentBook;
      if (active && active.id === bookId) {
        const nextActiveProgress = progress ?? active.readProgress;
        if (
          active.readIndex !== readIndex ||
          active.readChapter !== readChapter ||
          Math.abs(active.readProgress - nextActiveProgress) > 1e-6
        ) {
          setCurrentBook({
            ...active,
            readIndex,
            readChapter,
            readProgress: nextActiveProgress,
          });
        }
      }

      if (!state.desktopReady) {
        return;
      }
      try {
        await api.updateReadProgress(bookId, readIndex, readChapter, progress);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Failed to save reading progress.");
      }
    },
    [setBooks, setChapterReadProgress, setCurrentBook],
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
      const message = caught instanceof Error ? caught.message : "Failed to process typing analytics.";
      setError(message);
      throw caught;
    }
  }

  async function handleRenameBook(bookId: number, title: string) {
    try {
      setError(null);
      await api.renameBook(bookId, title);
      await refreshAll({ preferredBookId: bookId });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to rename book.");
    }
  }

  async function handleUpdateCover(bookId: number, imageDataBase64: string) {
    try {
      setError(null);
      setBusyAction("Updating cover…");
      await api.updateBookCover(bookId, imageDataBase64);
      await refreshAll({ preferredBookId: bookId });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to update book cover.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleTogglePinned(bookId: number, pinned: boolean) {
    try {
      setError(null);
      await api.setBookPinned(bookId, pinned);
      await refreshAll({ preferredBookId: bookId });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to update pinned state.");
    }
  }

  async function handleDeleteBook(bookId: number) {
    const book = books.find((item) => String(item.id) === String(bookId));
    if (!book) {
      setError(`Could not find book with ID ${bookId} in the library.`);
      return;
    }

    setConfirmation({
      title: "Delete Book",
      message: `Are you sure you want to delete "${book.title}"? This will also remove all typing sessions and analytics for this book.`,
      confirmLabel: "Delete",
      onConfirm: async () => {
        try {
          setError(null);
          setBusyAction("Deleting book…");
          await api.deleteBook(Number(bookId));
          const nextSelected = String(selectedBookId) === String(bookId) ? null : selectedBookId;
          if (String(selectedBookId) === String(bookId)) {
            setCurrentBook(null);
            setActiveTab("library");
          }
          await refreshAll({ preferredBookId: nextSelected });
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : "Failed to delete book.");
        } finally {
          setBusyAction(null);
          setConfirmation(null);
        }
      },
    });
  }

  async function handleExportDatabase() {
    try {
      setError(null);
      setBusyAction("Exporting database…");
      await api.exportDatabase();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to export the database.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportDatabase() {
    try {
      setError(null);
      setBusyAction("Importing database…");
      await api.importDatabase();
      clearChapterProgress();
      await refreshAll();
      setActiveTab("library");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to import the database.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleClearSessionHistory() {
    setConfirmation({
      title: "Clear History",
      message: "Are you sure you want to clear all typing session history? This will keep your books but reset all your stats and levels.",
      confirmLabel: "Clear Everything",
      onConfirm: async () => {
        try {
          setError(null);
          setBusyAction("Clearing session history…");
          await api.clearSessionHistory();
          localStorage.removeItem("typeread_tutorial_completed");
          await refreshAll({ preferredBookId: selectedBookId });
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : "Failed to clear session history.");
        } finally {
          setBusyAction(null);
          setConfirmation(null);
        }
      },
    });
  }

  async function handleDeleteLibrary() {
    setConfirmation({
      title: "Delete Library",
      message: "This will permanently remove all books, sessions, and analytics. This action cannot be undone.",
      confirmLabel: "Delete Everything",
      onConfirm: async () => {
        try {
          setError(null);
          setBusyAction("Deleting library…");
          await api.deleteLibrary();
          localStorage.removeItem("typeread_tutorial_completed");
          clearChapterProgress();
          setCurrentBook(null);
          setSelectedBookId(null);
          setSelectedChapterIndex(0);
          setActiveTab("library");
          await refreshAll({ preferredBookId: null });
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : "Failed to delete the library.");
        } finally {
          setBusyAction(null);
          setConfirmation(null);
        }
      },
    });
  }


  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [activeTab]);

  const showWindowShell = activeTab !== "reader";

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
          settings?.theme === "nebula-drift" ||
          settings?.theme === "rainy-window" ||
          settings?.theme === "satin-heart" ||
          settings?.theme === "everfrost-silence"
            ? "none"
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
      {settings?.theme === "nebula-drift" && <NebulaBackground density={activeTab === "reader" ? 0 : 1} />}
      {settings?.theme === "rainy-window" && (
        <RainyWindowBackground density={activeTab === "reader" ? 0 : 1} />
      )}
      {settings?.theme === "satin-heart" && (
        <SatinHeartBackground density={activeTab === "reader" ? 0 : 1} />
      )}
      {settings?.theme === "everfrost-silence" && (
        <EverfrostBackground density={activeTab === "reader" ? 0 : 1} />
      )}
      <Titlebar />
      <div
        ref={mainScrollRef}
        className={cn(
          "relative z-10 flex-1 min-h-0",
          activeTab === "reader"
            ? "flex flex-col overflow-hidden"
            : cn(
                "overflow-y-auto overflow-x-hidden overscroll-contain px-4 pb-4 md:px-6 md:pb-6",
                desktopReady ? "pt-2 md:pt-3" : "pt-6",
              ),
        )}
      >
        {showWindowShell && (
          <WindowShell
            activeTab={activeTab}
            themeName={settings?.theme ?? DEFAULT_THEME_NAME}
            busyAction={busyAction}
            error={error}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            menuOpen={menuOpen}
            onToggleMenu={() => setMenuOpen((current) => !current)}
            onCloseMenu={() => setMenuOpen(false)}
            onOpenTab={(tab) => {
              setActiveTab(tab);
              setMenuOpen(false);
            }}
            onOpenSettings={() => {
              setSettingsOpen(true);
              setMenuOpen(false);
            }}
            onBackToLibrary={() => {
              setActiveTab("library");
              setSearchQuery("");
            }}
          />
        )}

        <main className={cn("relative", activeTab === "reader" ? "flex h-full flex-col overflow-hidden" : (showWindowShell || readerMode === "scroll" ? "mx-auto mt-5 max-w-[1480px]" : "flex h-full flex-col overflow-hidden"))}>
          {activeTab === "library" && (
            <LibraryView
              books={filteredBooks}
              loadingBookId={loadingBookId}
              desktopReady={desktopReady}
              draggingFiles={draggingFiles}
              pendingImports={pendingImports}
              searchQuery={searchQuery}
              themeName={settings?.theme ?? DEFAULT_THEME_NAME}
              onImportBooks={handleImportBooks}
              onOpenBook={(bookId) => void loadBook(bookId, true)}
              onRenameBook={handleRenameBook}
              onUpdateCover={handleUpdateCover}
              onTogglePinned={handleTogglePinned}
              onDeleteBook={handleDeleteBook}
            />
          )}

          <Suspense fallback={null}>
            {activeTab === "analytics" && <AnalyticsView analytics={analytics} settings={settings} />}

            {activeTab === "achievements" && <AchievementsView earnedAwards={analytics?.achievements ?? []} />}

            {activeTab === "type-test" && settings && (
              <PracticeView
                mode={activeTab}
                settings={settings}
                analytics={analytics}
                desktopReady={desktopReady}
                processBatch={handleProcessBatch}
                onSettingsChange={handleSettingsChange}
                onError={(message) => setError(message)}
                disabled={settingsOpen}
              />
            )}

            {activeTab === "shop" && <ShopView />}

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
                onBackToLibrary={() => setActiveTab("library")}
                onChapterChange={setSelectedChapterIndex}
                onInteractionModeChange={setInteractionMode}
                onSettingsChange={handleSettingsChange}
                onOpenSettings={() => setSettingsOpen(true)}
                menuOpen={menuOpen}
                onToggleMenu={() => setMenuOpen((current) => !current)}
                onCloseMenu={() => setMenuOpen(false)}
                onOpenTab={(tab) => {
                  setActiveTab(tab);
                  setMenuOpen(false);
                }}
                onProgress={handleProgress}
                onReadProgress={handleReadProgress}
                onProcessBatch={handleProcessBatch}
                onError={(message) => setError(message)}
                disabled={settingsOpen}
              />
            )}
          </Suspense>

          {activeTab === "reader" && !currentBook && (
            <Card className="mx-auto max-w-3xl p-10 text-center">
              <p className="text-sm uppercase tracking-[0.24em] text-[var(--text-muted)]">Reader</p>
              <h2 className="mt-4 text-3xl font-semibold">Pick a book from the library first.</h2>
              <p className="mt-3 text-sm text-[var(--text-muted)]">
                The reader no longer pretends it can exist without actual content. Start in the library, then open a book.
              </p>
              <Button className="mt-6" onClick={() => setActiveTab("library")}>
                Back to Library
              </Button>
            </Card>
          )}
        </main>
      </div>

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
          />
        </Suspense>
      )}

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
      <OnboardingTutorial />
    </div>
  );
}

interface WindowShellProps {
  activeTab: ActiveTab;
  themeName: string;
  busyAction: string | null;
  error: string | null;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onOpenTab: (tab: ActiveTab) => void;
  onOpenSettings: () => void;
  onBackToLibrary: () => void;
}

function WindowShell({
  activeTab,
  themeName,
  busyAction,
  error,
  searchQuery,
  setSearchQuery,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  onOpenTab,
  onOpenSettings,
  onBackToLibrary,
}: WindowShellProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onCloseMenu();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseMenu();
      }
    };

    const timeout = setTimeout(() => {
      document.addEventListener("click", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }, 0);

    return () => {
      clearTimeout(timeout);
      document.removeEventListener("click", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen, onCloseMenu]);

  const labelMap: Record<Exclude<ActiveTab, "library">, string> = {
    reader: "Reader",
    analytics: "Profile & Analytics",
    achievements: "Achievements",
    "type-test": "Type Test",
    shop: "The Shop",
  };

  return (
    <div className="mx-auto max-w-[1480px] space-y-4">
      <div className="relative z-20 rounded-[30px] px-4 py-3 backdrop-blur-2xl liquid-glass">
        <div className="relative z-10 grid gap-3 md:grid-cols-[220px_1fr_220px] md:items-center">
          <div className="flex items-center gap-3">
            {activeTab !== "library" ? (
              <Button variant="ghost" className="rounded-full px-3 py-2" onClick={onBackToLibrary}>
                &lt; Library
              </Button>
            ) : (
              <div className="pl-3 text-xs uppercase tracking-[0.28em] text-[var(--text-muted)]">TypeRead</div>
            )}
          </div>

          {activeTab === "library" ? (
            <label
              className={cn(
                "mx-auto flex w-full max-w-[640px] items-center gap-3 rounded-full border border-[var(--border)] px-4 py-3 text-sm shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]",
                themeName === "frosted-glass"
                  ? "bg-white/[0.045]"
                  : "bg-[color-mix(in_srgb,var(--panel-soft)_78%,transparent)]",
              )}
            >
              <span className="text-[var(--text-muted)]">Search</span>
              <input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Find books by title, author, or file type"
                className="w-full bg-transparent text-[var(--text)] outline-none placeholder:text-[var(--text-muted)]"
              />
            </label>
          ) : (
            <div className="flex items-center justify-center">
              <p className="text-sm font-medium text-[var(--text-muted)]">{labelMap[activeTab]}</p>
            </div>
          )}

          <div className="relative flex items-center justify-end gap-2">
            {busyAction && <span className="text-xs uppercase tracking-[0.2em] text-[var(--text-muted)]">{busyAction}</span>}
            <button
              type="button"
              id="tutorial-menu-button"
              onClick={onToggleMenu}
              aria-label="Open navigation menu"
              aria-expanded={menuOpen}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)] text-lg text-[var(--text)] transition hover:border-[var(--accent)]"
            >
              ≡
            </button>

            {menuOpen && (
              <div
                ref={menuRef}
                className="absolute right-0 top-12 z-30 min-w-[240px] rounded-[24px] border border-[var(--border)] bg-[color-mix(in_srgb,var(--bg)_95%,transparent)] p-2 shadow-panel backdrop-blur-xl"
              >
                <MenuButton onClick={() => onOpenTab("library")}>Library</MenuButton>
                <MenuButton onClick={() => onOpenTab("analytics")}>Profile & Analytics</MenuButton>
                <MenuButton onClick={() => onOpenTab("achievements")}>Achievements</MenuButton>
                <MenuButton onClick={() => onOpenTab("shop")}>Shop</MenuButton>
                <MenuButton onClick={() => onOpenTab("type-test")}>Type Test</MenuButton>
                <MenuButton onClick={onOpenSettings}>Settings</MenuButton>
              </div>
            )}
          </div>
        </div>
      </div>

      {error && (
        <Card className="border-[var(--danger)] bg-[color-mix(in_srgb,var(--panel)_90%,var(--danger)_10%)] px-4 py-3">
          <p className="text-sm text-[var(--text)]">{error}</p>
        </Card>
      )}
    </div>
  );
}

function MenuButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center rounded-[18px] px-4 py-3 text-left text-sm text-[var(--text)] transition hover:bg-[var(--accent-soft)]"
    >
      {children}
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
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[var(--panel-soft)] px-4 backdrop-blur-sm">
      <button type="button" className="absolute inset-0 cursor-default" onClick={onCancel} />
      <Card className="relative w-full max-w-md overflow-hidden rounded-[32px] p-8 shadow-2xl liquid-glass-popout">
        <h3 className="text-2xl font-semibold">{title}</h3>
        <p className="mt-4 text-sm leading-relaxed text-[var(--text-muted)]">{message}</p>
        <div className="mt-8 flex flex-col gap-3">
          <Button variant="danger" onClick={onConfirm} className="w-full py-6 text-base" disabled={isLoading}>
            {isLoading ? "Processing…" : confirmLabel}
          </Button>
          <Button variant="ghost" onClick={onCancel} className="w-full py-6 text-base" disabled={isLoading}>
            Cancel
          </Button>
        </div>
      </Card>
    </div>
  );
}
