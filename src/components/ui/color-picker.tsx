import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { clamp, cn } from "../../lib/utils";
import { isElementInTopModal } from "./modal";

/**
 * Properties for the ColorPicker component.
 */
interface ColorPickerProps {
  /** The current hex color value. */
  value: string;
  /** Callback when the color changes. */
  onChange: (value: string) => void;
  /** Whether the picker is disabled. */
  disabled?: boolean;
  /** Optional level unlock requirement label. */
  levelLabel?: string;
  /** The display label for the field. */
  label?: string;
}


const PRESET_COLORS = [
  "#A6DA95", // Catppuccin Green
  "#8BE9FD", // Dracula Cyan
  "#B4BEFE", // Catppuccin Lavender
  "#ED8796", // Catppuccin Red
  "#FB4934", // Gruvbox Red
  "#AA3D2B", // Sepia Red
  "#FF5555", // Dracula Red
  "#BF616A", // Nord Red
  "#A3BE8C", // Nord Green
  "#88C0D0", // Nord Blue
  "#F0ABFC", // Pink
  "#FDBA74", // Orange
  "#FDE047", // Yellow
];

const POPOVER_WIDTH = 300;
const VIEWPORT_PADDING = 12;
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("disabled") && !el.closest('[aria-hidden="true"], [hidden], [inert]'),
  );
}

function expandHexColor(hex: string): string {
  const trimmed = hex.trim().toUpperCase();
  const shortMatch = /^#([0-9A-F]{3})$/.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split("");
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return trimmed;
}

export function ColorPicker({
  value,
  onChange,
  disabled = false,
  levelLabel,
  label = "Color",
}: ColorPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [popoverCoords, setPopoverCoords] = useState<{
    top: number;
    left: number;
    placement: "top" | "bottom";
  }>({ top: 0, left: 0, placement: "top" });
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closingByOutsidePointerRef = useRef(false);

  const normalizedExternalValue = expandHexColor(value);

  // Use local state for HSV and Hex to avoid jitter and wrap-around jumps during dragging
  const [localState, setLocalState] = useState(() => {
    const hsv = hexToHsv(normalizedExternalValue);
    return { hsv, hex: normalizedExternalValue };
  });

  const localStateRef = useRef(localState);
  localStateRef.current = localState;

  const lastSentValueRef = useRef<string | null>(null);

  // Sync with external value when it changes externally
  useEffect(() => {
    if (normalizedExternalValue === lastSentValueRef.current) {
      return;
    }

    const incomingHsv = hexToHsv(normalizedExternalValue);
    setLocalState((prev) => {
      // Preserve local hue for grayscale/black to prevent jumping
      if (incomingHsv.s < 0.1 || incomingHsv.v < 0.1) {
        incomingHsv.h = prev.hsv.h;
      }
      return { hsv: incomingHsv, hex: normalizedExternalValue };
    });
    lastSentValueRef.current = normalizedExternalValue;
  }, [normalizedExternalValue]);

  const updateHsv = useCallback(
    (newHsv: Partial<{ h: number; s: number; v: number }>) => {
      const prevHsv = localStateRef.current.hsv;
      const updatedHsv = {
        h: Math.max(0, Math.min(360, newHsv.h ?? prevHsv.h)),
        s: Math.max(0, Math.min(100, newHsv.s ?? prevHsv.s)),
        v: Math.max(0, Math.min(100, newHsv.v ?? prevHsv.v)),
      };
      const newHex = hsvToHex(updatedHsv.h, updatedHsv.s, updatedHsv.v);
      const nextState = { hsv: updatedHsv, hex: newHex };
      localStateRef.current = nextState;
      setLocalState(nextState);
      lastSentValueRef.current = newHex.toUpperCase();
      onChange(newHex);
    },
    [onChange],
  );

  const handleHexChange = (newHex: string) => {
    const trimmed = newHex.trim();
    if (/^#[0-9A-F]{6}$/i.test(trimmed) || /^#[0-9A-F]{3}$/i.test(trimmed)) {
      const expandedHex = expandHexColor(trimmed);
      const hsv = hexToHsv(expandedHex);
      const nextState = { hsv, hex: newHex };
      localStateRef.current = nextState;
      setLocalState(nextState);
      lastSentValueRef.current = expandedHex;
      onChange(expandedHex);
    } else {
      const nextState = { ...localStateRef.current, hex: newHex };
      localStateRef.current = nextState;
      setLocalState(nextState);
    }
  };

  const handleHexBlur = () => {
    const trimmed = localStateRef.current.hex.trim();
    if (/^#[0-9A-F]{3}$/i.test(trimmed) || /^#[0-9A-F]{6}$/i.test(trimmed)) {
      const expanded = expandHexColor(trimmed);
      const hsv = hexToHsv(expanded);
      const nextState = { hsv, hex: expanded };
      localStateRef.current = nextState;
      setLocalState(nextState);
      if (expanded !== normalizedExternalValue) {
        lastSentValueRef.current = expanded;
        onChange(expanded);
      }
    } else {
      const nextState = { hsv: hexToHsv(normalizedExternalValue), hex: normalizedExternalValue };
      localStateRef.current = nextState;
      setLocalState(nextState);
    }
  };

  const updatePopoverPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const triggerRect = trigger.getBoundingClientRect();
    const popoverWidth = popoverRef.current?.offsetWidth || POPOVER_WIDTH;
    const popoverHeight = popoverRef.current?.offsetHeight || 390;

    const spaceAbove = triggerRect.top - VIEWPORT_PADDING;
    const spaceBelow = window.innerHeight - triggerRect.bottom - VIEWPORT_PADDING;
    const placeBelow = spaceAbove < popoverHeight + 12 && spaceBelow > spaceAbove;

    const rawTop = placeBelow
      ? triggerRect.bottom + 12
      : triggerRect.top - popoverHeight - 12;
    const maxTop = Math.max(VIEWPORT_PADDING, window.innerHeight - popoverHeight - VIEWPORT_PADDING);
    const top = clamp(rawTop, VIEWPORT_PADDING, maxTop);

    const maxLeft = Math.max(VIEWPORT_PADDING, window.innerWidth - popoverWidth - VIEWPORT_PADDING);
    const left = clamp(triggerRect.left, VIEWPORT_PADDING, maxLeft);

    setPopoverCoords((prev) =>
      prev.top === top && prev.left === left && prev.placement === (placeBelow ? "bottom" : "top")
        ? prev
        : { top, left, placement: placeBelow ? "bottom" : "top" },
    );
  }, []);

  useLayoutEffect(() => {
    if (!isOpen || disabled) return;
    updatePopoverPosition();
  }, [isOpen, disabled, updatePopoverPosition]);

  useEffect(() => {
    if (!isOpen || disabled) return;
    const handleViewportChange = () => updatePopoverPosition();
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [isOpen, disabled, updatePopoverPosition]);

  const handleEyeDropper = async () => {
    // @ts-ignore - EyeDropper is a new API
    if (!window.EyeDropper) return;
    try {
      // @ts-ignore
      const eyeDropper = new window.EyeDropper();
      const result = await eyeDropper.open();
      const hex = result.sRGBHex.toUpperCase();
      const hsv = hexToHsv(hex);

      const nextState = { hsv, hex };
      localStateRef.current = nextState;
      setLocalState(nextState);
      lastSentValueRef.current = hex;
      onChange(hex);
    } catch (e) {
      console.error("EyeDropper failed:", e);
    }
  };

  // Close when disabled flips to true
  useEffect(() => {
    if (disabled && isOpen) {
      setIsOpen(false);
    }
  }, [disabled, isOpen]);

  // Manage popover modal attributes imperatively so exiting <AnimatePresence> nodes never block Modal Escape/Tab.
  useLayoutEffect(() => {
    const popover = popoverRef.current;
    if (!isOpen || disabled || !popover) {
      popover?.removeAttribute("data-modal-popover");
      popover?.removeAttribute("data-dismiss-on-escape");
      return;
    }
    popover.setAttribute("data-modal-popover", "true");
    popover.setAttribute("data-dismiss-on-escape", "true");
    return () => {
      popover.removeAttribute("data-modal-popover");
      popover.removeAttribute("data-dismiss-on-escape");
    };
  }, [disabled, isOpen]);

  // Focus management, Tab trap, outside-click dismissal, and Escape restoration
  useEffect(() => {
    if (!isOpen || disabled) {
      return;
    }
    closingByOutsidePointerRef.current = false;

    const popover = popoverRef.current;
    if (popover && !popover.contains(document.activeElement) && isElementInTopModal(triggerRef.current)) {
      const firstFocusable = getFocusableElements(popover)[0];
      if (firstFocusable) {
        firstFocusable.focus({ preventScroll: true });
      } else {
        popover.focus({ preventScroll: true });
      }
    }

    const clearPopoverFlags = () => {
      popoverRef.current?.removeAttribute("data-modal-popover");
      popoverRef.current?.removeAttribute("data-dismiss-on-escape");
    };

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        closingByOutsidePointerRef.current = true;
        clearPopoverFlags();
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isElementInTopModal(triggerRef.current)) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        closingByOutsidePointerRef.current = false;
        clearPopoverFlags();
        setIsOpen(false);
        triggerRef.current?.focus();
        return;
      }

      if (event.key === "Tab") {
        const currentPopover = popoverRef.current;
        if (!currentPopover) return;
        event.stopPropagation();
        event.stopImmediatePropagation();
        const focusable = getFocusableElements(currentPopover);
        if (focusable.length === 0) {
          event.preventDefault();
          currentPopover.focus();
          return;
        }
        const active = document.activeElement as HTMLElement | null;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey) {
          if (active === first || !currentPopover.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !currentPopover.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown, true);
      clearPopoverFlags();
      const focusInsidePopover = Boolean(popoverRef.current?.contains(document.activeElement));
      if (!closingByOutsidePointerRef.current && focusInsidePopover && isElementInTopModal(triggerRef.current)) {
        if (triggerRef.current?.isConnected && !triggerRef.current.disabled) {
          triggerRef.current.focus();
        }
      }
    };
  }, [disabled, isOpen]);

  const stopProp = (e: React.KeyboardEvent) => {
    e.stopPropagation();
  };

  return (
    <div className="relative w-full" ref={containerRef}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs uppercase tracking-[0.28em] text-[var(--text-muted)]">
          {label}
        </span>
        {disabled && levelLabel && (
          <span className="text-xs uppercase tracking-[0.18em] text-[var(--text-muted)]">
            {levelLabel}
          </span>
        )}
      </div>

      <div className="mt-3 flex gap-3">
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-label={`Choose ${label.toLowerCase()} swatch`}
          aria-expanded={isOpen && !disabled}
          onClick={() => setIsOpen((open) => !open)}
          className={cn(
            "group relative h-12 w-12 flex-shrink-0 rounded-[18px] border border-[var(--border)] p-1 transition-all hover:scale-105 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50",
            isOpen && "ring-2 ring-[var(--accent)]"
          )}
        >
          <div
            className="h-full w-full rounded-[12px] shadow-inner"
            style={{ backgroundColor: normalizedExternalValue }}
          />
          <div className="absolute inset-0 rounded-[18px] opacity-0 transition-opacity group-hover:opacity-100 bg-white/10" />
        </button>
        <div className="relative flex-1">
          <input
            type="text"
            aria-label={`${label} hex value`}
            value={localState.hex}
            disabled={disabled}
            onKeyDown={stopProp}
            onChange={(e) => handleHexChange(e.target.value)}
            onBlur={handleHexBlur}
            className="h-12 w-full rounded-[18px] border border-[var(--border)] bg-[var(--panel-soft)] pl-4 pr-12 py-3 font-mono text-sm uppercase outline-none transition focus:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55"
            placeholder="#FFFFFF"
          />
          {/* @ts-ignore */}
          {typeof window !== "undefined" && window.EyeDropper && !disabled && (
            <button
              type="button"
              aria-label="Pick color from screen"
              onClick={handleEyeDropper}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-[var(--text-muted)] hover:text-[var(--text)] transition"
              title="Eye Dropper"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l-3-3Z"/></svg>
            </button>
          )}
        </div>
      </div>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {isOpen && !disabled && (
              <motion.div
                key="color-picker-popover"
                initial={{
                  opacity: 0,
                  scale: 0.95,
                  y: popoverCoords.placement === "bottom" ? -8 : 8,
                }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{
                  opacity: 0,
                  scale: 0.95,
                  y: popoverCoords.placement === "bottom" ? -8 : 8,
                }}
                style={{
                  top: `${popoverCoords.top}px`,
                  left: `${popoverCoords.left}px`,
                  transformOrigin: popoverCoords.placement === "bottom" ? "top left" : "bottom left",
                }}
                className="fixed z-[100] w-[300px]"
              >
                <div
                  ref={popoverRef}
                  tabIndex={-1}
                  data-popover-z="100"
                  className="overflow-hidden rounded-[28px] border border-[var(--border)] bg-[var(--panel-popout)] p-5 shadow-2xl backdrop-blur-xl outline-none"
                >
                <div className="space-y-5">
                  <SaturationValuePicker
                    h={localState.hsv.h}
                    s={localState.hsv.s}
                    v={localState.hsv.v}
                    onChange={(s, v) => updateHsv({ s, v })}
                  />

                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase tracking-widest text-[var(--text-muted)]">Hue</span>
                      <span className="text-[10px] font-mono text-[var(--text-muted)]">{Math.round(localState.hsv.h)}°</span>
                    </div>
                    <HueSlider h={localState.hsv.h} onChange={(h) => updateHsv({ h })} />
                  </div>

                  <div className="space-y-3">
                    <span className="text-[10px] uppercase tracking-widest text-[var(--text-muted)]">Presets</span>
                    <div className="grid grid-cols-5 gap-2">
                      {PRESET_COLORS.map((color) => (
                        <button
                          key={color}
                          type="button"
                          aria-label={`Select preset color ${color}`}
                          onClick={() => {
                            const hsv = hexToHsv(color);
                            const nextState = { hsv, hex: color };
                            localStateRef.current = nextState;
                            setLocalState(nextState);
                            lastSentValueRef.current = color.toUpperCase();
                            onChange(color);
                          }}
                          className={cn(
                            "h-8 w-full rounded-lg border border-[var(--border)] transition hover:scale-110 active:scale-90",
                            normalizedExternalValue === color.toUpperCase() &&
                              "ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--panel-popout)]"
                          )}
                          style={{ backgroundColor: color }}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-2">
                    <div className="space-y-2">
                      <span className="text-[10px] uppercase tracking-widest text-[var(--text-muted)]">Hex</span>
                      <input
                        type="text"
                        aria-label={`${label} popover hex value`}
                        value={localState.hex}
                        onKeyDown={stopProp}
                        onChange={(e) => handleHexChange(e.target.value)}
                        onBlur={handleHexBlur}
                        className="w-full rounded-xl border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-2 font-mono text-xs uppercase outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                    <div className="space-y-2">
                      <span className="text-[10px] uppercase tracking-widest text-[var(--text-muted)]">Preview</span>
                      <div className="flex h-8 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--panel-soft)] p-1 overflow-hidden">
                        <div className="h-full w-full rounded-lg shadow-sm" style={{ backgroundColor: normalizedExternalValue }} />
                      </div>
                    </div>
                  </div>
                </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}

function SaturationValuePicker({
  h,
  s,
  v,
  onChange,
}: {
  h: number;
  s: number;
  v: number;
  onChange: (s: number, v: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  const handlePointerMove = useCallback((e: React.PointerEvent | PointerEvent) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    onChange(x * 100, y * 100);
  }, [onChange]);

  const handlePointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    handlePointerMove(e);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    const target = e.currentTarget as HTMLElement;
    if (target.hasPointerCapture(e.pointerId)) {
      target.releasePointerCapture(e.pointerId);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    switch (e.key) {
      case "ArrowLeft": e.preventDefault(); e.stopPropagation(); onChange(Math.max(0, s - step), v); break;
      case "ArrowRight": e.preventDefault(); e.stopPropagation(); onChange(Math.min(100, s + step), v); break;
      case "ArrowUp": e.preventDefault(); e.stopPropagation(); onChange(s, Math.min(100, v + step)); break;
      case "ArrowDown": e.preventDefault(); e.stopPropagation(); onChange(s, Math.max(0, v - step)); break;
    }
  };

  return (
    <div
      ref={containerRef}
      role="slider"
      aria-label="Color saturation and brightness"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(s)}
      aria-valuetext={`Saturation ${Math.round(s)}%, brightness ${Math.round(v)}%`}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && handlePointerMove(e)}
      onPointerUp={handlePointerUp}
      onKeyDown={handleKeyDown}
      className="relative aspect-video w-full cursor-crosshair rounded-[20px] overflow-hidden outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--panel-popout)] shadow-inner select-none"
      style={{
        backgroundColor: `hsl(${h}, 100%, 50%)`,
        backgroundImage: `
          linear-gradient(to right, #fff, transparent),
          linear-gradient(to top, #000, transparent)
        `,
      }}
    >
      <motion.div
        className="absolute h-6 w-6 -translate-x-1/2 translate-y-1/2 rounded-full border-[3px] border-white shadow-lg pointer-events-none"
        animate={{
          left: `${s}%`,
          bottom: `${v}%`,
        }}
        transition={{ duration: 0 }}
      >
        <div className="h-full w-full rounded-full border border-black/10" />
      </motion.div>
    </div>
  );
}

function HueSlider({ h, onChange }: { h: number; onChange: (h: number) => void }) {
  const containerRef = useRef<HTMLDivElement>(null);

  const handlePointerMove = useCallback((e: React.PointerEvent | PointerEvent) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onChange(x * 360);
  }, [onChange]);

  const handlePointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    handlePointerMove(e);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    const target = e.currentTarget as HTMLElement;
    if (target.hasPointerCapture(e.pointerId)) {
      target.releasePointerCapture(e.pointerId);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 2;
    switch (e.key) {
      case "ArrowLeft": case "ArrowDown": e.preventDefault(); e.stopPropagation(); onChange(Math.max(0, h - step)); break;
      case "ArrowRight": case "ArrowUp": e.preventDefault(); e.stopPropagation(); onChange(Math.min(360, h + step)); break;
    }
  };

  return (
    <div
      ref={containerRef}
      role="slider"
      aria-label="Color hue"
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(h)}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && handlePointerMove(e)}
      onPointerUp={handlePointerUp}
      onKeyDown={handleKeyDown}
      className="relative h-6 w-full cursor-pointer rounded-full outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--panel-popout)] shadow-inner select-none"
      style={{
        background: `linear-gradient(to right, 
          #ff0000 0%, #ffff00 17%, #00ff00 33%, 
          #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)`,
      }}
    >
      <motion.div
        className="absolute top-1/2 h-8 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-white shadow-xl pointer-events-none"
        animate={{ left: `${(Math.max(0, Math.min(360, h)) / 360) * 100}%` }}
        transition={{ duration: 0 }}
      >
        <div className="mx-auto mt-[6px] h-3 w-[2px] rounded-full bg-black/10" />
      </motion.div>
    </div>
  );
}

// Helper functions
function hexToHsv(hex: string) {
  let r = 0, g = 0, b = 0;
  const cleanHex = hex.trim().replace("#", "");
  if (!/^(?:[0-9A-F]{3}|[0-9A-F]{6})$/i.test(cleanHex)) {
    return { h: 0, s: 100, v: 100 };
  }
  
  if (cleanHex.length === 3) {
    r = parseInt(cleanHex[0] + cleanHex[0], 16);
    g = parseInt(cleanHex[1] + cleanHex[1], 16);
    b = parseInt(cleanHex[2] + cleanHex[2], 16);
  } else {
    r = parseInt(cleanHex.substring(0, 2), 16);
    g = parseInt(cleanHex.substring(2, 4), 16);
    b = parseInt(cleanHex.substring(4, 6), 16);
  }

  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s;
  const v = max;
  const d = max - min;
  s = max === 0 ? 0 : d / max;

  if (max !== min) {
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  return { h: h * 360, s: s * 100, v: v * 100 };
}

function hsvToHex(h: number, s: number, v: number) {
  h /= 360; s /= 100; v /= 100;
  let r = 0, g = 0, b = 0;
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i % 6) {
    case 0: r = v; g = t; b = p; break;
    case 1: r = q; g = v; b = p; break;
    case 2: r = p; g = v; b = t; break;
    case 3: r = p; g = q; b = v; break;
    case 4: r = t; g = p; b = v; break;
    case 5: r = v; g = p; b = q; break;
  }
  const toHex = (x: number) => {
    const val = Math.round(x * 255);
    return val.toString(16).padStart(2, '0');
  };
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

