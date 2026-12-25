import { memo } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "../lib/tauri";
import { cn } from "../lib/utils";
import { useAppStore } from "../store/app-store";

const isMac = typeof navigator !== "undefined" && navigator.userAgent.toLowerCase().includes("mac");

function getDesktopWindow() {
  return api.isDesktop() ? getCurrentWindow() : null;
}

export const Titlebar = memo(function Titlebar() {
  const theme = useAppStore((state) => state.settings.theme);
  const isFrostedGlass = theme === "frosted-glass";

  if (!api.isDesktop()) {
    return null;
  }

  const handleMinimize = (e: React.MouseEvent) => {
    e.stopPropagation();
    void getDesktopWindow()?.minimize();
  };

  const handleMaximize = (e: React.MouseEvent) => {
    e.stopPropagation();
    void getDesktopWindow()?.toggleMaximize();
  };

  const handleClose = (e: React.MouseEvent) => {
    e.stopPropagation();
    void getDesktopWindow()?.close();
  };

  return (
    <>
      {/* 
        The Visual Titlebar
        Using data-tauri-drag-region + -webkit-app-region: drag for zero-overhead native dragging.
        JS handleMouseDown fallback removed to ensure absolutely zero computational usage during idle/drag.
      */}
      <header
        data-tauri-drag-region
        onWheel={(e) => e.preventDefault()}
        className={cn(
          "relative z-40 flex h-10 w-full shrink-0 select-none items-center justify-between px-4 tauri-drag",
          isFrostedGlass
            ? "bg-white/[0.02] backdrop-blur-xl backdrop-saturate-150 border-b border-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
            : theme === "e-paper"
              ? "border-b border-[var(--border)] bg-[var(--bg)]"
              : "bg-[color-mix(in_srgb,var(--bg)_60%,transparent)] backdrop-blur-sm border-b border-white/[0.03]",
          "cursor-default group"
        )}
      >
        {/* Left side: macOS traffic lights spacer */}
        <div className="relative z-10 flex h-full w-[120px] items-center no-drag">
          {isMac && <div className="w-[88px]" />}
        </div>

        {/* App Title - Now also a drag target */}
        <div data-tauri-drag-region className="flex-1 flex h-full items-center justify-center">
          <span data-tauri-drag-region className={cn(
            "text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--text-muted)] transition-opacity",
            theme !== "e-paper" && "opacity-70 group-hover:opacity-95",
          )}>
            TypeRead
          </span>
        </div>

        {/* Right side: Windows/Linux caption controls */}
        <div data-tauri-drag-region className="w-[120px] h-full flex items-center justify-end">
          {!isMac && (
            <div className="flex h-full items-center -mr-4 no-drag">
              <button
                type="button"
                aria-label="Minimize window"
                onClick={handleMinimize}
                className="keep-round inline-flex h-full w-10 items-center justify-center text-[var(--text-muted)] transition hover:bg-[var(--panel-soft)] hover:text-[var(--text)]"
                title="Minimize"
              >
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <path d="M1 5H9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                </svg>
              </button>
              <button
                type="button"
                aria-label="Maximize window"
                onClick={handleMaximize}
                className="keep-round inline-flex h-full w-10 items-center justify-center text-[var(--text-muted)] transition hover:bg-[var(--panel-soft)] hover:text-[var(--text)]"
                title="Maximize"
              >
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <rect x="1.5" y="1.5" width="7" height="7" stroke="currentColor" strokeWidth="1.2" />
                </svg>
              </button>
              <button
                type="button"
                aria-label="Close window"
                onClick={handleClose}
                className="keep-round inline-flex h-full w-10 items-center justify-center text-[var(--text-muted)] transition hover:bg-[#e81123] hover:text-white"
                title="Close"
              >
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <path d="M1.5 1.5L8.5 8.5M8.5 1.5L1.5 8.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          )}
        </div>
      </header>
    </>
  );
});
