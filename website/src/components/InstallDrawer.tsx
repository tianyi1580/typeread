import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, Download, ExternalLink, Terminal, X } from "lucide-react";
import { RELEASE_CONFIG, type ReleaseAssetInfo } from "../config/releases";
import { AppleIcon, WindowsIcon } from "./Icons";

interface InstallDrawerProps {
  open: boolean;
  initialPlatform: "macos" | "windows";
  release: ReleaseAssetInfo;
  onClose: () => void;
}

export function InstallDrawer({
  open,
  initialPlatform,
  release,
  onClose,
}: InstallDrawerProps) {
  const [tab, setTab] = useState<"macos" | "windows">(initialPlatform);
  const [copiedBrew, setCopiedBrew] = useState(false);
  const [copiedXattr, setCopiedXattr] = useState(false);

  useEffect(() => {
    setTab(initialPlatform);
  }, [initialPlatform, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const copyText = (text: string, setter: (v: boolean) => void) => {
    void navigator.clipboard?.writeText(text);
    setter(true);
    window.setTimeout(() => setter(false), 1800);
  };

  const xattrCmd = "xattr -cr /Applications/TypeRead.app";

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Install TypeRead"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/75 backdrop-blur-md"
          />

          {/* Glass Modal Card */}
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="specular-edge relative z-10 w-full max-w-xl overflow-hidden rounded-[26px] border border-white/15 bg-[#121216]/95 p-6 shadow-2xl backdrop-blur-2xl sm:p-7"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#8aadf4]">
                  Install TypeRead · v{release.version}
                </p>
                <h3 className="mt-1 text-xl font-semibold tracking-tight text-white">
                  {tab === "macos" ? "Get TypeRead for macOS" : "Download TypeRead for Windows"}
                </h3>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close install drawer"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-zinc-400 transition-colors hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Platform Switcher */}
            <div className="mt-5 grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-black/40 p-1">
              <button
                type="button"
                onClick={() => setTab("macos")}
                className={`inline-flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition-all ${
                  tab === "macos"
                    ? "bg-white/[0.11] text-white shadow-sm"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <AppleIcon className="h-3.5 w-3.5" />
                <span>macOS (Universal)</span>
              </button>
              <button
                type="button"
                onClick={() => setTab("windows")}
                className={`inline-flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition-all ${
                  tab === "windows"
                    ? "bg-white/[0.11] text-white shadow-sm"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <WindowsIcon className="h-3 w-3" />
                <span>Windows (x64)</span>
              </button>
            </div>

            {tab === "macos" ? (
              <div className="mt-5 space-y-3.5">
                {/* Homebrew Free */}
                <div className="rounded-2xl border border-white/12 bg-white/[0.03] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold text-white">
                      <Terminal className="h-4 w-4 text-[#8aadf4]" />
                      <span>Homebrew (Free &amp; Instant)</span>
                    </div>
                    <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                      No Gatekeeper warning
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    Paste into Terminal. Automatically clears macOS quarantine and keeps updates a
                    single command away.
                  </p>
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/55 px-3 py-2 font-mono text-[11px] text-zinc-200 sm:text-xs">
                    <span className="no-scrollbar overflow-x-auto whitespace-nowrap">
                      <span className="mr-1.5 text-zinc-600">$</span>
                      {RELEASE_CONFIG.homebrewSingleCommand}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(RELEASE_CONFIG.homebrewSingleCommand, setCopiedBrew)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.07] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/[0.14]"
                    >
                      {copiedBrew ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          <span className="text-emerald-300">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Mac App Store ($5) */}
                <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold text-white">
                        <span>Mac App Store</span>
                        <span className="font-mono text-xs font-normal text-zinc-400">
                          {RELEASE_CONFIG.appStore.priceLabel} one-time
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-zinc-400">
                        Automatic updates &amp; supports indie development.
                      </p>
                    </div>
                    {RELEASE_CONFIG.appStore.enabled && RELEASE_CONFIG.appStore.url ? (
                      <a
                        href={RELEASE_CONFIG.appStore.url}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#09090b] hover:bg-zinc-200"
                      >
                        Open Store
                      </a>
                    ) : (
                      <span className="shrink-0 rounded-full border border-amber-400/25 bg-amber-400/10 px-2.5 py-1 font-mono text-[10px] text-amber-200">
                        Coming Soon
                      </span>
                    )}
                  </div>
                </div>

                {/* Direct DMG Fallback */}
                <div className="rounded-xl border border-white/[0.06] bg-black/30 p-3.5 text-xs text-zinc-400">
                  <div className="flex items-center justify-between gap-2">
                    <span>Direct Universal .dmg</span>
                    <a
                      href={release.macosDmgUrl || release.releaseUrl}
                      className="inline-flex items-center gap-1.5 font-medium text-zinc-200 hover:text-white"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download .dmg</span>
                    </a>
                  </div>
                  {!RELEASE_CONFIG.macosNotarized && (
                    <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2 text-[11px] text-zinc-500">
                      <span className="truncate font-mono">After install: {xattrCmd}</span>
                      <button
                        type="button"
                        onClick={() => copyText(xattrCmd, setCopiedXattr)}
                        className="shrink-0 text-[#8aadf4] hover:underline"
                      >
                        {copiedXattr ? "Copied" : "Copy fix"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                <div className="rounded-2xl border border-white/12 bg-white/[0.03] p-5">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span>Windows 10 / 11 (64-bit)</span>
                    <span className="font-mono text-emerald-300">Free · MIT</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                    Downloads the latest native installer directly from GitHub Releases.
                  </p>
                  <a
                    href={release.windowsInstallerUrl || release.releaseUrl}
                    className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-[#f4f4f5] px-5 py-3 text-sm font-semibold text-[#09090b] transition-colors hover:bg-white"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download {release.windowsInstallerName}</span>
                  </a>
                </div>

                {!RELEASE_CONFIG.windowsSigned && (
                  <p className="rounded-xl border border-white/[0.07] bg-black/30 p-3.5 text-xs leading-relaxed text-zinc-400">
                    <strong className="font-medium text-zinc-200">Windows SmartScreen tip:</strong>{" "}
                    If Windows displays “Windows protected your PC”, choose{" "}
                    <span className="text-zinc-200">More info</span> and then{" "}
                    <span className="text-zinc-200">Run anyway</span>.
                  </p>
                )}

                <div className="flex justify-end">
                  <a
                    href={release.releaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white"
                  >
                    <span>View all release assets on GitHub</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
