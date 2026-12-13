import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/utils";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  role?: "dialog" | "alertdialog";
  overlayClassName?: string;
  panelClassName?: string;
  zIndexClassName?: string;
  closeOnBackdrop?: boolean;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ModalStackEntry {
  id: symbol;
  panel: HTMLElement | null;
  zIndex: number;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  previouslyFocused: HTMLElement | null;
}

const openModalStack: ModalStackEntry[] = [];
const orphanedRestoreTargets: HTMLElement[] = [];

function parseZIndex(zIndexClassName?: string): number {
  if (!zIndexClassName) {
    return 80;
  }
  const arbitraryMatch = zIndexClassName.match(/z-\[(\d+)\]/);
  if (arbitraryMatch) {
    return Number(arbitraryMatch[1]);
  }
  const utilityMatch = zIndexClassName.match(/\bz-(\d+)\b/);
  if (utilityMatch) {
    return Number(utilityMatch[1]);
  }
  return 80;
}

export function hasOpenModal(): boolean {
  return openModalStack.length > 0;
}

export function isTopModal(query: { ariaLabel?: string; ariaLabelledBy?: string }): boolean {
  const top = openModalStack[openModalStack.length - 1];
  if (!top) {
    return false;
  }
  if (query.ariaLabel !== undefined && top.ariaLabel === query.ariaLabel) {
    return true;
  }
  if (query.ariaLabelledBy !== undefined && top.ariaLabelledBy === query.ariaLabelledBy) {
    return true;
  }
  return false;
}

function resolvePopoverZIndex(el: Element): number {
  const attr = el.getAttribute("data-popover-z");
  if (attr !== null && attr.trim() !== "") {
    const parsed = Number(attr);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  if (el instanceof HTMLElement && el.className) {
    const arbitraryMatch = el.className.match(/z-\[(\d+)\]/);
    if (arbitraryMatch) {
      return Number(arbitraryMatch[1]);
    }
    const utilityMatch = el.className.match(/\bz-(\d+)\b/);
    if (utilityMatch) {
      return Number(utilityMatch[1]);
    }
  }
  return 100;
}

function hasHigherDismissiblePopover(panel: HTMLElement | null, modalZIndex: number): boolean {
  const dismissibles = document.querySelectorAll('[data-dismiss-on-escape="true"]');
  for (const el of dismissibles) {
    if (panel?.contains(el)) {
      return true;
    }
    if (!el.closest('[aria-modal="true"]') && resolvePopoverZIndex(el) >= modalZIndex) {
      return true;
    }
  }
  return false;
}

export function isElementInTopModal(el: Element | null): boolean {
  if (openModalStack.length === 0) {
    return true;
  }
  const top = openModalStack[openModalStack.length - 1];
  if (!top?.panel || !el) {
    return false;
  }
  return top.panel === el || top.panel.contains(el);
}

export function isTopModalElement(el: HTMLElement | null): boolean {
  const top = openModalStack[openModalStack.length - 1];
  if (!top?.panel || !el) {
    return false;
  }
  return top.panel === el || top.panel.contains(el);
}

/**
 * Accessible modal primitive with automatic keyboard focus trapping,
 * Escape dismissal (with propagation stopped so background typing listeners do not fire),
 * and focus restoration upon closing.
 */
export function Modal({
  isOpen,
  onClose,
  children,
  ariaLabel,
  ariaLabelledBy,
  role = "dialog",
  overlayClassName,
  panelClassName,
  zIndexClassName = "z-[80]",
  closeOnBackdrop = true,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const zIndex = parseZIndex(zIndexClassName);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const modalId = Symbol("modal");
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const stackEntry: ModalStackEntry = {
      id: modalId,
      panel: panelRef.current,
      zIndex,
      ariaLabel,
      ariaLabelledBy,
      previouslyFocused,
    };
    const insertIndex = openModalStack.findIndex((entry) => entry.zIndex > zIndex);
    if (insertIndex === -1) {
      openModalStack.push(stackEntry);
    } else {
      openModalStack.splice(insertIndex, 0, stackEntry);
    }

    // Move initial focus inside panel if focus is not already inside it
    const focusTimer = window.setTimeout(() => {
      stackEntry.panel = panelRef.current;
      if (openModalStack[openModalStack.length - 1]?.id !== modalId) return;
      const panel = panelRef.current;
      if (!panel) return;
      const activePopover = document.activeElement?.closest('[data-modal-popover="true"]');
      if (
        panel.contains(document.activeElement) ||
        (activePopover && resolvePopoverZIndex(activePopover) >= zIndex)
      ) {
        return;
      }
      const autoFocusEl = panel.querySelector<HTMLElement>("[autofocus], [data-autofocus]");
      const firstFocusable = autoFocusEl ?? panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      if (firstFocusable) {
        firstFocusable.focus();
      } else {
        panel.focus();
      }
    }, 10);

    const handleKeyDown = (event: KeyboardEvent) => {
      stackEntry.panel = panelRef.current;
      if (openModalStack[openModalStack.length - 1]?.id !== modalId) {
        return;
      }

      if (event.key === "Escape") {
        // Yield Escape to any open portaled popover/tooltip at or above this modal's z-index,
        // or a dismissible control inside this modal's own panel.
        if (hasHigherDismissiblePopover(panelRef.current, zIndex)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }

      if (event.key === "Tab") {
        const active = document.activeElement as HTMLElement | null;
        const activePopover = active?.closest('[data-modal-popover="true"]');
        if (activePopover && resolvePopoverZIndex(activePopover) >= zIndex) {
          return;
        }
        event.stopPropagation();
        event.stopImmediatePropagation();
        const panel = panelRef.current;
        if (!panel) return;
        const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
          (el) => el.offsetParent !== null || el === document.activeElement,
        );
        if (focusable.length === 0) {
          event.preventDefault();
          panel.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (event.shiftKey) {
          if (active === first || !panel.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !panel.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      const idx = openModalStack.findIndex((entry) => entry.id === modalId);
      if (idx !== -1) {
        openModalStack.splice(idx, 1);
      }
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown, true);
      const top = openModalStack[openModalStack.length - 1];
      if (openModalStack.length === 0) {
        const candidates = [previouslyFocused, ...orphanedRestoreTargets.slice().reverse()];
        orphanedRestoreTargets.length = 0;
        const restoreTarget = candidates.find(
          (el): el is HTMLElement =>
            Boolean(el && el.isConnected && typeof el.focus === "function"),
        );
        restoreTarget?.focus();
      } else if (
        previouslyFocused &&
        previouslyFocused.isConnected &&
        top?.panel?.contains(previouslyFocused) &&
        typeof previouslyFocused.focus === "function"
      ) {
        previouslyFocused.focus();
      } else {
        if (
          previouslyFocused &&
          previouslyFocused.isConnected &&
          (!top?.panel || !top.panel.contains(previouslyFocused))
        ) {
          orphanedRestoreTargets.push(previouslyFocused);
        }
        if (top?.panel?.isConnected) {
          top.panel.focus();
        }
      }
    };
  }, [ariaLabel, ariaLabelledBy, isOpen, zIndex]);

  if (!isOpen) {
    return null;
  }

  return createPortal(
    <div
      className={cn(
        "fixed inset-0 flex items-center justify-center bg-[color-mix(in_srgb,var(--bg)_68%,transparent)] p-4 backdrop-blur-md animate-fade-in",
        zIndexClassName,
        overlayClassName,
      )}
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        tabIndex={-1}
        className={cn(
          "relative outline-none rounded-[32px] border border-[var(--border)] bg-[var(--panel-popout)] shadow-2xl backdrop-blur-2xl liquid-glass-popout animate-in zoom-in-95 duration-200",
          panelClassName,
        )}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
