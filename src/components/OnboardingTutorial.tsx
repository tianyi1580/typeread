import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Button } from "./ui/button";
import { useAppStore } from "../store/app-store";

const TUTORIAL_STORAGE_KEY = "typeread_tutorial_completed";
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function safeGetStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore SecurityError / QuotaExceededError in restricted or full storage environments.
  }
}

function safeRemoveStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore SecurityError in restricted storage environments.
  }
}

export function triggerOnboardingReplay() {
  safeRemoveStorage(TUTORIAL_STORAGE_KEY);
  window.dispatchEvent(new CustomEvent("typeread:replay-tutorial"));
}

/**
 * Spotlight onboarding overlay guiding first-time users directly to typing,
 * importing books, and keyboard navigation.
 */
export function OnboardingTutorial() {
  const [step, setStep] = useState<1 | 2 | 3 | null>(null);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const [cardHeight, setCardHeight] = useState(210);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const skipButtonRef = useRef<HTMLButtonElement | null>(null);
  const checkIntervalRef = useRef<number | null>(null);

  const activeTab = useAppStore((state) => state.activeTab);
  const setActiveTab = useAppStore((state) => state.setActiveTab);

  useEffect(() => {
    const hasSeenTutorial = safeGetStorage(TUTORIAL_STORAGE_KEY);
    if (!hasSeenTutorial) {
      setStep(1);
    }

    const handleReplay = () => {
      setActiveTab("library");
      setStep(1);
    };

    window.addEventListener("typeread:replay-tutorial", handleReplay);
    return () => window.removeEventListener("typeread:replay-tutorial", handleReplay);
  }, [setActiveTab]);

  const completeTutorial = useCallback(() => {
    safeSetStorage(TUTORIAL_STORAGE_KEY, "true");
    setStep(null);
  }, []);

  const handleNext = useCallback(() => {
    if (step === 1) {
      setStep(2);
    } else if (step === 2) {
      setStep(3);
    } else {
      completeTutorial();
    }
  }, [completeTutorial, step]);

  const isOverlayVisible = Boolean(step && targetRect);

  useEffect(() => {
    if (isOverlayVisible) {
      document.documentElement.dataset.tutorialOpen = "true";
      const focusTimer = window.setTimeout(() => {
        const card = cardRef.current;
        if (card && !card.contains(document.activeElement)) {
          card.focus();
        }
      }, 15);
      return () => {
        window.clearTimeout(focusTimer);
        delete document.documentElement.dataset.tutorialOpen;
      };
    } else {
      delete document.documentElement.dataset.tutorialOpen;
    }
    return () => {
      delete document.documentElement.dataset.tutorialOpen;
    };
  }, [isOverlayVisible]);

  useEffect(() => {
    if (!step) {
      if (checkIntervalRef.current) {
        clearInterval(checkIntervalRef.current);
      }
      setTargetRect(null);
      return;
    }

    if ((step === 1 || step === 2) && activeTab !== "library") {
      setActiveTab("library");
    }

    const resolveTargetElement = () => {
      const candidates =
        step === 1
          ? ["tutorial-welcome-spotlight", "tutorial-import-btn", "tutorial-import-empty-btn"]
          : step === 2
            ? ["tutorial-import-btn", "tutorial-import-empty-btn", "tutorial-tips-btn-header"]
            : ["tutorial-nav-pills", "tutorial-menu-button"];

      for (const id of candidates) {
        const el = document.getElementById(id);
        if (el) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            return rect;
          }
        }
      }
      return null;
    };

    const updateRect = () => {
      const rect = resolveTargetElement();
      setTargetRect((prev) => {
        if (!rect) {
          return prev === null ? prev : null;
        }
        if (
          prev &&
          Math.abs(prev.left - rect.left) < 0.5 &&
          Math.abs(prev.top - rect.top) < 0.5 &&
          Math.abs(prev.width - rect.width) < 0.5 &&
          Math.abs(prev.height - rect.height) < 0.5
        ) {
          return prev;
        }
        return rect;
      });
      if (cardRef.current) {
        const h = cardRef.current.getBoundingClientRect().height;
        if (h > 40) {
          setCardHeight((prev) => (Math.abs(prev - h) < 0.5 ? prev : h));
        }
      }
    };

    updateRect();
    checkIntervalRef.current = window.setInterval(updateRect, 180);
    window.addEventListener("resize", updateRect);
    window.addEventListener("scroll", updateRect, true);

    return () => {
      if (checkIntervalRef.current) {
        clearInterval(checkIntervalRef.current);
      }
      window.removeEventListener("resize", updateRect);
      window.removeEventListener("scroll", updateRect, true);
    };
  }, [step, activeTab, setActiveTab]);

  useEffect(() => {
    if (!isOverlayVisible) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        completeTutorial();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        handleNext();
      } else if (event.key === "Enter") {
        if (skipButtonRef.current && event.target === skipButtonRef.current) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        handleNext();
      } else if (event.key === "Tab") {
        const card = cardRef.current;
        if (!card) return;
        const focusable = Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
          (el) => el.offsetParent !== null || el === document.activeElement,
        );
        if (focusable.length === 0) {
          event.preventDefault();
          card.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;

        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) {
          if (active === first || !card.contains(active)) {
            last.focus();
          } else {
            const idx = focusable.indexOf(active as HTMLElement);
            focusable[idx > 0 ? idx - 1 : focusable.length - 1].focus();
          }
        } else {
          if (active === last || !card.contains(active)) {
            first.focus();
          } else {
            const idx = focusable.indexOf(active as HTMLElement);
            focusable[idx >= 0 && idx < focusable.length - 1 ? idx + 1 : 0].focus();
          }
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOverlayVisible, completeTutorial, handleNext]);

  if (!step || !targetRect) return null;

  const padding = 10;
  const spotlightX = targetRect.left - padding;
  const spotlightY = targetRect.top - padding;
  const spotlightW = targetRect.width + padding * 2;
  const spotlightH = targetRect.height + padding * 2;

  const screenHeight = window.innerHeight;
  const screenWidth = window.innerWidth;
  const cardWidth = Math.max(220, Math.min(340, screenWidth - 32));
  const horizontalMargin = Math.max(12, Math.min(20, Math.floor((screenWidth - cardWidth) / 2)));

  let cardX = targetRect.left + targetRect.width / 2 - cardWidth / 2;
  if (cardX < horizontalMargin) cardX = horizontalMargin;
  if (cardX + cardWidth > screenWidth - horizontalMargin) {
    cardX = screenWidth - horizontalMargin - cardWidth;
  }

  const spaceBelow = screenHeight - targetRect.bottom;
  const placeAbove = spaceBelow < cardHeight + 40 && targetRect.top > cardHeight + 32;
  const arrowDirection: "up" | "down" = placeAbove ? "down" : "up";
  const rawCardY = placeAbove
    ? targetRect.top - padding - cardHeight - 16
    : targetRect.bottom + padding + 16;
  const cardY = Math.max(16, Math.min(screenHeight - cardHeight - 16, rawCardY));

  let arrowX = targetRect.left + targetRect.width / 2 - cardX;
  if (arrowX < 28) arrowX = 28;
  if (arrowX > cardWidth - 28) arrowX = cardWidth - 28;

  const stepContent = {
    1: {
      title: "Start Typing Right Away",
      body: "Jump straight into the welcome guide or your active book to feel smooth-caret literature typing—progress saves automatically on every word.",
    },
    2: {
      title: "Bring Your Own Books",
      body: "Import DRM-free EPUB, Markdown, TXT, or PDF files anytime—or simply drag and drop files anywhere into the window.",
    },
    3: {
      title: "Practice, Analytics & ⌘K",
      body: "Switch between Practice tests, key-by-key Heatmaps, and Achievements from the header—or press ⌘K anywhere to jump instantly.",
    },
  }[step];

  return (
    <div className="pointer-events-none fixed inset-0 z-[9999]">
      <svg className="pointer-events-auto absolute inset-0 h-full w-full cursor-default" onClick={completeTutorial}>
        <defs>
          <mask id="tutorial-spotlight-mask">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            <rect
              x={spotlightX}
              y={spotlightY}
              width={spotlightW}
              height={spotlightH}
              rx={20}
              ry={20}
              fill="black"
            />
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(10, 10, 15, 0.72)"
          mask="url(#tutorial-spotlight-mask)"
          className="backdrop-blur-[2px] transition-all duration-300"
        />
      </svg>

      <motion.div
        initial={false}
        animate={{
          left: spotlightX,
          top: spotlightY,
          width: spotlightW,
          height: spotlightH,
        }}
        transition={{ type: "spring", stiffness: 260, damping: 28 }}
        className="pointer-events-none absolute rounded-[20px] border-2 border-[var(--accent)] shadow-[0_0_24px_var(--accent-soft)]"
      />

      <motion.div
        ref={cardRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={stepContent.title}
        initial={{ opacity: 0, scale: 0.96, y: arrowDirection === "up" ? 10 : -10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96 }}
        transition={{ duration: 0.2, ease: "easeOut" }}
        style={{
          position: "absolute",
          left: cardX,
          top: cardY,
          width: cardWidth,
        }}
        className="pointer-events-auto rounded-[26px] border border-[var(--border)] bg-[var(--panel-popout)] p-6 shadow-2xl outline-none backdrop-blur-2xl"
      >
        <div
          style={{ left: arrowX }}
          className={`absolute h-3.5 w-3.5 -translate-x-1/2 rotate-45 border-[var(--border)] bg-[var(--panel-popout)] ${
            arrowDirection === "up" ? "-top-[8px] border-l border-t" : "-bottom-[8px] border-b border-r"
          }`}
        />

        <div className="flex items-center justify-between">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--accent)]">
            Step {step} of 3
          </p>
          <div className="flex gap-1.5">
            {[1, 2, 3].map((idx) => (
              <span
                key={idx}
                className={`h-1.5 rounded-full transition-all ${
                  idx === step ? "w-4 bg-[var(--accent)]" : "w-1.5 bg-[var(--border)]"
                }`}
              />
            ))}
          </div>
        </div>

        <h3 className="mt-2.5 text-lg font-semibold tracking-tight text-[var(--text)]">{stepContent.title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">{stepContent.body}</p>

        <div className="mt-5 flex items-center justify-between">
          <button
            ref={skipButtonRef}
            type="button"
            onClick={completeTutorial}
            className="text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
          >
            Skip tour
          </button>
          <Button onClick={handleNext} className="h-9 rounded-full px-5 text-xs font-semibold">
            {step < 3 ? "Next" : "Get Started"}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}
