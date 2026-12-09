import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CatalogModal } from "../CatalogModal";
import { api } from "../../lib/tauri";
import {
  filterCatalogBooks,
  findLibraryBookMatch,
  normalizeForMatch,
} from "../../lib/catalog";
import type { BookRecord, CatalogBook, CatalogManifest } from "../../types";

vi.mock("../../lib/tauri", () => ({
  api: {
    fetchCatalog: vi.fn(),
    downloadCatalogBook: vi.fn(),
    isDesktop: vi.fn(() => true),
  },
}));

const mockedFetchCatalog = vi.mocked(api.fetchCatalog);

function makeCatalogBook(overrides: Partial<CatalogBook> = {}): CatalogBook {
  const id = overrides.id ?? "pride-and-prejudice";
  return {
    id,
    title: "Pride and Prejudice",
    author: "Jane Austen",
    form: "Novel",
    genre: "Classics",
    language: "en",
    year: 1813,
    description: "Elizabeth Bennet navigates society, family expectations, and pride in Regency England.",
    source: "Standard Ebooks",
    filename: `${id}.epub`,
    path: `books/${id}.epub`,
    sizeBytes: 412_345,
    sha256: "a".repeat(64),
    wordCount: 122_189,
    charCount: 684_210,
    chapterCount: 61,
    ...overrides,
  };
}

function makeLibraryBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    id: 1,
    title: "Sample Book",
    author: "Sample Author",
    path: "/Users/test/Library/Application Support/TypeRead/extracted_books/sample.epub",
    format: "epub",
    coverPath: null,
    currentIndex: 0,
    currentChapter: 0,
    readIndex: 0,
    readChapter: 0,
    typeProgress: 0,
    readProgress: 0,
    totalChars: 100_000,
    pinned: false,
    averageWpm: 0,
    addedAt: "2026-12-08T00:00:00Z",
    ...overrides,
  };
}

const sampleBooks: CatalogBook[] = [
  makeCatalogBook({
    id: "pride-and-prejudice",
    title: "Pride and Prejudice",
    author: "Jane Austen",
    form: "Novel",
    genre: "Classics",
    year: 1813,
    wordCount: 122_189,
    chapterCount: 61,
  }),
  makeCatalogBook({
    id: "the-time-machine",
    title: "The Time Machine",
    author: "H. G. Wells",
    form: "Novel",
    genre: "Sci-Fi & Fantasy",
    year: 1895,
    description: "A Victorian scientist travels forward to witness humanity's distant future.",
    wordCount: 32_500,
    chapterCount: 16,
  }),
  makeCatalogBook({
    id: "meditations",
    title: "Meditations",
    author: "Marcus Aurelius",
    form: "Essays & Philosophy",
    genre: "Philosophy",
    year: 180,
    description: "Private Stoic reflections on duty, resilience, and self-mastery.",
    wordCount: 44_000,
    chapterCount: 12,
  }),
  makeCatalogBook({
    id: "jane-eyre",
    title: "Jane Eyre",
    author: "Charlotte Brontë",
    form: "Novel",
    genre: "Gothic & Horror",
    year: 1847,
    description: "An orphaned governess asserts her independence at Thornfield Hall.",
    wordCount: 185_000,
    chapterCount: 38,
  }),
  makeCatalogBook({
    id: "the-importance-of-being-earnest",
    title: "The Importance of Being Earnest",
    author: "Oscar Wilde",
    form: "Drama",
    genre: "Drama & Plays",
    year: 1895,
    description: "A sparkling comedy of mistaken identities and Victorian manners.",
    wordCount: 21_500,
    chapterCount: 3,
  }),
  makeCatalogBook({
    id: "republic",
    title: "The Republic",
    author: "Plato",
    form: "Essays & Philosophy",
    genre: "Philosophy",
    year: -380,
    description: "Socratic dialogue examining justice and the ideal city-state.",
    wordCount: 118_000,
    chapterCount: 10,
  }),
];

const sampleManifest: CatalogManifest = {
  version: 1,
  generatedAt: "2026-12-08T00:00:00Z",
  baseUrl: "https://tianyi1580.github.io/typeread/",
  books: sampleBooks,
};

describe("catalog helpers", () => {
  it("normalizes diacritics, punctuation, and whitespace for matching", () => {
    expect(normalizeForMatch("Charlotte Brontë")).toBe("charlotte bronte");
    expect(normalizeForMatch("H. G. Wells")).toBe("h g wells");
    expect(normalizeForMatch("  Pride & Prejudice! ")).toBe("pride prejudice");
  });

  it("matches downloaded catalog books by managed path suffix (Unix & Windows) and starter books by normalized title/author", () => {
    const unixLibraryBook = makeLibraryBook({
      id: 10,
      title: "Pride & Prejudice (Edited)",
      author: "Austen",
      path: "/Users/alice/AppSupport/extracted_books/catalog-pride-and-prejudice.epub",
    });
    const windowsLibraryBook = makeLibraryBook({
      id: 11,
      title: "Any Custom Title",
      author: null,
      path: "C:\\Users\\alice\\AppData\\extracted_books\\catalog-the-importance-of-being-earnest.epub",
    });
    const starterTimeMachine = makeLibraryBook({
      id: 2,
      title: "The Time Machine",
      author: "H. G. Wells",
      path: "/app/starter_books/the-time-machine.epub",
    });
    const starterMeditations = makeLibraryBook({
      id: 3,
      title: "Meditations",
      author: "Marcus Aurelius",
      path: "/app/starter_books/meditations.epub",
    });
    const sameTitleDifferentAuthor = makeLibraryBook({
      id: 4,
      title: "Jane Eyre",
      author: "Someone Else",
      path: "/app/other/jane-eyre.epub",
    });

    const library = [
      unixLibraryBook,
      windowsLibraryBook,
      starterTimeMachine,
      starterMeditations,
      sameTitleDifferentAuthor,
    ];

    expect(findLibraryBookMatch(sampleBooks[0], library)?.id).toBe(10);
    expect(findLibraryBookMatch(sampleBooks[4], library)?.id).toBe(11);
    expect(findLibraryBookMatch(sampleBooks[1], library)?.id).toBe(2);
    expect(findLibraryBookMatch(sampleBooks[2], library)?.id).toBe(3);
    expect(findLibraryBookMatch(sampleBooks[3], library)).toBeUndefined();
  });

  it("filters by search query, form, genre, and length buckets", () => {
    expect(
      filterCatalogBooks(sampleBooks, {
        query: "bronte",
        form: "all",
        genre: "all",
        length: "all",
      }).map((b) => b.id),
    ).toEqual(["jane-eyre"]);

    expect(
      filterCatalogBooks(sampleBooks, {
        query: "",
        form: "Essays & Philosophy",
        genre: "Philosophy",
        length: "medium",
      }).map((b) => b.id),
    ).toEqual(["meditations"]);

    expect(
      filterCatalogBooks(sampleBooks, {
        query: "",
        form: "all",
        genre: "all",
        length: "short",
      }).map((b) => b.id),
    ).toEqual(["the-importance-of-being-earnest"]);

    expect(
      filterCatalogBooks(sampleBooks, {
        query: "",
        form: "all",
        genre: "all",
        length: "long",
      }).map((b) => b.id),
    ).toEqual(["pride-and-prejudice", "jane-eyre", "republic"]);
  });
});

describe("CatalogModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("does not call fetchCatalog when desktopReady is false and shows Desktop App Required notice", () => {
    const onClose = vi.fn();

    render(
      <CatalogModal
        isOpen={true}
        onClose={onClose}
        desktopReady={false}
        libraryBooks={[]}
        downloadingIds={{}}
        onDownloadBook={vi.fn()}
        onOpenBook={vi.fn()}
      />,
    );

    expect(mockedFetchCatalog).not.toHaveBeenCalled();
    expect(screen.getByText("Desktop App Required")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows loading state then renders typographic cards without external images", async () => {
    let resolveManifest!: (value: CatalogManifest) => void;
    mockedFetchCatalog.mockImplementation(
      () =>
        new Promise<CatalogManifest>((resolve) => {
          resolveManifest = resolve;
        }),
    );

    render(
      <CatalogModal
        isOpen={true}
        onClose={vi.fn()}
        desktopReady={true}
        libraryBooks={[]}
        downloadingIds={{}}
        onDownloadBook={vi.fn()}
        onOpenBook={vi.fn()}
      />,
    );

    expect(screen.getByText("Loading free classics catalog…")).toBeTruthy();
    expect(mockedFetchCatalog).toHaveBeenCalledWith(false);

    resolveManifest(sampleManifest);

    await waitFor(() => {
      expect(screen.getByText("Pride and Prejudice")).toBeTruthy();
    });
    expect(screen.queryByText(/380 BCE/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /The Republic/ }));
    expect(within(screen.getByRole("dialog", { name: "The Republic" })).getByText(/380 BCE/)).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "The Republic" })).toBeNull();
    expect(screen.getByRole("button", { name: /The Republic/ })).toBeTruthy();
    expect(document.querySelectorAll("img")).toHaveLength(0);
  });

  it("handles fetch error and retries with forceRefresh=true on Retry", async () => {
    mockedFetchCatalog
      .mockRejectedValueOnce(new Error("Network offline"))
      .mockResolvedValueOnce(sampleManifest);

    render(
      <CatalogModal
        isOpen={true}
        onClose={vi.fn()}
        desktopReady={true}
        libraryBooks={[]}
        downloadingIds={{}}
        onDownloadBook={vi.fn()}
        onOpenBook={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Unable to Load Catalog")).toBeTruthy();
    });
    expect(screen.getByText("Network offline")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mockedFetchCatalog).toHaveBeenLastCalledWith(true);

    await waitFor(() => {
      expect(screen.getByText("Pride and Prejudice")).toBeTruthy();
    });
  });

  it("filters by search, literary form chips with live counts, genre, length, and resets empty filters", async () => {
    mockedFetchCatalog.mockResolvedValue(sampleManifest);

    render(
      <CatalogModal
        isOpen={true}
        onClose={vi.fn()}
        desktopReady={true}
        libraryBooks={[]}
        downloadingIds={{}}
        onDownloadBook={vi.fn()}
        onOpenBook={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Pride and Prejudice")).toBeTruthy();
    });

    const formGroup = screen.getByRole("group", { name: "Filter by literary form" });
    expect(within(formGroup).getByRole("button", { name: /All/ }).textContent).toContain("6");
    expect(within(formGroup).getByRole("button", { name: /Novel/ }).textContent).toContain("3");
    expect(within(formGroup).getByRole("button", { name: /Essays & Philosophy/ }).textContent).toContain("2");

    fireEvent.click(within(formGroup).getByRole("button", { name: /Novel/ }));
    expect(screen.queryByText("Meditations")).toBeNull();
    expect(screen.getByText("Jane Eyre")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Filter by genre"), { target: { value: "Sci-Fi & Fantasy" } });
    expect(screen.getByText("The Time Machine")).toBeTruthy();
    expect(screen.queryByText("Jane Eyre")).toBeNull();

    fireEvent.change(screen.getByLabelText("Filter by length"), { target: { value: "medium" } });
    expect(screen.getByText("The Time Machine")).toBeTruthy();

    const searchInput = screen.getByPlaceholderText("Search title, author, or topic…") as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: "time" } });
    expect(screen.getByText("The Time Machine")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear catalog search" }));
    expect(searchInput.value).toBe("");

    fireEvent.change(searchInput, { target: { value: "nonexistent title xyz" } });
    expect(screen.getByText("No classics matched your filters")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reset Filters" }));
    expect(screen.getByText("Pride and Prejudice")).toBeTruthy();
    expect(screen.getByText("Meditations")).toBeTruthy();
    expect(screen.getByText("The Importance of Being Earnest")).toBeTruthy();
  });

  it("shows In Library + Open for starter and downloaded books and triggers onClose + onOpenBook", async () => {
    mockedFetchCatalog.mockResolvedValue(sampleManifest);
    const onClose = vi.fn();
    const onOpenBook = vi.fn();

    const libraryBooks: BookRecord[] = [
      makeLibraryBook({
        id: 42,
        title: "Meditations",
        author: "Marcus Aurelius",
        path: "/bundle/starter_books/meditations.epub",
      }),
      makeLibraryBook({
        id: 99,
        title: "Pride and Prejudice",
        author: "Jane Austen",
        path: "/app_data/extracted_books/catalog-pride-and-prejudice.epub",
      }),
    ];

    render(
      <CatalogModal
        isOpen={true}
        onClose={onClose}
        desktopReady={true}
        libraryBooks={libraryBooks}
        downloadingIds={{}}
        onDownloadBook={vi.fn()}
        onOpenBook={onOpenBook}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Meditations")).toBeTruthy();
    });

    const inLibraryBadges = screen.getAllByText("In Library");
    expect(inLibraryBadges).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: /Meditations/ }));
    const meditationsCard = screen.getByRole("dialog", { name: "Meditations" });
    fireEvent.click(within(meditationsCard).getByRole("button", { name: "Open" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenBook).toHaveBeenCalledWith(42);
  });

  it("invokes onDownloadBook and preserves downloadingIds spinner across modal close and reopen", async () => {
    mockedFetchCatalog.mockResolvedValue(sampleManifest);
    const onDownloadBook = vi.fn();

    const { rerender } = render(
      <CatalogModal
        isOpen={true}
        onClose={vi.fn()}
        desktopReady={true}
        libraryBooks={[]}
        downloadingIds={{}}
        onDownloadBook={onDownloadBook}
        onOpenBook={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Jane Eyre")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Jane Eyre/ }));
    const janeEyreCard = screen.getByRole("dialog", { name: "Jane Eyre" });
    fireEvent.click(within(janeEyreCard).getByRole("button", { name: "Download" }));
    expect(onDownloadBook).toHaveBeenCalledWith(expect.objectContaining({ id: "jane-eyre" }));

    rerender(
      <CatalogModal
        isOpen={false}
        onClose={vi.fn()}
        desktopReady={true}
        libraryBooks={[]}
        downloadingIds={{ "jane-eyre": true }}
        onDownloadBook={onDownloadBook}
        onOpenBook={vi.fn()}
      />,
    );

    rerender(
      <CatalogModal
        isOpen={true}
        onClose={vi.fn()}
        desktopReady={true}
        libraryBooks={[]}
        downloadingIds={{ "jane-eyre": true }}
        onDownloadBook={onDownloadBook}
        onOpenBook={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Jane Eyre/ }));
    const reopenedCard = screen.getByRole("dialog", { name: "Jane Eyre" });
    const downloadingBtn = within(reopenedCard).getByRole("button", { name: /Downloading/ });
    expect((downloadingBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it("clears non-empty search on Escape when focused without closing, then closes on Escape when empty", async () => {
    mockedFetchCatalog.mockResolvedValue(sampleManifest);
    const onClose = vi.fn();

    render(
      <CatalogModal
        isOpen={true}
        onClose={onClose}
        desktopReady={true}
        libraryBooks={[]}
        downloadingIds={{}}
        onDownloadBook={vi.fn()}
        onOpenBook={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Pride and Prejudice")).toBeTruthy();
    });

    const searchInput = screen.getByPlaceholderText("Search title, author, or topic…") as HTMLInputElement;
    fireEvent.focus(searchInput);
    fireEvent.change(searchInput, { target: { value: "austen" } });

    expect(searchInput.getAttribute("data-dismiss-on-escape")).toBe("true");
    expect(screen.queryByText("Meditations")).toBeNull();

    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(searchInput.value).toBe("");
    expect(onClose).not.toHaveBeenCalled();
    expect(searchInput.getAttribute("data-dismiss-on-escape")).toBeNull();
    expect(screen.getByText("Meditations")).toBeTruthy();

    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
