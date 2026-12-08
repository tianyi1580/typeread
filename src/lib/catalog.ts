import type { BookRecord, CatalogBook } from "../types";

export type CatalogLengthFilter = "all" | "short" | "medium" | "long";

export interface CatalogFilterOptions {
  query: string;
  form: string;
  genre: string;
  length: CatalogLengthFilter;
}

export function normalizeForMatch(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function findLibraryBookMatch(entry: CatalogBook, libraryBooks: BookRecord[]): BookRecord | undefined {
  const managedUnixSuffix = `/catalog-${entry.id}.epub`;
  const managedWindowsSuffix = `\\catalog-${entry.id}.epub`;
  const managedBasename = `catalog-${entry.id}.epub`;

  const pathMatch = libraryBooks.find(
    (book) =>
      book.path.endsWith(managedUnixSuffix) ||
      book.path.endsWith(managedWindowsSuffix) ||
      book.path === managedBasename,
  );
  if (pathMatch) {
    return pathMatch;
  }

  const targetTitle = normalizeForMatch(entry.title);
  const targetAuthor = normalizeForMatch(entry.author);
  if (!targetTitle) {
    return undefined;
  }

  return libraryBooks.find(
    (book) =>
      normalizeForMatch(book.title) === targetTitle &&
      normalizeForMatch(book.author ?? "") === targetAuthor,
  );
}

export function matchesCatalogLength(wordCount: number, length: CatalogLengthFilter): boolean {
  if (length === "short") {
    return wordCount < 30_000;
  }
  if (length === "medium") {
    return wordCount >= 30_000 && wordCount <= 90_000;
  }
  if (length === "long") {
    return wordCount > 90_000;
  }
  return true;
}

export function filterCatalogBooks(books: CatalogBook[], options: CatalogFilterOptions): CatalogBook[] {
  const trimmedQuery = options.query.trim().toLowerCase();
  const terms = trimmedQuery ? trimmedQuery.split(/\s+/) : [];

  return books.filter((book) => {
    if (options.form && options.form !== "all" && book.form !== options.form) {
      return false;
    }

    if (options.genre && options.genre !== "all" && book.genre !== options.genre) {
      return false;
    }

    if (!matchesCatalogLength(book.wordCount, options.length)) {
      return false;
    }

    if (terms.length > 0) {
      const rawHaystack = [
        book.title,
        book.author,
        book.genre,
        book.form,
        book.description,
        String(book.year),
      ]
        .join(" ")
        .toLowerCase();
      const normalizedHaystack = normalizeForMatch(rawHaystack);

      const matchesAll = terms.every((term) => {
        if (rawHaystack.includes(term)) {
          return true;
        }
        const normalizedTerm = normalizeForMatch(term);
        return normalizedTerm.length > 0 && normalizedHaystack.includes(normalizedTerm);
      });

      if (!matchesAll) {
        return false;
      }
    }

    return true;
  });
}

export function getUniqueCatalogGenres(books: CatalogBook[]): string[] {
  const set = new Set<string>();
  for (const book of books) {
    if (book.genre.trim()) {
      set.add(book.genre);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function formatCatalogYear(year: number): string {
  if (year < 0) {
    return `${Math.abs(year)} BCE`;
  }
  return String(year);
}

export function formatCatalogWordCount(wordCount: number): string {
  if (wordCount >= 1000) {
    return `${Math.round(wordCount / 1000)}k words`;
  }
  return `${wordCount} words`;
}

export function formatCatalogSize(sizeBytes: number): string {
  if (sizeBytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
  }
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}
