import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown } from "lucide-react";

const FAQ_ITEMS = [
  {
    q: "Why is TypeRead $5 on the Mac App Store and free on Homebrew?",
    a: "TypeRead is open source (MIT) and always free if you install via Homebrew, download the Windows build, or compile from source. The $5 one-time Mac App Store listing covers Apple Developer notarization, automatic App Store updates, and directly supports indie development—with zero subscriptions or locked features.",
  },
  {
    q: "Which book formats work, and where do I get DRM-free books?",
    a: "Drop in any DRM-free .epub, .pdf, .md, or .txt file. TypeRead automatically parses chapters and normalizes literary punctuation. Great DRM-free sources include Standard Ebooks, Project Gutenberg, Leanpub, technical docs, and your own Markdown notes.",
  },
  {
    q: "Does TypeRead collect my reading library or keystrokes?",
    a: "Never. Everything—your imported books, reading progress, WPM history, and per-key heatmaps—is stored strictly on your local disk in SQLite. There are no accounts, no cloud sync servers, and zero analytics telemetry.",
  },
];

export function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="faq" className="border-t border-white/[0.06] py-20 sm:py-24">
      <div className="mx-auto max-w-3xl px-5 sm:px-8">
        <div className="text-center">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-zinc-500">FAQ</p>
          <h2 className="mt-2.5 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Honest answers, no fine print.
          </h2>
        </div>

        <div className="mt-10 divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-white/[0.02]">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenIndex(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left text-sm font-medium text-zinc-100 transition-colors hover:text-white"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform duration-200 ${
                      isOpen ? "rotate-180 text-zinc-200" : ""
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
                      <p className="px-6 pb-5 text-sm leading-relaxed text-zinc-400">{item.a}</p>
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
