import { motion, useReducedMotion } from "framer-motion";
import { AnalyticsStage } from "./stages/AnalyticsStage";
import { EngineStage } from "./stages/EngineStage";
import { LibraryStage } from "./stages/LibraryStage";
import { ModesStage } from "./stages/ModesStage";

export function BentoGrid() {
  const prefersReducedMotion = useReducedMotion() ?? false;

  const revealProps = (delay = 0) => ({
    initial: prefersReducedMotion ? false : { opacity: 0, y: 24 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.2 },
    transition: { duration: 0.65, delay, ease: [0.22, 1, 0.36, 1] as const },
  });

  return (
    <section id="features" className="relative border-t border-white/[0.06] py-24 sm:py-32">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        {/* Section Heading */}
        <motion.div {...revealProps(0)} className="max-w-2xl">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-[#8aadf4]">
            Engineered for long-form flow
          </p>
          <h2 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-white sm:text-4xl">
            Every detail tuned for real books—not random word drills.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400 sm:text-base">
            From forgiving word anchors to per-key heatmaps that discard idle pauses, TypeRead is
            built to feel calm enough to live in every day.
          </p>
        </motion.div>

        {/* Asymmetric 12-Col Bento Grid */}
        <div className="mt-12 grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Card A (7 cols): Loose-Anchor Typing Engine */}
          <motion.article
            {...revealProps(0.05)}
            className="glass-surface glass-surface-hover specular-edge flex flex-col justify-between rounded-[26px] p-6 sm:p-8 lg:col-span-7"
          >
            <div>
              <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#8aadf4]">
                01 · Typing Engine
              </div>
              <h3 className="mt-2 text-xl font-semibold tracking-tight text-white sm:text-2xl">
                Loose word anchors that never stall your cadence
              </h3>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-zinc-400">
                Mistakes highlight gently without blocking input. Press spacebar to realign on the
                next word, normalize curly quotes and em-dashes automatically, or tap{" "}
                <kbd className="rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-zinc-200">
                  Tab
                </kbd>{" "}
                to skip tough symbols.
              </p>
            </div>
            <EngineStage />
          </motion.article>

          {/* Card B (5 cols): Local Library */}
          <motion.article
            {...revealProps(0.12)}
            className="glass-surface glass-surface-hover specular-edge flex flex-col justify-between rounded-[26px] p-6 sm:p-8 lg:col-span-5"
          >
            <div>
              <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-emerald-400">
                02 · Local Library
              </div>
              <h3 className="mt-2 text-xl font-semibold tracking-tight text-white sm:text-2xl">
                Bring your own books
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                Import DRM-free EPUB, PDF, Markdown, or TXT files with automatic chapter detection,
                custom cropped covers, and local SQLite persistence.
              </p>
            </div>
            <LibraryStage />
          </motion.article>

          {/* Card C (5 cols): Reading & Racing Modes */}
          <motion.article
            {...revealProps(0.08)}
            className="glass-surface glass-surface-hover specular-edge flex flex-col justify-between rounded-[26px] p-6 sm:p-8 lg:col-span-5"
          >
            <div>
              <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-amber-300">
                03 · Three Modes
              </div>
              <h3 className="mt-2 text-xl font-semibold tracking-tight text-white sm:text-2xl">
                Type, Read, or race a pace bot
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                Switch effortlessly between typing, distraction-free reading, and Versus mode in a
                2-Page Spread or Infinite Scroll layout.
              </p>
            </div>
            <ModesStage />
          </motion.article>

          {/* Card D (7 cols): Honest Analytics */}
          <motion.article
            {...revealProps(0.15)}
            className="glass-surface glass-surface-hover specular-edge flex flex-col justify-between rounded-[26px] p-6 sm:p-8 lg:col-span-7"
          >
            <div>
              <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-purple-300">
                04 · Honest Analytics
              </div>
              <h3 className="mt-2 text-xl font-semibold tracking-tight text-white sm:text-2xl">
                Keystroke heatmaps &amp; weak-key drills
              </h3>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-zinc-400">
                Idle tails are discarded and skipped words never flatter your WPM. Inspect keyboard
                accuracy, finger drift, and bigram transitions—then practice your slowest pairs.
              </p>
            </div>
            <AnalyticsStage />
          </motion.article>
        </div>
      </div>
    </section>
  );
}
