import React, { useEffect, useMemo, useRef, useCallback, useState, useLayoutEffect, useImperativeHandle, memo, forwardRef } from "react";
import { cn } from "../lib/utils";
import type { InteractionMode, TokenizedWord, TypingSnapshot, WordTypingState } from "../types";
import { charactersMatch, normalizeForCompare } from "../utils/typing";
import { useAppStore } from "../store/app-store";
import { useEffectiveEffects } from "../hooks/useEffectiveEffects";

function getScrollContainer(el: HTMLElement | null): HTMLElement | null {
  let container: HTMLElement | null = el?.parentElement || null;
  while (container && container !== document.body) {
    const style = window.getComputedStyle(container);
    if (/(auto|scroll)/.test(style.overflowY)) {
      return container;
    }
    container = container.parentElement;
  }
  return document.body;
}

/**
 * Properties for the TypingLayer component.
 */
interface TypingLayerProps {
  /** List of tokenized words to display. */
  tokens: TokenizedWord[];
  /** Current typing state snapshot. */
  snapshot: TypingSnapshot;
  /** Full text of the chapter. */
  chapterText: string;
  fontFamily: string;
  fontRevision: number;
  /** Match the measured paginator's wrapping of words wider than the page. */
  wrapLongWords?: boolean;
  /** Optional visible character range for pagination. */
  visibleRange?: { start: number; end: number };
  /** Disable automatic scrolling. */
  noScroll?: boolean;
  /** Additional CSS classes. */
  className?: string;
  /** Enable fading effect for distant words. */
  faded?: boolean;
  /** Comparison options for character matching. */
  compareOptions?: {
    ignoredCharacters?: ReadonlySet<string>;
  };
  /** Callback when a word is clicked. */
  onWordClick?: (wordIndex: number, event: React.MouseEvent<HTMLSpanElement>) => void;
  /** Current interaction mode. */
  interactionMode?: InteractionMode;
  /** Enable smooth caret animations (requires Level 5 unlock). */
  smoothCaret?: boolean;
  /** Index of the bot's cursor in versus mode. */
  botCursorIndex?: number | null;
}


export const TypingLayer = memo(function TypingLayer({
  tokens,
  snapshot,
  chapterText,
  fontFamily,
  fontRevision,
  wrapLongWords,
  visibleRange,
  noScroll,
  className,
  faded = true,
  compareOptions,
  onWordClick,
  interactionMode = "type",
  smoothCaret = false,
  botCursorIndex = null,
}: TypingLayerProps) {
  const theme = useAppStore((state) => state.settings.theme);
  const isEPaper = theme === "e-paper";
  const effectiveEffects = useEffectiveEffects();
  const isPremiumTheme =
    theme === "nebula-drift" ||
    theme === "rainy-window" ||
    theme === "satin-heart" ||
    theme === "everfrost-silence";
  // Enforce Level 5 Smooth Caret gating consistently across all themes
  const effectiveSmoothCaret = Boolean(smoothCaret) && !isEPaper;
  const enableParticleTrails = effectiveSmoothCaret && isPremiumTheme && effectiveEffects !== "off";
  const isSubtleEffects = effectiveEffects === "subtle";

  const currentWordRef = useRef<HTMLSpanElement | null>(null);
  const WINDOW_SIZE = 300;
  const BUFFER = 80;
  const windowStartRef = useRef<number>(
    visibleRange || noScroll ? 0 : Math.max(0, snapshot.currentWordIndex - Math.floor(WINDOW_SIZE / 2)),
  );
  if (!visibleRange && !noScroll && interactionMode !== "read") {
    const current = snapshot.currentWordIndex;
    const ws = windowStartRef.current;
    if (current < ws + BUFFER || current > ws + WINDOW_SIZE - BUFFER) {
      const newStart = Math.max(0, current - Math.floor(WINDOW_SIZE / 2));
      if (Math.abs(newStart - ws) > 15 || current < ws || current >= ws + WINDOW_SIZE) {
        windowStartRef.current = newStart;
      }
    }
  } else {
    windowStartRef.current = 0;
  }
  const windowStart = windowStartRef.current;
  const prevWindowStartRef = useRef(windowStart);
  const lastWordIndex = useRef<number>(-1);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const animationFrameId = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const caretRef = useRef<HTMLDivElement | null>(null);
  const isJumpingRef = useRef(false);
  const isStretchingRef = useRef(false);
  const caretPosRef = useRef({ top: 0, left: 0, height: 0, opacity: 0 });

  // Cached scroll container to avoid repeated getComputedStyle walks
  const scrollContainerCacheRef = useRef<HTMLElement | null>(null);

  // We use this to detect manual jumps (index change > 1) to disable sliding animations.
  const prevIdxRef = useRef(snapshot.currentWordIndex);

  // Premium Typewriter Transform State
  const typewriterOffsetRef = useRef(0);


  const visibleTokens = useMemo(() => {
    if (visibleRange) {
      // Spread mode re-renders on every keystroke; avoid rescanning the full chapter
      // when the visible page range is already sorted by token start offsets.
      const startIndex = lowerBoundTokenStart(tokens, visibleRange.start);
      const endIndex = lowerBoundTokenStart(tokens, visibleRange.end);
      return tokens
        .slice(startIndex, endIndex)
        .map((token, index) => ({ token, index: startIndex + index }));
    }

    if (interactionMode === "read") {
      return tokens.map((token, index) => ({ token, index }));
    }

    const start = windowStart;
    const end = Math.min(tokens.length, start + WINDOW_SIZE);

    return tokens
      .slice(start, end)
      .map((token, index) => ({ token, index: start + index }));
  }, [tokens, visibleRange, windowStart, interactionMode]);

  const parentHeightRef = useRef<number>(0);
  useEffect(() => {
    const parent = containerRef.current?.parentElement;
    if (!parent) return;

    // Initial read
    parentHeightRef.current = parent.clientHeight;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        parentHeightRef.current = entry.contentRect.height;
      }
    });

    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  const [isJumping, setIsJumping] = useState(false);
  const jumpTimeoutRef = useRef<any>(null);
  const stompTimeoutRef = useRef<any>(null);

  // Pre-allocated particle pool for zero-allocation typing effects
  const PARTICLE_POOL_SIZE = 250;
  const particlePool = useRef<any[]>(
    Array.from({ length: PARTICLE_POOL_SIZE }, () => ({
      x: 0, y: 0, vx: 0, vy: 0, life: 0, decay: 0, size: 0, color: "", active: false, gravity: 0,
      isWater: false, isPill: false, isHeart: false, isSilk: false,
      isSnow: false, rotation: 0, rotSpeed: 0
    }))
  );
  const nextParticleIdx = useRef(0);

  const caretTrailRef = useRef<{ wake: () => void } | null>(null);

  // Cleanup timeouts on unmount
  useEffect(() => {
    return () => {
      if (jumpTimeoutRef.current) clearTimeout(jumpTimeoutRef.current);
      if (stompTimeoutRef.current) clearTimeout(stompTimeoutRef.current);
    };
  }, []);

  // Atomic update for caret position and particle emission
  useLayoutEffect(() => {
    const needsTypewriterScroll = !noScroll && !visibleRange && interactionMode !== "read";
    const needsFloatingCaret = effectiveSmoothCaret && interactionMode !== "read";
    if (!needsTypewriterScroll && !needsFloatingCaret) {
      return;
    }
    const updateCaretAndEmit = () => {
      if (!containerRef.current || !currentWordRef.current) {
        if (caretPosRef.current.opacity !== 0) {
          caretPosRef.current.opacity = 0;
          if (caretRef.current) caretRef.current.style.opacity = "0";
        }
        return;
      }

      const wordEl = currentWordRef.current;
      const typedLength = Array.from(snapshot.words[snapshot.currentWordIndex]?.typed ?? "").length;
      const charEl = (wordEl.children[typedLength] || wordEl.children[wordEl.children.length - 1]) as HTMLElement;

      if (!charEl) return;

      // Use stable offset-based positioning instead of getBoundingClientRect
      // offsetTop/Left are relative to the offsetParent (TypingLayer), making them
      // immune to viewport-relative jitter during simultaneous scrolling.
      const newTop = charEl.offsetTop;
      const newLeft = charEl.offsetLeft;

      // Fallback to charEl's height or a reasonable default
      const charHeight = charEl.offsetHeight || 24;
      const newHeight = charHeight * 0.8;

      const prev = caretPosRef.current;
      const verticalJump = Math.abs(newTop - prev.top);
      const wasHidden = prev.opacity === 0;

      // A jump is required if the vertical distance is large, if the caret was hidden,
      // or if we've detected a manual index change (e.g. clicking a word).
      const indexJump = Math.abs(snapshot.currentWordIndex - prevIdxRef.current) > 1;
      const isJumping = verticalJump > 100 || wasHidden || indexJump;

      prevIdxRef.current = snapshot.currentWordIndex;
      isJumpingRef.current = isJumping;

      const isWindowShift = windowStart !== prevWindowStartRef.current;
      prevWindowStartRef.current = windowStart;

      // Compute Typewriter Layout Transform without triggering reflows
      if (!noScroll && !visibleRange && parentHeightRef.current > 0) {
        const rawTargetY = (parentHeightRef.current / 2) - newTop - (newHeight / 2);
        const targetY = Math.min(0, rawTargetY);

        // We only want to apply the transition if it's a normal typing progression
        const isManualJump = lastWordIndex.current === -1 || indexJump;

        // Only update DOM if the target actually changed to prevent compositor thrashing
        if (typewriterOffsetRef.current !== targetY) {
          if (isManualJump || isWindowShift) {
            containerRef.current.style.transition = "none";
          } else {
            containerRef.current.style.transition = "transform 300ms cubic-bezier(0.25, 1, 0.5, 1)";
          }
          containerRef.current.style.transform = `translate3d(0, ${targetY}px, 0)`;
          typewriterOffsetRef.current = targetY;
        }
        lastWordIndex.current = snapshot.currentWordIndex;
      } else if (typewriterOffsetRef.current !== 0 && containerRef.current) {
        containerRef.current.style.transition = "none";
        containerRef.current.style.transform = "";
        typewriterOffsetRef.current = 0;
        lastWordIndex.current = -1;
      }

      if (isJumping) {
        if (jumpTimeoutRef.current) clearTimeout(jumpTimeoutRef.current);
        jumpTimeoutRef.current = setTimeout(() => {
          isJumpingRef.current = false;
          if (caretRef.current && !isStretchingRef.current) {
            const isSilk = theme === "satin-heart";
            const isSnow = theme === "everfrost-silence";
            caretRef.current.style.transition = isSilk
              ? "transform 50ms cubic-bezier(0.34, 1.56, 0.64, 1), height 50ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 100ms"
              : (isSnow ? "transform 75ms ease-out, height 75ms ease-out, opacity 100ms" : "transform 60ms ease-out, height 60ms ease-out, opacity 100ms");
          }
          jumpTimeoutRef.current = null;
        }, 50);
      }

      // Calculate distance for particles
      const dx = newLeft - prev.left;
      const dy = newTop - prev.top;
      const dist = Math.sqrt(dx * dx + dy * dy);

      const isSilk = theme === "satin-heart";
      const isSnow = theme === "everfrost-silence";
      if (caretRef.current) {
        const style = caretRef.current.style;
        style.transform = `translate3d(${newLeft - 0.5}px, ${newTop + (newHeight * 0.1)}px, 0)`;
        style.height = `${newHeight}px`;
        style.opacity = "1";
        const defaultTransition = isSilk
          ? "transform 50ms cubic-bezier(0.34, 1.56, 0.64, 1), height 50ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 100ms"
          : (isSnow ? "transform 75ms ease-out, height 75ms ease-out, opacity 100ms" : "transform 60ms ease-out, height 60ms ease-out, opacity 100ms");

        style.transition = isJumping ? "none" : (isStretchingRef.current ? "transform 35ms ease-out, height 35ms ease-out" : defaultTransition);
      }

      // Update the ref after the DOM so the next React render is in sync
      caretPosRef.current = { top: newTop, left: newLeft, height: newHeight, opacity: 1 };

      // Particle emission logic (only when smooth caret & effects are active)
      const isNebula = theme === "nebula-drift";
      const isRainy = theme === "rainy-window";

      if (enableParticleTrails && (isNebula || isRainy || isSilk || isSnow) && dist > 0.1 && dist < 2000) {
        const baseSize = Math.max(1, newHeight * 0.06);

        if (isSnow) {
          if (!isSubtleEffects) {
            // Keystroke squeeze stomp
            isStretchingRef.current = true;
            if (caretRef.current) {
              caretRef.current.style.transform = `translate3d(${newLeft - 0.5}px, ${newTop + (newHeight * 0.1)}px, 0) scaleY(1.25) scaleX(0.75)`;
              caretRef.current.style.transition = "transform 35ms ease-out, height 35ms ease-out";
            }
            if (stompTimeoutRef.current) clearTimeout(stompTimeoutRef.current);
            stompTimeoutRef.current = setTimeout(() => {
              isStretchingRef.current = false;
              if (caretRef.current) {
                const p = caretPosRef.current;
                caretRef.current.style.transform = `translate3d(${p.left - 0.5}px, ${p.top + (p.height * 0.1)}px, 0) scaleY(1) scaleX(1)`;
                caretRef.current.style.transition = isJumpingRef.current ? "none" : "transform 75ms ease-out, opacity 100ms";
              }
              stompTimeoutRef.current = null;
            }, 75);
          }

          // Crystal flurry particle generation
          const count = isSubtleEffects ? 1 : (dist > 15 ? 4 : 2);
          const stompDir = dx < 0 ? 1 : -1;

          for (let i = 0; i < count; i++) {
            const p = getInactiveParticle(particlePool.current, nextParticleIdx);
            if (p) {
              p.active = true;
              p.isWater = false;
              p.isHeart = false;
              p.isSilk = false;
              p.isSnow = true;
              p.x = newLeft + (Math.random() - 0.5) * 4;
              p.y = newTop + newHeight * Math.random();
              p.vx = stompDir * (0.4 + Math.random() * 0.8);
              p.vy = (Math.random() - 0.3) * 0.5;
              p.gravity = 0.04;
              p.life = 1.0;
              p.decay = 0.015 + Math.random() * 0.02;
              p.size = (0.5 + Math.random() * 0.8) * baseSize;
              p.color = Math.random() > 0.4 ? "#f8fafc" : "#bae6fd";
              p.rotation = Math.random() * 360;
              p.rotSpeed = (Math.random() - 0.5) * 6;
            }
          }
        } else if (isNebula) {
          const count = dist > 30 ? 2 : 1;
          for (let i = 0; i < count; i++) {
            const t = i / count;
            const p = getInactiveParticle(particlePool.current, nextParticleIdx);
            if (p) {
              p.active = true;
              p.isWater = false;
              p.isHeart = false;
              p.isSilk = false;
              p.isSnow = false;
              p.x = prev.left + dx * t + (Math.random() - 0.5) * 2;
              p.y = prev.top + dy * t + (Math.random() * newHeight);
              p.vx = (Math.random() - 0.5) * 0.4;
              p.vy = (Math.random() - 0.5) * 0.6;
              p.life = 1.0;
              p.decay = 0.025 + Math.random() * 0.02;
              p.size = (0.7 + Math.random() * 0.7) * baseSize;
              p.color = Math.random() > 0.5 ? "#c084fc" : "#a78bfa";
              p.gravity = 0;
            }
          }
        } else if (isRainy && dist > 0.1) {
          const isJumpStomp = dist > 12;
          if (isJumpStomp && !isSubtleEffects) {
            isStretchingRef.current = true;
            if (caretRef.current) {
              // PRESERVE the position while applying the scale
              caretRef.current.style.transform = `translate3d(${newLeft - 0.5}px, ${newTop + (newHeight * 0.1)}px, 0) scaleY(1.3) scaleX(0.7)`;
              caretRef.current.style.transition = "transform 40ms ease-out, height 40ms ease-out";
            }
            if (stompTimeoutRef.current) clearTimeout(stompTimeoutRef.current);
            stompTimeoutRef.current = setTimeout(() => {
              isStretchingRef.current = false;
              if (caretRef.current) {
                // Use the latest ref coordinates to avoid snapping back to old position
                const p = caretPosRef.current;
                caretRef.current.style.transform = `translate3d(${p.left - 0.5}px, ${p.top + (p.height * 0.1)}px, 0) scaleY(1) scaleX(1)`;
                caretRef.current.style.transition = isJumpingRef.current ? "none" : "transform 80ms ease-out, opacity 100ms";
              }
              stompTimeoutRef.current = null;
            }, 80);
          }

          const stompDir = dx < 0 ? 1 : -1;
          const startXOffset = dx < 0 ? 4 : 0;
          const count = isSubtleEffects ? (isJumpStomp ? 3 : 1) : (isJumpStomp ? 8 : 3);

          for (let i = 0; i < count; i++) {
            const p = getInactiveParticle(particlePool.current, nextParticleIdx);
            if (p) {
              p.active = true;
              p.isWater = true;
              p.isHeart = false;
              p.isSilk = false;
              p.isSnow = false;
              p.x = newLeft + startXOffset + (Math.random() - 0.5) * 1.5;
              const pos = Math.random();
              p.y = newTop + newHeight * pos;

              const isCenter = Math.abs(pos - 0.5) < 0.25;
              p.isPill = Math.random() < (isCenter ? 0.3 : 0.85);
              const distMult = isCenter ? (0.1 + Math.random() * 0.05) : (0.3 + Math.random() * 0.15);
              const force = ((isJumpStomp ? 2 : 1.5) + Math.random() * 1) * distMult;
              p.vx = stompDir * force * (0.7 + Math.random() * 0.6);
              const verticalSpread = (pos - 0.5) * 8.5;
              const noise = (Math.random() - 0.5) * 1.8;
              p.vy = (verticalSpread + noise) * force * 0.4;
              p.life = 1.0;
              p.decay = 0.04 + Math.random() * 0.05;
              p.size = p.isPill ? (1.8 * baseSize) : ((0.5 + Math.random() * 0.5) * baseSize);
              const colorRnd = Math.random();
              p.color = colorRnd > 0.8 ? "#7dd3fc" : (colorRnd > 0.4 ? "#e2e8f0" : "#cbd5e1");
              p.gravity = 0;
            }
          }
        } else if (isSilk && dist > 1) {
          const count = dist > 30 ? (Math.random() > 0.5 ? 2 : 1) : 1;
          for (let i = 0; i < count; i++) {
            if (Math.random() > 0.15) {
              const p = getInactiveParticle(particlePool.current, nextParticleIdx);
              if (p) {
                p.active = true;
                p.isWater = false;
                p.isHeart = true;
                p.isSilk = true;
                p.isSnow = false;
                p.x = newLeft + (Math.random() - 0.5) * 8;
                p.y = newTop + (newHeight / 2) + (Math.random() - 0.5) * 10;
                p.vx = (Math.random() - 0.5) * 0.4;
                p.vy = -(0.4 + Math.random() * 0.5);
                p.life = 1.0;
                p.decay = 0.01 + Math.random() * 0.015;
                p.size = (0.8 + Math.random() * 0.8) * baseSize;
                p.color = Math.random() > 0.5 ? "#f43f5e" : "#fb7185";
                p.gravity = 0;
              }
            }
          }
        }

        caretTrailRef.current?.wake();
      }
    };

    updateCaretAndEmit();
  }, [snapshot.currentWordIndex, snapshot.words[snapshot.currentWordIndex]?.typed.length, interactionMode, theme, windowStart, noScroll, visibleRange, enableParticleTrails, isSubtleEffects, fontFamily, fontRevision]);

  // Stable resize handler to prevent listener churn on every keystroke
  useEffect(() => {
    const handleResize = () => {
      // Re-run the positioning logic
      if (currentWordRef.current) {
        const wordEl = currentWordRef.current;
        const typedLength = Array.from(snapshotRef.current.words[snapshotRef.current.currentWordIndex]?.typed ?? "").length;
        const charEl = (wordEl.children[typedLength] || wordEl.children[wordEl.children.length - 1]) as HTMLElement;
        if (charEl && caretRef.current) {
          const newTop = charEl.offsetTop;
          const newLeft = charEl.offsetLeft;
          const newHeight = (charEl.offsetHeight || 24) * 0.8;
          caretRef.current.style.transform = `translate3d(${newLeft - 0.5}px, ${newTop + (newHeight * 0.1)}px, 0)`;
          caretRef.current.style.height = `${newHeight}px`;
          caretPosRef.current = { top: newTop, left: newLeft, height: newHeight, opacity: 1 };
        }
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  function getInactiveParticle(pool: any[], nextIdx: React.MutableRefObject<number>) {
    const size = pool.length;
    for (let i = 0; i < size; i++) {
      const idx = (nextIdx.current + i) % size;
      if (!pool[idx].active) {
        nextIdx.current = (idx + 1) % size;
        return pool[idx];
      }
    }
    return null;
  }


  const handleContainerClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!onWordClick) return;
      const target = (event.target as HTMLElement | null)?.closest<HTMLSpanElement>("[data-word-index]");
      if (!target) return;
      const rawIndex = target.getAttribute("data-word-index");
      if (!rawIndex) return;
      const wordIndex = Number(rawIndex);
      if (Number.isInteger(wordIndex) && wordIndex >= 0) {
        onWordClick(wordIndex, event as unknown as React.MouseEvent<HTMLSpanElement>);
      }
    },
    [onWordClick],
  );

  const readScrollBlocks = useMemo(() => {
    if (interactionMode !== "read" || visibleRange || visibleTokens.length <= 250) {
      return null;
    }
    const blocks: Array<typeof visibleTokens> = [];
    let current: typeof visibleTokens = [];
    for (const item of visibleTokens) {
      current.push(item);
      if (item.token.separator.includes("\n") && current.length >= 120) {
        blocks.push(current);
        current = [];
      } else if (current.length >= 250) {
        blocks.push(current);
        current = [];
      }
    }
    if (current.length > 0) {
      blocks.push(current);
    }
    return blocks;
  }, [interactionMode, visibleRange, visibleTokens]);

  return (
    <>
      <div
        ref={containerRef}
        onClick={onWordClick ? handleContainerClick : undefined}
        style={{
          fontFamily,
          overflowWrap: wrapLongWords ? "anywhere" : undefined,
          paddingTop: noScroll ? undefined : "0",
          paddingBottom: noScroll ? undefined : "50vh",
        }}
        className={cn(
          "font-reader relative overflow-hidden whitespace-pre-wrap text-[var(--text)] will-change-transform",
          interactionMode !== "read" && "select-none",
          className,
        )}
      >
        {effectiveSmoothCaret && interactionMode !== "read" && (
          <div
            ref={caretRef}
            className={cn(
              "absolute z-50 w-[2px] bg-[var(--accent)]",
              theme === "nebula-drift" && "caret-cosmic-pulse",
              theme === "rainy-window" && "caret-liquid-bead",
              theme === "satin-heart" && "caret-silk-glint",
              theme === "everfrost-silence" && "caret-frost-trail"
            )}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              height: caretPosRef.current.height,
              transform: `translate3d(${caretPosRef.current.left - 0.5}px, ${caretPosRef.current.top + (caretPosRef.current.height * 0.1)}px, 0)`,
              opacity: caretPosRef.current.opacity,
              transformOrigin: "bottom",
              transition: isJumpingRef.current ? "none" : (theme === "satin-heart" ? "transform 50ms cubic-bezier(0.34, 1.56, 0.64, 1), height 50ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 100ms" : (theme === "everfrost-silence" ? "transform 75ms ease-out, height 75ms ease-out, opacity 100ms" : "transform 60ms ease-out, height 60ms ease-out, opacity 100ms")),
              pointerEvents: "none",
              willChange: "transform",
            }}
          />
        )}

        {interactionMode === "read" && visibleTokens.length > 0 && tokens[visibleTokens[0].index].start > (visibleRange?.start ?? 0) && (
          <span style={{ visibility: "hidden", whiteSpace: "pre-wrap", wordBreak: "break-word" }} aria-hidden="true">
            {chapterText.substring(visibleRange?.start ?? 0, tokens[visibleTokens[0].index].start)}
          </span>
        )}
        {readScrollBlocks
          ? readScrollBlocks.map((block, blockIdx) => (
              <span key={blockIdx} className="scroll-read-block">
                {block.map(({ token, index }) => (
                  <Word
                    key={token.id}
                    ref={index === snapshot.currentWordIndex ? currentWordRef : null}
                    index={index}
                    token={token}
                    state={snapshot.words[index]}
                    isCurrent={false}
                    isCompleted={false}
                    isUpcoming={false}
                    opacity={1}
                    compareOptions={compareOptions}
                    hasClickHandler={Boolean(onWordClick)}
                    interactionMode={interactionMode}
                    smoothCaret={false}
                    botCursorIndex={null}
                  />
                ))}
              </span>
            ))
          : visibleTokens.map(({ token, index }) => (
              <Word
                key={token.id}
                ref={index === snapshot.currentWordIndex ? currentWordRef : null}
                index={index}
                token={token}
                state={snapshot.words[index]}
                isCurrent={index === snapshot.currentWordIndex}
                isCompleted={index < snapshot.currentWordIndex}
                isUpcoming={index > snapshot.currentWordIndex}
                opacity={resolveWordOpacity(index, snapshot.currentWordIndex, !isEPaper && faded && !visibleRange)}
                compareOptions={compareOptions}
                hasClickHandler={Boolean(onWordClick)}
                interactionMode={interactionMode}
                smoothCaret={effectiveSmoothCaret}
                botCursorIndex={
                  botCursorIndex !== null &&
                  botCursorIndex !== undefined &&
                  botCursorIndex >= token.start &&
                  (index === tokens.length - 1 ? botCursorIndex <= token.end : botCursorIndex < tokens[index + 1].start)
                    ? botCursorIndex
                    : null
                }
              />
            ))}
        {interactionMode === "read" && visibleTokens.length > 0 && tokens[visibleTokens[visibleTokens.length - 1].index].end < (visibleRange?.end ?? chapterText.length) && (
          <span style={{ visibility: "hidden", whiteSpace: "pre-wrap", wordBreak: "break-word" }} aria-hidden="true">
            {chapterText.substring(tokens[visibleTokens[visibleTokens.length - 1].index].end, visibleRange?.end ?? chapterText.length)}
          </span>
        )}
      </div>
      {enableParticleTrails && (
        <CaretTrail ref={caretTrailRef} particles={particlePool.current} textContainerRef={containerRef} />
      )}
    </>
  );
});

function resolveWordOpacity(wordIndex: number, currentWordIndex: number, shouldFade: boolean) {
  if (!shouldFade) return 1;
  const distance = Math.abs(wordIndex - currentWordIndex);
  if (distance > 80) return 0.15;
  if (distance > 36) return 0.35;
  if (distance > 12) return 0.62;
  return 1;
}

function lowerBoundTokenStart(tokens: TokenizedWord[], target: number) {
  let low = 0;
  let high = tokens.length;

  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (tokens[mid].start < target) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  return low;
}

const Word = memo(
  forwardRef<
    HTMLSpanElement,
    {
      index: number;
      token: TokenizedWord;
      state: WordTypingState | undefined;
      isCurrent: boolean;
      isCompleted: boolean;
      isUpcoming: boolean;
      opacity: number;
      compareOptions?: { ignoredCharacters?: ReadonlySet<string> };
      hasClickHandler?: boolean;
      interactionMode?: InteractionMode;
      smoothCaret?: boolean;
      botCursorIndex?: number | null;
    }
  >(({ index, token, state, isCurrent, isCompleted, isUpcoming, opacity, compareOptions, hasClickHandler, interactionMode, smoothCaret, botCursorIndex }, ref) => {
    const botInThisWord = botCursorIndex !== null && botCursorIndex !== undefined && botCursorIndex >= token.start && botCursorIndex <= token.end;
    const hasNewline = token.separator.includes("\n");

    if (interactionMode === "read") {
      return (
        <span
          data-word-index={index}
          className={hasClickHandler ? "text-[var(--text-read)] transition hover:text-[var(--text)]" : "text-[var(--text-read)] transition"}
        >
          {token.word + token.separator}
        </span>
      );
    }

    if (isUpcoming && !botInThisWord) {
      return (
        <span
          data-word-index={index}
          className={hasClickHandler ? "text-[var(--text-muted)] transition hover:text-[var(--text)] cursor-text" : "text-[var(--text-muted)] transition hover:text-[var(--text)]"}
          style={{ opacity }}
        >
          {hasNewline ? (
            <>
              {token.word}
              <span className="typing-newline text-[var(--text-muted)]/60">↵</span>
              {token.separator}
            </>
          ) : (
            token.word + token.separator
          )}
        </span>
      );
    }

    if (isCompleted && !botInThisWord) {
      const isPerfect = state
        ? normalizeForCompare(state.typed, compareOptions?.ignoredCharacters) ===
        normalizeForCompare(token.word + token.separator, compareOptions?.ignoredCharacters)
        : true;

      if (isPerfect) {
        return (
          <span
            data-word-index={index}
            className={hasClickHandler ? "text-[var(--success)] transition hover:opacity-70 cursor-text" : "text-[var(--success)] transition hover:opacity-70"}
            style={{ opacity }}
          >
            {hasNewline ? (
              <>
                {token.word}
                <span className="typing-newline text-[var(--success)]">↵</span>
                {token.separator}
              </>
            ) : (
              token.word + token.separator
            )}
          </span>
        );
      }
    }

    return (
      <span
        ref={ref}
        data-word-index={index}
        className={hasClickHandler ? "transition duration-300 cursor-text" : "transition duration-300"}
        style={{ opacity }}
      >
        {renderWordParts(
          token.word + token.separator,
          state?.typed ?? "",
          isCurrent,
          isCompleted,
          state?.skipped ?? false,
          compareOptions?.ignoredCharacters,
          smoothCaret,
          botCursorIndex !== null && botCursorIndex !== undefined && botCursorIndex >= token.start && botCursorIndex <= token.end ? Math.floor(botCursorIndex) - token.start : null,
        )}
      </span>
    );
  }));

const CaretTrail = memo(forwardRef(({ particles, textContainerRef }: { particles: any[], textContainerRef: React.RefObject<HTMLDivElement> }, ref) => {
  const particlesRef = useRef(particles);
  particlesRef.current = particles;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const animationFrameId = useRef<number>(0);
  const isLoopRunning = useRef(false);
  const lastFrameTime = useRef(0);
  const hasEllipse = useRef<boolean | null>(null);
  const heartSpritesRef = useRef<HTMLCanvasElement[]>([]);
  const snowSpritesRef = useRef<HTMLCanvasElement[]>([]);
  const dprRef = useRef(Math.min(window.devicePixelRatio || 1, 2));



  useEffect(() => {
    const dpr = dprRef.current;
    const colors = ["#f43f5e", "#fb7185"];
    heartSpritesRef.current = colors.map(color => {
      const c = document.createElement("canvas");
      const baseSize = 32;
      c.width = baseSize * dpr;
      c.height = baseSize * dpr;
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.scale(dpr, dpr);
        const x = baseSize / 2;
        const y = 0;
        const size = baseSize;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(x, y + size / 4);
        ctx.bezierCurveTo(x, y, x - size / 2, y, x - size / 2, y + size / 4);
        ctx.bezierCurveTo(x - size / 2, y + size / 2, x, y + size * 0.8, x, y + size);
        ctx.bezierCurveTo(x, y + size * 0.8, x + size / 2, y + size / 2, x + size / 2, y + size / 4);
        ctx.bezierCurveTo(x + size / 2, y, x, y, x, y + size / 4);
        ctx.fill();
      }
      return c;
    });

    const snowColors = ["#f8fafc", "#bae6fd"];
    snowSpritesRef.current = snowColors.map((color) => {
      const baseSize = 32;
      const c = document.createElement("canvas");
      c.width = baseSize * dpr;
      c.height = baseSize * dpr;
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.scale(dpr, dpr);
        ctx.translate(baseSize / 2, baseSize / 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.0;
        ctx.lineCap = "round";
        const r = baseSize * 0.42;
        ctx.beginPath();
        for (let branch = 0; branch < 6; branch++) {
          ctx.moveTo(0, 0);
          ctx.lineTo(0, -r);
          ctx.moveTo(0, -r * 0.5);
          ctx.lineTo(-r * 0.25, -r * 0.65);
          ctx.moveTo(0, -r * 0.5);
          ctx.lineTo(r * 0.25, -r * 0.65);
          ctx.rotate(Math.PI / 3);
        }
        ctx.stroke();
      }
      return c;
    });
  }, []);

  const render = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) { isLoopRunning.current = false; return; }

    // Cache the 2D context on first successful retrieval
    if (!ctxRef.current) {
      ctxRef.current = canvas.getContext("2d");
    }
    const ctx = ctxRef.current;
    if (!ctx) { isLoopRunning.current = false; return; }

    if (hasEllipse.current === null) {
      hasEllipse.current = typeof ctx.ellipse === "function";
    }

    const dpr = dprRef.current;

    // Get the viewport-relative position of the text container
    // Reading this every frame correctly tracks CSS transitions and native scrolling
    // without manual event listeners. Modern browsers optimize this read.
    const parent = textContainerRef.current;
    if (!parent) { isLoopRunning.current = false; return; }

    const rect = parent.getBoundingClientRect();
    const parentViewportTop = rect.top;
    const parentViewportLeft = rect.left;

    const currentParticles = particlesRef.current;
    const len = currentParticles.length;

    // First pass: check if we even need to clear and draw
    let activeInViewport = false;
    for (let i = 0; i < len; i++) {
      if (currentParticles[i].active) {
        activeInViewport = true;
        break;
      }
    }

    if (!activeInViewport) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      isLoopRunning.current = false;
      animationFrameId.current = 0;
      return;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let hasActiveNow = false;
    let lastMode = "";
    ctx.globalCompositeOperation = "source-over";

    // Pre-compute viewport bounds for culling (constant across all particles)
    const vw = canvas.width / dpr;
    const vh = canvas.height / dpr;

    const now = performance.now();
    let dt = lastFrameTime.current === 0 ? 1 : (now - lastFrameTime.current) / 16.666;
    if (dt > 10) dt = 10;
    if (dt < 0.1) dt = 1;

    for (let i = 0; i < len; i++) {
      const p = currentParticles[i];
      if (!p.active) continue;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.gravity) p.vy += p.gravity * dt;
      if (p.isSnow) p.rotation += p.rotSpeed * dt;
      p.life -= p.decay * dt;

      if (p.life <= 0) {
        p.active = false;
        continue;
      }

      hasActiveNow = true;

      const drawX = p.x + parentViewportLeft;
      const drawY = p.y + parentViewportTop;

      if (drawX < -50 || drawX > vw + 50 || drawY < -50 || drawY > vh + 50) {
        continue;
      }

      if (p.isWater) {
        if (lastMode !== "source-over") {
          ctx.globalCompositeOperation = "source-over";
          lastMode = "source-over";
        }

        const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
        const stretch = p.isPill ? Math.max(1.8, speed * 0.6) : 1;
        const angle = Math.atan2(p.vy, p.vx) || 0;

        const radiusX = Math.max(0.5, p.size * stretch);
        const radiusY = Math.max(0.5, p.size * (p.isPill ? 0.6 : 1.0));

        const baseAlpha = p.isPill ? 0.45 : 0.8;
        ctx.globalAlpha = Math.max(0, p.life * baseAlpha);
        ctx.fillStyle = p.color;

        ctx.beginPath();
        if (hasEllipse.current) {
          ctx.ellipse(drawX, drawY, radiusX, radiusY, angle, 0, Math.PI * 2);
        } else {
          ctx.arc(drawX, drawY, radiusX, 0, Math.PI * 2);
        }
        ctx.fill();

        ctx.beginPath();
        ctx.fillStyle = "#ffffff";
        ctx.globalAlpha = Math.max(0, p.life * (p.isPill ? 0.35 : 0.7));
        const highlightSize = Math.max(0.2, p.size * 0.4);
        ctx.arc(drawX - p.size * 0.15, drawY - p.size * 0.15, highlightSize, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.isSnow) {
        // Draw pre-rendered crystal star/flakes
        if (lastMode !== "source-over") {
          ctx.globalCompositeOperation = "source-over";
          lastMode = "source-over";
        }

        const spriteIdx = p.color === "#f8fafc" ? 0 : 1;
        const sprite = snowSpritesRef.current[spriteIdx];
        if (sprite) {
          const drawSize = p.size * 4.2;
          ctx.globalAlpha = Math.max(0, p.life * 0.85);
          ctx.save();
          ctx.translate(drawX, drawY);
          ctx.rotate((p.rotation * Math.PI) / 180);
          ctx.drawImage(sprite, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
          ctx.restore();
        }
      } else if (p.isHeart) {
        if (lastMode !== "source-over") {
          ctx.globalCompositeOperation = "source-over";
          lastMode = "source-over";
        }

        ctx.globalAlpha = Math.max(0, p.life * 0.65);

        const size = p.size * 2.5;
        const spriteIdx = p.color === "#f43f5e" ? 0 : 1;
        const sprite = heartSpritesRef.current[spriteIdx];
        if (sprite) {
          ctx.drawImage(sprite, drawX - size / 2, drawY - size / 2, size, size);
        }
      } else {
        // Nebula / Cosmic Glow
        if (lastMode !== "lighter") {
          ctx.globalCompositeOperation = "lighter";
          lastMode = "lighter";
        }

        ctx.globalAlpha = Math.max(0, p.life * 0.45);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(drawX, drawY, Math.max(0.1, p.size * 2.2), 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = Math.max(0, p.life * 0.9);
        ctx.beginPath();
        ctx.arc(drawX, drawY, Math.max(0.1, p.size * 0.8), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Reset for next frame/other drawing
    ctx.globalAlpha = 1;
    if (lastMode !== "source-over") {
      ctx.globalCompositeOperation = "source-over";
    }

    if (hasActiveNow) {
      lastFrameTime.current = now;
      animationFrameId.current = requestAnimationFrame(render);
    } else {
      isLoopRunning.current = false;
      animationFrameId.current = 0;
    }
  }, []);

  useImperativeHandle(ref, () => ({
    wake: () => {
      // Only restart if the loop is genuinely dead.
      // Check both the flag AND whether a frame was produced recently.
      // If the loop claims to be running but hasn't produced a frame in 100ms,
      // it's stale (race condition on mount), so force-restart.
      const loopAlive = isLoopRunning.current && (performance.now() - lastFrameTime.current < 100);
      if (!loopAlive) {
        if (animationFrameId.current) cancelAnimationFrame(animationFrameId.current);
        isLoopRunning.current = true;
        animationFrameId.current = requestAnimationFrame(render);
      }
    }
  }));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      dprRef.current = dpr;
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      // Invalidate cached context on resize since buffer dimensions changed
      ctxRef.current = null;
    };

    resize();
    window.addEventListener("resize", resize, { passive: true });

    return () => {
      window.removeEventListener("resize", resize);
      if (animationFrameId.current) cancelAnimationFrame(animationFrameId.current);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 pointer-events-none"
      style={{ zIndex: 9999 }}
    />
  );
}));

function BotCaret({ atWordEnd = false }: { atWordEnd?: boolean }) {
  return (
    <span className="typing-bot-caret pointer-events-none absolute -left-[1px] top-[8%] z-50 h-[84%] w-[2.5px] rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)] transition-all duration-100">
      <span className={cn(
        "typing-bot-label absolute -top-3.5 left-1/2 -translate-x-1/2 rounded bg-amber-400 px-1 py-0 text-[8px] font-bold leading-tight text-zinc-950 shadow-sm",
        atWordEnd && "typing-bot-end-label hidden",
      )}>
        BOT
      </span>
    </span>
  );
}

function renderWordParts(
  expected: string,
  typed: string,
  current: boolean,
  completed: boolean,
  skipped: boolean,
  ignoredCharacters?: ReadonlySet<string>,
  smoothCaret = false,
  botCursorOffset: number | null = null,
) {
  const expectedChars = Array.from(expected);
  const typedChars = Array.from(typed);
  const output: JSX.Element[] = [];
  const cursorIndex = current ? typedChars.length : -1;
  const botIdx = botCursorOffset !== null ? Math.floor(botCursorOffset) : -1;

  for (let index = 0; index < expectedChars.length; index += 1) {
    const expectedChar = expectedChars[index];
    const typedChar = typedChars[index];

    // Inline class resolution avoids expensive twMerge parsing per character.
    // "relative" is prepended directly since there are no Tailwind conflicts to resolve.
    let charClass: string;
    let isMistypedSpace = false;
    let isMistypedNewline = false;
    if (typedChar !== undefined) {
      const correct = charactersMatch(expectedChar, typedChar, ignoredCharacters);
      if (correct) {
        charClass = "relative text-[var(--success)]";
      } else {
        isMistypedSpace = expectedChar === " ";
        isMistypedNewline = expectedChar === "\n";
        charClass = isMistypedSpace
          ? "typing-space-error relative rounded-[3px] bg-[var(--danger)]/30 text-[var(--danger)]"
          : "typing-error-underline relative text-[var(--danger)] underline decoration-[var(--danger)]/75 decoration-2 underline-offset-4";
      }
    } else if (skipped) {
      charClass = "typing-skipped relative text-[var(--text-muted)]/60 line-through";
    } else if (completed) {
      charClass = "relative text-[var(--text-muted)]";
    } else if (current) {
      charClass = "relative text-[var(--text)]";
    } else {
      charClass = "relative text-[var(--text-muted)]";
    }

    output.push(
      <span key={index} className={charClass}>
        {!smoothCaret && index === cursorIndex && (
          <span
            className="typing-caret absolute -left-[0.5px] top-[10%] h-[80%] w-[2px] animate-pulse bg-[var(--accent)]"
          />
        )}
        {index === botIdx && <BotCaret />}
        {isMistypedSpace && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[0.75em] font-bold text-[var(--danger)] select-none" aria-hidden="true">
            ·
          </span>
        )}
        {expectedChar === "\n" && (
          <span
            className={cn(
              "typing-newline pointer-events-none select-none text-[0.75em] font-sans",
              isMistypedNewline
                ? "typing-newline-error rounded-[3px] bg-[var(--danger)]/25 px-0.5 font-bold text-[var(--danger)]"
                : current && index === cursorIndex
                  ? "text-[var(--accent)] opacity-85"
                  : "opacity-35",
            )}
            aria-hidden="true"
          >
            ↵
          </span>
        )}
        {expectedChar}
      </span>
    );
  }

  if (cursorIndex === expectedChars.length) {
    output.push(
      <span key="cursor-end" className="relative">
        {!smoothCaret && (
          <span
            className="typing-caret absolute -left-[0.5px] top-[10%] z-50 h-[80%] w-[2px] animate-pulse bg-[var(--accent)]"
          />
        )}
        {botIdx === expectedChars.length && <BotCaret atWordEnd />}
      </span>
    );
  } else if (botIdx === expectedChars.length) {
    output.push(
      <span key="bot-cursor-end" className="relative">
        <BotCaret atWordEnd />
      </span>
    );
  }

  return output;
}
