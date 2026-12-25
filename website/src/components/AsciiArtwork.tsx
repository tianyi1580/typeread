import { useEffect, useRef, useState } from "react";
import { useInView, useReducedMotion } from "framer-motion";
import type { AsciiThemeMood } from "../config/themes";

export type AsciiPlateName =
  | "open-book"
  | "typewriter-carriage"
  | "shelf-volumes"
  | "passport-seal"
  | "ex-libris"
  | "mood-book"
  | "mood-rain"
  | "mood-snow"
  | "mood-nebula"
  | "mood-satin"
  | "mood-cat-cafe"
  | "mood-lily-pond"
  | "mood-study";

const ASCII_FRAMES: Record<AsciiPlateName, string[]> = {
  "open-book": [
    [
      "      _______   _______      ",
      "    .'  ___  '.'  ___  '.    ",
      "   /  .'   '.   .'   '.  \\   ",
      "  |  |  ~~~  | |  ~~~  |  |  ",
      "  |  |  ~~~  | |  ~~~  |  |  ",
      "  |  |  ~~_  | |  ~~~  |  |  ",
      "   \\  '.___.' | '.___.'  /   ",
      "    '._     _.'._     _.'    ",
      "       '''''     '''''       ",
    ].join("\n"),
    [
      "      _______   _______      ",
      "    .'  ___  '.'  ___  '.    ",
      "   /  .'   '.   .'   '.  \\   ",
      "  |  |  ~~~  | |  ~~~  |  |  ",
      "  |  |  ~~~  | |  ~~~  |  |  ",
      "  |  |  ~~~  | |  ~~_  |  |  ",
      "   \\  '.___.' | '.___.'  /   ",
      "    '._     _.'._     _.'    ",
      "       '''''     '''''       ",
    ].join("\n"),
  ],

  "typewriter-carriage": [
    [
      "      .---------------------.      ",
      "     /  [=================]  \\     ",
      "  __|_________________________|__  ",
      " |  .-----------------------.    | ",
      " |  | Q W E R T Y U I O P   |    | ",
      " |  |  A S D F G H J K L    |    | ",
      " |  |   Z X C V B N M  _    |    | ",
      " |  '-----------------------'    | ",
      " '===============================' ",
    ].join("\n"),
    [
      "      .---------------------.      ",
      "     /  [===========*=====]  \\     ",
      "  __|_________________________|__  ",
      " |  .-----------------------.    | ",
      " |  | Q W E R T Y U I O P   |    | ",
      " |  |  A S D F G H J K L    |    | ",
      " |  |   Z X C V B N M  *    |    | ",
      " |  '-----------------------'    | ",
      " '===============================' ",
    ].join("\n"),
  ],

  "shelf-volumes": [
    [
      "   ___   ____  ___   ____   ___   ",
      "  |   | |    ||   | |    | |   |  ",
      "  | G | | SH || M | | TM | | F |  ",
      "  | A | | ER || E | | IM | | R |  ",
      "  | T | | LO || D | | E  | | A |  ",
      "  | S | | CK || I | | MA | | N |  ",
      "  |___| |____||___| |____| |___|  ",
      " ================================= ",
    ].join("\n"),
  ],

  "passport-seal": [
    [
      "     .-~~~-.     ",
      "   .' * T * '.   ",
      "  / EX LIBRIS \\  ",
      "  \\  TYPEREAD /  ",
      "   '. * R * .'   ",
      "     '-~~~-'     ",
    ].join("\n"),
  ],

  "ex-libris": [
    [
      "  ___________________________________________________________  ",
      " |  _____                     ____                 _         | ",
      " | |_   _|   _ _ __   ___    |  _ \\ ___  __ _  __| |         | ",
      " |   | || | | | '_ \\ / _ \\   | |_) / _ \\/ _` |/ _` |         | ",
      " |   | || |_| | |_) |  __/   |  _ <  __/ (_| | (_| |         | ",
      " |   |_| \\__, | .__/ \\___|   |_| \\_\\___|\\__,_|\\__,_|         | ",
      " |       |___/|_|           ·  EX LIBRIS · LOCAL-FIRST  ·    | ",
      " |___________________________________________________________| ",
    ].join("\n"),
  ],

  "mood-book": [
    [
      "       .--.           .---.        ",
      "   .---|__|           |-  |        ",
      "   |   |  |  .--.     |   |        ",
      "   |   |  |  |  |     |   |  .~.   ",
      "   |___|__|__|__|_____|___|_(   )  ",
      "   ============================='  ",
    ].join("\n"),
  ],

  "mood-rain": [
    [
      "   .----------------------.   ",
      "   |  /   /    /   /    / |   ",
      "   |    /   /    /   /    |   ",
      "   |  /   .--------.   /  |   ",
      "   |    / |  ~~~   | /    |   ",
      "   |  /   |  ~~_   |   /  |   ",
      "   '----------------------'   ",
    ].join("\n"),
    [
      "   .----------------------.   ",
      "   |    /   /    /   /    |   ",
      "   |  /   /    /   /    / |   ",
      "   |    / .--------. /    |   ",
      "   |  /   |  ~~~   |   /  |   ",
      "   |    / |  ~~~   | /    |   ",
      "   '----------------------'   ",
    ].join("\n"),
  ],

  "mood-snow": [
    [
      "    *    .     *       .      ",
      "       .    *      .     *    ",
      "    .     /\\    .     /\\      ",
      "       * /  \\  *     /  \\  .  ",
      "   .    /____\\   .  /____\\    ",
      "  ~~~~~~~~||~~~~~~~~~~||~~~~  ",
    ].join("\n"),
    [
      "       .     *    .       *   ",
      "    *     .     *    .        ",
      "       *  /\\      *   /\\   .  ",
      "    .    /  \\   .    /  \\     ",
      "   *    /____\\   *  /____\\    ",
      "  ~~~~~~~~||~~~~~~~~~~||~~~~  ",
    ].join("\n"),
  ],

  "mood-nebula": [
    [
      "     .   *       +     .      ",
      "   *       .  .-~-.      *    ",
      "      +     .'  *  '.  .      ",
      "   .       (  ~ o ~  )    +   ",
      "        *   '.  +  .'  *      ",
      "     .        '-~-'      .    ",
    ].join("\n"),
    [
      "     +   .       *     +      ",
      "   .       *  .-~-.      .    ",
      "      *     .'  +  '.  *      ",
      "   +       (  ~ O ~  )    .   ",
      "        .   '.  *  .'  .      ",
      "     *        '-~-'      *    ",
    ].join("\n"),
  ],

  "mood-satin": [
    [
      "      .::.   .::.      *      ",
      "    :::::::.:::::::           ",
      "    :::::::::::::::   .::.    ",
      "    ':::::::::::::'  ::::::   ",
      "      ':::::::::'     '::'    ",
      "        ':::::'               ",
      "          ':'                 ",
    ].join("\n"),
    [
      "   *  .::.   .::.             ",
      "    :::::::.:::::::    *      ",
      "    :::::::::::::::  .::.     ",
      "    ':::::::::::::' ::::::    ",
      "      ':::::::::'    '::'     ",
      "        ':::::'               ",
      "          ':'                 ",
    ].join("\n"),
  ],

  "mood-cat-cafe": [
    [
      "         ( (                  ",
      "          ) )      /\\_/\\      ",
      "       ........   ( -.- ) zZ  ",
      "       |      |]  ( > < )     ",
      "       \\      /    \"\" \"\"      ",
      "        '----'                ",
    ].join("\n"),
    [
      "          ) )                 ",
      "         ( (       /\\_/\\      ",
      "       ........   ( -.- ) Zz  ",
      "       |      |]  ( > < )     ",
      "       \\      /    \"\" \"\"      ",
      "        '----'                ",
    ].join("\n"),
  ],

  "mood-lily-pond": [
    [
      "     *        .o.             ",
      "            ( o_o )     ~     ",
      "     ~     .(  _  ).          ",
      "         .'  ^   ^  '.   *    ",
      "     ~~~(_____._______)~~~    ",
      "       ~   ~     ~   ~        ",
    ].join("\n"),
    [
      "       *      .o.             ",
      "            ( -_- )    ~      ",
      "      ~    .(  o  ).          ",
      "         .'  ^   ^  '.    *   ",
      "     ~~~(_____._______)~~~    ",
      "         ~   ~     ~   ~      ",
    ].join("\n"),
  ],

  "mood-study": [
    [
      "          .---.               ",
      "         /     \\              ",
      "        '-------'             ",
      "           | |     ________   ",
      "          /   \\   /  ~~~~ /   ",
      "    _____/_____\\_/_______/    ",
    ].join("\n"),
  ],
};

export function moodToPlate(mood: AsciiThemeMood): AsciiPlateName {
  switch (mood) {
    case "rain":
      return "mood-rain";
    case "snow":
      return "mood-snow";
    case "nebula":
      return "mood-nebula";
    case "satin":
      return "mood-satin";
    case "cat-cafe":
      return "mood-cat-cafe";
    case "lily-pond":
      return "mood-lily-pond";
    case "study":
      return "mood-study";
    default:
      return "mood-book";
  }
}

interface AsciiArtworkProps {
  plate: AsciiPlateName;
  className?: string;
  /** Characters typed per frame tick when scrolling into view */
  revealSpeed?: number;
  /** Interval in ms between ambient frame swaps if plate has >1 frame */
  frameIntervalMs?: number;
  /** Optional caption shown beneath the ASCII plate */
  caption?: string;
  /** Disable scroll-typing and show immediately */
  instant?: boolean;
}

/**
 * Living ASCII Art Engine:
 * - Types itself out character-by-character with a crisp ink caret upon entering viewport
 * - Gently cycles multi-frame ambient animations (e.g. rising steam on Pixel Cat Café, falling rain)
 * - Respects prefers-reduced-motion cleanly
 */
export function AsciiArtwork({
  plate,
  className = "",
  revealSpeed = 5,
  frameIntervalMs = 950,
  caption,
  instant = false,
}: AsciiArtworkProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inView = useInView(containerRef, { once: true, amount: 0.25 });
  const isCurrentlyVisible = useInView(containerRef, { amount: 0.05 });
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [pageVisible, setPageVisible] = useState(
    typeof document === "undefined" ? true : !document.hidden,
  );

  useEffect(() => {
    const onVisibilityChange = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  const frames = ASCII_FRAMES[plate];
  const [frameIdx, setFrameIdx] = useState(0);
  const [revealedCount, setRevealedCount] = useState(
    instant || prefersReducedMotion ? frames[0].length : 0,
  );

  // Reset when plate changes
  useEffect(() => {
    setFrameIdx(0);
    setRevealedCount(instant || prefersReducedMotion ? frames[0].length : 0);
  }, [plate, frames, instant, prefersReducedMotion]);

  // Typewriter reveal when scrolled into view
  useEffect(() => {
    if (!inView || instant || prefersReducedMotion) return;
    const total = frames[0].length;

    const timer = window.setInterval(() => {
      setRevealedCount((prev) => {
        if (prev >= total) {
          window.clearInterval(timer);
          return prev;
        }
        const next = Math.min(total, prev + revealSpeed);
        if (next >= total) {
          window.clearInterval(timer);
        }
        return next;
      });
    }, 22);

    return () => window.clearInterval(timer);
  }, [inView, instant, prefersReducedMotion, frames, revealSpeed]);

  // Ambient multi-frame animation once revealed — paused when offscreen or tab is hidden
  useEffect(() => {
    if (prefersReducedMotion || frames.length <= 1) return;
    if (revealedCount < frames[0].length) return;
    if (!isCurrentlyVisible || !pageVisible) return;

    const timer = window.setInterval(() => {
      setFrameIdx((prev) => (prev + 1) % frames.length);
    }, frameIntervalMs);

    return () => window.clearInterval(timer);
  }, [
    prefersReducedMotion,
    frames.length,
    frameIntervalMs,
    revealedCount,
    frames,
    isCurrentlyVisible,
    pageVisible,
  ]);

  const activeText = frames[frameIdx] ?? frames[0];
  const isRevealing = revealedCount < activeText.length;
  const visibleText = isRevealing ? activeText.slice(0, revealedCount) : activeText;

  return (
    <div ref={containerRef} className={`max-w-full select-none ${className}`}>
      <div className="relative max-w-full">
        <pre
          aria-hidden="true"
          className="invisible overflow-x-auto no-scrollbar font-mono leading-[1.25] tracking-[0.02em] text-ink/80"
        >
          {frames[0]}
        </pre>
        <pre
          aria-hidden="true"
          className="absolute inset-0 overflow-x-auto no-scrollbar font-mono leading-[1.25] tracking-[0.02em] text-ink/80"
        >
          {visibleText}
          {isRevealing && (
            <span className="inline-block h-[1em] w-[0.55ch] align-middle bg-accent" />
          )}
        </pre>
      </div>
      {caption && (
        <div className="mt-2 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-muted">
          {caption}
        </div>
      )}
    </div>
  );
}
