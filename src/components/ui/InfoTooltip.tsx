import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { clamp, cn } from "../../lib/utils";

/**
 * Properties for the InfoTooltip component.
 */
interface InfoTooltipProps {
  /** The text content to display inside the tooltip. */
  content: string;
  /** The element that triggers the tooltip. */
  children: React.ReactNode;
  /** How the tooltip is triggered (hover or click). */
  trigger?: "hover" | "click";
  /** Optional class name for the wrapper. */
  className?: string;
  /** Optional max width for the tooltip. */
  maxWidth?: string;
}

interface TooltipPosition {
  top: number;
  left: number;
  placement: "top" | "bottom";
}

const VIEWPORT_PADDING = 12;

export function InfoTooltip({
  content,
  children,
  trigger = "hover",
  className,
  maxWidth = "280px",
}: InfoTooltipProps) {
  const [isVisible, setIsVisible] = useState(false);
  const [position, setPosition] = useState<TooltipPosition>({ top: 0, left: 0, placement: "top" });
  const triggerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const lastMouseRef = useRef<{ x: number; y: number } | null>(null);

  const isTriggerOffscreen = useCallback((rect: DOMRect): boolean => {
    if (
      rect.bottom <= 0 ||
      rect.top >= window.innerHeight ||
      rect.right <= 0 ||
      rect.left >= window.innerWidth
    ) {
      return true;
    }

    let parent = triggerRef.current?.parentElement ?? null;
    while (parent && parent !== document.body) {
      const style = window.getComputedStyle(parent);
      if (
        style.overflowY === "auto" ||
        style.overflowY === "scroll" ||
        style.overflowY === "hidden"
      ) {
        const parentRect = parent.getBoundingClientRect();
        if (rect.bottom <= parentRect.top || rect.top >= parentRect.bottom) {
          return true;
        }
      }
      parent = parent.parentElement;
    }

    return false;
  }, []);

  const computePosition = useCallback(
    (mouseCoords?: { x: number; y: number }): TooltipPosition | null => {
      const tooltipRect = tooltipRef.current?.getBoundingClientRect();
      const width = tooltipRect?.width || 220;
      const height = tooltipRect?.height || 64;

      const minLeft = width / 2 + VIEWPORT_PADDING;
      const maxLeft = window.innerWidth - minLeft;

      const resolveCoords = (
        anchorX: number,
        anchorTopY: number,
        anchorBottomY: number,
      ): TooltipPosition => {
        const spaceAbove = anchorTopY - VIEWPORT_PADDING;
        const spaceBelow = window.innerHeight - anchorBottomY - VIEWPORT_PADDING;
        const placement: "top" | "bottom" =
          spaceAbove < height && spaceBelow > spaceAbove ? "bottom" : "top";

        const rawTop = placement === "bottom" ? anchorBottomY : anchorTopY;
        const minTop = placement === "bottom" ? VIEWPORT_PADDING : height + VIEWPORT_PADDING;
        const maxTop =
          placement === "bottom"
            ? Math.max(VIEWPORT_PADDING, window.innerHeight - height - VIEWPORT_PADDING)
            : window.innerHeight - VIEWPORT_PADDING;

        return {
          left: minLeft > maxLeft ? window.innerWidth / 2 : clamp(anchorX, minLeft, maxLeft),
          top: minTop > maxTop ? maxTop : clamp(rawTop, minTop, maxTop),
          placement,
        };
      };

      if (trigger === "hover" && mouseCoords) {
        return resolveCoords(mouseCoords.x, mouseCoords.y - 15, mouseCoords.y + 18);
      }

      if (triggerRef.current) {
        const rect = triggerRef.current.getBoundingClientRect();
        if (trigger === "click" && isTriggerOffscreen(rect)) {
          return null;
        }
        return resolveCoords(rect.left + rect.width / 2, rect.top - 10, rect.bottom + 10);
      }

      return null;
    },
    [isTriggerOffscreen, trigger],
  );

  const updatePosition = useCallback(
    (e?: React.MouseEvent | MouseEvent) => {
      const mouseCoords = e ? { x: e.clientX, y: e.clientY } : undefined;
      if (mouseCoords) {
        lastMouseRef.current = mouseCoords;
      }
      const next = computePosition(mouseCoords ?? (trigger === "hover" ? lastMouseRef.current ?? undefined : undefined));
      if (next === null) {
        if (trigger === "click") {
          setIsVisible(false);
        }
        return;
      }
      setPosition(next);
    },
    [computePosition, trigger],
  );

  useLayoutEffect(() => {
    if (!isVisible) {
      return;
    }

    const next = computePosition(trigger === "hover" ? lastMouseRef.current ?? undefined : undefined);
    if (next === null) {
      if (trigger === "click") {
        setIsVisible(false);
      }
      return;
    }

    setPosition((current) =>
      current.top === next.top &&
      current.left === next.left &&
      current.placement === next.placement
        ? current
        : next,
    );
  }, [computePosition, content, isVisible, maxWidth, trigger]);

  useEffect(() => {
    if (isVisible && (trigger === "click" || !lastMouseRef.current)) {
      const handleViewportChange = () => updatePosition();
      window.addEventListener("resize", handleViewportChange);
      window.addEventListener("scroll", handleViewportChange, true);
      return () => {
        window.removeEventListener("resize", handleViewportChange);
        window.removeEventListener("scroll", handleViewportChange, true);
      };
    }
  }, [isVisible, trigger, updatePosition]);

  // Close on click outside or Escape
  useEffect(() => {
    if (!isVisible) {
      return;
    }

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        setIsVisible(false);
      }
    };
    window.addEventListener("keydown", handleEscape, true);

    if (trigger === "click") {
      const handleClickOutside = (event: MouseEvent) => {
        if (
          tooltipRef.current &&
          !tooltipRef.current.contains(event.target as Node) &&
          triggerRef.current &&
          !triggerRef.current.contains(event.target as Node)
        ) {
          setIsVisible(false);
        }
      };
      document.addEventListener("mousedown", handleClickOutside);
      return () => {
        window.removeEventListener("keydown", handleEscape, true);
        document.removeEventListener("mousedown", handleClickOutside);
      };
    }

    return () => {
      window.removeEventListener("keydown", handleEscape, true);
    };
  }, [isVisible, trigger]);

  const handleMouseEnter = (e: React.MouseEvent) => {
    if (trigger === "hover") {
      updatePosition(e);
      setIsVisible(true);
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (trigger === "hover" && isVisible) {
      updatePosition(e);
    }
  };

  const handleMouseLeave = () => {
    if (trigger === "hover") {
      lastMouseRef.current = null;
      setIsVisible(false);
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    if (trigger === "click") {
      e.stopPropagation();
      updatePosition();
      setIsVisible((visible) => !visible);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && isVisible) {
      e.preventDefault();
      e.stopPropagation();
      setIsVisible(false);
      return;
    }

    if (trigger === "click" && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      e.stopPropagation();
      updatePosition();
      setIsVisible((visible) => !visible);
    }
  };

  const handleFocus = () => {
    if (trigger === "hover") {
      lastMouseRef.current = null;
      updatePosition();
      setIsVisible(true);
    }
  };

  const handleBlur = () => {
    if (trigger === "hover") {
      setIsVisible(false);
    }
  };

  return (
    <>
      <div
        ref={triggerRef}
        tabIndex={0}
        role={trigger === "click" ? "button" : undefined}
        aria-expanded={trigger === "click" ? isVisible : undefined}
        aria-label={trigger === "click" ? "More information" : undefined}
        className={cn(
          "inline-flex items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
          className,
        )}
        onMouseEnter={handleMouseEnter}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onFocus={handleFocus}
        onBlur={handleBlur}
      >
        {children}
      </div>
      {isVisible &&
        createPortal(
          <div
            ref={tooltipRef}
            role="tooltip"
            data-dismiss-on-escape="true"
            className={cn(
              "fixed z-[10000] px-4 py-3 text-[13px] leading-relaxed text-[var(--text)] bg-[var(--panel-popout)] border border-[var(--border)] rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.5)] backdrop-blur-2xl",
              position.placement === "bottom" ? "animate-tooltip-in-bottom" : "animate-tooltip-in",
              trigger === "hover" ? "pointer-events-none" : "pointer-events-auto",
            )}
            style={{
              top: `${position.top}px`,
              left: `${position.left}px`,
              maxWidth,
              transform: position.placement === "bottom" ? "translate(-50%, 0)" : "translate(-50%, -100%)",
              transformOrigin: position.placement === "bottom" ? "top center" : "bottom center",
            }}
          >
            <div className="relative z-10">{content}</div>
            {trigger === "click" && (
              <div
                className={cn(
                  "absolute left-1/2 -translate-x-1/2 w-3 h-3 rotate-45 bg-[var(--panel-popout)] border-[var(--border)]",
                  position.placement === "bottom"
                    ? "top-0 -translate-y-1/2 border-l border-t"
                    : "bottom-0 translate-y-1/2 border-r border-b",
                )}
              />
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

export function InfoIcon({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center justify-center rounded-full hover:bg-[var(--panel)] transition-colors cursor-help", className)}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-full w-full text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors"
      >
        <circle cx="12" cy="12" r="10" />
        <path d="M12 16v-4" />
        <path d="M12 8h.01" />
      </svg>
    </div>
  );
}
