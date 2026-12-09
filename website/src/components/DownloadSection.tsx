import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Check, ChevronDown, Copy, Download, ExternalLink, Terminal } from "lucide-react";
import { RELEASE_CONFIG, type ReleaseAssetInfo } from "../config/releases";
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
  const [copiedXattr, setCopiedXattr] = useState(false);
  const prefersReducedMotion = useReducedMotion() ?? false;

  const copyCommand = (text: string, setter: (v: boolean) => void) => {
    void navigator.clipboard?.writeText(text);
    setter(true);
    window.setTimeout(() => setter(false), 1800);
  };

  const xattrCmd = "xattr -cr /Applications/TypeRead.app";

  return (
    <section id="download" className="relative border-t border-white/[0.06] py-20 sm:py-28">
      <div className="relative z-10 mx-auto max-w-5xl px-5 sm:px-8">
        <div className="mx-auto max-w-xl text-center">
          <h2 className="text-3xl font-semibold tracking-[-0.03em] text-white sm:text-4xl">
            Download TypeRead
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400 sm:text-base">
            Runs offline on Mac and Windows. No account required.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* macOS Card */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            className="glass-surface specular-edge flex flex-col justify-between rounded-[24px] p-6 sm:p-7 lg:col-span-7"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-white">
                    <AppleIcon className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-white">macOS</h3>
                    <p className="text-xs text-zinc-400">Apple Silicon &amp; Intel</p>
                  </div>
                </div>
                <span className="font-mono text-xs text-zinc-500">v{release.version}</span>
              </div>

              {/* Homebrew Free */}
              <div className="mt-5 rounded-2xl border border-white/[0.09] bg-[#0c0c10]/90 p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Terminal className="h-4 w-4 text-[#8aadf4]" />
                    <span className="text-sm font-semibold text-white">Homebrew</span>
                  </div>
                  <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                    Free
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  Paste this into Terminal to install cleanly and skip macOS security prompts.
                </p>

                <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/50 px-3.5 py-2.5 font-mono text-[11px] text-zinc-200 sm:text-xs">
                  <span className="no-scrollbar overflow-x-auto whitespace-nowrap">
                    <span className="mr-2 select-none text-zinc-600">$</span>
                    {RELEASE_CONFIG.homebrewSingleCommand}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyCommand(RELEASE_CONFIG.homebrewSingleCommand, setCopiedCmd)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-white/[0.12]"
                  >
                    {copiedCmd ? (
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

                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-black/35 px-3.5 py-2 font-mono text-[11px] text-zinc-400">
                  <span className="no-scrollbar overflow-x-auto whitespace-nowrap">
                    <span className="mr-2 select-none font-sans text-zinc-500">Update:</span>
                    <span className="text-zinc-300">{RELEASE_CONFIG.homebrewUpgradeCommand}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => copyCommand(RELEASE_CONFIG.homebrewUpgradeCommand, setCopiedUpgrade)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 font-sans text-[11px] font-medium text-[#8aadf4] transition-colors hover:bg-white/[0.06]"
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

              {/* Mac App Store ($5) */}
              <div className="mt-3 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white">Mac App Store</span>
                      <span className="text-xs text-zinc-400">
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
                      className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#09090b] transition-colors hover:bg-zinc-200"
                    >
                      <AppleIcon className="h-3.5 w-3.5" />
                      <span>Open App Store</span>
                    </a>
                  ) : (
                    <span className="rounded-full border border-white/12 bg-white/[0.05] px-3 py-1 text-[11px] text-zinc-300">
                      Coming soon
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Expandable Direct .dmg */}
            <div className="mt-4 border-t border-white/[0.07] pt-3.5">
              <button
                type="button"
                onClick={() => setShowMacDmg((prev) => !prev)}
                className="flex w-full items-center justify-between text-left text-xs text-zinc-400 transition-colors hover:text-zinc-200"
              >
                <span>Direct .dmg download</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${showMacDmg ? "rotate-180" : ""}`}
                />
              </button>

              {showMacDmg && (
                <div className="mt-3 space-y-2.5 rounded-xl border border-white/[0.07] bg-black/35 p-3.5 text-xs text-zinc-400">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-zinc-300">
                      {release.macosDmgName}
                      {release.macosDmgSizeMb ? ` (${release.macosDmgSizeMb})` : ""}
                    </span>
                    <a
                      href={release.macosDmgUrl || release.releaseUrl}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-3 py-1.5 font-medium text-white hover:bg-white/[0.12]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download .dmg</span>
                    </a>
                  </div>

                  {!RELEASE_CONFIG.macosNotarized && (
                    <div className="border-t border-white/[0.06] pt-2.5 text-[11px] leading-relaxed text-zinc-500">
                      If macOS blocks the direct download, move TypeRead to Applications and run
                      this once in Terminal:
                      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-black/50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-300">
                        <span>{xattrCmd}</span>
                        <button
                          type="button"
                          onClick={() => copyCommand(xattrCmd, setCopiedXattr)}
                          className="text-[10px] text-[#8aadf4] hover:underline"
                        >
                          {copiedXattr ? "Copied" : "Copy"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>

          {/* Windows Card */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.5, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className="glass-surface specular-edge flex flex-col justify-between rounded-[24px] p-6 sm:p-7 lg:col-span-5"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-white">
                    <WindowsIcon className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-white">Windows</h3>
                    <p className="text-xs text-zinc-400">Windows 10 &amp; 11</p>
                  </div>
                </div>
                <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                  Free
                </span>
              </div>

              <p className="mt-5 text-sm leading-relaxed text-zinc-400">
                Download the installer and open your books right away. Everything stays saved on
                your computer.
              </p>

              <div className="mt-6 space-y-2.5">
                <a
                  href={release.windowsInstallerUrl || release.releaseUrl}
                  onClick={onTriggerWindowsDownload}
                  className="flex w-full items-center justify-center gap-2.5 rounded-full bg-[#f4f4f5] px-6 py-3 text-sm font-semibold text-[#09090b] shadow-[0_0_26px_rgba(255,255,255,0.14)] transition-all hover:bg-white active:scale-[0.99]"
                >
                  <Download className="h-4 w-4" />
                  <span>Download for Windows</span>
                </a>

                <div className="flex items-center justify-between px-1 font-mono text-[11px] text-zinc-500">
                  <span className="truncate">{release.windowsInstallerName}</span>
                  {release.windowsInstallerSizeMb && (
                    <span className="shrink-0">{release.windowsInstallerSizeMb}</span>
                  )}
                </div>
              </div>

              {!RELEASE_CONFIG.windowsSigned && (
                <p className="mt-5 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5 text-xs leading-relaxed text-zinc-400">
                  If Windows asks to confirm the installer, click{" "}
                  <span className="text-zinc-200">More info</span>, then{" "}
                  <span className="text-zinc-200">Run anyway</span>.
                </p>
              )}
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-white/[0.07] pt-4 text-xs text-zinc-500">
              <span>All versions</span>
              <a
                href={release.releaseUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-zinc-300 transition-colors hover:text-white"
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
