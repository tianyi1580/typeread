import { useRef } from "react";
import { motion, useInView, useReducedMotion } from "framer-motion";

interface StageProps {
  mediaSrc?: string;
}

const BOOKS = [
  {
    title: "Dune",
    author: "Frank Herbert",
    format: "EPUB",
    progress: 64,
    chapter: "Ch. 12",
    badgeClass: "bg-emerald-400/15 text-emerald-300 border-emerald-400/25",
    barColor: "#86efac",
    spineAccent: "from-emerald-400/20 via-transparent to-transparent",
  },
  {
    title: "Meditations",
    author: "Marcus Aurelius",
    format: "MD",
    progress: 82,
    chapter: "Book IV",
    badgeClass: "bg-blue-400/15 text-blue-300 border-blue-400/25",
    barColor: "#8aadf4",
    spineAccent: "from-blue-400/20 via-transparent to-transparent",
  },
  {
    title: "The Elements of Style",
    author: "Strunk & White",
    format: "PDF",
    progress: 41,
    chapter: "Part II",
    badgeClass: "bg-amber-400/15 text-amber-300 border-amber-400/25",
    barColor: "#fabd2f",
    spineAccent: "from-amber-400/20 via-transparent to-transparent",
  },
];

export function LibraryStage({ mediaSrc }: StageProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const inView = useInView(ref, { amount: 0.4 });
  const prefersReducedMotion = useReducedMotion() ?? false;

  if (mediaSrc) {
    return (
      <div className="mt-6 overflow-hidden rounded-2xl border border-white/[0.08] bg-black/40">
        <video src={mediaSrc} autoPlay loop muted playsInline className="w-full object-cover" />
      </div>
    );
  }

  return (
    <div ref={ref} className="mt-6 space-y-2.5">
      {BOOKS.map((book, idx) => (
        <motion.div
          key={book.title}
          initial={prefersReducedMotion ? false : { opacity: 0, x: -16, scale: 0.96 }}
          animate={
            inView || prefersReducedMotion
              ? { opacity: 1, x: 0, scale: 1 }
              : { opacity: 0.25, x: -12, scale: 0.97 }
          }
          transition={{
            duration: 0.52,
            delay: idx * 0.1,
            ease: [0.22, 1, 0.36, 1],
          }}
          className={`relative overflow-hidden rounded-xl border border-white/[0.08] bg-gradient-to-r ${book.spineAccent} bg-[#0e0e12]/90 px-4 py-3`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-zinc-100">{book.title}</div>
              <div className="mt-0.5 text-[11px] text-zinc-500">
                {book.author} · {book.chapter}
              </div>
            </div>
            <span
              className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${book.badgeClass}`}
            >
              {book.format}
            </span>
          </div>

          {/* Animated local progress bar */}
          <div className="mt-2.5 flex items-center gap-2.5">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.07]">
              <motion.div
                initial={prefersReducedMotion ? false : { width: 0 }}
                animate={{
                  width: inView || prefersReducedMotion ? `${book.progress}%` : "0%",
                }}
                transition={{
                  duration: 0.85,
                  delay: 0.18 + idx * 0.12,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="h-full rounded-full"
                style={{ backgroundColor: book.barColor }}
              />
            </div>
            <span className="font-mono text-[10px] tabular-nums text-zinc-500">
              {book.progress}%
            </span>
          </div>
        </motion.div>
      ))}

      <div className="flex items-center justify-between rounded-xl border border-dashed border-white/[0.12] bg-white/[0.015] px-4 py-2 text-[11px] text-zinc-500">
        <span>Drag &amp; drop any DRM-free file</span>
        <span className="font-mono text-[10px] text-zinc-400">SQLite Local</span>
      </div>
    </div>
  );
}
