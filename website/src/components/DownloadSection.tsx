import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Check, ChevronDown, Copy, Download, ExternalLink, Terminal } from "lucide-react";
import { RELEASE_CONFIG, type ReleaseAssetInfo } from "../config/releases";
import { AsciiArtwork } from "./AsciiArtwork";
import { AppleIcon, WindowsIcon } from "./Icons";

interface DownloadSectionProps {
  release: ReleaseAssetInfo;
  onTriggerWindowsDownload: () => void;
}

export function DownloadSection({
  release,
  onTriggerWindowsDownload,
}: DownloadSectionProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedUpgrade, setCopiedUpgrade] = useState(false);
  const [showMacDmg, setShowMacDmg] = useState(false);
  const prefersReducedMotion = useReducedMotion() ?? false;

  const copyCommand = (text: string, setter: (v: boolean) => void) => {
    void navigator.clipboard?.writeText(text);
    setter(true);
    window.setTimeout(() => setter(false), 1800);
  };

  return (
    <section id="download" className="relative border-t border-rule py-20 sm:py-28">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        {/* Monumental ASCII Ex Libris Bookplate */}
        <div className="mx-auto max-w-2xl text-center">
          <div className="flex justify-center">
            <AsciiArtwork
              plate="ex-libris"
              revealSpeed={12}
              className="text-[7px] opacity-75 sm:text-[9.5px]"
            />
          </div>

          <h2 className="mt-6 font-serif text-3xl font-normal tracking-[-0.02em] text-ink sm:text-5xl">
            Download TypeRead
          </h2>
          <p className="mt-3 text-[15px] leading-[1.68] text-ink-muted sm:text-base">
            Latest release: v{release.version}
          </p>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* macOS Card */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="book-leaf-stack flex flex-col justify-between rounded-[22px] border border-rule bg-leaf p-6 backdrop-blur-xl transition-colors duration-500 sm:p-8 lg:col-span-7"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-rule bg-desk/60 text-ink">
                    <AppleIcon className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-serif text-xl font-medium text-ink">macOS</h3>
                    <p className="text-xs text-ink-muted">Apple Silicon &amp; Intel</p>
                  </div>
                </div>
                <span className="font-mono text-xs text-ink-muted">v{release.version}</span>
              </div>

              {/* Homebrew Free */}
              <div className="mt-6 rounded-2xl border border-rule bg-desk/50 p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Terminal className="h-4 w-4 text-ink" />
                    <span className="text-sm font-semibold text-ink">Homebrew</span>
                  </div>
                  <span
                    className="rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                    style={{
                      backgroundColor: "color-mix(in srgb, var(--tr-success) 18%, transparent)",
                      color: "var(--tr-success)",
                    }}
                  >
                    Free
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                  Install or upgrade from Terminal.
                </p>

                <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-rule bg-leaf px-3.5 py-2.5 font-mono text-xs text-ink">
                  <span className="no-scrollbar overflow-x-auto whitespace-nowrap">
                    <span className="mr-2 select-none text-ink-muted">$</span>
                    {RELEASE_CONFIG.homebrewSingleCommand}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyCommand(RELEASE_CONFIG.homebrewSingleCommand, setCopiedCmd)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rule bg-desk/60 px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-accent"
                  >
                    {copiedCmd ? (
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

                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-rule/70 bg-leaf/60 px-3.5 py-2 font-mono text-[11px] text-ink-muted">
                  <span className="no-scrollbar overflow-x-auto whitespace-nowrap">
                    <span className="mr-2 select-none font-sans">Update:</span>
                    <span className="text-ink">{RELEASE_CONFIG.homebrewUpgradeCommand}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      copyCommand(RELEASE_CONFIG.homebrewUpgradeCommand, setCopiedUpgrade)
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 font-sans text-[11px] font-medium text-ink transition-colors hover:bg-desk/60"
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

              {/* Mac App Store ($5) */}
              <div className="mt-3.5 rounded-2xl border border-rule bg-desk/30 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-ink">Mac App Store</span>
                      <span className="font-mono text-xs text-ink-muted">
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
                      className="inline-flex items-center gap-2 rounded-full bg-accent px-4 py-2 text-xs font-semibold text-accent-fg transition-opacity hover:opacity-90"
                    >
                      <AppleIcon className="h-3.5 w-3.5" />
                      <span>Open App Store</span>
                    </a>
                  ) : (
                    <span className="rounded-full border border-rule bg-leaf px-3 py-1 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-muted">
                      Coming soon
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Expandable Direct .dmg */}
            <div className="mt-5 border-t border-rule pt-4">
              <button
                type="button"
                onClick={() => setShowMacDmg((prev) => !prev)}
                className="flex w-full items-center justify-between text-left text-xs text-ink-muted transition-colors hover:text-ink"
              >
                <span>Direct .dmg download</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${showMacDmg ? "rotate-180" : ""}`}
                />
              </button>

              {showMacDmg && (
                <div className="mt-3 space-y-2.5 rounded-xl border border-rule bg-desk/50 p-3.5 text-xs text-ink-muted">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-ink">
                      {release.macosDmgName}
                      {release.macosDmgSizeMb ? ` (${release.macosDmgSizeMb})` : ""}
                    </span>
                    <a
                      href={release.macosDmgUrl || release.releaseUrl}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-leaf px-3 py-1.5 font-medium text-ink transition-colors hover:border-accent"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download .dmg</span>
                    </a>
                  </div>

                  {!RELEASE_CONFIG.macosNotarized && (
                    <p className="text-xs leading-relaxed text-ink-muted">
                      This release has not been notarized by Apple. If macOS blocks installation,
                      wait for a notarized release.
                    </p>
                  )}
                </div>
              )}
            </div>
          </motion.div>

          {/* Windows Card */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.55, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className="book-leaf-stack flex flex-col justify-between rounded-[22px] border border-rule bg-leaf p-6 backdrop-blur-xl transition-colors duration-500 sm:p-8 lg:col-span-5"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-rule bg-desk/60 text-ink">
                    <WindowsIcon className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-serif text-xl font-medium text-ink">Windows</h3>
                    <p className="text-xs text-ink-muted">Windows 10 &amp; 11 (x64)</p>
                  </div>
                </div>
                <span
                  className="rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                  style={{
                    backgroundColor: "color-mix(in srgb, var(--tr-success) 18%, transparent)",
                    color: "var(--tr-success)",
                  }}
                >
                  Free
                </span>
              </div>

              <div className="mt-6 space-y-2.5">
                <a
                  href={release.windowsInstallerUrl || release.releaseUrl}
                  target={
                    /\.(exe|msi)$/i.test(release.windowsInstallerUrl || "")
                      ? undefined
                      : "_blank"
                  }
                  rel={
                    /\.(exe|msi)$/i.test(release.windowsInstallerUrl || "")
                      ? undefined
                      : "noreferrer"
                  }
                  onClick={onTriggerWindowsDownload}
                  className="flex w-full items-center justify-center gap-2.5 rounded-full bg-accent px-6 py-3 text-sm font-medium text-accent-fg shadow-md transition-transform hover:opacity-90 active:scale-[0.99]"
                >
                  <Download className="h-4 w-4" />
                  <span>Download for Windows</span>
                </a>

                <div className="flex items-center justify-between px-1 font-mono text-xs text-ink-muted">
                  <span className="truncate">{release.windowsInstallerName}</span>
                  {release.windowsInstallerSizeMb && (
                    <span className="shrink-0">{release.windowsInstallerSizeMb}</span>
                  )}
                </div>
              </div>

              {!RELEASE_CONFIG.windowsSigned && (
                <p className="mt-5 rounded-xl border border-rule bg-desk/45 p-3.5 text-xs leading-relaxed text-ink-muted">
                  This installer is unsigned. If Windows blocks installation, wait for a signed
                  release.
                </p>
              )}
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-rule pt-4 text-xs text-ink-muted">
              <span>All versions</span>
              <a
                href={release.releaseUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-ink transition-opacity hover:opacity-75"
              >
                <span>GitHub Releases</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
