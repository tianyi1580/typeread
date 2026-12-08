import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useAppStore } from "../../store/app-store";
import type { ToastItem } from "../../types";
import { cn } from "../../lib/utils";
import { AlertCircleIcon, CheckIcon, CloseIcon, InfoCircleIcon } from "./icons";

export function ToastViewport() {
  const toasts = useAppStore((state) => state.toasts);

  if (toasts.length === 0) {
    return null;
  }

  return createPortal(
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed bottom-5 right-5 z-[140] flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0"
    >
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} />
      ))}
    </div>,
    document.body,
  );
}

function ToastCard({ toast }: { toast: ToastItem }) {
  useEffect(() => {
    if (toast.variant === "loading") {
      return;
    }
    const duration = toast.durationMs ?? (toast.variant === "error" ? 6500 : 4500);
    if (duration <= 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      useAppStore.getState().dismissToast(toast.id);
    }, duration);
    return () => window.clearTimeout(timer);
  }, [toast.durationMs, toast.id, toast.variant]);

  const handleDismiss = () => {
    useAppStore.getState().dismissToast(toast.id);
  };

  return (
    <div
      role={toast.variant === "error" ? "alert" : "status"}
      className={cn(
        "pointer-events-auto flex items-start gap-3 rounded-2xl border px-4 py-3.5 shadow-2xl backdrop-blur-2xl animate-in",
        toast.variant === "error"
          ? "border-[var(--danger)]/50 bg-[color-mix(in_srgb,var(--panel-popout)_92%,var(--danger)_8%)]"
          : "border-[var(--border)] bg-[var(--panel-popout)]",
      )}
    >
      <div className="mt-0.5 shrink-0">
        {toast.variant === "error" ? (
          <AlertCircleIcon size={18} className="text-[var(--danger)]" />
        ) : toast.variant === "success" ? (
          <CheckIcon size={18} className="text-[var(--success)]" />
        ) : toast.variant === "loading" ? (
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--accent-soft)] border-t-[var(--accent)]" />
        ) : (
          <InfoCircleIcon size={18} className="text-[var(--accent)]" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-snug text-[var(--text)]">{toast.title}</p>
        {toast.description && (
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">{toast.description}</p>
        )}
        {toast.actionLabel && toast.onAction && (
          <button
            type="button"
            onClick={() => {
              toast.onAction?.();
              handleDismiss();
            }}
            className="mt-2 inline-flex items-center rounded-full bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[var(--accent-fg)] transition hover:brightness-105"
          >
            {toast.actionLabel}
          </button>
        )}
      </div>

      {toast.variant !== "loading" && (
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss notification"
          className="shrink-0 rounded-full p-1 text-[var(--text-muted)] transition hover:bg-[var(--panel-soft)] hover:text-[var(--text)]"
        >
          <CloseIcon size={14} />
        </button>
      )}
    </div>
  );
}
