import { useMemo } from "react";

export type Platform = "macos" | "windows" | "ios" | "other";

export function detectPlatform(): Platform {
  if (typeof navigator === "undefined") {
    return "macos";
  }

  const nav = navigator as Navigator & {
    userAgentData?: { platform?: string };
    maxTouchPoints?: number;
  };
  const ua = (navigator.userAgent || "").toLowerCase();
  const raw = (nav.userAgentData?.platform || navigator.platform || ua).toLowerCase();

  if (
    raw.includes("iphone") ||
    raw.includes("ipad") ||
    raw.includes("ipod") ||
    (raw.includes("mac") && (nav.maxTouchPoints ?? 0) > 1)
  ) {
    return "ios";
  }
  if (raw.includes("win")) {
    return "windows";
  }
  if (raw.includes("mac")) {
    return "macos";
  }
  return "other";
}

export function usePlatform(): Platform {
  return useMemo(() => detectPlatform(), []);
}
