import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown } from "lucide-react";

const FAQ_ITEMS = [
  {
    q: "Why is it $5 on the Mac App Store and free on Homebrew?",
    a: "TypeRead is open source, so Homebrew and Windows downloads are always free. The $5 Mac App Store version gives you automatic updates and helps support development.",
  },
  {
    q: "What files can I open?",
    a: "Any unprotected EPUB, PDF, Markdown, or plain text file. Sites like Standard Ebooks and Project Gutenberg are great places to find free books.",
  },
  {
    q: "Does TypeRead send my books or typing data anywhere?",
    a: "No. Your books, progress, and stats stay on your computer. There are no accounts or tracking.",
  },
];

export function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="faq" className="border-t border-white/[0.06] py-16 sm:py-20">
      <div className="mx-auto max-w-3xl px-5 sm:px-8">
        <h2 className="text-center text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          Questions
        </h2>

        <div className="mt-8 divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-white/[0.02]">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenIndex(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left text-sm font-medium text-zinc-100 transition-colors hover:text-white"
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
                      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden"
                    >
                      <p className="px-6 pb-4 text-sm leading-relaxed text-zinc-400">{item.a}</p>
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
