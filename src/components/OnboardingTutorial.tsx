import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Button } from "./ui/button";
import { useAppStore } from "../store/app-store";

export function triggerOnboardingReplay() {
  localStorage.removeItem("typeread_tutorial_completed");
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
  const checkIntervalRef = useRef<number | null>(null);

  const activeTab = useAppStore((state) => state.activeTab);
  const setActiveTab = useAppStore((state) => state.setActiveTab);

  useEffect(() => {
    const hasSeenTutorial = localStorage.getItem("typeread_tutorial_completed");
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
    localStorage.setItem("typeread_tutorial_completed", "true");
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
      if (rect) {
        setTargetRect(rect);
      }
      if (cardRef.current) {
        const h = cardRef.current.getBoundingClientRect().height;
        if (h > 40) {
          setCardHeight(h);
        }
      }
    };

    updateRect();
    checkIntervalRef.current = window.setInterval(updateRect, 180);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        completeTutorial();
      } else if (event.key === "Enter" || event.key === "ArrowRight") {
        event.preventDefault();
        handleNext();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      if (checkIntervalRef.current) {
        clearInterval(checkIntervalRef.current);
      }
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [step, activeTab, setActiveTab, completeTutorial, handleNext]);

  if (!step || !targetRect) return null;

  const padding = 10;
  const spotlightX = targetRect.left - padding;
  const spotlightY = targetRect.top - padding;
  const spotlightW = targetRect.width + padding * 2;
  const spotlightH = targetRect.height + padding * 2;

  const cardWidth = 340;
  const screenHeight = window.innerHeight;
  const screenWidth = window.innerWidth;

  let cardX = targetRect.left + targetRect.width / 2 - cardWidth / 2;
  if (cardX < 20) cardX = 20;
  if (cardX + cardWidth > screenWidth - 20) cardX = screenWidth - 20 - cardWidth;

  const spaceBelow = screenHeight - targetRect.bottom;
  const placeAbove = spaceBelow < cardHeight + 40 && targetRect.top > cardHeight + 32;
  const arrowDirection: "up" | "down" = placeAbove ? "down" : "up";
  const cardY = placeAbove
    ? Math.max(16, targetRect.top - padding - cardHeight - 16)
    : Math.min(screenHeight - cardHeight - 16, targetRect.bottom + padding + 16);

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
        className="pointer-events-auto rounded-[26px] border border-[var(--border)] bg-[var(--panel-popout)] p-6 shadow-2xl backdrop-blur-2xl"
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
