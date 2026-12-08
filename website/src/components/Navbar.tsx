import { RELEASE_CONFIG } from "../config/releases";
import { GitHubIcon, TypeReadMark } from "./Icons";

export function Navbar() {
  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#09090b]/80 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-5 sm:px-8">
        <a
          href="#"
          className="group flex items-center gap-2.5 text-sm font-semibold tracking-tight text-white"
        >
          <TypeReadMark className="h-7 w-7 transition-transform duration-300 group-hover:scale-105" />
          <span>TypeRead</span>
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
        </nav>

        <a
          href={RELEASE_CONFIG.repoUrl}
          target="_blank"
          rel="noreferrer"
          aria-label="GitHub"
          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.03] text-zinc-400 transition-colors hover:border-white/20 hover:text-white"
        >
          <GitHubIcon className="h-4 w-4" />
        </a>
      </div>
    </header>
  );
}
