import { motion, useReducedMotion } from "framer-motion";
import { AnalyticsStage } from "./stages/AnalyticsStage";
import { EngineStage } from "./stages/EngineStage";
import { LibraryStage } from "./stages/LibraryStage";
import { ModesStage } from "./stages/ModesStage";

export function BentoGrid() {
  const prefersReducedMotion = useReducedMotion() ?? false;

  const revealProps = (delay = 0) => ({
    initial: prefersReducedMotion ? false : { opacity: 0, y: 22 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.2 },
    transition: { duration: 0.6, delay, ease: [0.22, 1, 0.36, 1] as const },
  });

  return (
    <section id="features" className="relative border-t border-white/[0.06] py-20 sm:py-28">
      <div className="mx-auto max-w-5xl px-5 sm:px-8">
        <motion.div {...revealProps(0)} className="max-w-xl">
          <h2 className="text-3xl font-semibold tracking-[-0.03em] text-white sm:text-4xl">
            Built for real books
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400 sm:text-base">
            Practice on chapters you want to read instead of random word lists.
          </p>
        </motion.div>

        <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Card 1: Forgiving typing */}
          <motion.article
            {...revealProps(0.05)}
            className="glass-surface glass-surface-hover specular-edge flex flex-col justify-between rounded-[24px] p-6 sm:p-7 lg:col-span-7"
          >
            <div>
              <h3 className="text-lg font-semibold tracking-tight text-white sm:text-xl">
                Keep moving past typos
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                Mistakes highlight in place instead of stopping your cursor. Curly quotes and long
                dashes match standard keys, and{" "}
                <kbd className="rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-zinc-200">
                  Tab
                </kbd>{" "}
                skips any word you want.
              </p>
            </div>
            <EngineStage />
          </motion.article>

          {/* Card 2: Personal library */}
          <motion.article
            {...revealProps(0.1)}
            className="glass-surface glass-surface-hover specular-edge flex flex-col justify-between rounded-[24px] p-6 sm:p-7 lg:col-span-5"
          >
            <div>
              <h3 className="text-lg font-semibold tracking-tight text-white sm:text-xl">
                Your own library
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                Drop in EPUB, PDF, Markdown, or text files. Chapters split automatically and your
                place stays saved offline.
              </p>
            </div>
            <LibraryStage />
          </motion.article>

          {/* Card 3: Modes */}
          <motion.article
            {...revealProps(0.08)}
            className="glass-surface glass-surface-hover specular-edge flex flex-col justify-between rounded-[24px] p-6 sm:p-7 lg:col-span-5"
          >
            <div>
              <h3 className="text-lg font-semibold tracking-tight text-white sm:text-xl">
                Type, Read, or Versus
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                Switch from typing to regular reading anytime, or race a steady pace cursor in
                two-page or scroll view.
              </p>
            </div>
            <ModesStage />
          </motion.article>

          {/* Card 4: Stats & weak-key drills */}
          <motion.article
            {...revealProps(0.14)}
            className="glass-surface glass-surface-hover specular-edge flex flex-col justify-between rounded-[24px] p-6 sm:p-7 lg:col-span-7"
          >
            <div>
              <h3 className="text-lg font-semibold tracking-tight text-white sm:text-xl">
                See where you slow down
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                Check accuracy key by key, spot tricky letter pairs, and practice your weak spots.
                Pauses never skew your speed.
              </p>
            </div>
            <AnalyticsStage />
          </motion.article>
        </div>
      </div>
    </section>
  );
}
