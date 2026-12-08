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
    <section id="download" className="relative border-t border-white/[0.06] py-24 sm:py-32">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-12 mx-auto h-[320px] max-w-3xl rounded-full opacity-25 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgba(138,173,244,0.3) 0%, rgba(134,239,172,0.08) 55%, transparent 75%)",
        }}
      />

      <div className="relative z-10 mx-auto max-w-6xl px-5 sm:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-[#8aadf4]">
            Download TypeRead v{release.version}
          </p>
          <h2 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-white sm:text-4xl">
            Start typing your next chapter.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400 sm:text-base">
            Free and open source via Homebrew and Windows. Or support indie development with a
            one-time {RELEASE_CONFIG.appStore.priceLabel} Mac App Store purchase.
          </p>
        </div>

        {/* Dual Platform Download Cards */}
        <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* macOS Card (7 cols — hosts both Homebrew Free + App Store $5 cleanly) */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="glass-surface specular-edge flex flex-col justify-between rounded-[26px] p-6 sm:p-8 lg:col-span-7"
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-white/15 bg-white/[0.06] text-white">
                    <AppleIcon className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-white">macOS</h3>
                    <p className="text-xs text-zinc-400">Universal · Apple Silicon &amp; Intel</p>
                  </div>
                </div>
                <span className="rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300">
                  v{release.version}
                </span>
              </div>

              {/* Option A: Homebrew (Free — Live Today) */}
              <div className="mt-6 rounded-2xl border border-white/[0.10] bg-[#0c0c10]/90 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Terminal className="h-4 w-4 text-[#8aadf4]" />
                    <span className="text-sm font-semibold text-white">Homebrew Cask</span>
                  </div>
                  <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-300">
                    Free · Recommended
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  Installs cleanly in one command and handles macOS quarantine automatically. Update
                  anytime with <code className="text-zinc-200">brew upgrade --cask typeread</code>.
                </p>

                <div className="mt-3.5 flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/50 px-3.5 py-2.5 font-mono text-[11px] text-zinc-200 sm:text-xs">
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
              </div>

              {/* Option B: Mac App Store ($5 one-time) */}
              <div className="mt-3.5 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white">Mac App Store</span>
                      <span className="rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-zinc-200">
                        {RELEASE_CONFIG.appStore.priceLabel} one-time
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">
                      Zero-setup notarized install, automatic updates, and directly supports indie
                      development.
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
                      <span>Buy on App Store</span>
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-400/10 px-3 py-1.5 font-mono text-[11px] text-amber-200">
                      Coming Soon
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Subtle expandable Direct .dmg fallback */}
            <div className="mt-4 border-t border-white/[0.07] pt-3.5">
              <button
                type="button"
                onClick={() => setShowMacDmg((prev) => !prev)}
                className="flex w-full items-center justify-between text-left text-xs text-zinc-400 transition-colors hover:text-zinc-200"
              >
                <span>
                  {RELEASE_CONFIG.macosNotarized
                    ? "Prefer a direct Universal .dmg download?"
                    : "Direct Universal .dmg (GitHub Releases)"}
                </span>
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
                      Until Apple Developer notarization is live, macOS Gatekeeper flags unsigned
                      direct <code className="text-zinc-300">.dmg</code> downloads. After dragging
                      to Applications, run once:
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

          {/* Windows Card (5 cols) */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.55, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
            className="glass-surface specular-edge flex flex-col justify-between rounded-[26px] p-6 sm:p-8 lg:col-span-5"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-white/15 bg-white/[0.06] text-white">
                    <WindowsIcon className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-white">Windows</h3>
                    <p className="text-xs text-zinc-400">Windows 10 &amp; 11 · 64-bit (x64)</p>
                  </div>
                </div>
                <span className="rounded-full bg-emerald-400/15 px-2.5 py-1 font-mono text-[11px] font-medium text-emerald-300">
                  Free
                </span>
              </div>

              <p className="mt-5 text-sm leading-relaxed text-zinc-400">
                Native Tauri v2 desktop installer with local SQLite storage, custom covers, all 13
                themes, and instant startup.
              </p>

              <div className="mt-6 space-y-3">
                <a
                  href={release.windowsInstallerUrl || release.releaseUrl}
                  onClick={onTriggerWindowsDownload}
                  className="flex w-full items-center justify-center gap-2.5 rounded-full bg-[#f4f4f5] px-6 py-3.5 text-sm font-semibold text-[#09090b] shadow-[0_0_30px_rgba(255,255,255,0.14)] transition-all hover:bg-white active:scale-[0.99]"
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
                <div className="mt-5 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5 text-xs leading-relaxed text-zinc-400">
                  <span className="font-medium text-zinc-200">First-run note:</span> Because the
                  indie Windows binary isn’t EV code-signed yet, Windows SmartScreen may ask for
                  confirmation — click{" "}
                  <span className="text-zinc-200">More info → Run anyway</span>.
                </div>
              )}
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-white/[0.07] pt-4 text-xs text-zinc-500">
              <span>All release checksums &amp; assets</span>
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
