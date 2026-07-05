import { memo } from "react";
import { cn } from "../../lib/utils";
import type { KaylieMood } from "./kaylie-dialogue";

import idleImg from "../../assets/kaylie/idle.png";
import excitedImg from "../../assets/kaylie/excited.png";
import encouragingImg from "../../assets/kaylie/encouraging.png";
import sleepingImg from "../../assets/kaylie/sleeping.png";

/**
 * Size presets for the Kaylie avatar.
 */
const SIZE_MAP = {
  sm: 48,
  md: 80,
  lg: 144,
  xl: 220,
} as const;

export type KaylieSize = keyof typeof SIZE_MAP;

interface KaylieAvatarProps {
  /** Current mood / expression. */
  mood?: KaylieMood;
  /** Size preset. */
  size?: KaylieSize;
  /** Enable idle breathing & bobbing animations. */
  animated?: boolean;
  /** Additional CSS classes. */
  className?: string;
}

/**
 * High-quality avatar for Kaylie, TypeRead's white cat mascot.
 * Uses professionally generated transparent PNG assets with CSS keyframe animations.
 */
export const KaylieAvatar = memo(function KaylieAvatar({
  mood = "idle",
  size = "md",
  animated = true,
  className,
}: KaylieAvatarProps) {
  const px = SIZE_MAP[size];

  // Map mood to the corresponding asset
  const getAsset = () => {
    switch (mood) {
      case "excited":
        return excitedImg;
      case "encouraging":
        return encouragingImg;
      case "sleeping":
        return sleepingImg;
      case "happy":
      case "proud":
      case "thinking":
      case "idle":
      default:
        return idleImg;
    }
  };

  return (
    <div
      className={cn("inline-flex shrink-0 select-none items-center justify-center", className)}
      style={{ width: px, height: px }}
    >
      <img
        src={getAsset()}
        alt={`Kaylie the cat (${mood})`}
        className={cn(
          "w-full h-full object-contain pointer-events-none drop-shadow-[0_4px_12px_rgba(0,0,0,0.15)]",
          animated && mood !== "sleeping" && "kaylie-breathe",
          animated && mood === "sleeping" && "kaylie-sleep-bob",
        )}
      />
    </div>
  );
});


/* ─── Helpers ─── */

interface EyeProps {
  cy: number;
  rx: number;
  ry: number;
  irisR: number;
  pupilR: number;
  highlightR: number;
  pupilOffsetX: number;
  pupilOffsetY: number;
  closed: boolean;
}

function getEyeProps(mood: KaylieMood): EyeProps {
  const base: EyeProps = {
    cy: 90,
    rx: 10,
    ry: 11,
    irisR: 6.5,
    pupilR: 3.5,
    highlightR: 2,
    pupilOffsetX: 0,
    pupilOffsetY: 0,
    closed: false,
  };

  switch (mood) {
    case "happy":
      return { ...base, ry: 9, pupilOffsetY: 1 };
    case "excited":
      return { ...base, rx: 11, ry: 12, irisR: 7, pupilR: 4, highlightR: 2.5 };
    case "thinking":
      return { ...base, pupilOffsetX: 3, pupilOffsetY: -2 };
    case "sleeping":
      return { ...base, closed: true };
    case "proud":
      return { ...base, ry: 9, pupilOffsetY: 1 };
    case "encouraging":
      return { ...base, ry: 12, pupilR: 4, irisR: 7 };
    default:
      return base;
  }
}

function getMouthPath(mood: KaylieMood): string {
  switch (mood) {
    case "happy":
    case "proud":
      // Wide smile
      return "M 93 110 Q 100 117 107 110";
    case "excited":
      // Open-mouth smile
      return "M 92 109 Q 100 120 108 109";
    case "encouraging":
      // Gentle reassuring smile
      return "M 95 110 Q 100 114 105 110";
    case "sleeping":
      // Peaceful flat line with slight curve
      return "M 95 110 Q 100 112 105 110";
    case "thinking":
      // Slight pout / offset
      return "M 95 111 Q 100 113 104 110";
    default:
      // Neutral gentle smile
      return "M 95 110 Q 100 114 105 110";
  }
}

function StarSparkle({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  // Simple 4-point star
  return (
    <path
      d={`M ${cx} ${cy - r} L ${cx + r * 0.35} ${cy - r * 0.35} L ${cx + r} ${cy} L ${cx + r * 0.35} ${cy + r * 0.35} L ${cx} ${cy + r} L ${cx - r * 0.35} ${cy + r * 0.35} L ${cx - r} ${cy} L ${cx - r * 0.35} ${cy - r * 0.35} Z`}
      fill="var(--accent, #8aadf4)"
      opacity="0.7"
    />
  );
}
