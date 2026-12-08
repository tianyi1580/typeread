import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/tauri";
import {
  filterCatalogBooks,
  findLibraryBookMatch,
  formatCatalogSize,
  formatCatalogWordCount,
  formatCatalogYear,
  getUniqueCatalogGenres,
  type CatalogLengthFilter,
} from "../lib/catalog";
import { cn } from "../lib/utils";
import { CATALOG_FORMS, type BookRecord, type CatalogBook, type CatalogManifest } from "../types";
import { Button } from "./ui/button";
import {
  AlertCircleIcon,
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  DownloadIcon,
  InfoCircleIcon,
  RotateCcwIcon,
  SearchIcon,
} from "./ui/icons";
import { Modal } from "./ui/modal";

export interface CatalogModalProps {
  isOpen: boolean;
  onClose: () => void;
  desktopReady: boolean;
  libraryBooks: BookRecord[];
  downloadingIds: Record<string, boolean>;
  onDownloadBook: (book: CatalogBook) => void | Promise<void>;
  onOpenBook: (bookId: number) => void;
}

export function CatalogModal({
  isOpen,
  onClose,
  desktopReady,
  libraryBooks,
  downloadingIds,
  onDownloadBook,
  onOpenBook,
}: CatalogModalProps) {
  const [manifest, setManifest] = useState<CatalogManifest | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [selectedForm, setSelectedForm] = useState<string>("all");
  const [selectedGenre, setSelectedGenre] = useState<string>("all");
  const [selectedLength, setSelectedLength] = useState<CatalogLengthFilter>("all");

  const searchInputRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef(0);

  const loadCatalog = useCallback(async (forceRefresh = false) => {
    if (!desktopReady) {
      return;
    }

    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);

    try {
      const nextManifest = await api.fetchCatalog(forceRefresh);
      if (requestIdRef.current !== requestId) {
        return;
      }
      setManifest(nextManifest);
    } catch (caught) {
      if (requestIdRef.current !== requestId) {
        return;
      }
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to reach the free classics catalog right now.",
      );
    } finally {
      if (requestIdRef.current === requestId) {
        setLoading(false);
      }
    }
  }, [desktopReady]);

  useEffect(() => {
    if (!isOpen) {
      setSearchFocused(false);
      return;
    }
    if (!desktopReady) {
      return;
    }
    if (!manifest) {
      void loadCatalog(false);
    }
  }, [isOpen, desktopReady, manifest, loadCatalog]);

  const allBooks = manifest?.books ?? [];

  const genres = useMemo(() => getUniqueCatalogGenres(allBooks), [allBooks]);

  const formCounts = useMemo(() => {
    const baseFiltered = filterCatalogBooks(allBooks, {
      query,
      form: "all",
      genre: selectedGenre,
      length: selectedLength,
    });

    const counts: Record<string, number> = { all: baseFiltered.length };
    for (const form of CATALOG_FORMS) {
      counts[form] = 0;
    }
    for (const book of baseFiltered) {
      counts[book.form] = (counts[book.form] ?? 0) + 1;
    }
    return counts;
  }, [allBooks, query, selectedGenre, selectedLength]);

  const filteredBooks = useMemo(
    () =>
      filterCatalogBooks(allBooks, {
        query,
        form: selectedForm,
        genre: selectedGenre,
        length: selectedLength,
      }),
    [allBooks, query, selectedForm, selectedGenre, selectedLength],
  );

  const hasActiveFilters =
    query.trim().length > 0 ||
    selectedForm !== "all" ||
    selectedGenre !== "all" ||
    selectedLength !== "all";

  const resetFilters = () => {
    setQuery("");
    setSelectedForm("all");
    setSelectedGenre("all");
    setSelectedLength("all");
  };

  const subtitle = !desktopReady
    ? "Curated public-domain EPUBs ready to read and type"
    : manifest
      ? `${manifest.books.length} curated ${manifest.books.length === 1 ? "work" : "works"} ready to read and type`
      : "Curated public-domain EPUBs ready to read and type";

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="free-classics-title"
      panelClassName="flex h-[min(860px,88vh)] w-full max-w-[1140px] flex-col overflow-hidden p-0"
    >
      {/* Header */}
      <div className="shrink-0 border-b border-[var(--border)] px-6 pb-4 pt-5 sm:px-7">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--accent)]">
              Public Domain Library
            </p>
            <h2
              id="free-classics-title"
              className="mt-1 truncate text-2xl font-semibold tracking-tight text-[var(--text)]"
            >
              Browse Free Classics
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">{subtitle}</p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {desktopReady && (
              <button
                type="button"
                onClick={() => void loadCatalog(true)}
                disabled={loading}
                aria-label="Refresh catalog"
                title="Refresh catalog"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)] text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RotateCcwIcon size={15} className={cn(loading && "animate-spin")} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close catalog"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--text)]"
            >
              <CloseIcon size={18} />
            </button>
          </div>
        </div>

        {/* Search & Filters (Desktop ready & manifest available or loading) */}
        {desktopReady && (
          <div className="mt-4 space-y-3">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <label className="flex flex-1 items-center gap-2.5 rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)] px-4 py-2 text-sm transition focus-within:border-[var(--accent)]">
                <SearchIcon size={15} className="shrink-0 text-[var(--text-muted)]" />
                <input
                  ref={searchInputRef}
                  data-autofocus
                  data-dismiss-on-escape={searchFocused && query ? "true" : undefined}
                  type="text"
                  value={query}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setSearchFocused(false)}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && query) {
                      event.preventDefault();
                      event.stopPropagation();
                      setQuery("");
                    }
                  }}
                  placeholder="Search title, author, or topic…"
                  className="w-full bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--text-muted)]"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      searchInputRef.current?.focus();
                    }}
                    aria-label="Clear catalog search"
                    className="shrink-0 rounded-full p-0.5 text-[var(--text-muted)] transition hover:bg-[var(--panel)] hover:text-[var(--text)]"
                  >
                    <CloseIcon size={14} />
                  </button>
                )}
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex items-center">
                  <select
                    value={selectedGenre}
                    onChange={(event) => setSelectedGenre(event.target.value)}
                    aria-label="Filter by genre"
                    className="h-9 cursor-pointer appearance-none rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)] pl-3.5 pr-8 text-xs font-medium text-[var(--text)] outline-none transition hover:border-[var(--accent)] focus:border-[var(--accent)]"
                  >
                    <option value="all" className="bg-[var(--bg)] text-[var(--text)]">
                      All Genres
                    </option>
                    {genres.map((genre) => (
                      <option key={genre} value={genre} className="bg-[var(--bg)] text-[var(--text)]">
                        {genre}
                      </option>
                    ))}
                  </select>
                  <ChevronDownIcon size={13} className="pointer-events-none absolute right-3 text-[var(--text-muted)]" />
                </div>

                <div className="relative flex items-center">
                  <select
                    value={selectedLength}
                    onChange={(event) => setSelectedLength(event.target.value as CatalogLengthFilter)}
                    aria-label="Filter by length"
                    className="h-9 cursor-pointer appearance-none rounded-full border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)] pl-3.5 pr-8 text-xs font-medium text-[var(--text)] outline-none transition hover:border-[var(--accent)] focus:border-[var(--accent)]"
                  >
                    <option value="all" className="bg-[var(--bg)] text-[var(--text)]">
                      Any Length
                    </option>
                    <option value="short" className="bg-[var(--bg)] text-[var(--text)]">
                      Short (&lt; 30k words)
                    </option>
                    <option value="medium" className="bg-[var(--bg)] text-[var(--text)]">
                      Medium (30k–90k words)
                    </option>
                    <option value="long" className="bg-[var(--bg)] text-[var(--text)]">
                      Long (90k+ words)
                    </option>
                  </select>
                  <ChevronDownIcon size={13} className="pointer-events-none absolute right-3 text-[var(--text-muted)]" />
                </div>
              </div>
            </div>

            {/* Literary Form Filter Chips */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by literary form">
                <CatalogFilterChip
                  active={selectedForm === "all"}
                  count={formCounts.all ?? 0}
                  onClick={() => setSelectedForm("all")}
                >
                  All
                </CatalogFilterChip>
                {CATALOG_FORMS.map((form) => (
                  <CatalogFilterChip
                    key={form}
                    active={selectedForm === form}
                    count={formCounts[form] ?? 0}
                    onClick={() => setSelectedForm(form)}
                  >
                    {form}
                  </CatalogFilterChip>
                ))}
              </div>

              {hasActiveFilters && filteredBooks.length > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-xs font-medium text-[var(--accent)] transition hover:underline"
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-6 py-5 sm:px-7">
        {!desktopReady ? (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center rounded-[24px] border border-dashed border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_45%,transparent)] p-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <InfoCircleIcon size={22} />
            </div>
            <h3 className="mt-4 text-xl font-semibold text-[var(--text)]">Desktop App Required</h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--text-muted)]">
              Downloading and importing free public-domain classics requires running TypeRead&apos;s desktop app so EPUBs can be verified and saved locally.
            </p>
            <Button variant="secondary" onClick={onClose} className="mt-6 px-5">
              Close
            </Button>
          </div>
        ) : loading && !manifest ? (
          <div
            className="flex h-full min-h-[320px] flex-col items-center justify-center gap-3 text-center"
            role="status"
            aria-live="polite"
          >
            <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-[var(--accent-soft)] border-t-[var(--accent)]" />
            <p className="text-sm font-medium text-[var(--text-muted)]">Loading free classics catalog…</p>
          </div>
        ) : error && !manifest ? (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center rounded-[24px] border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_55%,transparent)] p-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] text-[var(--danger)]">
              <AlertCircleIcon size={22} />
            </div>
            <h3 className="mt-4 text-xl font-semibold text-[var(--text)]">Unable to Load Catalog</h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--text-muted)]">{error}</p>
            <Button onClick={() => void loadCatalog(true)} className="mt-6 gap-2 px-5">
              <RotateCcwIcon size={14} />
              Retry
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {error && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--danger)]/40 bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-4 py-3 text-xs">
                <span className="text-[var(--text)]">{error}</span>
                <Button variant="secondary" onClick={() => void loadCatalog(true)} className="h-8 px-3 text-xs">
                  Retry
                </Button>
              </div>
            )}

            {filteredBooks.length === 0 ? (
              <div className="flex min-h-[300px] flex-col items-center justify-center rounded-[24px] border border-dashed border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_40%,transparent)] p-8 text-center">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                  No Matches
                </p>
                <h3 className="mt-2.5 text-xl font-semibold text-[var(--text)]">
                  No classics matched your filters
                </h3>
                <p className="mt-1.5 max-w-md text-sm text-[var(--text-muted)]">
                  Try clearing your search or switching back to all forms, genres, and lengths.
                </p>
                <Button variant="secondary" onClick={resetFilters} className="mt-5 px-5">
                  Reset Filters
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {filteredBooks.map((book) => {
                  const matchingBook = findLibraryBookMatch(book, libraryBooks);
                  const isDownloading = Boolean(downloadingIds[book.id]);

                  return (
                    <article
                      key={book.id}
                      className="flex flex-col justify-between gap-4 rounded-[22px] border border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_68%,transparent)] p-4 transition hover:border-[var(--accent)]"
                    >
                      <div className="min-w-0 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                              {book.form}
                            </span>
                            <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                              {book.genre}
                            </span>
                          </div>
                          <span className="text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
                            {formatCatalogYear(book.year)}
                          </span>
                        </div>

                        <div className="min-w-0">
                          <h3
                            className="line-clamp-2 text-base font-semibold leading-snug text-[var(--text)]"
                            title={book.title}
                          >
                            {book.title}
                          </h3>
                          <p className="mt-0.5 truncate text-xs font-medium text-[var(--text-muted)]">
                            {book.author}
                          </p>
                        </div>

                        <p className="line-clamp-2 text-xs leading-relaxed text-[var(--text-muted)]">
                          {book.description}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
                        <p className="truncate text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
                          {formatCatalogWordCount(book.wordCount)} · {book.chapterCount} ch ·{" "}
                          {formatCatalogSize(book.sizeBytes)}
                        </p>

                        {matchingBook ? (
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--success)_16%,transparent)] px-2.5 py-1 text-[11px] font-semibold text-[var(--success)]">
                              <CheckIcon size={12} />
                              In Library
                            </span>
                            <Button
                              variant="secondary"
                              onClick={() => {
                                onClose();
                                onOpenBook(matchingBook.id);
                              }}
                              className="h-8 gap-1.5 px-3 text-xs font-semibold"
                            >
                              <BookOpenIcon size={13} />
                              Open
                            </Button>
                          </div>
                        ) : isDownloading ? (
                          <Button disabled className="h-8 shrink-0 gap-1.5 px-3.5 text-xs font-semibold">
                            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--accent-fg)]/30 border-t-[var(--accent-fg)]" />
                            Downloading…
                          </Button>
                        ) : (
                          <Button
                            onClick={() => void onDownloadBook(book)}
                            className="h-8 shrink-0 gap-1.5 px-3.5 text-xs font-semibold"
                          >
                            <DownloadIcon size={13} />
                            Download
                          </Button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

function CatalogFilterChip({
  active,
  count,
  children,
  onClick,
}: {
  active: boolean;
  count: number;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition",
        active
          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
          : "border-[var(--border)] bg-[color-mix(in_srgb,var(--panel-soft)_80%,transparent)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]",
      )}
    >
      <span>{children}</span>
      <span
        className={cn(
          "rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
          active ? "bg-[var(--accent-fg)]/15 text-[var(--accent-fg)]" : "bg-[var(--panel)] text-[var(--text-muted)]",
        )}
      >
        {count}
      </span>
    </button>
  );
}
