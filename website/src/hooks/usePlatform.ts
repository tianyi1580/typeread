import { useMemo } from "react";

export type Platform = "macos" | "windows" | "other";

export function detectPlatform(): Platform {
  if (typeof navigator === "undefined") {
    return "macos";
  }

  const nav = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const raw = (nav.userAgentData?.platform || navigator.platform || navigator.userAgent || "").toLowerCase();

  if (raw.includes("win")) {
    return "windows";
  }
  if (raw.includes("mac") || raw.includes("iphone") || raw.includes("ipad")) {
    return "macos";
  }
  return "other";
}

export function usePlatform(): Platform {
  return useMemo(() => detectPlatform(), []);
}
