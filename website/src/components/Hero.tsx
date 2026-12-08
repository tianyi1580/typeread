import { useCallback, useState } from "react";
import { motion } from "framer-motion";
import { Check, Copy, Sparkles } from "lucide-react";
import { RELEASE_CONFIG, type ReleaseAssetInfo } from "../config/releases";
import type { Platform } from "../hooks/usePlatform";
import { ChoreographedWindow } from "./ChoreographedWindow";
import { AppleIcon, WindowsIcon } from "./Icons";

interface HeroProps {
  platform: Platform;
  release: ReleaseAssetInfo;
  onOpenInstall: (target: "macos" | "windows") => void;
}

export function Hero({ platform, release, onOpenInstall }: HeroProps) {
  const [copiedBrew, setCopiedBrew] = useState(false);
  const [ambientAccent, setAmbientAccent] = useState("#8aadf4");

  const handleCopyBrew = useCallback(() => {
    void navigator.clipboard?.writeText(RELEASE_CONFIG.homebrewSingleCommand);
    setCopiedBrew(true);
    window.setTimeout(() => setCopiedBrew(false), 1800);
  }, []);

  const isWindows = platform === "windows";

  return (
    <section className="relative overflow-hidden pb-20 pt-14 sm:pb-28 sm:pt-20">
      {/* Subtle overhead atmospheric glow synced to the active showcase theme */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-36 left-1/2 h-[480px] w-[860px] -translate-x-1/2 rounded-full opacity-35 blur-3xl transition-colors duration-1000"
        style={{
          background: `radial-gradient(circle, ${ambientAccent}44 0%, rgba(192,132,252,0.08) 46%, transparent 72%)`,
        }}
      />

      <div className="relative z-10 mx-auto max-w-6xl px-5 sm:px-8">
        <div className="mx-auto max-w-3xl text-center">
          {/* Eyebrow Pill */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="inline-flex items-center gap-2 rounded-full border border-white/[0.10] bg-white/[0.04] px-3.5 py-1.5 text-xs text-zinc-300 backdrop-blur-md"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
            <span>v{release.version}</span>
            <span className="text-zinc-600">·</span>
            <span>Local-first for macOS &amp; Windows</span>
          </motion.div>

          {/* Headline */}
          <motion.h1
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className="mt-7 bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-5xl font-semibold leading-[1.05] tracking-[-0.04em] text-transparent sm:text-6xl lg:text-[68px]"
          >
            Read deeply.
            <br />
            Type every word.
          </motion.h1>

          {/* Subheadline */}
          <motion.p
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-zinc-400 sm:text-lg"
          >
            Turn your own EPUBs, PDFs, and Markdown books into quiet, deliberate typing
            practice—with loose word anchors, 13 atmospheric themes, and honest keystroke
            analytics.
          </motion.p>

          {/* OS-Aware Primary CTA Row */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="mt-8 flex flex-wrap items-center justify-center gap-3"
          >
            {isWindows ? (
              <>
                <button
                  type="button"
                  onClick={() => onOpenInstall("windows")}
                  className="inline-flex items-center gap-2.5 rounded-full bg-[#f4f4f5] px-6 py-3 text-sm font-semibold text-[#09090b] shadow-[0_0_32px_rgba(255,255,255,0.18)] transition-all hover:scale-[1.015] hover:bg-white active:scale-[0.99]"
                >
                  <WindowsIcon className="h-4 w-4" />
                  <span>Download for Windows</span>
                  <span className="text-xs font-normal text-zinc-600">Free · x64</span>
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
                  className="inline-flex items-center gap-2.5 rounded-full bg-[#f4f4f5] px-6 py-3 text-sm font-semibold text-[#09090b] shadow-[0_0_32px_rgba(255,255,255,0.18)] transition-all hover:scale-[1.015] hover:bg-white active:scale-[0.99]"
                >
                  <AppleIcon className="h-4 w-4" />
                  <span>Get for macOS</span>
                  <span className="text-xs font-normal text-zinc-600">Free via Brew · $5 Store</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenInstall("windows")}
                  className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.05] px-5 py-3 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/[0.10]"
                >
                  <WindowsIcon className="h-3.5 w-3.5" />
                  <span>Windows (Free)</span>
                </button>
              </>
            )}
          </motion.div>

          {/* Copyable Homebrew Fast-Path Chip */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="mt-4 flex flex-wrap items-center justify-center gap-3"
          >
            <button
              type="button"
              onClick={handleCopyBrew}
              className="group inline-flex max-w-full items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 font-mono text-[11px] text-zinc-400 transition-all hover:border-white/20 hover:bg-white/[0.06] hover:text-zinc-100 sm:gap-2.5 sm:px-3.5 sm:text-xs"
            >
              <span className="shrink-0 text-zinc-600">$</span>
              <span className="no-scrollbar overflow-x-auto whitespace-nowrap">
                {RELEASE_CONFIG.homebrewSingleCommand}
              </span>
              {copiedBrew ? (
                <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-emerald-400">
                  <Check className="h-3.5 w-3.5" />
                  Copied
                </span>
              ) : (
                <Copy className="h-3.5 w-3.5 shrink-0 text-zinc-500 transition-colors group-hover:text-zinc-200" />
              )}
            </button>
          </motion.div>

          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.65, delay: 0.38 }}
            className="mt-3 flex items-center justify-center gap-1.5 text-xs text-zinc-500"
          >
            <Sparkles className="h-3 w-3 text-[#8aadf4]" />
            <span>Free &amp; open source via Homebrew and Windows · $5 one-time on Mac App Store</span>
          </motion.p>
        </div>

        {/* Choreographed Auto-Playing Showcase Window */}
        <ChoreographedWindow onBeatChange={setAmbientAccent} />
      </div>
    </section>
  );
}
