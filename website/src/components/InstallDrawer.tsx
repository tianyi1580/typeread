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
            className="absolute inset-0 bg-black/60 backdrop-blur-md"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-[22px] border border-rule bg-leaf p-6 shadow-2xl backdrop-blur-2xl sm:p-7"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-serif text-2xl font-normal tracking-tight text-ink">
                  {tab === "macos" ? "Download for macOS" : "Download for Windows"}
                </h3>
                <p className="mt-0.5 font-mono text-xs text-ink-muted">v{release.version}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-rule bg-desk/50 text-ink-muted transition-colors hover:border-accent hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-1.5 rounded-xl border border-rule bg-desk/60 p-1">
              <button
                type="button"
                onClick={() => setTab("macos")}
                className={`inline-flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition-all ${
                  tab === "macos"
                    ? "bg-accent text-accent-fg shadow-sm"
                    : "text-ink-muted hover:text-ink"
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
                    ? "bg-accent text-accent-fg shadow-sm"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                <WindowsIcon className="h-3 w-3" />
                <span>Windows</span>
              </button>
            </div>

            {tab === "macos" ? (
              <div className="mt-5 space-y-3.5">
                <div className="rounded-2xl border border-rule bg-desk/45 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                      <Terminal className="h-4 w-4 text-ink" />
                      <span>Homebrew</span>
                    </div>
                    <span
                      className="rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase"
                      style={{
                        backgroundColor: "color-mix(in srgb, var(--tr-success) 18%, transparent)",
                        color: "var(--tr-success)",
                      }}
                    >
                      Free
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-ink-muted">
                    Install or upgrade from Terminal.
                  </p>
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-rule bg-leaf px-3 py-2 font-mono text-[11px] text-ink sm:text-xs">
                    <span className="no-scrollbar overflow-x-auto whitespace-nowrap">
                      <span className="mr-1.5 text-ink-muted">$</span>
                      {RELEASE_CONFIG.homebrewSingleCommand}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(RELEASE_CONFIG.homebrewSingleCommand, setCopiedBrew)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rule bg-desk/60 px-2.5 py-1 text-[11px] font-medium text-ink hover:border-accent"
                    >
                      {copiedBrew ? (
                        <>
                          <Check className="h-3 w-3 text-success" />
                          <span className="text-success">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-rule/70 bg-leaf/60 px-3 py-1.5 font-mono text-[11px] text-ink-muted">
                    <span className="no-scrollbar overflow-x-auto whitespace-nowrap">
                      <span className="mr-1.5 select-none font-sans">Update:</span>
                      <span className="text-ink">{RELEASE_CONFIG.homebrewUpgradeCommand}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(RELEASE_CONFIG.homebrewUpgradeCommand, setCopiedUpgrade)
                      }
                      className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 font-sans text-[11px] font-medium text-ink hover:bg-desk/60"
                    >
                      {copiedUpgrade ? (
                        <>
                          <Check className="h-3 w-3 text-success" />
                          <span className="text-success">Copied</span>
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

                <div className="rounded-2xl border border-rule bg-desk/25 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                        <span>Mac App Store</span>
                        <span className="font-mono text-xs font-normal text-ink-muted">
                          {RELEASE_CONFIG.appStore.priceLabel}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-ink-muted">
                        One-time purchase with automatic updates.
                      </p>
                    </div>
                    {RELEASE_CONFIG.appStore.enabled && RELEASE_CONFIG.appStore.url ? (
                      <a
                        href={RELEASE_CONFIG.appStore.url}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 rounded-full bg-accent px-4 py-2 text-xs font-semibold text-accent-fg hover:opacity-90"
                      >
                        Open Store
                      </a>
                    ) : (
                      <span className="shrink-0 rounded-full border border-rule bg-leaf px-2.5 py-1 font-mono text-[10px] uppercase text-ink-muted">
                        Coming soon
                      </span>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-rule bg-desk/35 p-3.5 text-xs text-ink-muted">
                  <div className="flex items-center justify-between gap-2">
                    <span>Direct .dmg download</span>
                    <a
                      href={release.macosDmgUrl || release.releaseUrl}
                      className="inline-flex items-center gap-1.5 font-medium text-ink hover:opacity-75"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download .dmg</span>
                    </a>
                  </div>
                  {!RELEASE_CONFIG.macosNotarized && (
                    <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                      This release has not been notarized by Apple. If macOS blocks installation,
                      wait for a notarized release.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                <div className="rounded-2xl border border-rule bg-desk/45 p-5">
                  <div className="flex items-center justify-between text-xs text-ink-muted">
                    <span>Windows 10 &amp; 11</span>
                    <span className="font-mono text-success">Free</span>
                  </div>
                  <a
                    href={release.windowsInstallerUrl || release.releaseUrl}
                    className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-accent px-5 py-3 text-sm font-medium text-accent-fg transition-opacity hover:opacity-90"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download {release.windowsInstallerName}</span>
                  </a>
                </div>

                {!RELEASE_CONFIG.windowsSigned && (
                  <p className="rounded-xl border border-rule bg-desk/35 p-3.5 text-xs leading-relaxed text-ink-muted">
                    This installer is unsigned. If Windows blocks installation, wait for a signed
                    release.
                  </p>
                )}

                <div className="flex justify-end">
                  <a
                    href={release.releaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink"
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
