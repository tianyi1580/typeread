import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { ArrowRight, Check, Copy, Ghost, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { RELEASE_CONFIG } from "../config/releases";
import type { Platform } from "../hooks/usePlatform";
import { AsciiArtwork } from "./AsciiArtwork";
import { AppleIcon, WindowsIcon } from "./Icons";

interface HeroProps {
  platform: Platform;
  onOpenInstall: (target: "macos" | "windows") => void;
}

interface StarterPassage {
  id: string;
  shortTitle: string;
  chapterTitle: string;
  author: string;
  text: string;
  prefillLength: number;
}

const STARTER_PASSAGES: StarterPassage[] = [
  {
    id: "gatsby",
    shortTitle: "Gatsby",
    chapterTitle: "The Great Gatsby, Ch. I",
    author: "F. Scott Fitzgerald",
    text: "In my younger and more vulnerable years my father gave me some advice that I’ve been turning over in my mind ever since.",
    prefillLength: 40,
  },
  {
    id: "sherlock",
    shortTitle: "Sherlock",
    chapterTitle: "A Scandal in Bohemia",
    author: "Arthur Conan Doyle",
    text: "To Sherlock Holmes she is always the woman. I have seldom heard him mention her under any other name. In his eyes she eclipses and predominates the whole of her sex.",
    prefillLength: 31,
  },
  {
    id: "meditations",
    shortTitle: "Meditations",
    chapterTitle: "Meditations, Book I",
    author: "Marcus Aurelius",
    text: "1. I learned from my grandfather, Verus, to use good manners, and to put restraint on anger. 2. In the famous memory of my father I had a pattern of modesty and manliness.",
    prefillLength: 31,
  },
  {
    id: "timemachine",
    shortTitle: "Time Machine",
    chapterTitle: "The Time Machine, Ch. I",
    author: "H. G. Wells",
    text: "The Time Traveller (for so it will be convenient to speak of him) was expounding a recondite matter to us. His grey eyes shone and twinkled, and his usually pale face was flushed and animated.",
    prefillLength: 23,
  },
];

function normalizeText(input: string): string {
  return input
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/—/g, "--")
    .replace(/–/g, "-");
}

function isFinePointer(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: fine)").matches
  );
}

export function Hero({ platform, onOpenInstall }: HeroProps) {
  const isWindows = platform === "windows";
  const isIos = platform === "ios";
  const prefersReducedMotion = useReducedMotion() ?? false;
  const sectionRef = useRef<HTMLElement | null>(null);
  const hiddenInputRef = useRef<HTMLInputElement | null>(null);
  const passageRef = useRef<HTMLParagraphElement | null>(null);
  const charRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const [bookIdx, setBookIdx] = useState(0);
  const [leafTurnKey, setLeafTurnKey] = useState(0);
  const [typed, setTyped] = useState(
    STARTER_PASSAGES[0].text.slice(0, STARTER_PASSAGES[0].prefillLength),
  );
  const [focused, setFocused] = useState(false);
  const [startTime, setStartTime] = useState<number | null>(null);
  const [completedAt, setCompletedAt] = useState<number | null>(null);
  const [keystrokes, setKeystrokes] = useState(0);
  const [versusOn, setVersusOn] = useState(false);
  const [ghostPos, setGhostPos] = useState(48);
  const [soundOn, setSoundOn] = useState(false);
  const [copiedBrew, setCopiedBrew] = useState(false);
  const [caretPos, setCaretPos] = useState<{ x: number; y: number; height: number } | null>(null);
  const [ghostCaretPos, setGhostCaretPos] = useState<{
    x: number;
    y: number;
    height: number;
  } | null>(null);

  const passage = STARTER_PASSAGES[bookIdx];
  const isComplete = typed.length >= passage.text.length;

  // Subtle scroll-linked 3D perspective lift as user scrolls past the spread
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start start", "end start"],
  });

  const spreadY = useTransform(scrollYProgress, [0, 1], prefersReducedMotion ? [0, 0] : [0, -34]);
  const spreadRotateX = useTransform(
    scrollYProgress,
    [0, 1],
    prefersReducedMotion ? [0, 0] : [0, 4.5],
  );
  const spreadScale = useTransform(
    scrollYProgress,
    [0, 1],
    prefersReducedMotion ? [1, 1] : [1, 0.975],
  );

  const playKeyThock = useCallback(() => {
    if (!soundOn || prefersReducedMotion) return;
    try {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtor();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") {
        void ctx.resume();
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(145 + Math.random() * 32, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(52, ctx.currentTime + 0.036);
      gain.gain.setValueAtTime(0.055, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.042);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.046);
    } catch {
      // Ignore audio errors on restricted devices
    }
  }, [soundOn, prefersReducedMotion]);

  const selectBook = (idx: number) => {
    if (idx === bookIdx) return;
    setBookIdx(idx);
    setLeafTurnKey((k) => k + 1);
    setTyped("");
    setStartTime(null);
    setCompletedAt(null);
    setKeystrokes(0);
    setGhostPos(0);
    if (isFinePointer()) {
      hiddenInputRef.current?.focus({ preventScroll: true });
    }
  };

  const resetPassage = () => {
    setTyped("");
    setStartTime(null);
    setCompletedAt(null);
    setKeystrokes(0);
    setGhostPos(0);
    if (isFinePointer()) {
      hiddenInputRef.current?.focus({ preventScroll: true });
    }
  };

  const handleCopyBrew = () => {
    void navigator.clipboard?.writeText(RELEASE_CONFIG.homebrewSingleCommand);
    setCopiedBrew(true);
    window.setTimeout(() => setCopiedBrew(false), 1800);
  };

  const handleCharacter = useCallback(
    (key: string) => {
      if (key === "Tab") {
        if (typed.length >= passage.text.length) return;
        let cursor = typed.length;
        while (cursor < passage.text.length && passage.text[cursor] === " ") {
          cursor += 1;
        }
        const nextSpace = passage.text.indexOf(" ", cursor);
        const targetEnd = nextSpace === -1 ? passage.text.length : nextSpace + 1;
        const nextTyped = typed + passage.text.slice(typed.length, targetEnd);
        setTyped(nextTyped);
        if (nextTyped.length >= passage.text.length && !completedAt) {
          setCompletedAt(Date.now());
        }
        playKeyThock();
        return;
      }

      if (key === "Backspace") {
        setTyped((prev) => prev.slice(0, -1));
        setCompletedAt(null);
        playKeyThock();
        return;
      }

      if (key.length === 1 && typed.length < passage.text.length) {
        const now = Date.now();
        if (!startTime) setStartTime(now);
        const nextLen = typed.length + 1;
        setTyped((prev) => prev + key);
        setKeystrokes((prev) => prev + 1);
        if (nextLen >= passage.text.length) {
          setCompletedAt(now);
        }
        playKeyThock();
      }
    },
    [passage.text, typed, startTime, completedAt, playKeyThock],
  );

  // Versus ghost caret steady pacing (~68 WPM)
  useEffect(() => {
    if (!versusOn || prefersReducedMotion) return;
    const timer = window.setInterval(() => {
      setGhostPos((prev) => (prev >= passage.text.length - 1 ? 0 : prev + 0.56));
    }, 105);
    return () => window.clearInterval(timer);
  }, [versusOn, prefersReducedMotion, passage.text.length]);

  const stats = useMemo(() => {
    let errors = 0;
    for (let i = 0; i < typed.length; i++) {
      if (normalizeText(typed[i]) !== normalizeText(passage.text[i])) {
        errors += 1;
      }
    }
    const accuracy =
      typed.length > 0 ? Math.max(0, Math.round(((typed.length - errors) / typed.length) * 100)) : 100;
    let wpm = 74;
    if (startTime && keystrokes > 2) {
      const endTs = completedAt ?? Date.now();
      const mins = Math.max(0.05, (endTs - startTime) / 60000);
      wpm = Math.min(185, Math.max(22, Math.round(keystrokes / 5 / mins)));
    }
    const progress = Math.round((typed.length / passage.text.length) * 100);
    return { accuracy, wpm, progress, errors };
  }, [typed, passage.text, startTime, completedAt, keystrokes]);

  const ghostIndex = versusOn ? Math.floor(ghostPos) : -1;

  // Measure active caret & ghost caret coordinates for smooth GPU-accelerated gliding
  const measureCarets = useCallback(() => {
    const container = passageRef.current;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    if (containerRect.width === 0) return;

    const getPos = (idx: number) => {
      if (idx < 0 || idx >= passage.text.length) return null;
      const el = charRefs.current[idx];
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        x: rect.left - containerRect.left - 1,
        y: rect.top - containerRect.top + rect.height * 0.1,
        height: rect.height * 0.84,
      };
    };

    setCaretPos(isComplete ? null : getPos(typed.length));
    setGhostCaretPos(versusOn && !isComplete ? getPos(ghostIndex) : null);
  }, [passage.text.length, typed.length, ghostIndex, versusOn, isComplete]);

  useLayoutEffect(() => {
    measureCarets();
  }, [measureCarets, leafTurnKey]);

  useEffect(() => {
    const onResize = () => measureCarets();
    window.addEventListener("resize", onResize);
    // Re-measure once fonts finish loading so caret aligns accurately on first paint
    void document.fonts?.ready.then(measureCarets);
    return () => window.removeEventListener("resize", onResize);
  }, [measureCarets]);

  return (
    <section
      ref={sectionRef}
      className="relative overflow-hidden pb-16 pt-10 sm:pb-24 sm:pt-14 [perspective:1600px]"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        {/* Physical Open 2-Page Book Spread */}
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 24, rotateX: 3 }}
          animate={{ opacity: 1, y: 0, rotateX: 0 }}
          transition={{ duration: 0.72, ease: [0.22, 1, 0.36, 1] }}
          style={{ y: spreadY, rotateX: spreadRotateX, scale: spreadScale }}
          className="book-leaf-stack relative grid grid-cols-1 overflow-hidden rounded-[22px] border border-rule bg-leaf backdrop-blur-xl transition-colors duration-500 lg:grid-cols-12"
        >
          {/* Left Book Leaf */}
          <div className="book-gutter-left flex flex-col justify-between border-b border-rule p-7 sm:p-10 lg:col-span-6 lg:border-b-0 lg:border-r lg:p-12">
            <div>
              <motion.h1
                initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.65, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                className="font-serif text-4xl font-normal leading-[1.05] tracking-[-0.025em] text-ink sm:text-5xl lg:text-[3.4rem]"
              >
                Read books
                <br />
                <em className="italic">by typing</em> through them.
              </motion.h1>

              <motion.p
                initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
                className="mt-5 max-w-[42ch] text-[15px] leading-[1.68] text-ink-muted sm:text-base"
              >
                Drop in your own EPUBs and PDFs, or pick from 4 bundled classics and 96 more in
                the built-in catalog (100 total). Practice typing on real prose instead of random
                word lists.
              </motion.p>
            </div>

            <div className="mt-8 space-y-4 border-t border-rule pt-6">
              <div className="flex flex-wrap items-center gap-2.5">
                {isIos ? (
                  <>
                    <span className="inline-flex items-center gap-2 rounded-full border border-rule bg-leaf-soft/75 px-4 py-2 text-xs font-medium text-ink">
                      Desktop app for macOS &amp; Windows
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenInstall("macos")}
                      className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-leaf px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:border-accent"
                    >
                      <AppleIcon className="h-3.5 w-3.5" />
                      <span>macOS</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenInstall("windows")}
                      className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-leaf px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:border-accent"
                    >
                      <WindowsIcon className="h-3.5 w-3.5" />
                      <span>Windows</span>
                    </button>
                  </>
                ) : isWindows ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenInstall("windows")}
                      className="inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-accent-fg shadow-md transition-transform hover:opacity-90 active:scale-[0.98]"
                    >
                      <WindowsIcon className="h-3.5 w-3.5" />
                      <span>Download for Windows</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenInstall("macos")}
                      className="inline-flex items-center gap-2 rounded-full border border-rule bg-leaf-soft/60 px-4 py-2.5 text-xs font-medium text-ink transition-colors hover:border-accent"
                    >
                      <AppleIcon className="h-3.5 w-3.5" />
                      <span>macOS</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenInstall("macos")}
                      className="inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-accent-fg shadow-md transition-transform hover:opacity-90 active:scale-[0.98]"
                    >
                      <AppleIcon className="h-4 w-4" />
                      <span>Download for macOS</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenInstall("windows")}
                      className="inline-flex items-center gap-2 rounded-full border border-rule bg-leaf-soft/60 px-4 py-2.5 text-xs font-medium text-ink transition-colors hover:border-accent"
                    >
                      <WindowsIcon className="h-3.5 w-3.5" />
                      <span>Windows</span>
                    </button>
                  </>
                )}
              </div>

              {/* One-Click Homebrew Strip */}
              <div className="flex items-center justify-between gap-2 rounded-xl border border-rule bg-desk/55 px-3.5 py-2 font-mono text-xs text-ink-muted">
                <span className="no-scrollbar overflow-x-auto whitespace-nowrap">
                  <span className="mr-1.5 select-none opacity-50">$</span>
                  <span className="text-ink">{RELEASE_CONFIG.homebrewSingleCommand}</span>
                </span>
                <button
                  type="button"
                  onClick={handleCopyBrew}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rule bg-leaf px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:border-accent"
                >
                  {copiedBrew ? (
                    <>
                      <Check className="h-3 w-3 text-success" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex items-end justify-between gap-4 pt-1">
                <p className="text-xs text-ink-muted">
                  Free, open-source, and offline · macOS 13+ (Apple Silicon &amp; Intel) · Windows 10+
                </p>
                <AsciiArtwork
                  plate="open-book"
                  revealSpeed={7}
                  frameIntervalMs={1400}
                  className="hidden text-[7px] opacity-60 sm:block"
                />
              </div>
            </div>
          </div>

          {/* Right Book Leaf — Live Playable TypeRead Surface */}
          <div
            onClick={() => hiddenInputRef.current?.focus({ preventScroll: true })}
            className="book-gutter-right relative flex cursor-text flex-col justify-between p-7 sm:p-10 lg:col-span-6 lg:p-12"
          >
            {/* Hidden accessible input using a sentinel space so Android backspace fires onChange cleanly */}
            <input
              ref={hiddenInputRef}
              type="text"
              value=" "
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === "") {
                  handleCharacter("Backspace");
                  return;
                }
                const inserted = raw.startsWith(" ") ? raw.slice(1) : raw;
                if (inserted) {
                  for (const ch of inserted) handleCharacter(ch);
                }
              }}
              onKeyDown={(e) => {
                if (e.metaKey || e.ctrlKey || e.altKey) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  hiddenInputRef.current?.blur();
                  return;
                }
                if (e.key === "Backspace") {
                  e.preventDefault();
                  handleCharacter("Backspace");
                  return;
                }
                // WCAG 2.1.2: Allow Shift+Tab backward and normal Tab once passage is complete
                if (e.key === "Tab" && !e.shiftKey && !isComplete) {
                  e.preventDefault();
                  handleCharacter("Tab");
                }
              }}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              aria-label="TypeRead live typing demo. Type the book passage, press Tab to skip a word, Shift+Tab to move back, or Escape to exit."
              className="pointer-events-none absolute h-0 w-0 opacity-0"
            />

            <div>
              {/* Book Switcher & Interactive Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-4">
                <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Starter classics">
                  {STARTER_PASSAGES.map((item, idx) => {
                    const active = idx === bookIdx;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={active}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectBook(idx);
                        }}
                        className={`rounded-full border px-2.5 py-0.5 font-serif text-xs italic transition-all ${
                          active
                            ? "border-accent bg-accent text-accent-fg"
                            : "border-transparent text-ink-muted hover:border-rule hover:text-ink"
                        }`}
                      >
                        {item.shortTitle}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5 font-mono text-[10px]">
                  <button
                    type="button"
                    aria-pressed={versusOn}
                    onClick={(e) => {
                      e.stopPropagation();
                      setVersusOn((v) => {
                        const next = !v;
                        if (next) setGhostPos(Math.min(passage.text.length - 1, typed.length + 7));
                        return next;
                      });
                    }}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 transition-colors ${
                      versusOn
                        ? "border-accent bg-accent text-accent-fg"
                        : "border-rule text-ink-muted hover:border-accent hover:text-ink"
                    }`}
                    title="Race a 68 WPM Versus Ghost Caret"
                  >
                    <Ghost className="h-3 w-3" />
                    <span>Versus</span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={soundOn}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSoundOn((s) => !s);
                    }}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 transition-colors ${
                      soundOn
                        ? "border-accent bg-accent text-accent-fg"
                        : "border-rule text-ink-muted hover:border-accent hover:text-ink"
                    }`}
                    title="Toggle soft synthesized mechanical keystroke sound"
                  >
                    {soundOn ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
                    <span>Sound</span>
                  </button>
                </div>
              </div>

              {/* Turning Book Leaf Content */}
              <div key={leafTurnKey} className="leaf-turn mt-6">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="font-serif text-sm italic text-ink-muted">
                    {passage.chapterTitle}
                  </span>
                  <span className="rounded-full border border-rule bg-desk/50 px-2.5 py-0.5 font-mono text-xs text-ink-muted">
                    {typed.length >= passage.text.length
                      ? "Passage complete"
                      : focused
                        ? "Tab skips word · Esc to exit"
                        : "Click to type"}
                  </span>
                </div>

                <p
                  ref={passageRef}
                  className={`relative min-h-[156px] select-none rounded-xl font-mono text-[15px] leading-[1.95] tracking-[-0.012em] transition-shadow sm:text-[16.5px] ${
                    focused ? "-mx-2 px-2 py-1 ring-2 ring-accent/70 ring-offset-2 ring-offset-leaf" : ""
                  }`}
                >
                  {caretPos && (
                    <span
                      aria-hidden="true"
                      className="caret-pulse pointer-events-none absolute left-0 top-0 z-10 w-[2px] rounded-full bg-accent will-change-transform"
                      style={{
                        height: `${caretPos.height}px`,
                        transform: `translate3d(${caretPos.x}px, ${caretPos.y}px, 0)`,
                        transition: prefersReducedMotion
                          ? "none"
                          : "transform 90ms cubic-bezier(0.22, 1, 0.36, 1)",
                      }}
                    />
                  )}
                  {ghostCaretPos && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-0 top-0 z-10 w-[2px] rounded-full will-change-transform"
                      style={{
                        height: `${ghostCaretPos.height}px`,
                        transform: `translate3d(${ghostCaretPos.x}px, ${ghostCaretPos.y}px, 0)`,
                        backgroundColor: "var(--tr-ghost)",
                        boxShadow: "0 0 10px rgba(217, 119, 6, 0.7)",
                        transition: prefersReducedMotion ? "none" : "transform 110ms linear",
                      }}
                    />
                  )}
                  {passage.text.split("").map((char, idx) => {
                    const isTyped = idx < typed.length;
                    const isWrong =
                      isTyped && normalizeText(typed[idx]) !== normalizeText(char);

                    return (
                      <span
                        key={idx}
                        ref={(el) => {
                          charRefs.current[idx] = el;
                        }}
                        style={{
                          color: isWrong
                            ? "var(--tr-danger)"
                            : isTyped
                              ? "var(--tr-text)"
                              : "var(--tr-muted)",
                          opacity: isTyped ? 1 : 0.42,
                          textDecoration: isWrong ? "underline" : "none",
                          textDecorationColor: isWrong ? "var(--tr-danger)" : undefined,
                          textUnderlineOffset: isWrong ? "4px" : undefined,
                        }}
                      >
                        {char}
                      </span>
                    );
                  })}
                </p>
              </div>
            </div>

            {/* Live Page Telemetry & Reading Progress Bar */}
            <div className="mt-7 space-y-3 border-t border-rule pt-4">
              <div className="h-[3px] w-full overflow-hidden rounded-full bg-rule/50">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-150"
                  style={{ width: `${stats.progress}%` }}
                />
              </div>

              <AnimatePresence initial={false}>
                {isComplete && (
                  <motion.div
                    initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                    transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rule bg-desk/55 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2 text-ink">
                      <Check className="h-3.5 w-3.5 text-success" />
                      <span className="font-serif text-sm italic">
                        Finished at {stats.wpm} WPM ({stats.accuracy}% accuracy)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        selectBook((bookIdx + 1) % STARTER_PASSAGES.length);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 font-mono text-[11px] font-medium text-accent-fg transition-opacity hover:opacity-90"
                    >
                      <span>Try next classic</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums text-ink-muted">
                <div className="flex items-center gap-3">
                  <span className="text-ink font-semibold">{stats.wpm} WPM</span>
                  <span className="opacity-40">·</span>
                  <span>{stats.accuracy}% ACC</span>
                  <span className="opacity-40">·</span>
                  <span>{stats.progress}%</span>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    resetPassage();
                  }}
                  className="inline-flex items-center gap-1 text-ink-muted transition-colors hover:text-ink"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset page</span>
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
