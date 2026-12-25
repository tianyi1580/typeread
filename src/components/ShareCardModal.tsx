import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/tauri";
import { cn } from "../lib/utils";
import {
  defaultShareOptions,
  isThemeUnlocked,
  shareFileName,
  shareText,
  type ShareCardPayload,
  type ShareOptions,
} from "../lib/share/payloads";
import {
  SHARE_CARD_SIZES,
  canvasToPng,
  ensureShareFontsLoaded,
  loadImage,
  renderShareCard,
} from "../lib/share/render";
import { useAppStore } from "../store/app-store";
import { DEFAULT_THEME_NAME, resolveMonoFontStack, themeMap } from "../theme";
import { THEME_NAMES, type ThemeName } from "../types";
import { Button } from "./ui/button";
import { Modal } from "./ui/modal";
import { CheckIcon, CloseIcon, CopyIcon, DownloadIcon } from "./ui/icons";

interface ShareCardModalProps {
  payload: ShareCardPayload | null;
  onClose: () => void;
}

const KIND_TITLES: Record<ShareCardPayload["kind"], string> = {
  session: "Share Session",
  book: "Share Book Milestone",
  achievement: "Share Achievement",
  passport: "Share Typing Passport",
};

type BusyAction = "image" | "save" | "text" | null;

/**
 * Previews a share card and lets the user copy or save it as a PNG, or copy a text summary.
 */
export function ShareCardModal({ payload, onClose }: ShareCardModalProps) {
  const settings = useAppStore((s) => s.settings);
  const unlocks = useAppStore((s) => s.analytics?.profile.unlocks ?? null);
  const pushToast = useAppStore((s) => s.pushToast);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [options, setOptions] = useState<ShareOptions>(defaultShareOptions);
  const [themeName, setThemeName] = useState<ThemeName>(settings.theme ?? DEFAULT_THEME_NAME);
  const [coverImage, setCoverImage] = useState<HTMLImageElement | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [done, setDone] = useState<BusyAction>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  const monoFont = useMemo(() => resolveMonoFontStack(settings.font), [settings.font]);
  const availableThemes = useMemo(
    () => THEME_NAMES.filter((name) => name === settings.theme || isThemeUnlocked(name, unlocks)),
    [settings.theme, unlocks],
  );

  // Reset per-open state.
  useEffect(() => {
    if (!payload) return;
    setOptions(defaultShareOptions);
    setThemeName(settings.theme ?? DEFAULT_THEME_NAME);
    setDone(null);
    setRenderError(null);
  }, [payload, settings.theme]);

  useEffect(() => {
    if (!payload) return;
    let cancelled = false;
    void ensureShareFontsLoaded(monoFont).then(() => {
      if (!cancelled) setFontsReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [payload, monoFont]);

  const coverUrl = payload?.kind === "book" ? payload.coverUrl : null;
  useEffect(() => {
    let cancelled = false;
    setCoverImage(null);
    void loadImage(coverUrl).then((img) => {
      if (!cancelled) setCoverImage(img);
    });
    return () => {
      cancelled = true;
    };
  }, [coverUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!payload || !canvas) return;
    try {
      renderShareCard(canvas, payload, {
        theme: themeMap[themeName] ?? themeMap[DEFAULT_THEME_NAME],
        options,
        monoFont,
        coverImage,
      });
      setRenderError(null);
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : "Could not render the share card.");
    }
  }, [payload, options, themeName, monoFont, coverImage, fontsReady]);

  if (!payload) return null;

  const size = SHARE_CARD_SIZES[options.ratio];
  const toggle = (key: keyof ShareOptions) => setOptions((prev) => ({ ...prev, [key]: !prev[key] }));

  const run = async (action: Exclude<BusyAction, null>, fn: () => Promise<boolean | void>, successTitle: string) => {
    setBusy(action);
    try {
      const result = await fn();
      if (result === false) return; // cancelled save dialog
      setDone(action);
      window.setTimeout(() => setDone((cur) => (cur === action ? null : cur)), 1800);
      pushToast({ variant: "success", title: successTitle, durationMs: 2200 });
    } catch (error) {
      pushToast({
        variant: "error",
        title: "Sharing failed",
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(null);
    }
  };

  const getPng = async () => {
    const canvas = canvasRef.current;
    if (!canvas) throw new Error("Preview is not ready yet.");
    return canvasToPng(canvas);
  };

  const handleCopyImage = () =>
    run("image", async () => api.copyImage(await getPng()), "Image copied. Paste it anywhere!");
  const handleSave = () =>
    run("save", async () => api.saveShareImage(await getPng(), shareFileName(payload)), "Share card saved");
  const handleCopyText = () =>
    run("text", () => api.copyText(shareText(payload, options)), "Summary copied to clipboard");

  const showsTitleToggle = payload.kind === "session" ? payload.source === "book" && !payload.versus : payload.kind === "book";

  return (
    <Modal
      isOpen
      onClose={onClose}
      ariaLabelledBy="share-card-title"
      zIndexClassName="z-[110]"
      panelClassName="w-full max-w-4xl max-h-[92vh] overflow-y-auto p-6 md:p-8 no-scrollbar"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close share dialog"
        className="absolute right-5 top-5 rounded-full p-2 text-[var(--text-muted)] transition hover:bg-[var(--panel-soft)] hover:text-[var(--text)]"
      >
        <CloseIcon size={18} />
      </button>

      <div className="mb-5">
        <p className="text-xs font-bold uppercase tracking-[0.24em] text-[var(--accent)]">Share</p>
        <h2 id="share-card-title" className="mt-1.5 text-2xl font-bold tracking-tight text-[var(--text)]">
          {KIND_TITLES[payload.kind]}
        </h2>
      </div>

      <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--panel)] shadow-2xl">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={shareText(payload, options)}
          className="block h-auto w-full"
          style={{ aspectRatio: `${size.width} / ${size.height}`, maxHeight: "56vh", objectFit: "contain" }}
        />
      </div>
      {renderError && <p className="mt-3 text-xs font-medium text-[var(--danger)]">{renderError}</p>}

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-full bg-[var(--panel-soft)] p-1" role="group" aria-label="Aspect ratio">
          {(
            [
              ["landscape", "16:9"],
              ["square", "1:1"],
            ] as const
          ).map(([ratio, label]) => (
            <button
              key={ratio}
              type="button"
              aria-pressed={options.ratio === ratio}
              onClick={() => setOptions((prev) => ({ ...prev, ratio }))}
              className={cn(
                "rounded-full px-3.5 py-1 text-xs font-semibold transition",
                options.ratio === ratio
                  ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {showsTitleToggle && (
          <OptionChip active={options.hideTitle} onClick={() => toggle("hideTitle")}>
            Hide book title
          </OptionChip>
        )}
        {payload.kind === "session" && payload.curve.length >= 2 && (
          <OptionChip active={options.showChart} onClick={() => toggle("showChart")}>
            Speed curve
          </OptionChip>
        )}
        {payload.kind === "passport" && payload.bio && (
          <OptionChip active={options.showBio} onClick={() => toggle("showBio")}>
            Show bio
          </OptionChip>
        )}
        {payload.kind === "passport" && payload.heatmap.length > 0 && (
          <OptionChip active={options.showHeatmap} onClick={() => toggle("showHeatmap")}>
            Key heatmap
          </OptionChip>
        )}

        <label className="ml-auto flex items-center gap-2 text-xs font-semibold text-[var(--text-muted)]">
          Theme
          <select
            value={themeName}
            onChange={(e) => setThemeName(e.target.value as ThemeName)}
            className="rounded-full border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--text)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            {availableThemes.map((name) => (
              <option key={name} value={name} className="bg-[var(--bg)] text-[var(--text)]">
                {themeMap[name]?.name ?? name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-6 flex flex-col-reverse items-stretch justify-end gap-3 border-t border-[var(--border)] pt-5 sm:flex-row sm:items-center">
        <Button variant="ghost" onClick={handleCopyText} disabled={busy !== null} className="h-11 gap-2 px-4 font-semibold">
          {done === "text" ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
          Copy Text
        </Button>
        <Button variant="secondary" onClick={handleSave} disabled={busy !== null} className="h-11 gap-2 px-5 font-semibold">
          {done === "save" ? <CheckIcon size={15} /> : <DownloadIcon size={15} />}
          Save PNG
        </Button>
        <Button data-autofocus onClick={handleCopyImage} disabled={busy !== null} className="h-11 min-w-[160px] gap-2 px-6 font-semibold">
          {done === "image" ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
          {busy === "image" ? "Copying…" : done === "image" ? "Copied!" : "Copy Image"}
        </Button>
      </div>
    </Modal>
  );
}

function OptionChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition",
        active
          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]"
          : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]",
      )}
    >
      {active && <CheckIcon size={12} />}
      {children}
    </button>
  );
}
