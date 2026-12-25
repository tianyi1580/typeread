import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown } from "lucide-react";

const FAQ_ITEMS = [
  {
    q: "How much does it cost?",
    a: "Direct downloads for macOS and Windows are free, including Homebrew. A $5 Mac App Store version with automatic updates is planned.",
  },
  {
    q: "What files can I open?",
    a: "DRM-free EPUB, text-based PDF, Markdown, and plain text. Scanned PDFs need an embedded text layer. Standard Ebooks and Project Gutenberg are good places to find free books.",
  },
  {
    q: "Where is my data stored?",
    a: "On your machine. Your books, progress, analytics, and settings live in a portable local SQLite database—no account or cloud sync. 4 classics are bundled offline; the only network request happens if you browse or download from the remaining 96 catalog books.",
  },
];

export function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="faq" className="border-t border-rule py-16 sm:py-24">
      <div className="mx-auto max-w-3xl px-5 sm:px-8">
        <div className="text-center">
          <h2 className="font-serif text-3xl font-normal tracking-[-0.02em] text-ink sm:text-4xl">
            Questions
          </h2>
        </div>

        <div className="mt-8 divide-y divide-rule rounded-2xl border border-rule bg-leaf/[0.92] backdrop-blur-md transition-colors duration-500">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenIndex(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left text-sm font-medium text-ink transition-opacity hover:opacity-80"
                >
                  <span className="font-serif text-base sm:text-lg">{item.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 ${
                      isOpen ? "rotate-180 text-ink" : ""
                    }`}
                  />
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden"
                    >
                      <p className="px-6 pb-5 text-[15px] leading-[1.68] text-ink-muted">{item.a}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
