import { useCallback, useEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
} from "framer-motion";
import { BookOpen, Ghost, Keyboard } from "lucide-react";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { AsciiArtwork } from "./AsciiArtwork";

const BEATS = [
  {
    id: "forgiving",
    shortLabel: "Forgiving",
    badge: "Forgiving engine",
    meta: "Auto punctuation",
    title: "Miss a key and keep going.",
    body: "Typos underline in red without locking your cursor. Smart quotes, em-dashes, and ellipses map straight to normal keys—and Tab skips any tricky name or word.",
    highlights: ["Non-blocking typos", "Smart punctuation", "Tab word-skip"],
  },
  {
    id: "modes",
    shortLabel: "Read & Type",
    badge: "Read & Type modes",
    meta: "Dual bookmarks",
    title: "Switch between typing and reading.",
    body: "Don't feel like typing? Flip to Read mode with book serif typography, a 2-page spread, Infinite Scroll, or Focus Mode. Press Cmd/Ctrl + K anytime for the Command Palette—your reading and typing spots stay saved separately.",
    highlights: ["2-page & Infinite Scroll", "Focus Mode", "Cmd/Ctrl + K"],
  },
  {
    id: "versus",
    shortLabel: "Versus",
    badge: "Versus mode",
    meta: "Custom pace bot",
    title: "Race a ghost at your target speed.",
    body: "Pick any target pace and race an amber ghost cursor across the page. It keeps your rhythm honest without a countdown clock hanging over your head.",
    highlights: ["Custom pace target", "Live ghost caret"],
  },
] as const;

const FORGIVING_TEXT =
  "“Peculiar—that is the very word,” said Holmes. “It is not an Englsh paper at all. Hold it up to the light.”";
const DASH_INDEX = FORGIVING_TEXT.indexOf("—");
const TYPO_START = FORGIVING_TEXT.indexOf("Englsh");
const TYPO_END = TYPO_START + "Englsh".length;
const SKIP_WORD_START = FORGIVING_TEXT.indexOf("light");

const VERSUS_TEXT =
  "Whenever you feel like criticizing anyone, he told me, just remember that all the people in this world haven’t had the advantages that you’ve had.";

function ForgivingDemo({
  active,
  prefersReducedMotion,
}: {
  active: boolean;
  prefersReducedMotion: boolean;
}) {
  const staticPos = 58;
  const [cursor, setCursor] = useState(prefersReducedMotion ? staticPos : 18);

  useEffect(() => {
    if (prefersReducedMotion) {
      setCursor(staticPos);
      return;
    }
    if (!active) return;

    let pauseTicks = 0;
    const timer = window.setInterval(() => {
      setCursor((prev) => {
        if (prev >= FORGIVING_TEXT.length) {
          pauseTicks += 1;
          if (pauseTicks < 20) return prev;
          pauseTicks = 0;
          return 0;
        }
        return prev + 1;
      });
    }, 68);

    return () => window.clearInterval(timer);
  }, [active, prefersReducedMotion]);

  const quoteActive = cursor >= 1 && cursor < DASH_INDEX;
  const dashActive = cursor >= DASH_INDEX && cursor < TYPO_START;
  const typoActive = cursor >= TYPO_START && cursor < SKIP_WORD_START;
  const skipActive = cursor >= SKIP_WORD_START;

  return (
    <div className="flex flex-1 flex-col justify-between gap-6">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: "var(--tr-success)" }}
            />
            <span>Flow uninterrupted · 0 lockups</span>
          </span>
          <span className="tabular-nums">
            {cursor >= TYPO_END ? "1 typo passed" : "Typing prose"}
          </span>
        </div>

        <p className="font-mono text-[15px] leading-[1.95] tracking-[-0.01em] text-ink sm:text-[17px]">
          {FORGIVING_TEXT.split("").map((ch, i) => {
            const isTyped = i < cursor;
            const isTypo = isTyped && i >= TYPO_START && i < TYPO_END;
            const isCaret = i === cursor;
            return (
              <span key={i} className="relative">
                {isCaret && (
                  <span className="caret-pulse absolute -left-[1px] top-[0.12em] inline-block h-[1.15em] w-[2px] rounded-full bg-accent" />
                )}
                <span
                  style={{
                    color: isTypo
                      ? "var(--tr-danger)"
                      : isTyped
                        ? "var(--tr-text)"
                        : "var(--tr-muted)",
                    opacity: isTyped ? 1 : 0.38,
                    textDecoration: isTypo ? "underline" : "none",
                    textDecorationColor: isTypo ? "var(--tr-danger)" : undefined,
                    textUnderlineOffset: isTypo ? "4px" : undefined,
                  }}
                >
                  {ch}
                </span>
              </span>
            );
          })}
          {cursor >= FORGIVING_TEXT.length && (
            <span className="caret-pulse ml-[1px] inline-block h-[1.15em] w-[2px] align-middle rounded-full bg-accent" />
          )}
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-t border-rule pt-4 font-mono text-xs">
        <span
          className="rounded-lg border px-2.5 py-1 transition-all duration-300"
          style={{
            borderColor: quoteActive ? "var(--tr-accent)" : "var(--tr-border)",
            backgroundColor: quoteActive
              ? "color-mix(in srgb, var(--tr-accent) 12%, var(--tr-bg))"
              : "color-mix(in srgb, var(--tr-bg) 60%, transparent)",
            color: "var(--tr-text)",
          }}
        >
          “ → &quot;
        </span>
        <span
          className="rounded-lg border px-2.5 py-1 transition-all duration-300"
          style={{
            borderColor: typoActive
              ? "var(--tr-danger)"
              : "color-mix(in srgb, var(--tr-danger) 42%, transparent)",
            backgroundColor: typoActive
              ? "color-mix(in srgb, var(--tr-danger) 14%, transparent)"
              : "transparent",
            color: "var(--tr-danger)",
          }}
        >
          Non-blocking typo
        </span>
        <span
          className="rounded-lg border px-2.5 py-1 transition-all duration-300"
          style={{
            borderColor: dashActive ? "var(--tr-accent)" : "var(--tr-border)",
            backgroundColor: dashActive
              ? "color-mix(in srgb, var(--tr-accent) 12%, var(--tr-bg))"
              : "color-mix(in srgb, var(--tr-bg) 60%, transparent)",
            color: "var(--tr-text)",
          }}
        >
          — → --
        </span>
        <span
          className="rounded-lg border px-2.5 py-1 transition-all duration-300"
          style={{
            borderColor: skipActive ? "var(--tr-accent)" : "var(--tr-border)",
            backgroundColor: skipActive
              ? "color-mix(in srgb, var(--tr-accent) 12%, var(--tr-bg))"
              : "color-mix(in srgb, var(--tr-bg) 60%, transparent)",
            color: "var(--tr-text)",
          }}
        >
          Tab → skip word
        </span>
      </div>
    </div>
  );
}

function ModesDemo({ prefersReducedMotion }: { prefersReducedMotion: boolean }) {
  const [viewMode, setViewMode] = useState<"read" | "type">("read");

  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      {/* Interactive Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex items-center gap-1 rounded-full border border-rule bg-desk/55 p-1 font-mono text-[11px]"
          role="group"
          aria-label="Preview reading or typing mode"
        >
          <button
            type="button"
            aria-pressed={viewMode === "read"}
            onClick={() => setViewMode("read")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 transition-colors ${
              viewMode === "read"
                ? "bg-accent text-accent-fg"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            <BookOpen className="h-3 w-3" />
            <span>Read · 2-page</span>
          </button>
          <button
            type="button"
            aria-pressed={viewMode === "type"}
            onClick={() => setViewMode("type")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 transition-colors ${
              viewMode === "type"
                ? "bg-accent text-accent-fg"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            <Keyboard className="h-3 w-3" />
            <span>Type mode</span>
          </button>
        </div>

        <span className="font-mono text-[11px] text-ink-muted">
          Click to preview switch
        </span>
      </div>

      {/* Mode Viewport */}
      <AnimatePresence mode="wait">
        {viewMode === "read" ? (
          <motion.div
            key="read-spread"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="grid grid-cols-1 overflow-hidden rounded-xl border border-rule bg-desk/40 sm:grid-cols-2"
          >
            <div className="book-gutter-left border-b border-rule p-4 sm:border-b-0 sm:border-r sm:p-4">
              <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
                Chapter I
              </div>
              <p className="mt-1.5 font-serif text-[14.5px] leading-[1.68] text-ink">
                “Whenever you feel like criticizing anyone,” he told me, “just remember that all
                the people in this world…”
              </p>
              <div className="mt-2.5 font-mono text-[10px] text-ink-muted">1</div>
            </div>
            <div className="book-gutter-right p-4 sm:p-4">
              <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
                The Great Gatsby
              </div>
              <p className="mt-1.5 font-serif text-[14.5px] leading-[1.68] text-ink">
                “…haven’t had the advantages that you’ve had.” He didn’t say any more, but we’ve
                always been unusually communicative in a reserved way.
              </p>
              <div className="mt-2.5 text-right font-mono text-[10px] text-ink-muted">2</div>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="type-leaf"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="rounded-xl border border-rule bg-desk/40 p-4 sm:p-5"
          >
            <div className="flex items-center justify-between font-mono text-[10px] text-ink-muted">
              <span>Chapter I · Word 318</span>
              <span>Typing cursor restored</span>
            </div>
            <p className="mt-3 font-mono text-[15px] leading-[1.9] text-ink">
              <span>In my younger and more vulnerable years my father gave me </span>
              <span className="caret-pulse inline-block h-[1.15em] w-[2px] align-middle rounded-full bg-accent" />
              <span className="text-ink-muted opacity-40">
                some advice that I’ve been turning over in my mind ever since.
              </span>
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Independent Bookmarks */}
      <div className="grid grid-cols-2 gap-3 border-t border-rule pt-4 font-mono text-xs">
        <button
          type="button"
          onClick={() => setViewMode("read")}
          className="rounded-xl border p-3 text-left transition-all"
          style={{
            borderColor: viewMode === "read" ? "var(--tr-accent)" : "var(--tr-border)",
            backgroundColor:
              viewMode === "read"
                ? "color-mix(in srgb, var(--tr-accent) 9%, var(--tr-bg))"
                : "color-mix(in srgb, var(--tr-bg) 50%, transparent)",
          }}
        >
          <div className="flex items-center justify-between gap-1 text-[11px] text-ink-muted">
            <span>Read bookmark</span>
            {viewMode === "read" && (
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
            )}
          </div>
          <div className="mt-1 font-semibold text-ink">Ch. I · Page 1</div>
        </button>

        <button
          type="button"
          onClick={() => setViewMode("type")}
          className="rounded-xl border p-3 text-left transition-all"
          style={{
            borderColor: viewMode === "type" ? "var(--tr-accent)" : "var(--tr-border)",
            backgroundColor:
              viewMode === "type"
                ? "color-mix(in srgb, var(--tr-accent) 9%, var(--tr-bg))"
                : "color-mix(in srgb, var(--tr-bg) 50%, transparent)",
          }}
        >
          <div className="flex items-center justify-between gap-1 text-[11px] text-ink-muted">
            <span>Type bookmark</span>
            {viewMode === "type" && (
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
            )}
          </div>
          <div className="mt-1 font-semibold text-ink">Ch. I · Word 318</div>
        </button>
      </div>
    </div>
  );
}

const PACE_OPTIONS = [65, 80, 100] as const;

function VersusDemo({
  active,
  prefersReducedMotion,
}: {
  active: boolean;
  prefersReducedMotion: boolean;
}) {
  const [ghostWpm, setGhostWpm] = useState<(typeof PACE_OPTIONS)[number]>(80);
  const [raceState, setRaceState] = useState({ user: 46, ghost: 52 });
  const userWpm = 78;

  useEffect(() => {
    if (prefersReducedMotion) {
      setRaceState({ user: 54, ghost: ghostWpm > userWpm ? 62 : 44 });
      return;
    }
    if (!active) return;

    let pauseTicks = 0;
    const tickMs = 70;
    const userStep = (userWpm * 5) / 60 * (tickMs / 1000);
    const ghostStep = (ghostWpm * 5) / 60 * (tickMs / 1000);

    const timer = window.setInterval(() => {
      setRaceState((prev) => {
        const finished =
          prev.user >= VERSUS_TEXT.length - 1 || prev.ghost >= VERSUS_TEXT.length - 1;
        if (finished) {
          pauseTicks += 1;
          if (pauseTicks < 18) return prev;
          pauseTicks = 0;
          return { user: 12, ghost: 12 };
        }
        return {
          user: Math.min(VERSUS_TEXT.length - 1, prev.user + userStep),
          ghost: Math.min(VERSUS_TEXT.length - 1, prev.ghost + ghostStep),
        };
      });
    }, tickMs);

    return () => window.clearInterval(timer);
  }, [active, prefersReducedMotion, ghostWpm]);

  const userIdx = Math.floor(raceState.user);
  const ghostIdx = Math.floor(raceState.ghost);
  const deltaWpm = userWpm - ghostWpm;
  const userPct = Math.min(100, Math.round((userIdx / VERSUS_TEXT.length) * 100));
  const ghostPct = Math.min(100, Math.round((ghostIdx / VERSUS_TEXT.length) * 100));

  return (
    <div className="flex flex-1 flex-col justify-between gap-5">
      {/* Pace Picker */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-muted">
          <Ghost className="h-3.5 w-3.5" style={{ color: "var(--tr-ghost)" }} />
          <span>Ghost target ({ghostWpm * 5} CPM)</span>
        </span>

        <div
          className="inline-flex items-center gap-1 rounded-full border border-rule bg-desk/55 p-1 font-mono text-[11px]"
          role="group"
          aria-label="Ghost speed preset"
        >
          {PACE_OPTIONS.map((wpm) => {
            const selected = ghostWpm === wpm;
            return (
              <button
                key={wpm}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setGhostWpm(wpm);
                  setRaceState({ user: 18, ghost: 18 });
                }}
                className={`rounded-full px-2.5 py-0.5 tabular-nums transition-colors ${
                  selected
                    ? "bg-accent text-accent-fg"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                {wpm} WPM
              </button>
            );
          })}
        </div>
      </div>

      {/* Dual-Caret Passage */}
      <p className="font-mono text-[15px] leading-[1.95] tracking-[-0.01em] sm:text-[17px]">
        {VERSUS_TEXT.split("").map((ch, i) => (
          <span key={i} className="relative">
            {i === userIdx && (
              <span className="absolute -left-[1px] top-[0.12em] z-10 inline-block h-[1.15em] w-[2px] rounded-full bg-accent" />
            )}
            {i === ghostIdx && (
              <span
                className="absolute -left-[1px] top-[0.12em] z-10 inline-block h-[1.15em] w-[2px] rounded-full"
                style={{
                  backgroundColor: "var(--tr-ghost)",
                  boxShadow: "0 0 10px color-mix(in srgb, var(--tr-ghost) 75%, transparent)",
                }}
              />
            )}
            <span
              style={{
                color: i < userIdx ? "var(--tr-text)" : "var(--tr-muted)",
                opacity: i < userIdx ? 1 : 0.4,
              }}
            >
              {ch}
            </span>
          </span>
        ))}
      </p>

      {/* Dual-Track Pace Strip */}
      <div className="space-y-2.5 rounded-xl border border-rule bg-desk/50 px-4 py-3 font-mono text-xs tabular-nums">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-ink">
            <span className="h-2.5 w-2.5 rounded-full bg-accent" />
            <span className="font-semibold">You · {userWpm} WPM</span>
          </span>

          <span
            className="inline-flex items-center gap-2"
            style={{ color: "var(--tr-ghost)" }}
          >
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: "var(--tr-ghost)" }}
            />
            <span className="font-semibold">
              Ghost · {ghostWpm} WPM ({deltaWpm >= 0 ? `+${deltaWpm}` : deltaWpm})
            </span>
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-rule/45">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-100"
              style={{ width: `${userPct}%` }}
            />
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-rule/45">
            <div
              className="h-full rounded-full transition-[width] duration-100"
              style={{
                width: `${ghostPct}%`,
                backgroundColor: "var(--tr-ghost)",
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export function EngineChapter() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const beatRefs = useRef<(HTMLDivElement | null)[]>([]);
  const activeBeatRef = useRef(0);
  const scrollLockUntilRef = useRef(0);

  const prefersReducedMotion = useReducedMotion() ?? false;
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [activeBeat, setActiveBeat] = useState(0);
  const [sectionInView, setSectionInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(
    typeof document === "undefined" ? true : !document.hidden,
  );

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setSectionInView(true);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => setSectionInView(Boolean(entry?.isIntersecting)),
      { rootMargin: "120px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const onVisibilityChange = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  const animationsRunning = sectionInView && pageVisible;

  useEffect(() => {
    activeBeatRef.current = activeBeat;
  }, [activeBeat]);

  const { scrollYProgress } = useScroll({
    target: railRef,
    offset: ["start 48%", "end 48%"],
  });

  const smoothRailProgress = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 30,
    restDelta: 0.001,
  });

  // Element-anchored scroll sync on desktop: tracks which beat center is closest to the reading focal line
  useEffect(() => {
    let rafId = 0;

    const evaluateActiveBeat = () => {
      rafId = 0;
      if (window.innerWidth < 1024) return;
      if (performance.now() < scrollLockUntilRef.current) return;

      const anchorY = window.innerHeight * 0.48;
      let bestIdx = activeBeatRef.current;
      let bestDist = Number.POSITIVE_INFINITY;
      let currentDist = Number.POSITIVE_INFINITY;

      beatRefs.current.forEach((el, idx) => {
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const centerY = rect.top + rect.height / 2;
        const dist = Math.abs(centerY - anchorY);
        if (idx === activeBeatRef.current) {
          currentDist = dist;
        }
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });

      // Small 16px hysteresis deadzone prevents flicker right at midpoints
      if (bestIdx !== activeBeatRef.current && bestDist + 16 < currentDist) {
        activeBeatRef.current = bestIdx;
        setActiveBeat(bestIdx);
      }
    };

    const scheduleEval = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(evaluateActiveBeat);
    };

    const releaseScrollLock = () => {
      scrollLockUntilRef.current = 0;
    };

    evaluateActiveBeat();
    window.addEventListener("scroll", scheduleEval, { passive: true });
    window.addEventListener("resize", scheduleEval);
    window.addEventListener("wheel", releaseScrollLock, { passive: true });
    window.addEventListener("touchstart", releaseScrollLock, { passive: true });

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", scheduleEval);
      window.removeEventListener("resize", scheduleEval);
      window.removeEventListener("wheel", releaseScrollLock);
      window.removeEventListener("touchstart", releaseScrollLock);
    };
  }, []);

  const handleSelectBeat = useCallback(
    (idx: number) => {
      activeBeatRef.current = idx;
      setActiveBeat(idx);

      if (window.innerWidth >= 1024) {
        const el = beatRefs.current[idx];
        if (el) {
          scrollLockUntilRef.current = performance.now() + 750;
          const rect = el.getBoundingClientRect();
          const targetTop =
            window.scrollY + rect.top + rect.height / 2 - window.innerHeight * 0.48;
          window.scrollTo({
            top: Math.max(0, targetTop),
            behavior: prefersReducedMotion ? "auto" : "smooth",
          });
        }
      }
    },
    [prefersReducedMotion],
  );

  const current = BEATS[activeBeat];

  return (
    <section ref={sectionRef} id="engine" className="relative border-t border-rule py-24 sm:py-32">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12 lg:gap-16">
          {/* Left Scrolling Narrative Triplet */}
          <div className="relative lg:col-span-5 lg:py-10 lg:pl-9">
            {/* Desktop Vertical Scroll Progress Rail connecting Dot 01 -> Dot 02 -> Dot 03 */}
            <div
              ref={railRef}
              aria-hidden="true"
              className="pointer-events-none absolute left-0 hidden w-[2px] overflow-hidden rounded-full bg-rule/75 lg:block"
              style={{
                top: "calc(min(34vh, 290px) + 2.5rem)",
                bottom: "calc(min(34vh, 290px) + 2.5rem)",
              }}
            >
              <motion.div
                className="h-full w-full origin-top rounded-full bg-accent"
                style={{
                  scaleY: prefersReducedMotion ? scrollYProgress : smoothRailProgress,
                }}
              />
            </div>

            <div className="space-y-16 lg:space-y-0">
              {BEATS.map((beat, idx) => {
                const isActive = idx === activeBeat;
                return (
                  <div
                    key={beat.id}
                    ref={(el) => {
                      beatRefs.current[idx] = el;
                    }}
                    className="relative lg:flex lg:min-h-[min(68vh,580px)] lg:flex-col lg:justify-center"
                  >
                    {/* Rail node marker centered precisely on the 2px vertical rail */}
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute -left-[41px] top-1/2 hidden h-3 w-3 -translate-y-1/2 rounded-full border-2 transition-all duration-300 lg:block ${
                        isActive
                          ? "scale-110 border-accent bg-accent"
                          : "border-rule bg-desk"
                      }`}
                    />

                    <button
                      type="button"
                      onClick={() => handleSelectBeat(idx)}
                      aria-current={isActive ? "step" : undefined}
                      className={`group block w-full rounded-xl text-left transition-opacity duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-4 focus-visible:ring-offset-desk ${
                        isActive
                          ? "opacity-100"
                          : "opacity-100 lg:opacity-30 lg:hover:opacity-65"
                      }`}
                    >
                      <h2 className="font-serif text-3xl font-normal leading-[1.08] tracking-[-0.025em] text-ink sm:text-[2.65rem]">
                        {beat.title}
                      </h2>

                      <p className="mt-4 max-w-[44ch] text-[15px] leading-[1.7] text-ink-muted sm:text-[16px]">
                        {beat.body}
                      </p>

                      <div className="mt-5 flex flex-wrap gap-2 font-mono text-[11px]">
                        {beat.highlights.map((chip) => (
                          <span
                            key={chip}
                            className="rounded-lg border border-rule bg-leaf/85 px-2.5 py-1 text-ink-muted"
                          >
                            {chip}
                          </span>
                        ))}
                      </div>
                    </button>

                    {/* Mobile / Tablet Inline Interactive Stage — only mounted below lg */}
                    {!isDesktop && (
                      <div className="mt-6 lg:hidden">
                        <div className="book-leaf-stack relative overflow-hidden rounded-[22px] border border-rule bg-leaf p-6 backdrop-blur-xl transition-colors duration-500">
                          <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3.5 font-mono text-xs">
                            <span className="rounded-full bg-accent px-3 py-1 font-medium text-accent-fg">
                              {beat.badge}
                            </span>
                            <span className="text-ink-muted">{beat.meta}</span>
                          </div>
                          {idx === 0 && (
                            <ForgivingDemo
                              active={animationsRunning}
                              prefersReducedMotion={prefersReducedMotion}
                            />
                          )}
                          {idx === 1 && (
                            <ModesDemo prefersReducedMotion={prefersReducedMotion} />
                          )}
                          {idx === 2 && (
                            <VersusDemo
                              active={animationsRunning}
                              prefersReducedMotion={prefersReducedMotion}
                            />
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Sticky Morphing Book Leaf — only mounted at lg+ */}
          {isDesktop && (
            <div className="hidden lg:sticky lg:top-[max(5.5rem,calc(48vh-280px))] lg:col-span-7 lg:block">
              <div className="book-leaf-stack relative flex w-full flex-col justify-between overflow-hidden rounded-[22px] border border-rule bg-leaf p-7 backdrop-blur-xl transition-colors duration-500 lg:h-[560px] xl:p-8">
                {/* Leaf Header with Single-Row Clickable Triplet Buttons */}
                <div className="flex items-center justify-between gap-3 border-b border-rule pb-4 font-mono text-xs">
                  <div className="flex items-center gap-1" role="group" aria-label="Engine features">
                    {BEATS.map((b, idx) => {
                      const selected = idx === activeBeat;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => handleSelectBeat(idx)}
                          className={`whitespace-nowrap rounded-full px-3 py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-leaf ${
                            selected
                              ? "bg-accent font-medium text-accent-fg"
                              : "text-ink-muted hover:bg-desk/60 hover:text-ink"
                          }`}
                        >
                          {b.shortLabel}
                        </button>
                      );
                    })}
                  </div>

                  <span className="hidden shrink-0 text-[11px] text-ink-muted xl:inline">
                    {current.meta}
                  </span>
                </div>

                {/* Fixed-Height Morphing Stage */}
                <div className="flex flex-1 flex-col py-6">
                  <AnimatePresence mode="wait">
                    {activeBeat === 0 && (
                      <motion.div
                        key="beat-forgiving"
                        initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={prefersReducedMotion ? undefined : { opacity: 0, y: -10 }}
                        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                        className="flex flex-1 flex-col"
                      >
                        <ForgivingDemo
                          active={animationsRunning && activeBeat === 0}
                          prefersReducedMotion={prefersReducedMotion}
                        />
                      </motion.div>
                    )}

                    {activeBeat === 1 && (
                      <motion.div
                        key="beat-modes"
                        initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={prefersReducedMotion ? undefined : { opacity: 0, y: -10 }}
                        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                        className="flex flex-1 flex-col"
                      >
                        <ModesDemo prefersReducedMotion={prefersReducedMotion} />
                      </motion.div>
                    )}

                    {activeBeat === 2 && (
                      <motion.div
                        key="beat-versus"
                        initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={prefersReducedMotion ? undefined : { opacity: 0, y: -10 }}
                        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                        className="flex flex-1 flex-col"
                      >
                        <VersusDemo
                          active={animationsRunning && activeBeat === 2}
                          prefersReducedMotion={prefersReducedMotion}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Leaf Footer with Step Pills & Living ASCII Typewriter Carriage */}
                <div className="flex items-end justify-between gap-4 border-t border-rule pt-4">
                  <div className="flex items-center gap-2">
                    {BEATS.map((b, idx) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => handleSelectBeat(idx)}
                        aria-label={`Jump to ${b.badge}`}
                        className="h-2 rounded-full transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-leaf"
                        style={{
                          width: idx === activeBeat ? 28 : 8,
                          backgroundColor: "var(--tr-accent)",
                          opacity: idx === activeBeat ? 1 : 0.25,
                        }}
                      />
                    ))}
                  </div>

                  <AsciiArtwork
                    plate="typewriter-carriage"
                    revealSpeed={7}
                    frameIntervalMs={1100}
                    className="text-[7px] opacity-65 sm:text-[8px]"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
