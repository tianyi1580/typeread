import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "../../lib/utils";

interface KaylieSpeechBubbleProps {
  /** The message to display. */
  message: string;
  /** Auto-dismiss after this many milliseconds. 0 = no auto-dismiss. */
  duration?: number;
  /** Called when the bubble dismisses (either by timer or click). */
  onDismiss?: () => void;
  /** Position of the tail relative to the bubble. */
  tailPosition?: "bottom-left" | "bottom-center" | "left" | "top-center";
  /** Additional CSS classes on the outer wrapper. */
  className?: string;
  /** Max width of the bubble in px. */
  maxWidth?: number;
}

/**
 * Glassmorphic floating speech bubble for Kaylie.
 * Auto-dismisses after `duration` ms and animates in/out.
 */
export function KaylieSpeechBubble({
  message,
  duration = 4000,
  onDismiss,
  tailPosition = "bottom-center",
  className,
  maxWidth = 260,
}: KaylieSpeechBubbleProps) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (duration <= 0) return;
    const timer = setTimeout(() => {
      setVisible(false);
    }, duration);
    return () => clearTimeout(timer);
  }, [duration, message]);

  const handleExitComplete = () => {
    if (!visible) {
      onDismiss?.();
    }
  };

  const tailClasses = {
    "bottom-left": "left-5 -bottom-[7px] rotate-45",
    "bottom-center": "left-1/2 -translate-x-1/2 -bottom-[7px] rotate-45",
    "left": "top-1/2 -translate-y-1/2 -left-[7px] rotate-45",
    "top-center": "left-1/2 -translate-x-1/2 -top-[7px] rotate-45",
  };

  return (
    <AnimatePresence onExitComplete={handleExitComplete}>
      {visible && (
        <motion.div
          initial={{ opacity: 0, scale: 0.85, y: 6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.85, y: 6 }}
          transition={{ type: "spring", damping: 22, stiffness: 300 }}
          onClick={() => setVisible(false)}
          className={cn(
            "relative cursor-pointer rounded-2xl border border-white/15 bg-[color-mix(in_srgb,var(--panel)_88%,transparent)] px-4 py-3 text-sm leading-relaxed text-[var(--text)] shadow-[0_8px_32px_rgba(0,0,0,0.2)] backdrop-blur-2xl",
            className,
          )}
          style={{ maxWidth }}
        >
          {message}
          {/* Tail / pointer */}
          <div
            className={cn(
              "absolute h-3.5 w-3.5 border-b border-r border-white/15 bg-[color-mix(in_srgb,var(--panel)_88%,transparent)]",
              tailClasses[tailPosition],
            )}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
