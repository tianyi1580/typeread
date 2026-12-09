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
  const [copiedUpgrade, setCopiedUpgrade] = useState(false);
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
          aria-label="Download TypeRead"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/75 backdrop-blur-md"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="specular-edge relative z-10 w-full max-w-xl overflow-hidden rounded-[24px] border border-white/15 bg-[#121216]/95 p-6 shadow-2xl backdrop-blur-2xl sm:p-7"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold tracking-tight text-white">
                  {tab === "macos" ? "Download for macOS" : "Download for Windows"}
                </h3>
                <p className="mt-0.5 font-mono text-xs text-zinc-500">v{release.version}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-zinc-400 transition-colors hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-black/40 p-1">
              <button
                type="button"
                onClick={() => setTab("macos")}
                className={`inline-flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition-all ${
                  tab === "macos"
                    ? "bg-white/[0.11] text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <AppleIcon className="h-3.5 w-3.5" />
                <span>macOS</span>
              </button>
              <button
                type="button"
                onClick={() => setTab("windows")}
                className={`inline-flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition-all ${
                  tab === "windows"
                    ? "bg-white/[0.11] text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <WindowsIcon className="h-3 w-3" />
                <span>Windows</span>
              </button>
            </div>

            {tab === "macos" ? (
              <div className="mt-5 space-y-3.5">
                {/* Homebrew Free */}
                <div className="rounded-2xl border border-white/12 bg-white/[0.03] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold text-white">
                      <Terminal className="h-4 w-4 text-[#8aadf4]" />
                      <span>Homebrew</span>
                    </div>
                    <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                      Free
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-zinc-400">
                    Paste into Terminal to install without macOS security warnings.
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
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-black/35 px-3 py-1.5 font-mono text-[11px] text-zinc-400">
                    <span className="no-scrollbar overflow-x-auto whitespace-nowrap">
                      <span className="mr-1.5 select-none font-sans text-zinc-500">Update:</span>
                      <span className="text-zinc-300">{RELEASE_CONFIG.homebrewUpgradeCommand}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(RELEASE_CONFIG.homebrewUpgradeCommand, setCopiedUpgrade)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 font-sans text-[11px] font-medium text-[#8aadf4] hover:bg-white/[0.06]"
                    >
                      {copiedUpgrade ? (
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

                {/* Mac App Store */}
                <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold text-white">
                        <span>Mac App Store</span>
                        <span className="text-xs font-normal text-zinc-400">
                          {RELEASE_CONFIG.appStore.priceLabel}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-zinc-400">
                        One-time purchase with automatic updates.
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
                      <span className="shrink-0 rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[11px] text-zinc-300">
                        Coming soon
                      </span>
                    )}
                  </div>
                </div>

                {/* Direct .dmg */}
                <div className="rounded-xl border border-white/[0.06] bg-black/30 p-3.5 text-xs text-zinc-400">
                  <div className="flex items-center justify-between gap-2">
                    <span>Direct .dmg download</span>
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
                        {copiedXattr ? "Copied" : "Copy"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                <div className="rounded-2xl border border-white/12 bg-white/[0.03] p-5">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span>Windows 10 &amp; 11</span>
                    <span className="text-emerald-300">Free</span>
                  </div>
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
                    If Windows asks to confirm the installer, click{" "}
                    <span className="text-zinc-200">More info</span>, then{" "}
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
                    <span>All releases on GitHub</span>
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
