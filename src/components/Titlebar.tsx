import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "../lib/tauri";
import { cn } from "../lib/utils";
import { useAppStore } from "../store/app-store";

const isMac = typeof navigator !== "undefined" && navigator.userAgent.toLowerCase().includes("mac");

function getDesktopWindow() {
  return api.isDesktop() ? getCurrentWindow() : null;
}

export function Titlebar() {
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

  const handleDoubleClick = (e: React.MouseEvent) => {
    // Only toggle maximize if clicking the drag region, not buttons
    const target = e.target as HTMLElement;
    if (target.hasAttribute("data-tauri-drag-region") || target.tagName === "HEADER") {
      void getDesktopWindow()?.toggleMaximize();
    }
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
        onDoubleClick={handleDoubleClick}
        onWheel={(e) => e.preventDefault()}
        className={cn(
          "relative z-40 flex h-10 w-full shrink-0 select-none items-center justify-between px-4 tauri-drag",
          isFrostedGlass
            ? "bg-white/[0.02] backdrop-blur-xl backdrop-saturate-150 border-b border-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
            : "bg-[color-mix(in_srgb,var(--bg)_60%,transparent)] backdrop-blur-sm border-b border-white/[0.03]",
          "cursor-default group"
        )}
      >
        {/* Left side: Controls Area */}
        <div className="relative z-10 flex h-full items-center no-drag">
          {!isMac ? (
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label="Close window"
                onClick={handleClose}
                className="group/btn inline-flex items-center justify-center rounded-full p-1.5 transition-transform active:scale-90"
                title="Close"
              >
                <span className="h-3 w-3 rounded-full bg-[#ed8796] transition group-hover/btn:brightness-110" />
              </button>
              <button
                type="button"
                aria-label="Minimize window"
                onClick={handleMinimize}
                className="group/btn inline-flex items-center justify-center rounded-full p-1.5 transition-transform active:scale-90"
                title="Minimize"
              >
                <span className="h-3 w-3 rounded-full bg-[#eed49f] transition group-hover/btn:brightness-110" />
              </button>
              <button
                type="button"
                aria-label="Maximize window"
                onClick={handleMaximize}
                className="group/btn inline-flex items-center justify-center rounded-full p-1.5 transition-transform active:scale-90"
                title="Maximize"
              >
                <span className="h-3 w-3 rounded-full bg-[#a6da95] transition group-hover/btn:brightness-110" />
              </button>
            </div>
          ) : (
            /* Spacer for macOS traffic lights */
            <div className="w-[88px]" />
          )}
        </div>

        {/* App Title - Now also a drag target */}
        <div data-tauri-drag-region className="flex-1 flex h-full items-center justify-center">
          <span data-tauri-drag-region className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--text-muted)] opacity-70 group-hover:opacity-95 transition-opacity">
            TypeRead
          </span>
        </div>

        {/* Right side spacer to balance layout */}
        <div data-tauri-drag-region className="w-[88px] h-full flex items-center justify-end" />
      </header>
    </>
  );
}
