import { RELEASE_CONFIG } from "../config/releases";
import type { Platform } from "../hooks/usePlatform";
import { AppleIcon, GitHubIcon, TypeReadMark, WindowsIcon } from "./Icons";

interface NavbarProps {
  platform: Platform;
  version: string;
  onOpenInstall: (target: "macos" | "windows") => void;
}

export function Navbar({ platform, version, onOpenInstall }: NavbarProps) {
  const defaultTarget = platform === "windows" ? "windows" : "macos";

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#09090b]/75 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5 sm:px-8">
        <a
          href="#"
          className="group flex items-center gap-2.5 text-sm font-semibold tracking-tight text-white"
        >
          <TypeReadMark className="h-7 w-7 transition-transform duration-300 group-hover:scale-105" />
          <span>TypeRead</span>
          <span className="hidden rounded-full border border-white/[0.09] bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] font-medium text-zinc-400 sm:inline-block">
            v{version}
          </span>
        </a>

        <nav className="hidden items-center gap-7 text-xs font-medium text-zinc-400 md:flex">
          <a href="#features" className="transition-colors hover:text-white">
            Features
          </a>
          <a href="#themes" className="transition-colors hover:text-white">
            Themes
          </a>
          <a href="#download" className="transition-colors hover:text-white">
            Download
          </a>
          <a href="#faq" className="transition-colors hover:text-white">
            FAQ
          </a>
        </nav>

        <div className="flex items-center gap-2.5">
          <a
            href={RELEASE_CONFIG.repoUrl}
            target="_blank"
            rel="noreferrer"
            aria-label="TypeRead on GitHub"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.03] text-zinc-400 transition-colors hover:border-white/20 hover:text-white"
          >
            <GitHubIcon className="h-4 w-4" />
          </a>

          <button
            type="button"
            onClick={() => onOpenInstall(defaultTarget)}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-white transition-all hover:bg-white/[0.15]"
          >
            {defaultTarget === "windows" ? (
              <WindowsIcon className="h-3 w-3" />
            ) : (
              <AppleIcon className="h-3.5 w-3.5" />
            )}
            <span>Download</span>
          </button>
        </div>
      </div>
    </header>
  );
}
