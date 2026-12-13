import { motion, useReducedMotion, useScroll, useSpring } from "framer-motion";
import { Github } from "lucide-react";
import { RELEASE_CONFIG, type ReleaseAssetInfo } from "../config/releases";

interface NavbarProps {
  release: ReleaseAssetInfo;
  onOpenInstall: () => void;
}

const NAV_LINKS = [
  { href: "#engine", label: "Engine" },
  { href: "#shelf", label: "Library" },
  { href: "#themes", label: "Themes" },
  { href: "#craft", label: "Analytics" },
  { href: "#download", label: "Download" },
];

export function Navbar({ release, onOpenInstall }: NavbarProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const { scrollYProgress } = useScroll();
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 30,
    restDelta: 0.001,
  });

  return (
    <header className="sticky top-0 z-40 border-b border-rule bg-desk/85 backdrop-blur-xl transition-colors duration-500">
      {/* Top Silk Bookmark Scroll Progress Line */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none fixed left-0 right-0 top-0 z-50 h-[2.5px] origin-left bg-accent"
        style={{ scaleX: prefersReducedMotion ? scrollYProgress : smoothProgress }}
      />

      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
        <a href="#" className="group flex items-center gap-3 focus:outline-none">
          <img
            src="./app-icon.svg"
            alt=""
            className="h-7 w-7 rounded-lg border border-rule shadow-sm transition-transform duration-300 group-hover:scale-105"
          />
          <div className="flex items-baseline gap-2.5">
            <span className="font-serif text-xl font-medium tracking-[-0.02em] text-ink">
              TypeRead
            </span>
            <span className="hidden font-mono text-xs text-ink-muted sm:inline">
              v{release.version}
            </span>
          </div>
        </a>

        <nav className="hidden items-center gap-7 md:flex" aria-label="Primary">
          {NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="text-[13px] font-medium text-ink-muted transition-colors hover:text-ink"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2.5">
          <a
            href={RELEASE_CONFIG.repoUrl}
            target="_blank"
            rel="noreferrer"
            aria-label="TypeRead on GitHub"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-rule text-ink-muted transition-colors hover:border-accent hover:text-ink"
          >
            <Github className="h-3.5 w-3.5" />
          </a>

          <button
            type="button"
            onClick={onOpenInstall}
            className="inline-flex items-center rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-accent-fg transition-transform hover:opacity-90 active:scale-[0.98]"
          >
            Download
          </button>
        </div>
      </div>
    </header>
  );
}
