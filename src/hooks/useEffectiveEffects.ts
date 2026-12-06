import { useEffect, useState } from "react";
import type { EffectsIntensity } from "../types";
import { useAppStore } from "../store/app-store";

/**
 * Resolves the effective visual effects intensity by combining the user's
 * saved `effectsIntensity` preference with the OS `prefers-reduced-motion` media query.
 */
export function useEffectiveEffects(): EffectsIntensity {
  const configured = useAppStore((state) => state.settings.effectsIntensity ?? "full");
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches);
    };
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, []);

  if (prefersReducedMotion) {
    return "off";
  }

  return configured;
}
