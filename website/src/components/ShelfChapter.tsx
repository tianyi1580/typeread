import { useCallback, useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ChevronLeft, ChevronRight, ShieldCheck } from "lucide-react";
import { AsciiArtwork } from "./AsciiArtwork";

interface ClassicVolume {
  id: string;
  title: string;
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
    author: "Miguel de Cervantes",
    words: "381,100 words",
    genre: "Satire",
    spineBg: "#5b3a29",
    spineFg: "#f7ecd9",
    height: 254,
    width: 78,
  },
  {
    id: "iliad",
    title: "The Iliad",
    author: "Homer",
    words: "152,000 words",
    genre: "Epic Poetry",
    spineBg: "#2c3e50",
    spineFg: "#f2e9dc",
    height: 236,
    width: 72,
  },
  {
    id: "walden",
    title: "Walden",
    author: "Henry David Thoreau",
    words: "116,000 words",
    genre: "Essays",
    spineBg: "#334d3d",
    spineFg: "#eef2e6",
    height: 214,
    width: 66,
  },
  {
    id: "art-of-war",
    title: "The Art of War",
    author: "Sun Tzu",
    words: "11,600 words",
    genre: "Philosophy",
    spineBg: "#6a2e2e",
    spineFg: "#f9ece4",
    height: 194,
    width: 60,
  },
  {
    id: "crime-punishment",
    title: "Crime & Punishment",
    author: "Fyodor Dostoevsky",
    words: "211,500 words",
    genre: "Psychological",
    spineBg: "#26232b",
    spineFg: "#e7dfd0",
    height: 256,
    width: 80,
  },
  {
    id: "wuthering",
    title: "Wuthering Heights",
    author: "Emily Brontë",
    words: "116,900 words",
    genre: "Gothic Novel",
    spineBg: "#4a3f4b",
    spineFg: "#f3ebf5",
    height: 230,
    width: 72,
  },
  {
    id: "gatsby",
    title: "The Great Gatsby",
    author: "F. Scott Fitzgerald",
    words: "47,094 words",
    genre: "Modernist Novel",
    bundled: true,
    spineBg: "#263849",
    spineFg: "#f2e9dc",
    height: 220,
    width: 70,
  },
  {
    id: "sherlock",
    title: "Sherlock Holmes",
    author: "Arthur Conan Doyle",
    words: "104,500 words",
    genre: "Detective Fiction",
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
    words: "41,200 words",
    genre: "Philosophy",
    bundled: true,
    spineBg: "#394a38",
    spineFg: "#ece7d5",
    height: 204,
    width: 66,
  },
  {
    id: "time-machine",
    title: "The Time Machine",
    author: "H. G. Wells",
    words: "32,400 words",
    genre: "Science Fiction",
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
    words: "75,000 words",
    genre: "Gothic Novel",
    spineBg: "#2e2a3b",
    spineFg: "#eae6f2",
    height: 234,
    width: 74,
  },
  {
    id: "pride",
    title: "Pride & Prejudice",
    author: "Jane Austen",
    words: "122,000 words",
    genre: "Classic Romance",
    spineBg: "#6c3941",
    spineFg: "#fcecef",
    height: 248,
    width: 78,
  },
  {
    id: "odyssey",
    title: "The Odyssey",
    author: "Homer",
    words: "118,000 words",
    genre: "Epic Poetry",
    spineBg: "#224653",
    spineFg: "#f1faee",
    height: 238,
    width: 74,
  },
  {
    id: "dracula",
    title: "Dracula",
    author: "Bram Stoker",
    words: "160,000 words",
    genre: "Gothic Horror",
    spineBg: "#1d1a1f",
    spineFg: "#e6c79c",
    height: 252,
    width: 80,
  },
  {
    id: "alice",
    title: "Alice in Wonderland",
    author: "Lewis Carroll",
    words: "26,400 words",
    genre: "Fantasy",
    spineBg: "#496a54",
    spineFg: "#f4f1de",
    height: 198,
    width: 64,
  },
  {
    id: "moby-dick",
    title: "Moby-Dick",
    author: "Herman Melville",
    words: "209,000 words",
    genre: "Adventure",
    spineBg: "#304b64",
    spineFg: "#f0f4f8",
    height: 256,
    width: 82,
  },
  {
    id: "dorian",
    title: "Dorian Gray",
    author: "Oscar Wilde",
    words: "78,900 words",
    genre: "Philosophical",
    spineBg: "#51354a",
    spineFg: "#f6eaf2",
    height: 226,
    width: 70,
  },
  {
    id: "jane-eyre",
    title: "Jane Eyre",
    author: "Charlotte Brontë",
    words: "183,800 words",
    genre: "Gothic Romance",
    spineBg: "#4c3b2c",
    spineFg: "#f4e9d8",
    height: 244,
    width: 76,
  },
  {
    id: "monte-cristo",
    title: "Count of Monte Cristo",
    author: "Alexandre Dumas",
    words: "464,000 words",
    genre: "Historical Adventure",
    spineBg: "#233945",
    spineFg: "#f5ebd8",
    height: 260,
    width: 84,
  },
  {
    id: "little-women",
    title: "Little Women",
    author: "Louisa May Alcott",
    words: "186,000 words",
    genre: "Coming of Age",
    spineBg: "#6d4843",
    spineFg: "#fbf0ea",
    height: 236,
    width: 74,
  },
  {
    id: "treasure-island",
    title: "Treasure Island",
    author: "Robert Louis Stevenson",
    words: "68,000 words",
    genre: "Adventure",
    spineBg: "#554229",
    spineFg: "#f8edd9",
    height: 210,
    width: 66,
  },
  {
    id: "metamorphosis",
    title: "The Metamorphosis",
    author: "Franz Kafka",
    words: "22,100 words",
    genre: "Absurdist Fiction",
    spineBg: "#313335",
    spineFg: "#e5e3dc",
    height: 196,
    width: 62,
  },
  {
    id: "great-expectations",
    title: "Great Expectations",
    author: "Charles Dickens",
    words: "183,300 words",
    genre: "Bildungsroman",
    spineBg: "#3c4b3f",
    spineFg: "#f1efe2",
    height: 244,
    width: 76,
  },
  {
    id: "twenty-thousand",
    title: "20,000 Leagues",
    author: "Jules Verne",
    words: "102,000 words",
    genre: "Science Fiction",
    spineBg: "#1b3b4b",
    spineFg: "#d9edf7",
    height: 228,
    width: 72,
  },
  {
    id: "scarlet-letter",
    title: "The Scarlet Letter",
    author: "Nathaniel Hawthorne",
    words: "83,600 words",
    genre: "Historical Fiction",
    spineBg: "#652328",
    spineFg: "#fae8e8",
    height: 222,
    width: 70,
  },
  {
    id: "heart-of-darkness",
    title: "Heart of Darkness",
    author: "Joseph Conrad",
    words: "38,700 words",
    genre: "Novella",
    spineBg: "#2e2822",
    spineFg: "#e6d8c3",
    height: 204,
    width: 64,
  },
  {
    id: "sense-sensibility",
    title: "Sense & Sensibility",
    author: "Jane Austen",
    words: "119,400 words",
    genre: "Classic Romance",
    spineBg: "#5b4250",
    spineFg: "#f7ebf1",
    height: 234,
    width: 72,
  },
  {
    id: "karamazov",
    title: "Brothers Karamazov",
    author: "Fyodor Dostoevsky",
    words: "349,000 words",
    genre: "Philosophical",
    spineBg: "#3a2926",
    spineFg: "#f0e3d5",
    height: 258,
    width: 82,
  },
];

const IMPORT_FORMATS = [
  { ext: ".epub", detail: "Chapters & custom covers" },
  { ext: ".pdf", detail: "Column-aware extraction" },
  { ext: ".md", detail: "Headings & clean prose" },
  { ext: ".txt", detail: "Instant local ingest" },
];

export function ShelfChapter() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const shelfScrollRef = useRef<HTMLDivElement | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;
  // Default inspector to The Great Gatsby
  const [selected, setSelected] = useState<ClassicVolume>(
    CLASSIC_VOLUMES.find((b) => b.id === "gatsby") ?? CLASSIC_VOLUMES[0],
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
              Four books come bundled out of the box, with 100 more public-domain EPUBs inside
              the catalog. Drag in your own files anytime. Everything saves to a single local
              SQLite database you can export.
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
                    {book.title}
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
