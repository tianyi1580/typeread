import { useCallback, useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ChevronLeft, ChevronRight, ShieldCheck } from "lucide-react";
import { AsciiArtwork } from "./AsciiArtwork";

interface ClassicVolume {
  id: string;
  title: string;
  spineTitle?: string;
  author: string;
  words: string;
  genre: string;
  bundled?: boolean;
  spineBg: string;
  spineFg: string;
  height: number;
  width: number;
}

const CLASSIC_VOLUMES: ClassicVolume[] = [
  {
    id: "don-quixote",
    title: "Don Quixote",
    author: "Miguel de Cervantes Saavedra",
    words: "448,015 words",
    genre: "Classics",
    spineBg: "#5b3a29",
    spineFg: "#f7ecd9",
    height: 254,
    width: 78,
  },
  {
    id: "the-iliad",
    title: "The Iliad",
    author: "Homer",
    words: "153,261 words",
    genre: "Poetry & Verse",
    spineBg: "#2c3e50",
    spineFg: "#f2e9dc",
    height: 236,
    width: 72,
  },
  {
    id: "walden",
    title: "Walden",
    author: "Henry David Thoreau",
    words: "106,248 words",
    genre: "History & Memoir",
    spineBg: "#334d3d",
    spineFg: "#eef2e6",
    height: 214,
    width: 66,
  },
  {
    id: "anna-karenina",
    title: "Anna Karenina",
    author: "Leo Tolstoy",
    words: "350,185 words",
    genre: "Classics",
    spineBg: "#6a2e2e",
    spineFg: "#f9ece4",
    height: 248,
    width: 78,
  },
  {
    id: "crime-and-punishment",
    title: "Crime and Punishment",
    spineTitle: "Crime & Punishment",
    author: "Fyodor Dostoevsky",
    words: "205,162 words",
    genre: "Classics",
    spineBg: "#26232b",
    spineFg: "#e7dfd0",
    height: 256,
    width: 80,
  },
  {
    id: "wuthering-heights",
    title: "Wuthering Heights",
    author: "Emily Brontë",
    words: "115,876 words",
    genre: "Gothic & Horror",
    spineBg: "#4a3f4b",
    spineFg: "#f3ebf5",
    height: 230,
    width: 72,
  },
  {
    id: "the-great-gatsby",
    title: "The Great Gatsby",
    author: "F. Scott Fitzgerald",
    words: "48,144 words",
    genre: "Classics",
    bundled: true,
    spineBg: "#263849",
    spineFg: "#f2e9dc",
    height: 220,
    width: 70,
  },
  {
    id: "the-adventures-of-sherlock-holmes",
    title: "The Adventures of Sherlock Holmes",
    spineTitle: "Sherlock Holmes",
    author: "Arthur Conan Doyle",
    words: "104,615 words",
    genre: "Mystery & Suspense",
    bundled: true,
    spineBg: "#4a2c2a",
    spineFg: "#f5e6d3",
    height: 242,
    width: 76,
  },
  {
    id: "meditations",
    title: "Meditations",
    author: "Marcus Aurelius",
    words: "49,752 words",
    genre: "Philosophy",
    bundled: true,
    spineBg: "#394a38",
    spineFg: "#ece7d5",
    height: 204,
    width: 66,
  },
  {
    id: "the-time-machine",
    title: "The Time Machine",
    author: "H. G. Wells",
    words: "32,302 words",
    genre: "Sci-Fi & Fantasy",
    bundled: true,
    spineBg: "#5d4429",
    spineFg: "#faf0dc",
    height: 212,
    width: 68,
  },
  {
    id: "frankenstein",
    title: "Frankenstein",
    author: "Mary Shelley",
    words: "77,670 words",
    genre: "Gothic & Horror",
    spineBg: "#2e2a3b",
    spineFg: "#eae6f2",
    height: 234,
    width: 74,
  },
  {
    id: "pride-and-prejudice",
    title: "Pride and Prejudice",
    spineTitle: "Pride & Prejudice",
    author: "Jane Austen",
    words: "121,511 words",
    genre: "Classics",
    spineBg: "#6c3941",
    spineFg: "#fcecef",
    height: 248,
    width: 78,
  },
  {
    id: "the-odyssey",
    title: "The Odyssey",
    author: "Homer",
    words: "117,716 words",
    genre: "Poetry & Verse",
    spineBg: "#224653",
    spineFg: "#f1faee",
    height: 238,
    width: 74,
  },
  {
    id: "dracula",
    title: "Dracula",
    author: "Bram Stoker",
    words: "159,592 words",
    genre: "Gothic & Horror",
    spineBg: "#1d1a1f",
    spineFg: "#e6c79c",
    height: 252,
    width: 80,
  },
  {
    id: "alices-adventures-in-wonderland",
    title: "Alice’s Adventures in Wonderland",
    spineTitle: "Alice in Wonderland",
    author: "Lewis Carroll",
    words: "26,612 words",
    genre: "Sci-Fi & Fantasy",
    spineBg: "#496a54",
    spineFg: "#f4f1de",
    height: 198,
    width: 64,
  },
  {
    id: "moby-dick",
    title: "Moby Dick",
    author: "Herman Melville",
    words: "211,832 words",
    genre: "Adventure",
    spineBg: "#304b64",
    spineFg: "#f0f4f8",
    height: 256,
    width: 82,
  },
  {
    id: "the-picture-of-dorian-gray",
    title: "The Picture of Dorian Gray",
    spineTitle: "Dorian Gray",
    author: "Oscar Wilde",
    words: "78,884 words",
    genre: "Gothic & Horror",
    spineBg: "#51354a",
    spineFg: "#f6eaf2",
    height: 226,
    width: 70,
  },
  {
    id: "jane-eyre",
    title: "Jane Eyre",
    author: "Charlotte Brontë",
    words: "185,551 words",
    genre: "Classics",
    spineBg: "#4c3b2c",
    spineFg: "#f4e9d8",
    height: 244,
    width: 76,
  },
  {
    id: "the-count-of-monte-cristo",
    title: "The Count of Monte Cristo",
    spineTitle: "Monte Cristo",
    author: "Alexandre Dumas",
    words: "460,140 words",
    genre: "Adventure",
    spineBg: "#233945",
    spineFg: "#f5ebd8",
    height: 260,
    width: 84,
  },
  {
    id: "little-women",
    title: "Little Women",
    author: "Louisa May Alcott",
    words: "186,047 words",
    genre: "Classics",
    spineBg: "#6d4843",
    spineFg: "#fbf0ea",
    height: 236,
    width: 74,
  },
  {
    id: "treasure-island",
    title: "Treasure Island",
    author: "Robert Louis Stevenson",
    words: "67,824 words",
    genre: "Adventure",
    spineBg: "#554229",
    spineFg: "#f8edd9",
    height: 210,
    width: 66,
  },
  {
    id: "hamlet",
    title: "Hamlet",
    author: "William Shakespeare",
    words: "31,997 words",
    genre: "Drama & Plays",
    spineBg: "#313335",
    spineFg: "#e5e3dc",
    height: 202,
    width: 64,
  },
  {
    id: "great-expectations",
    title: "Great Expectations",
    author: "Charles Dickens",
    words: "184,411 words",
    genre: "Classics",
    spineBg: "#3c4b3f",
    spineFg: "#f1efe2",
    height: 244,
    width: 76,
  },
  {
    id: "around-the-world-in-eighty-days",
    title: "Around the World in Eighty Days",
    spineTitle: "Around the World",
    author: "Jules Verne",
    words: "62,166 words",
    genre: "Adventure",
    spineBg: "#1b3b4b",
    spineFg: "#d9edf7",
    height: 228,
    width: 72,
  },
  {
    id: "the-scarlet-letter",
    title: "The Scarlet Letter",
    author: "Nathaniel Hawthorne",
    words: "83,148 words",
    genre: "Classics",
    spineBg: "#652328",
    spineFg: "#fae8e8",
    height: 222,
    width: 70,
  },
  {
    id: "paradise-lost",
    title: "Paradise Lost",
    author: "John Milton",
    words: "82,070 words",
    genre: "Poetry & Verse",
    spineBg: "#2e2822",
    spineFg: "#e6d8c3",
    height: 220,
    width: 68,
  },
  {
    id: "sense-and-sensibility",
    title: "Sense and Sensibility",
    spineTitle: "Sense & Sensibility",
    author: "Jane Austen",
    words: "118,591 words",
    genre: "Classics",
    spineBg: "#5b4250",
    spineFg: "#f7ebf1",
    height: 234,
    width: 72,
  },
  {
    id: "les-miserables",
    title: "Les Misérables",
    author: "Victor Hugo",
    words: "560,121 words",
    genre: "Classics",
    spineBg: "#3a2926",
    spineFg: "#f0e3d5",
    height: 262,
    width: 84,
  },
];

const IMPORT_FORMATS = [
  { ext: ".epub", detail: "Chapters & custom covers" },
  { ext: ".pdf", detail: "Column-aware extraction" },
  { ext: ".md", detail: "Headings & clean prose" },
  { ext: ".txt", detail: "UTF-8 & legacy encodings" },
];

export function ShelfChapter() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const shelfScrollRef = useRef<HTMLDivElement | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;
  // Default inspector to The Great Gatsby
  const [selected, setSelected] = useState<ClassicVolume>(
    CLASSIC_VOLUMES.find((b) => b.id === "the-great-gatsby") ?? CLASSIC_VOLUMES[0],
  );
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const updateScrollButtons = useCallback(() => {
    const el = shelfScrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    updateScrollButtons();
    const el = shelfScrollRef.current;
    window.addEventListener("resize", updateScrollButtons);
    let ro: ResizeObserver | undefined;
    if (el && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateScrollButtons);
      ro.observe(el);
    }
    return () => {
      window.removeEventListener("resize", updateScrollButtons);
      ro?.disconnect();
    };
  }, [updateScrollButtons]);

  const scrollShelf = (direction: -1 | 1) => {
    const el = shelfScrollRef.current;
    if (!el) return;
    const step = Math.max(240, Math.round(el.clientWidth * 0.65));
    el.scrollBy({
      left: direction * step,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  };

  return (
    <section
      id="shelf"
      ref={sectionRef}
      className="relative overflow-hidden border-t border-rule py-24 sm:py-32"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="grid grid-cols-1 items-end gap-8 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <h2 className="font-serif text-3xl font-normal leading-[1.1] tracking-[-0.02em] text-ink sm:text-5xl">
              Your library, plus 100 classics ready to open.
            </h2>
            <p className="mt-4 max-w-[46ch] text-[15px] leading-[1.68] text-ink-muted sm:text-base">
              4 classics bundled offline, plus 96 more in the built-in public-domain catalog (100
              total). Your progress, analytics, and settings live in a portable local SQLite
              database—no account or cloud sync.
            </p>
          </div>

          <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-end sm:justify-between lg:col-span-6 lg:justify-end">
            <AsciiArtwork
              plate="shelf-volumes"
              revealSpeed={6}
              className="hidden text-[8.5px] opacity-65 sm:block"
            />

            {/* Selected Book Inspector Card */}
            <motion.div
              key={selected.id}
              initial={prefersReducedMotion ? false : { opacity: 0.5, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="w-full rounded-2xl border border-rule bg-leaf p-5 shadow-lg backdrop-blur-xl sm:max-w-xs"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-xs text-ink-muted">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-success" />
                  <span>{selected.bundled ? "Bundled" : "SHA-256 verified"}</span>
                </span>
                <span>{selected.genre}</span>
              </div>
              <div className="mt-2 font-serif text-xl font-medium text-ink">
                {selected.title}
              </div>
              <div className="mt-1 font-mono text-xs text-ink-muted">
                {selected.author} · {selected.words}
              </div>
            </motion.div>
          </div>
        </div>
      </div>

      {/* Horizontally Scrollable 3D Book Spine Shelf */}
      <div className="mt-10 w-full">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 sm:px-8">
          <span className="font-mono text-xs text-ink-muted">
            28 featured spines · scroll or use arrows to browse
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Scroll shelf left"
              onClick={() => scrollShelf(-1)}
              disabled={!canScrollLeft}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-rule bg-leaf text-ink transition-colors hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="Scroll shelf right"
              onClick={() => scrollShelf(1)}
              disabled={!canScrollRight}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-rule bg-leaf text-ink transition-colors hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div
          ref={shelfScrollRef}
          onScroll={updateScrollButtons}
          role="region"
          aria-label="Classic books shelf"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              scrollShelf(-1);
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              scrollShelf(1);
            }
          }}
          className="no-scrollbar mt-2 w-full overflow-x-auto pt-8 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <div className="mx-auto flex w-max items-end gap-2.5 px-5 sm:px-8">
            {CLASSIC_VOLUMES.map((book, idx) => {
              const isSelected = book.id === selected.id;
              return (
                <button
                  key={book.id}
                  type="button"
                  aria-pressed={isSelected}
                  data-selected={isSelected}
                  onMouseEnter={() => setSelected(book)}
                  onFocus={() => setSelected(book)}
                  onClick={() => setSelected(book)}
                  className="book-spine-card relative flex shrink-0 flex-col items-center justify-between rounded-t-md border border-black/20 px-2 py-4 text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  style={{
                    width: book.width,
                    height: book.height,
                    backgroundColor: book.spineBg,
                    color: book.spineFg,
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-3 h-[1px] bg-current opacity-25"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-3 h-[1px] bg-current opacity-25"
                  />

                  <span className="font-mono text-[10px] opacity-60">
                    {String(idx + 1).padStart(2, "0")}
                  </span>

                  <span
                    className="font-serif text-[13px] font-medium tracking-wide"
                    style={{
                      writingMode: "vertical-rl",
                      transform: "rotate(180deg)",
                    }}
                  >
                    {book.spineTitle ?? book.title}
                  </span>

                  <span className="h-1.5 w-1.5 rounded-full bg-current opacity-40" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Full-Bleed Edge-to-Edge Physical Shelf Ledge */}
        <div className="h-4 w-full border-y border-rule bg-leaf-soft shadow-md" />
      </div>

      {/* Local Import Formats */}
      <div className="mx-auto mt-10 max-w-6xl px-5 sm:px-8">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {IMPORT_FORMATS.map((fmt) => (
            <div
              key={fmt.ext}
              className="flex items-center gap-3 rounded-2xl border border-rule bg-leaf/[0.92] px-4 py-3.5 backdrop-blur-md transition-colors duration-500"
            >
              <div className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rule bg-desk/60 font-mono text-xs font-semibold text-ink">
                {fmt.ext}
              </div>
              <div className="min-w-0">
                <div className="truncate font-mono text-xs font-semibold uppercase text-ink">
                  {fmt.ext.slice(1)}
                </div>
                <div className="truncate text-xs text-ink-muted">{fmt.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
