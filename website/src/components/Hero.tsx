import { useState } from "react";
import { motion } from "framer-motion";
import type { Platform } from "../hooks/usePlatform";
import { ChoreographedWindow } from "./ChoreographedWindow";
import { AppleIcon, WindowsIcon } from "./Icons";

interface HeroProps {
  platform: Platform;
  onOpenInstall: (target: "macos" | "windows") => void;
}

export function Hero({ platform, onOpenInstall }: HeroProps) {
  const [ambientAccent, setAmbientAccent] = useState("#8aadf4");
  const isWindows = platform === "windows";

  return (
    <section className="relative overflow-hidden pb-16 pt-16 sm:pb-24 sm:pt-24">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-36 left-1/2 h-[440px] w-[800px] -translate-x-1/2 rounded-full opacity-30 blur-3xl transition-colors duration-1000"
        style={{
          background: `radial-gradient(circle, ${ambientAccent}44 0%, transparent 70%)`,
        }}
      />

      <div className="relative z-10 mx-auto max-w-5xl px-5 sm:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <motion.h1
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-5xl font-semibold leading-[1.05] tracking-[-0.04em] text-transparent sm:text-6xl"
          >
            TypeRead
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className="mx-auto mt-5 max-w-lg text-base leading-relaxed text-zinc-400 sm:text-lg"
          >
            Open your own books and type through them as you read, with live speed stats and
            calming themes for Mac and Windows.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="mt-8 flex flex-wrap items-center justify-center gap-3"
          >
            {isWindows ? (
              <>
                <button
                  type="button"
                  onClick={() => onOpenInstall("windows")}
                  className="inline-flex items-center gap-2.5 rounded-full bg-[#f4f4f5] px-6 py-3 text-sm font-semibold text-[#09090b] shadow-[0_0_28px_rgba(255,255,255,0.16)] transition-all hover:bg-white active:scale-[0.99]"
                >
                  <WindowsIcon className="h-4 w-4" />
                  <span>Download for Windows</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenInstall("macos")}
                  className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.05] px-5 py-3 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/[0.10]"
                >
                  <AppleIcon className="h-4 w-4" />
                  <span>macOS</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onOpenInstall("macos")}
                  className="inline-flex items-center gap-2.5 rounded-full bg-[#f4f4f5] px-6 py-3 text-sm font-semibold text-[#09090b] shadow-[0_0_28px_rgba(255,255,255,0.16)] transition-all hover:bg-white active:scale-[0.99]"
                >
                  <AppleIcon className="h-4 w-4" />
                  <span>Download for macOS</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenInstall("windows")}
                  className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.05] px-5 py-3 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/[0.10]"
                >
                  <WindowsIcon className="h-3.5 w-3.5" />
                  <span>Windows</span>
                </button>
              </>
            )}
          </motion.div>

          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.55, delay: 0.24 }}
            className="mt-4 text-xs text-zinc-500"
          >
            Free on Windows and Homebrew. $5 on the Mac App Store.
          </motion.p>
        </div>

        <ChoreographedWindow onBeatChange={setAmbientAccent} />
      </div>
    </section>
  );
}
