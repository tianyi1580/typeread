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
  SparklesIcon,
  UploadIcon,
} from "./ui/icons";
import { triggerOnboardingReplay } from "./OnboardingTutorial";
import { api } from "../lib/tauri";
import { DEFAULT_THEME_NAME, themeMap } from "../theme";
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
  onOpenBook: (bookId: number, mode?: "type" | "read") => void;
  onRenameBook: (bookId: number, title: string) => Promise<void>;
  onUpdateCover: (bookId: number, imageDataBase64: string) => Promise<void>;
  onTogglePinned: (bookId: number, pinned: boolean) => Promise<void>;
  onDeleteBook: (bookId: number) => Promise<void>;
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
  onOpenBook,
  onRenameBook,
  onUpdateCover,
  onTogglePinned,
  onDeleteBook,
}: LibraryViewProps) {
  const [menuBookId, setMenuBookId] = useState<number | null>(null);
  const [showTips, setShowTips] = useState(false);
  const [editingBook, setEditingBook] = useState<BookRecord | null>(null);
  const [coverEditingBook, setCoverEditingBook] = useState<BookRecord | null>(null);
  const [showCoverManager, setShowCoverManager] = useState(false);
  const [imageToCrop, setImageToCrop] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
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

  const emptyLibrary = allBooksCount === 0 && normalizedSearchQuery.length === 0;

  // Spotlight book: active book or most progressed in-progress book, or first book
  const spotlightBook = useMemo(() => {
    if (books.length === 0) return null;
    if (currentBookId !== null) {
      const match = books.find((b) => b.id === currentBookId);
      if (match) return match;
    }
    const inProgress = books.find((b) => {
      const p = progressForBook(b, "type");
      return p > 0 && p < 0.995;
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
      if (p >= 0.995) completed += 1;
      else if (p > 0.002) inProgress += 1;
    }
    return { all: books.length, pinned, inProgress, completed };
  }, [books]);

  const displayedBooks = useMemo(() => {
    const filtered = books.filter((book) => {
      if (filter === "pinned") return book.pinned;
      const p = Math.max(progressForBook(book, "type"), progressForBook(book, "read"));
      if (filter === "completed") return p >= 0.995;
      if (filter === "in-progress") return p > 0.002 && p < 0.995;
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
    if (!editingBook) {
      return;
    }

    const nextTitle = draftTitle.trim();
    if (!nextTitle || nextTitle === editingBook.title) {
      setEditingBook(null);
      return;
    }

    try {
      await onRenameBook(editingBook.id, nextTitle);
      setEditingBook(null);
    } catch {
      // Keep modal open on error so user can retry.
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
                className="relative aspect-[2/3] w-16 shrink-0 overflow-hidden rounded-xl border border-[var(--border)] shadow-lg transition hover:scale-[1.03] sm:w-20"
              >
                <BookArtwork book={spotlightBook} themeName={themeName} compact />
              </button>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                    <SparklesIcon size={12} />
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
                    {Math.round(progressForBook(spotlightBook, "type") * 100)}% typed
                  </span>
                  {progressForBook(spotlightBook, "read") > progressForBook(spotlightBook, "type") && (
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <BookOpenIcon size={13} />
                      {Math.round(progressForBook(spotlightBook, "read") * 100)}% read
                    </span>
                  )}
                  <div className="hidden h-1.5 w-36 overflow-hidden rounded-full bg-[var(--panel-soft)] sm:block">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-all duration-500"
                      style={{ width: `${Math.max(2, Math.round(progressForBook(spotlightBook, "type") * 100))}%` }}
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
            onShowTips={() => setShowTips(true)}
          />
        ) : displayedBooks.length === 0 ? (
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
                  className="group relative flex items-center justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel)_90%,transparent)] px-4 py-3 transition hover:border-[var(--accent)]"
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
                      {Math.round(typeProgress * 100)}%
                    </span>
                    {readProgress > typeProgress && (
                      <span className="inline-flex min-w-[64px] items-center justify-end gap-1.5 tabular-nums">
                        <BookOpenIcon size={13} />
                        {Math.round(readProgress * 100)}%
                      </span>
                    )}
                  </div>

                  <div className="relative z-20 flex items-center gap-2">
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
                      onDelete={async () => {
                        setMenuBookId(null);
                        await onDeleteBook(book.id);
                      }}
                    />
                  </div>
                </div>
              );
            })}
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
                    "group relative isolate flex flex-col rounded-[22px] border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel)_92%,transparent)] text-left shadow-panel transition duration-200 hover:-translate-y-1 hover:border-[var(--accent)] focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]",
                    themeName === "frosted-glass" &&
                      "border-white/[0.09] border-t-white/[0.17] bg-[linear-gradient(180deg,rgba(36,36,40,0.68)_0%,rgba(20,20,22,0.74)_100%)]",
                  )}
                >
                  <button
                    type="button"
                    aria-label={`Open ${book.title}`}
                    onClick={() => onOpenBook(book.id)}
                    className="absolute inset-0 z-0 rounded-[22px] focus-visible:outline-none"
                  />

                  {/* 2:3 Cover Artwork Container (matches CoverEditorModal crop aspect 2/3) */}
                  <div className="pointer-events-none relative aspect-[2/3] w-full overflow-hidden rounded-t-[21px]">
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
                            {Math.round(typeProgress * 100)}%
                          </span>
                          {readProgress > typeProgress && (
                            <span className="inline-flex items-center gap-1 text-[var(--accent)]" title="Reading progress">
                              <BookOpenIcon size={12} />
                              {Math.round(readProgress * 100)}%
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

            {pendingImports.map((path) => (
              <article
                key={path}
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

      {showTips && <LibraryTipsModal onClose={() => setShowTips(false)} />}

      <Modal
        isOpen={Boolean(editingBook)}
        onClose={() => setEditingBook(null)}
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
              onChange={(event) => setDraftTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  void submitRename();
                }
              }}
              className="mt-4 w-full rounded-2xl border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-3 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
            <div className="mt-6 flex justify-end gap-2.5">
              <Button variant="ghost" onClick={() => setEditingBook(null)}>
                Cancel
              </Button>
              <Button onClick={() => void submitRename()}>Save</Button>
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
            const reader = new FileReader();
            reader.onload = () => {
              setImageToCrop(reader.result as string);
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
                const base64 = await api.getBookCover(coverEditingBook.coverPath);
                setImageToCrop(base64);
                setShowCoverManager(false);
              } catch (e) {
                console.error("Failed to load current cover for adjustment", e);
              }
            }
          }}
          onRemove={async () => {
            await onUpdateCover(coverEditingBook.id, "");
            setCoverEditingBook(null);
            setShowCoverManager(false);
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

  if (book.coverPath) {
    return <CoverImage path={book.coverPath} title={book.title} />;
  }

  return (
    <div
      className={cn(
        "relative h-full w-full overflow-hidden",
        themeName === "frosted-glass"
          ? "bg-[linear-gradient(160deg,rgba(38,38,42,0.55)_0%,rgba(16,16,18,0.78)_100%)]"
          : "bg-[var(--panel-soft)]",
      )}
    >
      <div
        className={cn("absolute inset-0", themeName === "frosted-glass" ? "opacity-25" : "opacity-40")}
        style={{
          background:
            themeName === "frosted-glass"
              ? `
                radial-gradient(at 0% 0%, rgba(255, 255, 255, 0.22) 0px, transparent 52%),
                radial-gradient(at 100% 100%, rgba(113, 113, 122, 0.24) 0px, transparent 52%)
              `
              : `
                radial-gradient(at 0% 0%, ${theme.accent} 0px, transparent 50%),
                radial-gradient(at 100% 0%, ${theme.accentSoft} 0px, transparent 50%),
                radial-gradient(at 100% 100%, ${theme.accent} 0px, transparent 50%),
                radial-gradient(at 0% 100%, ${theme.accentSoft} 0px, transparent 50%)
              `,
          filter: "blur(32px)",
        }}
      />
      <div className="absolute inset-0 flex items-center justify-center p-3 text-center">
        <span
          className={cn(
            "font-black leading-none opacity-20 transition-transform duration-500 group-hover:scale-110 group-hover:opacity-30",
            compact ? "text-3xl" : "text-[92px]",
          )}
          style={{ color: theme.accent }}
        >
          {book.title.charAt(0).toUpperCase()}
        </span>
      </div>
    </div>
  );
}

function BookMenuDropdown({
  book,
  isOpen,
  menuRef,
  alwaysVisible = false,
  onToggle,
  onTogglePinned,
  onEditName,
  onEditCover,
  onDelete,
}: {
  book: BookRecord;
  isOpen: boolean;
  menuRef?: React.RefObject<HTMLDivElement>;
  alwaysVisible?: boolean;
  onToggle: () => void;
  onTogglePinned: () => Promise<void>;
  onEditName: () => void;
  onEditCover: () => void;
  onDelete: () => Promise<void>;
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
          className="absolute right-0 top-10 z-30 min-w-[176px] rounded-[20px] border border-[var(--border)] bg-[var(--panel-popout)] p-1.5 shadow-2xl backdrop-blur-2xl"
        >
          <BookActionButton
            onClick={async (event) => {
              event.stopPropagation();
              await onTogglePinned();
            }}
          >
            {book.pinned ? "Unpin Book" : "Pin to Top"}
          </BookActionButton>
          <BookActionButton
            onClick={(event) => {
              event.stopPropagation();
              onEditName();
            }}
          >
            Rename
          </BookActionButton>
          <BookActionButton
            onClick={(event) => {
              event.stopPropagation();
              onEditCover();
            }}
          >
            Edit Cover
          </BookActionButton>
          <BookActionButton
            danger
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

function LibraryTipsModal({ onClose }: { onClose: () => void }) {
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
            <ul className="space-y-3 text-sm">
              {[
                {
                  name: "Standard Ebooks",
                  url: "https://standardebooks.org/",
                  desc: "Public domain classics curated and formatted into pristine EPUBs.",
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
  onShowTips,
}: {
  draggingFiles: boolean;
  desktopReady: boolean;
  onImportBooks: () => void;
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
  return (
    <Card className="flex min-h-[38vh] flex-col items-center justify-center p-10 text-center">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--text-muted)]">No Matches</p>
      <h2 className="mt-3 text-2xl font-semibold">
        {query ? `Nothing matched “${query}”` : `No ${filter.replace("-", " ")} books yet`}
      </h2>
      <p className="mt-2 text-sm text-[var(--text-muted)]">
        {query
          ? "Check your spelling or clear your current search filter."
          : "Try switching back to All Books or pinning a favorite title."}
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
  onClick,
}: {
  children: ReactNode;
  danger?: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void | Promise<void>;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(
        "flex w-full items-center rounded-xl px-3 py-2 text-left text-xs font-medium transition hover:bg-[var(--accent-soft)]",
        danger && "text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_14%,transparent)]",
      )}
    >
      {children}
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
  if (chapter === 0 && index > 0) {
    return Math.max(0, Math.min(1, index / book.totalChars));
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
  onAdjust: () => void;
  onRemove: () => void;
}) {
  return (
    <Modal isOpen={true} onClose={onClose} ariaLabelledBy="cover-manager-title" panelClassName="w-full max-w-sm p-7">
      <button
        type="button"
        onClick={onClose}
        aria-label="Close cover manager"
        className="absolute right-5 top-5 rounded-full p-1.5 text-[var(--text-muted)] hover:bg-[var(--panel-soft)] hover:text-[var(--text)]"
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
            <CoverImage path={book.coverPath} title={book.title} />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
              <BookOpenIcon size={28} />
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <Button onClick={onUpload} className="h-11 w-full rounded-2xl font-semibold">
          Upload New Cover
        </Button>

        {book.coverPath && (
          <Button variant="secondary" onClick={onAdjust} className="h-11 w-full rounded-2xl">
            Adjust Current Crop
          </Button>
        )}

        {book.coverPath && (
          <Button variant="ghost" onClick={onRemove} className="h-10 w-full rounded-2xl text-[var(--danger)]">
            Remove Custom Cover
          </Button>
        )}
      </div>
    </Modal>
  );
}

function CoverImage({ path, title }: { path: string; title?: string }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!path) return;
    if (path.startsWith("http") || path.startsWith("data:")) {
      setUrl(path);
    } else {
      api
        .getBookCover(path)
        .then((result) => {
          if (active) setUrl(result);
        })
        .catch(console.error);
    }
    return () => {
      active = false;
    };
  }, [path]);

  if (!url) return <div className="h-full w-full animate-pulse bg-[var(--panel-soft)]" />;
  return <img src={url} alt={title ? `Cover of ${title}` : ""} className="h-full w-full object-cover" />;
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

  const onCropComplete = useCallback((_croppedArea: Area, areaPixels: Area) => {
    setCroppedAreaPixels(areaPixels);
  }, []);

  const handleSave = async () => {
    if (!croppedAreaPixels) return;
    setSaving(true);
    try {
      const croppedImage = await getCroppedImg(image, croppedAreaPixels);
      const base64Data = croppedImage.split(",")[1];
      await onSave(base64Data);
    } catch (e) {
      console.error(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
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
          aria-label="Close cover editor"
          className="rounded-full p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--text)]"
        >
          <CloseIcon size={18} />
        </button>
      </div>

      <div className="relative flex-1 bg-[#0b0b0d]">
        <Cropper
          image={image}
          crop={crop}
          zoom={zoom}
          aspect={2 / 3}
          onCropChange={setCrop}
          onCropComplete={onCropComplete}
          onZoomChange={setZoom}
        />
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
              onChange={(e) => setZoom(Number(e.target.value))}
              className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-[var(--border)] accent-[var(--accent)]"
            />
          </label>
          <div className="flex justify-end gap-2.5">
            <Button variant="ghost" onClick={onClose} className="h-10 px-5">
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving} className="h-10 px-6 font-semibold">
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

  canvas.width = pixelCrop.width;
  canvas.height = pixelCrop.height;

  ctx.drawImage(
    image,
    pixelCrop.x,
    pixelCrop.y,
    pixelCrop.width,
    pixelCrop.height,
    0,
    0,
    pixelCrop.width,
    pixelCrop.height,
  );

  return canvas.toDataURL("image/png");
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
