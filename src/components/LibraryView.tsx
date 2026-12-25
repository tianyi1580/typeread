import { type MouseEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Modal } from "./ui/modal";
import {
  BookOpenIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  GridIcon,
  HelpCircleIcon,
  KeyboardIcon,
  ListIcon,
  MoreHorizontalIcon,
  PinIcon,
  UploadIcon,
} from "./ui/icons";
import { triggerOnboardingReplay } from "./OnboardingTutorial";
import { api } from "../lib/tauri";
import { useAppStore } from "../store/app-store";
import { DEFAULT_THEME_NAME, themeMap } from "../theme";
import { BOOK_COMPLETE_THRESHOLD, progressPercent } from "../lib/progression";
import { cn } from "../lib/utils";
import type { BookRecord, ThemeName } from "../types";

type LibraryFilter = "all" | "pinned" | "in-progress" | "completed";
type LibrarySort = "recent" | "title" | "progress" | "added";
type LibraryLayout = "grid" | "list";

interface LibraryViewProps {
  books: BookRecord[];
  allBooksCount: number;
  currentBookId: number | null;
  loadingBookId: number | null;
  desktopReady: boolean;
  draggingFiles: boolean;
  pendingImports: string[];
  searchQuery: string;
  onClearSearch: () => void;
  themeName: ThemeName;
  onImportBooks: () => void;
  onBrowseCatalog: () => void;
  onOpenBook: (bookId: number, mode?: "type" | "read") => void;
  onRenameBook: (bookId: number, title: string) => Promise<void>;
  onUpdateCover: (bookId: number, imageDataBase64: string) => Promise<void>;
  onTogglePinned: (bookId: number, pinned: boolean) => Promise<void>;
  onDeleteBook: (bookId: number) => Promise<void>;
  /** Opens the share card for a completed book. */
  onShareBook?: (book: BookRecord) => void;
}

export function LibraryView({
  books,
  allBooksCount,
  currentBookId,
  loadingBookId,
  desktopReady,
  draggingFiles,
  pendingImports,
  searchQuery,
  onClearSearch,
  themeName,
  onImportBooks,
  onBrowseCatalog,
  onOpenBook,
  onRenameBook,
  onUpdateCover,
  onTogglePinned,
  onDeleteBook,
  onShareBook,
}: LibraryViewProps) {
  const [menuBookId, setMenuBookId] = useState<number | null>(null);
  const [showTips, setShowTips] = useState(false);
  const [editingBook, setEditingBook] = useState<BookRecord | null>(null);
  const [coverEditingBook, setCoverEditingBook] = useState<BookRecord | null>(null);
  const [showCoverManager, setShowCoverManager] = useState(false);
  const [imageToCrop, setImageToCrop] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [isSubmittingRename, setIsSubmittingRename] = useState(false);
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [sortBy, setSortBy] = useState<LibrarySort>("recent");
  const [layout, setLayout] = useState<LibraryLayout>("grid");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const normalizedSearchQuery = searchQuery.trim();

  useEffect(() => {
    if (menuBookId === null) {
      return;
    }

    const handleClickOutside = (event: globalThis.MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuBookId(null);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuBookId(null);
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
  }, [menuBookId]);

  const uniquePendingImports = useMemo(() => Array.from(new Set(pendingImports)), [pendingImports]);
  const emptyLibrary = allBooksCount === 0 && normalizedSearchQuery.length === 0 && uniquePendingImports.length === 0;

  // Spotlight book: active book or most progressed in-progress book, or first book
  const spotlightBook = useMemo(() => {
    if (books.length === 0) return null;
    if (currentBookId !== null) {
      const match = books.find((b) => b.id === currentBookId);
      if (match) return match;
    }
    const inProgress = books.find((b) => {
      const p = progressForBook(b, "type");
      return p > 0 && p < BOOK_COMPLETE_THRESHOLD;
    });
    return inProgress ?? books[0];
  }, [books, currentBookId]);

  const filterCounts = useMemo(() => {
    let pinned = 0;
    let inProgress = 0;
    let completed = 0;
    for (const book of books) {
      if (book.pinned) pinned += 1;
      const p = Math.max(progressForBook(book, "type"), progressForBook(book, "read"));
      if (p >= BOOK_COMPLETE_THRESHOLD) completed += 1;
      else if (p > 0) inProgress += 1;
    }
    return { all: books.length, pinned, inProgress, completed };
  }, [books]);

  const displayedBooks = useMemo(() => {
    const filtered = books.filter((book) => {
      if (filter === "pinned") return book.pinned;
      const p = Math.max(progressForBook(book, "type"), progressForBook(book, "read"));
      if (filter === "completed") return p >= BOOK_COMPLETE_THRESHOLD;
      if (filter === "in-progress") return p > 0 && p < BOOK_COMPLETE_THRESHOLD;
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === "title") {
        return a.title.localeCompare(b.title);
      }
      if (sortBy === "progress") {
        return progressForBook(b, "type") - progressForBook(a, "type");
      }
      if (sortBy === "added") {
        return new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime();
      }
      // Default 'recent': Pinned first, then active book, then progress/added
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.id === currentBookId) return -1;
      if (b.id === currentBookId) return 1;
      return new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime();
    });
  }, [books, currentBookId, filter, sortBy]);

  async function submitRename() {
    if (!editingBook || isSubmittingRename) {
      return;
    }

    const nextTitle = draftTitle.trim();
    if (!nextTitle) {
      return;
    }

    if (nextTitle === editingBook.title) {
      setEditingBook(null);
      return;
    }

    setIsSubmittingRename(true);
    try {
      await onRenameBook(editingBook.id, nextTitle);
      setEditingBook(null);
    } catch {
      // Keep modal open on error so user can retry.
    } finally {
      setIsSubmittingRename(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Resume / Welcome Spotlight Banner */}
      {!emptyLibrary && !normalizedSearchQuery && spotlightBook && (
        <Card id="tutorial-welcome-spotlight" className="overflow-hidden p-5 sm:p-6">
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <div className="flex min-w-0 items-center gap-4 sm:gap-5">
              <button
                type="button"
                onClick={() => onOpenBook(spotlightBook.id, "type")}
                aria-label={`Open ${spotlightBook.title}`}
                className="relative aspect-[2/3] w-16 shrink-0 overflow-hidden rounded-xl border border-[var(--border)] transition hover:scale-[1.03] sm:w-20"
              >
                <BookArtwork book={spotlightBook} themeName={themeName} compact />
              </button>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
                    {progressForBook(spotlightBook, "type") > 0 ? "Continue Typing" : "Ready to Start"}
                  </span>
                  <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[11px] font-medium uppercase text-[var(--text-muted)]">
                    {spotlightBook.format}
                  </span>
                  {spotlightBook.averageWpm > 0 && (
                    <span className="text-xs font-medium text-[var(--text-muted)]">
                      Avg {spotlightBook.averageWpm.toFixed(0)} WPM
                    </span>
                  )}
                </div>

                <h1 className="mt-2 truncate text-xl font-bold tracking-tight text-[var(--text)] sm:text-2xl">
                  {spotlightBook.title}
                </h1>
                <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                  {spotlightBook.author ?? fileNameFromPath(spotlightBook.path)}
                  {spotlightBook.currentChapter > 0 && ` · Chapter ${spotlightBook.currentChapter + 1}`}
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text)]">
                    <KeyboardIcon size={13} className="text-[var(--accent)]" />
                    {progressPercent(progressForBook(spotlightBook, "type"))}% typed
                  </span>
                  {progressForBook(spotlightBook, "read") > 0 && (
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <BookOpenIcon size={13} />
                      {progressPercent(progressForBook(spotlightBook, "read"))}% read
                    </span>
                  )}
                  <div className="hidden h-1.5 w-36 overflow-hidden rounded-full bg-[var(--panel-soft)] sm:block">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-all duration-500"
                      style={{ width: `${progressPercent(progressForBook(spotlightBook, "type"))}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <Button
                onClick={() => onOpenBook(spotlightBook.id, "type")}
                disabled={loadingBookId === spotlightBook.id}
                className="h-10 gap-2 px-5 font-semibold"
              >
                <KeyboardIcon size={15} />
                {progressForBook(spotlightBook, "type") > 0 ? "Resume Typing" : "Start Typing"}
              </Button>
              <Button
                variant="secondary"
                onClick={() => onOpenBook(spotlightBook.id, "read")}
                disabled={loadingBookId === spotlightBook.id}
                className="h-10 gap-2 px-4"
              >
                <BookOpenIcon size={15} />
                Read
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Compact Library Toolbar */}
      {!emptyLibrary && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <FilterChip active={filter === "all"} count={filterCounts.all} onClick={() => setFilter("all")}>
              All Books
            </FilterChip>
            <FilterChip active={filter === "in-progress"} count={filterCounts.inProgress} onClick={() => setFilter("in-progress")}>
              In Progress
            </FilterChip>
            <FilterChip active={filter === "pinned"} count={filterCounts.pinned} onClick={() => setFilter("pinned")}>
              Pinned
            </FilterChip>
            <FilterChip active={filter === "completed"} count={filterCounts.completed} onClick={() => setFilter("completed")}>
              Completed
            </FilterChip>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex items-center">
              <select
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value as LibrarySort)}
                aria-label="Sort books"
                className="h-9 cursor-pointer appearance-none rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)] pl-3.5 pr-8 text-xs font-medium text-[var(--text)] outline-none transition hover:border-[var(--accent)] focus:border-[var(--accent)]"
              >
                <option value="recent" className="bg-[var(--bg)] text-[var(--text)]">Sort: Pinned & Recent</option>
                <option value="title" className="bg-[var(--bg)] text-[var(--text)]">Sort: Title A–Z</option>
                <option value="progress" className="bg-[var(--bg)] text-[var(--text)]">Sort: Typing Progress</option>
                <option value="added" className="bg-[var(--bg)] text-[var(--text)]">Sort: Date Added</option>
              </select>
              <ChevronDownIcon size={13} className="pointer-events-none absolute right-3 text-[var(--text-muted)]" />
            </div>

            <div className="inline-flex h-9 items-center rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)] p-0.5">
              <button
                type="button"
                onClick={() => setLayout("grid")}
                aria-label="Grid view"
                aria-pressed={layout === "grid"}
                title="Grid view"
                className={cn(
                  "inline-flex h-7 w-8 items-center justify-center rounded-full transition",
                  layout === "grid"
                    ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text)]",
                )}
              >
                <GridIcon size={14} />
              </button>
              <button
                type="button"
                onClick={() => setLayout("list")}
                aria-label="List view"
                aria-pressed={layout === "list"}
                title="List view"
                className={cn(
                  "inline-flex h-7 w-8 items-center justify-center rounded-full transition",
                  layout === "list"
                    ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text)]",
                )}
              >
                <ListIcon size={14} />
              </button>
            </div>

            <Button
              variant="secondary"
              onClick={onBrowseCatalog}
              className="h-9 gap-2 px-4 text-xs font-semibold"
            >
              <BookOpenIcon size={14} />
              Browse Classics
            </Button>

            <Button
              id="tutorial-import-btn"
              onClick={onImportBooks}
              disabled={!desktopReady}
              className="h-9 gap-2 px-4 text-xs font-semibold"
            >
              <UploadIcon size={14} />
              Import Books
            </Button>

            <button
              type="button"
              id="tutorial-tips-btn-header"
              onClick={() => setShowTips(true)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)] text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
              title="Library Tips & Free Book Sources"
              aria-label="Library Tips"
            >
              <HelpCircleIcon size={16} />
            </button>
          </div>
        </div>
      )}

      {!desktopReady && (
        <Card className="border-[var(--border)] px-5 py-3.5">
          <p className="text-xs text-[var(--text-muted)]">
            Browser preview mode shows sample data. Run TypeRead in the desktop app to import files, drag and drop books, and persist progress locally.
          </p>
        </Card>
      )}

      {/* Main Content */}
      <div>
        {emptyLibrary ? (
          <EmptyLibraryState
            draggingFiles={draggingFiles}
            desktopReady={desktopReady}
            onImportBooks={onImportBooks}
            onBrowseCatalog={onBrowseCatalog}
            onShowTips={() => setShowTips(true)}
          />
        ) : displayedBooks.length === 0 && uniquePendingImports.length === 0 ? (
          <EmptySearchState
            query={normalizedSearchQuery}
            filter={filter}
            onReset={() => {
              if (normalizedSearchQuery) onClearSearch();
              if (filter !== "all") setFilter("all");
            }}
          />
        ) : layout === "list" ? (
          <div className="space-y-2.5">
            {displayedBooks.map((book) => {
              const typeProgress = progressForBook(book, "type");
              const readProgress = progressForBook(book, "read");

              return (
                <div
                  key={book.id}
                  className={cn(
                    "library-record group relative flex items-center justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel)_90%,transparent)] px-4 py-3 transition hover:border-[var(--accent)]",
                    menuBookId === book.id && "z-40",
                  )}
                >
                  <button
                    type="button"
                    aria-label={`Open ${book.title}`}
                    onClick={() => onOpenBook(book.id)}
                    className="absolute inset-0 z-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  />
                  <div className="pointer-events-none relative z-10 flex min-w-0 flex-1 items-center gap-3.5">
                    <div className="aspect-[2/3] w-10 shrink-0 overflow-hidden rounded-lg border border-[var(--border)]">
                      <BookArtwork book={book} themeName={themeName} compact />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {book.pinned && <PinIcon size={12} className="shrink-0 text-[var(--accent)]" />}
                        <p className="truncate text-sm font-semibold text-[var(--text)]">{book.title}</p>
                        <span className="shrink-0 rounded-md border border-[var(--border)] px-1.5 py-0.5 text-[11px] uppercase text-[var(--text-muted)]">
                          {book.format}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                        {book.author ?? fileNameFromPath(book.path)}
                      </p>
                    </div>
                  </div>

                  <div className="pointer-events-none relative z-10 hidden items-center gap-5 text-xs text-[var(--text-muted)] md:flex">
                    {book.averageWpm > 0 && (
                      <span className="tabular-nums">{book.averageWpm.toFixed(0)} WPM</span>
                    )}
                    <span className="inline-flex min-w-[68px] items-center justify-end gap-1.5 tabular-nums text-[var(--text)]">
                      <KeyboardIcon size={13} className="text-[var(--accent)]" />
                      {progressPercent(typeProgress)}%
                    </span>
                    {readProgress > 0 && (
                      <span className="inline-flex min-w-[64px] items-center justify-end gap-1.5 tabular-nums">
                        <BookOpenIcon size={13} />
                        {progressPercent(readProgress)}%
                      </span>
                    )}
                  </div>

                  <div className={cn("relative flex items-center gap-2", menuBookId === book.id ? "z-40" : "z-20")}>
                    <Button
                      variant="secondary"
                      onClick={() => onOpenBook(book.id, "type")}
                      className="hidden h-8 px-3 text-xs sm:inline-flex"
                    >
                      Type
                    </Button>
                    <BookMenuDropdown
                      book={book}
                      isOpen={menuBookId === book.id}
                      menuRef={menuBookId === book.id ? menuRef : undefined}
                      alwaysVisible
                      desktopReady={desktopReady}
                      onToggle={() => setMenuBookId((cur) => (cur === book.id ? null : book.id))}
                      onTogglePinned={async () => {
                        setMenuBookId(null);
                        await onTogglePinned(book.id, !book.pinned);
                      }}
                      onEditName={() => {
                        setDraftTitle(book.title);
                        setEditingBook(book);
                        setMenuBookId(null);
                      }}
                      onEditCover={() => {
                        setImageToCrop(null);
                        setCoverEditingBook(book);
                        setShowCoverManager(true);
                        setMenuBookId(null);
                      }}
                      onShare={
                        onShareBook && book.typeProgress >= BOOK_COMPLETE_THRESHOLD
                          ? () => {
                              setMenuBookId(null);
                              onShareBook(book);
                            }
                          : undefined
                      }
                      onDelete={async () => {
                        setMenuBookId(null);
                        await onDeleteBook(book.id);
                      }}
                    />
                  </div>
                </div>
              );
            })}

            {uniquePendingImports.map((path, idx) => (
              <div
                key={`pending-list-${idx}-${path}`}
                className="flex items-center justify-between gap-4 rounded-2xl border border-dashed border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_40%,transparent)] px-4 py-3"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                  <div className="flex aspect-[2/3] w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--panel-soft)]">
                    <div className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--accent-soft)] border-t-[var(--accent)]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[var(--text)]">{fileNameFromPath(path)}</p>
                    <p className="mt-0.5 animate-pulse text-xs font-medium text-[var(--accent)]">Importing…</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          /* Grid View: True 2:3 Covers + Unoccluded Metadata Below */
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
            {displayedBooks.map((book) => {
              const typeProgress = progressForBook(book, "type");
              const readProgress = progressForBook(book, "read");

              return (
                <article
                  key={book.id}
                  className={cn(
                    "library-record group relative isolate flex flex-col rounded-[22px] border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel)_92%,transparent)] text-left transition duration-200 hover:-translate-y-1 hover:border-[var(--accent)] focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]",
                    themeName === "frosted-glass" &&
                      "border-white/[0.09] border-t-white/[0.17] bg-[linear-gradient(180deg,rgba(36,36,40,0.68)_0%,rgba(20,20,22,0.74)_100%)]",
                    menuBookId === book.id && "z-40",
                  )}
                >
                  <button
                    type="button"
                    aria-label={`Open ${book.title}`}
                    onClick={() => onOpenBook(book.id)}
                    className="absolute inset-0 z-0 rounded-[22px] focus-visible:outline-none"
                  />

                  {/* 2:3 Cover Artwork Container (matches CoverEditorModal crop aspect 2/3) */}
                  <div className="library-cover pointer-events-none relative aspect-[2/3] w-full overflow-hidden rounded-t-[21px]">
                    <BookArtwork book={book} themeName={themeName} />

                    {loadingBookId === book.id && (
                      <div className="absolute inset-0 z-20 flex items-center justify-center bg-[color-mix(in_srgb,var(--bg)_60%,transparent)] backdrop-blur-sm">
                        <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-[var(--accent-soft)] border-t-[var(--accent)]" />
                      </div>
                    )}

                    {book.pinned && (
                      <div className="absolute left-3 top-3 z-10 inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
                        <PinIcon size={11} />
                        <span>Pinned</span>
                      </div>
                    )}
                  </div>

                  {/* Action Menu Button */}
                  <div className="absolute right-3 top-3 z-20">
                    <BookMenuDropdown
                      book={book}
                      isOpen={menuBookId === book.id}
                      menuRef={menuBookId === book.id ? menuRef : undefined}
                      desktopReady={desktopReady}
                      onToggle={() => setMenuBookId((cur) => (cur === book.id ? null : book.id))}
                      onTogglePinned={async () => {
                        setMenuBookId(null);
                        await onTogglePinned(book.id, !book.pinned);
                      }}
                      onEditName={() => {
                        setDraftTitle(book.title);
                        setEditingBook(book);
                        setMenuBookId(null);
                      }}
                      onEditCover={() => {
                        setImageToCrop(null);
                        setCoverEditingBook(book);
                        setShowCoverManager(true);
                        setMenuBookId(null);
                      }}
                      onShare={
                        onShareBook && book.typeProgress >= BOOK_COMPLETE_THRESHOLD
                          ? () => {
                              setMenuBookId(null);
                              onShareBook(book);
                            }
                          : undefined
                      }
                      onDelete={async () => {
                        setMenuBookId(null);
                        await onDeleteBook(book.id);
                      }}
                    />
                  </div>

                  {/* Clean Metadata Footer Below Cover */}
                  <div className="pointer-events-none flex flex-1 flex-col justify-between gap-2.5 p-3.5">
                    <div className="min-w-0">
                      <p className="line-clamp-1 text-sm font-semibold leading-snug text-[var(--text)]" title={book.title}>
                        {book.title}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                        {book.author ?? fileNameFromPath(book.path)}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-muted)]">
                        <span className="uppercase tracking-wider">{book.format}</span>
                        <div className="flex items-center gap-2 tabular-nums">
                          <span className="inline-flex items-center gap-1 text-[var(--text)]" title="Typing progress">
                            <KeyboardIcon size={12} className="text-[var(--accent)]" />
                            {progressPercent(typeProgress)}%
                          </span>
                          {readProgress > 0 && (
                            <span className="inline-flex items-center gap-1 text-[var(--accent)]" title="Reading progress">
                              <BookOpenIcon size={12} />
                              {progressPercent(readProgress)}%
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--panel-soft)]">
                        <div
                          className="absolute inset-y-0 left-0 bg-[var(--accent)] opacity-30 transition-all duration-500"
                          style={{ width: `${readProgress * 100}%` }}
                        />
                        <div
                          className="absolute inset-y-0 left-0 bg-[var(--accent)] transition-all duration-500"
                          style={{ width: `${typeProgress * 100}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}

            {uniquePendingImports.map((path, idx) => (
              <article
                key={`pending-grid-${idx}-${path}`}
                className="flex flex-col overflow-hidden rounded-[22px] border border-dashed border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_40%,transparent)]"
              >
                <div className="flex aspect-[2/3] w-full items-center justify-center bg-[color-mix(in_srgb,var(--panel-soft)_60%,transparent)]">
                  <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-[var(--accent-soft)] border-t-[var(--accent)]" />
                </div>
                <div className="p-3.5">
                  <p className="truncate text-sm font-semibold text-[var(--text)]">{fileNameFromPath(path)}</p>
                  <p className="mt-1 animate-pulse text-xs font-medium text-[var(--accent)]">Importing…</p>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {showTips && <LibraryTipsModal onClose={() => setShowTips(false)} onBrowseCatalog={onBrowseCatalog} />}

      <Modal
        isOpen={Boolean(editingBook)}
        onClose={() => {
          if (!isSubmittingRename) {
            setEditingBook(null);
          }
        }}
        ariaLabelledBy="rename-book-title"
        panelClassName="w-full max-w-md p-6"
      >
        {editingBook && (
          <>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">Rename Book</p>
            <h2 id="rename-book-title" className="mt-2 truncate text-xl font-semibold text-[var(--text)]">
              {editingBook.title}
            </h2>
            <input
              autoFocus
              data-autofocus
              value={draftTitle}
              disabled={isSubmittingRename}
              onChange={(event) => setDraftTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submitRename();
                }
              }}
              className="mt-4 w-full rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-3 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
            {draftTitle.trim().length === 0 && (
              <p className="mt-2 text-xs text-[var(--danger)]">Book title cannot be empty.</p>
            )}
            <div className="mt-6 flex justify-end gap-2.5">
              <Button variant="ghost" disabled={isSubmittingRename} onClick={() => setEditingBook(null)}>
                Cancel
              </Button>
              <Button
                disabled={isSubmittingRename || draftTitle.trim().length === 0}
                onClick={() => void submitRename()}
              >
                {isSubmittingRename ? "Saving…" : "Save"}
              </Button>
            </div>
          </>
        )}
      </Modal>

      <input
        type="file"
        ref={fileInputRef}
        className="hidden"
        accept="image/*"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) {
            if (!file.type.startsWith("image/")) {
              useAppStore.getState().pushToast({
                variant: "error",
                title: "Invalid cover image",
                description: "Please select an image file (PNG, JPG, WebP, or GIF).",
              });
              event.target.value = "";
              return;
            }
            if (file.size > 10 * 1024 * 1024) {
              useAppStore.getState().pushToast({
                variant: "error",
                title: "Image too large",
                description: "Please choose a cover image under 10 MB.",
              });
              event.target.value = "";
              return;
            }
            const reader = new FileReader();
            reader.onload = () => {
              setImageToCrop(reader.result as string);
            };
            reader.onerror = () => {
              useAppStore.getState().pushToast({
                variant: "error",
                title: "Failed to read image",
                description: "Could not read the selected cover file.",
              });
            };
            reader.readAsDataURL(file);
          }
          event.target.value = "";
        }}
      />

      {coverEditingBook && showCoverManager && (
        <CoverManagementModal
          book={coverEditingBook}
          onClose={() => {
            setCoverEditingBook(null);
            setShowCoverManager(false);
          }}
          onUpload={() => {
            setShowCoverManager(false);
            fileInputRef.current?.click();
          }}
          onAdjust={async () => {
            if (coverEditingBook.coverPath) {
              try {
                const rawPath = coverEditingBook.coverPath;
                const resolved =
                  rawPath.startsWith("data:") || rawPath.startsWith("http")
                    ? rawPath
                    : await api.getBookCover(rawPath);
                if (!resolved) {
                  throw new Error("Empty cover response");
                }
                setImageToCrop(resolved);
                setShowCoverManager(false);
              } catch (e) {
                console.error("Failed to load current cover for adjustment", e);
                useAppStore.getState().pushToast({
                  variant: "error",
                  title: "Failed to load cover",
                  description: "Could not load the current cover image for adjustment.",
                });
              }
            }
          }}
          onRemove={async () => {
            try {
              await onUpdateCover(coverEditingBook.id, "");
              setCoverEditingBook(null);
              setShowCoverManager(false);
            } catch {
              // Keep modal open on failure so user sees the error toast and can retry.
            }
          }}
        />
      )}

      {coverEditingBook && imageToCrop && (
        <CoverEditorModal
          image={imageToCrop}
          onClose={() => {
            setImageToCrop(null);
            setCoverEditingBook(null);
          }}
          onSave={async (base64) => {
            await onUpdateCover(coverEditingBook.id, base64);
            setImageToCrop(null);
            setCoverEditingBook(null);
          }}
        />
      )}
    </div>
  );
}

function FilterChip({
  active,
  count,
  children,
  onClick,
}: {
  active: boolean;
  count: number;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-xs font-semibold transition",
        active
          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
          : "border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]",
      )}
    >
      <span>{children}</span>
      <span
        className={cn(
          "rounded-full px-1.5 py-0.5 text-[11px] tabular-nums",
          active ? "bg-[var(--accent-fg)]/15 text-[var(--accent-fg)]" : "bg-[var(--panel)] text-[var(--text-muted)]",
        )}
      >
        {count}
      </span>
    </button>
  );
}

function BookArtwork({
  book,
  themeName,
  compact = false,
}: {
  book: BookRecord;
  themeName: ThemeName;
  compact?: boolean;
}) {
  const theme = themeMap[themeName] ?? themeMap[DEFAULT_THEME_NAME];
  const monogramChar = (Array.from(book.title.trim())[0] ?? "").toLocaleUpperCase();

  const fallbackArtwork = themeName === "cat-cafe" ? (
    <div aria-hidden="true" className="cafe-book-cover"><span>{monogramChar}</span></div>
  ) : themeName === "lily-pond" ? (
    <div aria-hidden="true" className="pond-book-cover"><span>{monogramChar}</span></div>
  ) : themeName === "e-paper" ? (
    <div aria-hidden="true" className={cn("paper-book-cover", compact && "paper-book-cover-small")}>
      <span>{monogramChar}</span>
    </div>
  ) : (
    <div
      className={cn(
        "relative h-full w-full overflow-hidden",
        themeName === "frosted-glass"
          ? "bg-[linear-gradient(160deg,rgba(38,38,42,0.55)_0%,rgba(16,16,18,0.78)_100%)]"
          : "bg-[var(--panel-soft)]",
      )}
    >
      <div className="absolute inset-0 flex items-center justify-center p-3 text-center">
        <span
          className={cn(
            "font-black leading-none opacity-20 transition-transform duration-500 group-hover:scale-110 group-hover:opacity-30",
            compact ? "text-3xl" : "text-[92px]",
          )}
          style={{ color: theme.accent }}
        >
          {monogramChar}
        </span>
      </div>
    </div>
  );

  if (book.coverPath) {
    return <CoverImage path={book.coverPath} title={book.title} fallback={fallbackArtwork} />;
  }

  return fallbackArtwork;
}

function BookMenuDropdown({
  book,
  isOpen,
  menuRef,
  alwaysVisible = false,
  desktopReady,
  onToggle,
  onTogglePinned,
  onEditName,
  onEditCover,
  onDelete,
  onShare,
}: {
  book: BookRecord;
  isOpen: boolean;
  menuRef?: React.RefObject<HTMLDivElement>;
  alwaysVisible?: boolean;
  desktopReady: boolean;
  onToggle: () => void;
  onTogglePinned: () => Promise<void>;
  onEditName: () => void;
  onEditCover: () => void;
  onDelete: () => Promise<void>;
  onShare?: () => void;
}) {
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`Actions for ${book.title}`}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
        className={cn(
          "inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-popout)_90%,transparent)] text-[var(--text)] transition hover:border-[var(--accent)] backdrop-blur-lg",
          !alwaysVisible &&
            !isOpen &&
            "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100",
        )}
      >
        <MoreHorizontalIcon size={15} />
      </button>

      {isOpen && (
        <div
          ref={menuRef}
          role="menu"
          className="absolute right-0 top-10 z-30 min-w-[196px] rounded-[20px] border border-[var(--border)] bg-[var(--panel-popout)] p-1.5 shadow-2xl backdrop-blur-2xl"
        >
          {onShare && (
            <BookActionButton
              onClick={(event) => {
                event.stopPropagation();
                onShare();
              }}
            >
              Share Milestone
            </BookActionButton>
          )}
          <BookActionButton
            disabled={!desktopReady}
            hint={!desktopReady ? "Desktop Only" : undefined}
            onClick={async (event) => {
              event.stopPropagation();
              await onTogglePinned();
            }}
          >
            {book.pinned ? "Unpin Book" : "Pin to Top"}
          </BookActionButton>
          <BookActionButton
            disabled={!desktopReady}
            hint={!desktopReady ? "Desktop Only" : undefined}
            onClick={(event) => {
              event.stopPropagation();
              onEditName();
            }}
          >
            Rename
          </BookActionButton>
          <BookActionButton
            disabled={!desktopReady}
            hint={!desktopReady ? "Desktop Only" : undefined}
            onClick={(event) => {
              event.stopPropagation();
              onEditCover();
            }}
          >
            Edit Cover
          </BookActionButton>
          <BookActionButton
            danger
            disabled={!desktopReady}
            hint={!desktopReady ? "Desktop Only" : undefined}
            onClick={async (event) => {
              event.stopPropagation();
              await onDelete();
            }}
          >
            Delete
          </BookActionButton>
        </div>
      )}
    </div>
  );
}

function LibraryTipsModal({ onClose, onBrowseCatalog }: { onClose: () => void; onBrowseCatalog: () => void }) {
  const [expandedSection, setExpandedSection] = useState<string | null>("resources");

  const toggleSection = (id: string) => {
    setExpandedSection(expandedSection === id ? null : id);
  };

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      ariaLabelledBy="library-tips-title"
      panelClassName="w-full max-w-xl max-h-[88vh] overflow-y-auto p-7 no-scrollbar"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close tips"
        className="absolute right-6 top-6 rounded-full p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--text)]"
      >
        <CloseIcon size={18} />
      </button>

      <div className="space-y-5">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--accent)]">Resources</p>
          <h2 id="library-tips-title" className="mt-2 text-3xl font-semibold tracking-tight">
            Library Guide & Free Books
          </h2>
        </div>

        <div className="divide-y divide-[var(--border)]">
          <AccordionSection
            title="Need a book to type?"
            isOpen={expandedSection === "need_book"}
            onToggle={() => toggleSection("need_book")}
          >
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">
              TypeRead runs locally and requires <strong className="text-[var(--text)]">DRM-free</strong> files to parse chapters accurately. Encrypted books directly from Kindle or Apple Books cannot be read without conversion.
            </p>
          </AccordionSection>

          <AccordionSection
            title="Supported Filetypes & Formats"
            isOpen={expandedSection === "filetypes"}
            onToggle={() => toggleSection("filetypes")}
          >
            <ul className="grid grid-cols-2 gap-3 text-xs">
              <li className="rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] p-3">
                <strong className="mb-1 block font-mono text-xs text-[var(--accent)]">.epub</strong>
                <span className="text-[var(--text-muted)]">Best experience: preserves chapter structure and cover art.</span>
              </li>
              <li className="rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] p-3">
                <strong className="mb-1 block font-mono text-xs text-[var(--accent)]">.md</strong>
                <span className="text-[var(--text-muted)]">Markdown headings split cleanly into navigable chapters.</span>
              </li>
              <li className="rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] p-3">
                <strong className="mb-1 block font-mono text-xs text-[var(--accent)]">.txt</strong>
                <span className="text-[var(--text-muted)]">Plain text files chunked automatically for smooth typing.</span>
              </li>
              <li className="rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] p-3">
                <strong className="mb-1 block font-mono text-xs text-[var(--accent)]">.pdf</strong>
                <span className="text-[var(--text-muted)]">Extracted to plain text on import (layout varies by PDF).</span>
              </li>
            </ul>
          </AccordionSection>

          <AccordionSection
            title="Where to find high-quality, free books"
            isOpen={expandedSection === "resources"}
            onToggle={() => toggleSection("resources")}
          >
            <div className="mb-3 rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[var(--text)]">Browse Free Classics in TypeRead</p>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    Download curated public-domain EPUBs directly inside the app with one click.
                  </p>
                </div>
                <Button
                  onClick={() => {
                    onClose();
                    onBrowseCatalog();
                  }}
                  className="h-8 shrink-0 gap-1.5 px-3.5 text-xs font-semibold"
                >
                  <BookOpenIcon size={13} />
                  Browse Classics
                </Button>
              </div>
            </div>
            <ul className="space-y-3 text-sm">
              {[
                {
                  name: "Standard Ebooks",
                  url: "https://standardebooks.org/",
                  desc: "Free public domain books formatted as clean EPUBs.",
                },
                {
                  name: "Project Gutenberg",
                  url: "https://www.gutenberg.org/",
                  desc: "Over 70,000 free public domain EPUB and plain-text books.",
                },
                {
                  name: "Open Library & Internet Archive",
                  url: "https://openlibrary.org/",
                  desc: "Open catalog of classic literature and historical texts.",
                },
              ].map((site) => (
                <li key={site.url} className="rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] p-3.5">
                  <a
                    href={site.url}
                    onClick={(e) => {
                      e.preventDefault();
                      void api.openUrl(site.url);
                    }}
                    className="font-semibold text-[var(--text)] underline decoration-[var(--accent)] underline-offset-4 transition hover:text-[var(--accent)]"
                  >
                    {site.name}
                  </a>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">{site.desc}</p>
                </li>
              ))}
            </ul>
          </AccordionSection>

          <AccordionSection
            title="Need to convert file formats?"
            isOpen={expandedSection === "converters"}
            onToggle={() => toggleSection("converters")}
          >
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">
              Use{" "}
              <a
                href="https://calibre-ebook.com/"
                onClick={(e) => {
                  e.preventDefault();
                  void api.openUrl("https://calibre-ebook.com/");
                }}
                className="font-semibold text-[var(--text)] underline decoration-[var(--accent)] underline-offset-4"
              >
                Calibre
              </a>{" "}
              (offline desktop tool) or{" "}
              <a
                href="https://cloudconvert.com/"
                onClick={(e) => {
                  e.preventDefault();
                  void api.openUrl("https://cloudconvert.com/");
                }}
                className="font-semibold text-[var(--text)] underline decoration-[var(--accent)] underline-offset-4"
              >
                CloudConvert
              </a>{" "}
              to convert documents into clean `.epub` files.
            </p>
          </AccordionSection>
        </div>

        <div className="flex items-center justify-between gap-3 pt-2">
          <Button
            variant="ghost"
            onClick={() => {
              onClose();
              triggerOnboardingReplay();
            }}
            className="text-xs"
          >
            Replay App Tour
          </Button>
          <Button className="px-6" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function AccordionSection({
  title,
  isOpen,
  onToggle,
  children,
}: {
  title: string;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="py-3">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="flex w-full items-center justify-between py-1.5 text-left text-sm font-semibold text-[var(--text)] transition-colors hover:text-[var(--accent)]"
      >
        <span>{title}</span>
        {isOpen ? (
          <ChevronUpIcon size={16} className="text-[var(--text-muted)]" />
        ) : (
          <ChevronDownIcon size={16} className="text-[var(--text-muted)]" />
        )}
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            className="overflow-hidden"
          >
            <div className="pt-2.5 pb-1">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function EmptyLibraryState({
  draggingFiles,
  desktopReady,
  onImportBooks,
  onBrowseCatalog,
  onShowTips,
}: {
  draggingFiles: boolean;
  desktopReady: boolean;
  onImportBooks: () => void;
  onBrowseCatalog: () => void;
  onShowTips: () => void;
}) {
  return (
    <Card
      className={cn(
        "flex min-h-[62vh] flex-col items-center justify-center border-dashed p-10 text-center transition",
        draggingFiles && "border-[var(--accent)] bg-[var(--accent-soft)]",
      )}
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
        <UploadIcon size={24} />
      </div>
      <h2 className="mt-5 max-w-2xl text-4xl font-semibold leading-tight">Build your typing library</h2>
      <p className="mt-3 max-w-xl text-sm leading-relaxed text-[var(--text-muted)]">
        Drag and drop DRM-free EPUB, Markdown, TXT, or PDF files anywhere in the window to start reading and typing.
      </p>
      <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
        <Button id="tutorial-import-empty-btn" onClick={onImportBooks} disabled={!desktopReady} className="gap-2 px-5">
          <UploadIcon size={15} />
          Choose Files
        </Button>
        <Button variant="secondary" onClick={onBrowseCatalog} className="gap-2 px-4">
          <BookOpenIcon size={15} />
          Browse Free Classics
        </Button>
        <Button variant="secondary" onClick={onShowTips} className="gap-2 px-4">
          <HelpCircleIcon size={15} />
          Where to Find Free Books
        </Button>
      </div>
    </Card>
  );
}

function EmptySearchState({
  query,
  filter,
  onReset,
}: {
  query: string;
  filter: LibraryFilter;
  onReset: () => void;
}) {
  const filterSubtitle =
    filter === "pinned"
      ? "Pin a favorite title from its menu to keep it at the top of your library."
      : filter === "in-progress"
        ? "Open any book and start reading or typing to see it here."
        : filter === "completed"
          ? "Finish reading or typing a book to collect it here."
          : "Try switching back to All Books.";

  return (
    <Card className="flex min-h-[38vh] flex-col items-center justify-center p-10 text-center">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--text-muted)]">No Matches</p>
      <h2 className="mt-3 text-2xl font-semibold">
        {query ? `Nothing matched “${query}”` : `No ${filter.replace("-", " ")} books yet`}
      </h2>
      <p className="mt-2 text-sm text-[var(--text-muted)]">
        {query ? "Check your spelling or clear your current search filter." : filterSubtitle}
      </p>
      <Button variant="secondary" onClick={onReset} className="mt-5">
        {query ? "Clear Search" : "Show All Books"}
      </Button>
    </Card>
  );
}

function BookActionButton({
  children,
  danger = false,
  disabled = false,
  hint,
  onClick,
}: {
  children: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void | Promise<void>;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      title={disabled ? "Available in the desktop app" : undefined}
      onClick={(event) => {
        if (disabled) {
          event.stopPropagation();
          return;
        }
        void onClick(event);
      }}
      className={cn(
        "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition",
        disabled
          ? "cursor-not-allowed opacity-50 text-[var(--text-muted)]"
          : danger
            ? "text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_14%,transparent)]"
            : "hover:bg-[var(--accent-soft)]",
      )}
    >
      <span>{children}</span>
      {hint && <span className="text-[10px] font-semibold text-[var(--text-muted)]">{hint}</span>}
    </button>
  );
}

function progressForBook(book: BookRecord, type: "type" | "read" = "type") {
  const direct = type === "type" ? book.typeProgress : book.readProgress;
  if (typeof direct === "number" && direct > 0) {
    return Math.max(0, Math.min(1, direct));
  }

  if (book.totalChars <= 0) {
    return 0;
  }

  const chapter = type === "type" ? book.currentChapter : book.readChapter;
  const index = type === "type" ? book.currentIndex : book.readIndex;
  if (chapter > 0 || index > 0) {
    const ratio = index > 0 ? Math.max(0, Math.min(1, index / book.totalChars)) : 0;
    return chapter > 0 ? Math.max(0.01, ratio) : ratio;
  }

  return 0;
}

function CoverManagementModal({
  book,
  onClose,
  onUpload,
  onAdjust,
  onRemove,
}: {
  book: BookRecord;
  onClose: () => void;
  onUpload: () => void;
  onAdjust: () => void | Promise<void>;
  onRemove: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);

  const runAction = async (fn: () => void | Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={true}
      onClose={() => {
        if (!busy) onClose();
      }}
      ariaLabelledBy="cover-manager-title"
      panelClassName="w-full max-w-sm p-7"
    >
      <button
        type="button"
        onClick={onClose}
        disabled={busy}
        aria-label="Close cover manager"
        className="absolute right-5 top-5 rounded-full p-1.5 text-[var(--text-muted)] hover:bg-[var(--panel-soft)] hover:text-[var(--text)] disabled:opacity-40"
      >
        <CloseIcon size={16} />
      </button>

      <div className="mb-6 text-center">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--accent)]">Customize</p>
        <h2 id="cover-manager-title" className="mt-1 text-xl font-semibold">
          Book Cover
        </h2>
      </div>

      <div className="mb-6 flex justify-center">
        <div className="aspect-[2/3] w-32 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--panel-soft)] shadow-inner">
          {book.coverPath ? (
            <CoverImage
              path={book.coverPath}
              title={book.title}
              fallback={
                <div className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
                  <BookOpenIcon size={28} />
                </div>
              }
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
              <BookOpenIcon size={28} />
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <Button onClick={onUpload} disabled={busy} className="h-11 w-full rounded-2xl font-semibold">
          Upload New Cover
        </Button>

        {book.coverPath && (
          <Button variant="secondary" onClick={() => void runAction(onAdjust)} disabled={busy} className="h-11 w-full rounded-2xl">
            Adjust Current Crop
          </Button>
        )}

        {book.coverPath && (
          <Button
            variant="ghost"
            onClick={() => void runAction(onRemove)}
            disabled={busy}
            className="h-10 w-full rounded-2xl text-[var(--danger)]"
          >
            Remove Custom Cover
          </Button>
        )}
      </div>
    </Modal>
  );
}

const MAX_COVER_CACHE_SIZE = 250;
const coverCache = new Map<string, Promise<string>>();

function getCachedBookCover(path: string): Promise<string> {
  const existing = coverCache.get(path);
  if (existing) {
    return existing;
  }
  const promise = api.getBookCover(path).catch((err) => {
    coverCache.delete(path);
    throw err;
  });
  if (coverCache.size >= MAX_COVER_CACHE_SIZE) {
    const oldest = coverCache.keys().next().value;
    if (oldest !== undefined) coverCache.delete(oldest);
  }
  coverCache.set(path, promise);
  return promise;
}

function CoverImage({ path, title, fallback }: { path: string; title?: string; fallback?: ReactNode }) {
  const [url, setUrl] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    let active = true;
    setUrl(null);
    setHasError(false);
    if (!path) return;
    if (path.startsWith("http") || path.startsWith("data:")) {
      setUrl(path);
    } else {
      getCachedBookCover(path)
        .then((result) => {
          if (active) {
            if (result) {
              setUrl(result);
            } else {
              coverCache.delete(path);
              setHasError(true);
            }
          }
        })
        .catch(() => {
          if (active) {
            setHasError(true);
          }
        });
    }
    return () => {
      active = false;
    };
  }, [path]);

  if (hasError) {
    return fallback ? <>{fallback}</> : <div className="h-full w-full bg-[var(--panel-soft)]" />;
  }
  if (!url) return <div className="h-full w-full animate-pulse bg-[var(--panel-soft)]" />;
  return (
    <img
      src={url}
      alt={title ? `Cover of ${title}` : ""}
      loading="lazy"
      decoding="async"
      onError={() => setHasError(true)}
      className="h-full w-full object-cover"
    />
  );
}

function fileNameFromPath(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}

function CoverEditorModal({
  image,
  onClose,
  onSave,
}: {
  image: string;
  onClose: () => void;
  onSave: (base64: string) => Promise<void>;
}) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);
  const [saving, setSaving] = useState(false);
  const [mediaError, setMediaError] = useState(false);

  useEffect(() => {
    setMediaError(false);
    setCroppedAreaPixels(null);
  }, [image]);

  const onCropComplete = useCallback((_croppedArea: Area, areaPixels: Area) => {
    setCroppedAreaPixels(areaPixels);
  }, []);

  const handleSave = async () => {
    if (!croppedAreaPixels || mediaError || saving) return;
    setSaving(true);
    try {
      const croppedImage = await getCroppedImg(image, croppedAreaPixels);
      const base64Data = croppedImage.split(",")[1];
      if (!base64Data) {
        useAppStore.getState().pushToast({
          variant: "error",
          title: "Failed to process cover",
          description: "Could not encode the cropped cover image.",
        });
        return;
      }
      await onSave(base64Data);
    } catch (e) {
      console.error(e);
      useAppStore.getState().pushToast({
        variant: "error",
        title: "Failed to save cover",
        description: e instanceof Error ? e.message : "Could not process the selected cover image.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={true}
      onClose={() => {
        if (!saving) onClose();
      }}
      ariaLabelledBy="crop-cover-title"
      panelClassName="flex h-[80vh] w-full max-w-3xl flex-col overflow-hidden p-0"
    >
      <div className="flex items-center justify-between border-b border-[var(--border)] px-7 py-5">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--accent)]">2:3 Book Ratio</p>
          <h2 id="crop-cover-title" className="text-xl font-semibold">
            Crop Book Cover
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          aria-label="Close cover editor"
          className="rounded-full p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--text)] disabled:opacity-40"
        >
          <CloseIcon size={18} />
        </button>
      </div>

      <div className="relative flex-1 bg-[#0b0b0d]">
        {mediaError ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center text-sm text-zinc-300">
            <p className="font-semibold text-rose-400">Unable to load image</p>
            <p className="mt-1 text-xs text-zinc-400">Please choose a valid PNG, JPG, WebP, or GIF file.</p>
          </div>
        ) : (
          <Cropper
            image={image}
            crop={crop}
            zoom={zoom}
            aspect={2 / 3}
            onCropChange={setCrop}
            onCropComplete={onCropComplete}
            onZoomChange={setZoom}
            onMediaLoaded={() => setMediaError(false)}
            mediaProps={{
              onError: () => {
                setMediaError(true);
                setCroppedAreaPixels(null);
                useAppStore.getState().pushToast({
                  variant: "error",
                  title: "Invalid cover image",
                  description: "Could not decode the selected image file.",
                });
              },
            }}
          />
        )}
      </div>

      <div className="border-t border-[var(--border)] px-7 py-5">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex flex-1 items-center gap-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">Zoom</span>
            <input
              type="range"
              value={zoom}
              min={1}
              max={3}
              step={0.05}
              aria-label="Zoom"
              disabled={mediaError}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-[var(--border)] accent-[var(--accent)]"
            />
          </label>
          <div className="flex justify-end gap-2.5">
            <Button variant="ghost" onClick={onClose} disabled={saving} className="h-10 px-5">
              Cancel
            </Button>
            <Button
              onClick={handleSave}
              disabled={saving || mediaError || !croppedAreaPixels}
              className="h-10 px-6 font-semibold"
            >
              {saving ? "Saving…" : "Apply Cover"}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

async function getCroppedImg(imageSrc: string, pixelCrop: Area): Promise<string> {
  const image = await createImage(imageSrc);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    return "";
  }

  const maxW = 600;
  const maxH = 900;
  const scale = Math.min(1, maxW / Math.max(1, pixelCrop.width), maxH / Math.max(1, pixelCrop.height));
  const outW = Math.max(1, Math.round(pixelCrop.width * scale));
  const outH = Math.max(1, Math.round(pixelCrop.height * scale));

  canvas.width = outW;
  canvas.height = outH;

  ctx.drawImage(
    image,
    pixelCrop.x,
    pixelCrop.y,
    pixelCrop.width,
    pixelCrop.height,
    0,
    0,
    outW,
    outH,
  );

  return canvas.toDataURL("image/jpeg", 0.9);
}

function createImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener("load", () => resolve(image));
    image.addEventListener("error", (error) => reject(error));
    image.setAttribute("crossOrigin", "anonymous");
    image.src = url;
  });
}
