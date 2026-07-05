import { useState, useCallback, useEffect, useRef } from "react";
import { cn } from "../../lib/utils";
import { KaylieAvatar, type KaylieSize } from "./KaylieAvatar";
import { KaylieSpeechBubble } from "./KaylieSpeechBubble";
import type { KaylieMood } from "./kaylie-dialogue";

interface KaylieWithDialogueProps {
  /** Current mood / expression. */
  mood?: KaylieMood;
  /** Size preset for the avatar. */
  size?: KaylieSize;
  /** Enable idle animations. */
  animated?: boolean;
  /** Dialogue line to display in a speech bubble. Empty string = no bubble. */
  dialogue?: string;
  /** How long the speech bubble stays visible (ms). 0 = indefinite. */
  duration?: number;
  /** Where the speech bubble appears relative to Kaylie. */
  bubblePosition?: "above" | "left" | "right";
  /** Called when the bubble auto-dismisses. */
  onDialogueDismiss?: () => void;
  /** Additional CSS classes on the outer wrapper. */
  className?: string;
  /** Whether to suppress the bubble entirely (e.g., during active typing). */
  silent?: boolean;
  /** Min interval between dialogue changes (ms) to prevent rapid-fire bubbles. */
  cooldown?: number;
}

/**
 * Kaylie avatar + optional floating speech bubble.
 *
 * The bubble is positioned relative to the avatar and auto-dismisses.
 * Pass `dialogue=""` or `silent` to hide the bubble.
 */
export function KaylieWithDialogue({
  mood = "idle",
  size = "md",
  animated = true,
  dialogue = "",
  duration = 4000,
  bubblePosition = "above",
  onDialogueDismiss,
  className,
  silent = false,
  cooldown = 8000,
}: KaylieWithDialogueProps) {
  const [activeDialogue, setActiveDialogue] = useState(dialogue);
  const lastShownAt = useRef(0);

  useEffect(() => {
    if (!dialogue || silent) {
      return;
    }

    const now = Date.now();
    if (now - lastShownAt.current < cooldown) {
      return;
    }

    lastShownAt.current = now;
    setActiveDialogue(dialogue);
  }, [dialogue, silent, cooldown]);

  const handleDismiss = useCallback(() => {
    setActiveDialogue("");
    onDialogueDismiss?.();
  }, [onDialogueDismiss]);

  const showBubble = !!activeDialogue && !silent;

  const wrapperLayout = {
    above: "flex-col-reverse items-center gap-2",
    left: "flex-row-reverse items-end gap-3",
    right: "flex-row items-end gap-3",
  };

  const tailPosition = {
    above: "bottom-center" as const,
    left: "left" as const,
    right: "left" as const,
  };

  return (
    <div className={cn("inline-flex", wrapperLayout[bubblePosition], className)}>
      {showBubble && (
        <KaylieSpeechBubble
          message={activeDialogue}
          duration={duration}
          onDismiss={handleDismiss}
          tailPosition={tailPosition[bubblePosition]}
        />
      )}
      <KaylieAvatar mood={mood} size={size} animated={animated} />
    </div>
  );
}
