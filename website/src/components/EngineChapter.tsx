import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion, useScroll } from "framer-motion";
import { AsciiArtwork } from "./AsciiArtwork";

const BEATS = [
  {
    id: "forgiving",
    number: "01",
    badge: "Forgiving engine",
    meta: "Auto-normalized punctuation",
    title: "Miss a key and keep going.",
    body: "Typos underline in red without locking your cursor. Smart quotes, dashes, and ellipses map to normal keys automatically. Hit Tab to skip a weird name or word.",
  },
  {
    id: "modes",
    number: "02",
    badge: "Read & Type modes",
    meta: "Separate saved cursors",
    title: "Switch between typing and reading.",
    body: "Don't feel like typing? Switch to Read mode with book serif typography or a 2-page spread. Your reading spot and typing spot stay saved separately.",
  },
  {
    id: "versus",
    number: "03",
    badge: "Versus mode",
    meta: "Custom CPM pace bot",
    title: "Race a ghost at your target speed.",
    body: "Pick a pace in characters per minute and race an amber ghost cursor across the page. It keeps your speed honest without a countdown clock.",
  },
] as const;

export function EngineChapter() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [activeBeat, setActiveBeat] = useState(0);
  const [ghostTick, setGhostTick] = useState(0);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start center", "end center"],
  });

  useEffect(() => {
    return scrollYProgress.on("change", (latest) => {
      if (latest < 0.36) setActiveBeat(0);
      else if (latest < 0.72) setActiveBeat(1);
      else setActiveBeat(2);
    });
  }, [scrollYProgress]);

  // Smooth ghost caret loop when Beat 03 is visible
  useEffect(() => {
    if (activeBeat !== 2 || prefersReducedMotion) return;
    const timer = window.setInterval(() => {
      setGhostTick((prev) => (prev + 1) % 36);
    }, 120);
    return () => window.clearInterval(timer);
  }, [activeBeat, prefersReducedMotion]);

  const current = BEATS[activeBeat];
  const versusText =
    "Whenever you feel like criticizing any one, he told me, just remember that all the people in this world have not had the advantages.";
  const userCaret = 34 + Math.min(28, Math.floor(ghostTick * 0.85));
  const ghostCaret = 42 + Math.min(34, ghostTick);

  return (
    <section
      id="engine"
      ref={sectionRef}
      className="relative border-t border-rule py-20 sm:py-28"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-14">
          {/* Left Scrolling Narrative Beats */}
          <div className="space-y-12 lg:col-span-5 lg:space-y-36 lg:py-8">
            {BEATS.map((beat, idx) => {
              const isActive = idx === activeBeat;
              return (
                <motion.button
                  key={beat.id}
                  type="button"
                  onClick={() => setActiveBeat(idx)}
                  animate={{ opacity: isActive ? 1 : 0.42 }}
                  transition={{ duration: 0.35 }}
                  className="block w-full text-left focus:outline-none"
                >
                  <div className="font-mono text-xs text-ink-muted">
                    {beat.number}
                  </div>
                  <h2 className="mt-2 font-serif text-3xl font-normal leading-[1.12] tracking-[-0.02em] text-ink sm:text-4xl">
                    {beat.title}
                  </h2>
                  <p className="mt-3.5 max-w-[44ch] text-[15px] leading-[1.68] text-ink-muted sm:text-base">
                    {beat.body}
                  </p>
                </motion.button>
              );
            })}
          </div>

          {/* Right Sticky Morphing Book Leaf */}
          <div className="lg:sticky lg:top-24 lg:col-span-7">
            <div className="book-leaf-stack relative overflow-hidden rounded-[22px] border border-rule bg-leaf p-7 backdrop-blur-xl transition-colors duration-500 sm:p-10">
              {/* Leaf Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-4 font-mono text-xs">
                <span className="rounded-full bg-accent px-3 py-1 font-medium text-accent-fg transition-colors">
                  {current.badge}
                </span>
                <span className="text-ink-muted">{current.meta}</span>
              </div>

              {/* Morphing Stage */}
              <div className="mt-7 min-h-[220px]">
                <AnimatePresence mode="wait">
                  {activeBeat === 0 && (
                    <motion.div
                      key="beat-forgiving"
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={prefersReducedMotion ? undefined : { opacity: 0, y: -10 }}
                      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                      className="space-y-6"
                    >
                      <p className="font-mono text-base leading-[1.95] text-ink sm:text-[17px]">
                        <span>“Whenever you feel like </span>
                        <span
                          style={{
                            color: "var(--tr-danger)",
                            textDecoration: "underline",
                            textDecorationColor: "var(--tr-danger)",
                            textUnderlineOffset: "4px",
                          }}
                        >
                          crticizing
                        </span>
                        <span> any one,” he told me, </span>
                        <span className="caret-pulse inline-block h-[1.15em] w-[2px] align-middle bg-accent" />
                        <span className="text-ink-muted opacity-45">
                          “just remember that all the people in this world haven’t had the
                          advantages.”
                        </span>
                      </p>

                      <div className="flex flex-wrap gap-2 font-mono text-xs">
                        <span className="rounded-lg border border-rule bg-desk/60 px-2.5 py-1 text-ink">
                          “ → &quot;
                        </span>
                        <span className="rounded-lg border border-rule bg-desk/60 px-2.5 py-1 text-ink">
                          — → --
                        </span>
                        <span
                          className="rounded-lg border px-2.5 py-1"
                          style={{
                            borderColor: "color-mix(in srgb, var(--tr-danger) 40%, transparent)",
                            color: "var(--tr-danger)",
                          }}
                        >
                          Non-blocking typo
                        </span>
                      </div>
                    </motion.div>
                  )}

                  {activeBeat === 1 && (
                    <motion.div
                      key="beat-modes"
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={prefersReducedMotion ? undefined : { opacity: 0, y: -10 }}
                      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                      className="space-y-6"
                    >
                      <blockquote className="font-serif text-xl leading-[1.7] text-ink sm:text-2xl">
                        “Whenever you feel like criticizing any one,” he told me, “just remember
                        that all the people in this world haven’t had the advantages that you’ve
                        had.”
                      </blockquote>

                      <div className="grid grid-cols-2 gap-3 border-t border-rule pt-4 font-mono text-xs">
                        <div className="rounded-xl border border-rule bg-desk/50 p-3">
                          <div className="text-ink-muted">Read position</div>
                          <div className="mt-1 font-semibold text-ink">Ch. I, Paragraph 4</div>
                        </div>
                        <div className="rounded-xl border border-rule bg-desk/50 p-3">
                          <div className="text-ink-muted">Type position</div>
                          <div className="mt-1 font-semibold text-ink">Ch. I, Word 14</div>
                        </div>
                      </div>
                    </motion.div>
                  )}

                  {activeBeat === 2 && (
                    <motion.div
                      key="beat-versus"
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={prefersReducedMotion ? undefined : { opacity: 0, y: -10 }}
                      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                      className="space-y-6"
                    >
                      <p className="font-mono text-base leading-[1.95] sm:text-[17px]">
                        {versusText.split("").map((ch, i) => (
                          <span key={i} className="relative">
                            {i === userCaret && (
                              <span className="absolute -left-[1px] top-[0.12em] inline-block h-[1.15em] w-[2px] rounded-full bg-accent" />
                            )}
                            {i === ghostCaret && (
                              <span
                                className="absolute -left-[1px] top-[0.12em] inline-block h-[1.15em] w-[2px] rounded-full"
                                style={{
                                  backgroundColor: "#d97706",
                                  boxShadow: "0 0 10px rgba(217, 119, 6, 0.75)",
                                }}
                              />
                            )}
                            <span
                              style={{
                                color: i < userCaret ? "var(--tr-text)" : "var(--tr-muted)",
                                opacity: i < userCaret ? 1 : 0.42,
                              }}
                            >
                              {ch}
                            </span>
                          </span>
                        ))}
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-desk/50 px-4 py-3 font-mono text-xs tabular-nums">
                        <span className="inline-flex items-center gap-2 text-ink">
                          <span className="h-2.5 w-2.5 rounded-full bg-accent" />
                          You · 76 WPM
                        </span>
                        <span
                          className="inline-flex items-center gap-2"
                          style={{ color: "var(--tr-ghost)" }}
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: "var(--tr-ghost)" }}
                          />
                          Ghost · 80 WPM (+4)
                        </span>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Leaf Footer with Living ASCII Typewriter Carriage */}
              <div className="mt-8 flex flex-wrap items-end justify-between gap-4 border-t border-rule pt-5">
                <div className="flex items-center gap-2">
                  {BEATS.map((b, idx) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setActiveBeat(idx)}
                      aria-label={`View ${b.badge}`}
                      className="h-2 rounded-full transition-all duration-300"
                      style={{
                        width: idx === activeBeat ? 26 : 8,
                        backgroundColor: "var(--tr-accent)",
                        opacity: idx === activeBeat ? 1 : 0.28,
                      }}
                    />
                  ))}
                </div>

                <AsciiArtwork
                  plate="typewriter-carriage"
                  revealSpeed={7}
                  frameIntervalMs={1100}
                  className="text-[7.5px] opacity-65 sm:text-[8.5px]"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
