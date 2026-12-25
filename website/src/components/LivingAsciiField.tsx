import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { createNoise3D } from "simplex-noise";
import type { ShowcaseTheme } from "../config/themes";

interface LivingAsciiFieldProps {
  theme: ShowcaseTheme;
}

const DENSITY_RAMP = [" ", " ", "·", ".", ":", "-", "=", "+", "∘", "*", "◦", "░", "▒", "%"];
const CREST_GLYPHS = ["✦", "✧", "⊹", "*", "+", "∘"];
const ALPHA_BUCKETS = 8;

function parseColorToRgb(color: string): [number, number, number] {
  const c = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (hex) {
    const raw = hex[1];
    const full = raw.length === 3 ? raw.split("").map((ch) => ch + ch).join("") : raw;
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
    ];
  }
  const rgb = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)/i.exec(c);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return [44, 39, 31];
}

function contourGlyph(dx: number, dy: number): string {
  const angle = Math.atan2(dy, dx);
  const norm = ((angle / Math.PI) + 1) % 1;
  if (norm < 0.125 || norm >= 0.875) return "│";
  if (norm < 0.375) return "╱";
  if (norm < 0.625) return "─";
  return "╲";
}

/**
 * Low-CPU generative living ASCII margin tapestry:
 * - Domain-warped 3D simplex noise marbled endpaper currents in page margins
 * - Directional topographic iso-contour ribbons (─ │ ╱ ╲) and subtle crest glyphs
 * - Pointer-reactive ink ripples
 * - Completely halts requestAnimationFrame while above the hero threshold or when tab is hidden
 * - Quantizes fill alpha into buckets to minimize canvas state churn (~20fps)
 */
export function LivingAsciiField({ theme }: LivingAsciiFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const noise3D = createNoise3D();
    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const cellW = 12;
    const cellH = 18;
    const targetInterval = 1000 / 20;
    let lastFrameTime = 0;

    const pointer = { x: -9999, y: -9999, tx: -9999, ty: -9999, active: 0 };

    const getHeroThreshold = () => Math.max(360, height * 0.48);

    const shouldAnimate = () => !prefersReducedMotion && !document.hidden && window.scrollY > getHeroThreshold();

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.font = '500 12px "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (shouldAnimate()) {
        startLoop();
      } else if (prefersReducedMotion && window.scrollY > getHeroThreshold()) {
        drawFrame(performance.now());
      }
    };

    const drawFrame = (now: number) => {
      const scrollY = window.scrollY;
      const heroThreshold = getHeroThreshold();
      const fadeSpan = Math.max(260, height * 0.42);
      const rawFade = Math.max(0, Math.min(1, (scrollY - heroThreshold) / fadeSpan));
      const belowHeroAlpha = rawFade * rawFade * (3 - 2 * rawFade);

      ctx.clearRect(0, 0, width, height);
      if (belowHeroAlpha <= 0.005) return;

      pointer.x += (pointer.tx - pointer.x) * 0.14;
      pointer.y += (pointer.ty - pointer.y) * 0.14;

      const activeTheme = themeRef.current;
      const [inkR, inkG, inkB] = parseColorToRgb(activeTheme.text);
      const [accR, accG, accB] = parseColorToRgb(activeTheme.accent);
      const isLight = Boolean(activeTheme.isLight);

      const cols = Math.ceil(width / cellW) + 1;
      const rows = Math.ceil(height / cellH) + 1;

      const t = prefersReducedMotion ? 1.8 : now * 0.00032;
      const scrollPhase = scrollY * 0.0011;
      const scrollCellOffset = scrollY / cellH;

      const halfW = width * 0.5;
      const safeHalfCol = Math.min(width * 0.42, 545);
      const marginBand = Math.max(95, halfW - safeHalfCol);
      const maxMarginAlpha = isLight ? 0.42 : 0.38;

      const inkBuckets: Array<Array<[string, number, number]>> = Array.from(
        { length: ALPHA_BUCKETS },
        () => [],
      );
      const accentBuckets: Array<Array<[string, number, number]>> = Array.from(
        { length: ALPHA_BUCKETS },
        () => [],
      );

      for (let r = 0; r < rows; r++) {
        const y = r * cellH + cellH * 0.5;
        const worldRow = r + scrollCellOffset * 0.42;
        const ny = worldRow * 0.042;

        for (let c = 0; c < cols; c++) {
          const x = c * cellW + cellW * 0.5;
          const distFromCenter = Math.abs(x - halfW);

          let marginWeight = 0;
          if (distFromCenter > safeHalfCol - 90) {
            const m = Math.max(
              0,
              Math.min(1, (distFromCenter - (safeHalfCol - 90)) / (marginBand + 90)),
            );
            marginWeight = m * m * (3 - 2 * m);
          }

          const edgeRatio = distFromCenter / Math.max(1, halfW);
          if (edgeRatio > 0.78) {
            const edgeBoost = (edgeRatio - 0.78) / 0.22;
            marginWeight = Math.max(marginWeight, edgeBoost * edgeBoost * 0.92);
          }

          // Skip center reading column cells entirely for clean focus and lower CPU
          if (marginWeight < 0.04) continue;

          const nx = c * 0.038;
          const wx = noise3D(nx * 0.75, ny * 0.75, t * 0.55);
          const wy = noise3D(nx * 0.75 + 4.7, ny * 0.75 - 2.1, t * 0.55);

          const warpedX = nx + wx * 1.25;
          const warpedY = ny + wy * 1.25;

          const base = noise3D(warpedX, warpedY, t * 0.42 + scrollPhase * 0.35);
          const fine = noise3D(nx * 2.0 - wy * 0.55, ny * 2.0 + wx * 0.55, t * 0.72);
          const field = base * 0.74 + fine * 0.26;

          let rippleBoost = 0;
          if (pointer.active > 0 && !prefersReducedMotion) {
            const pdx = x - pointer.x;
            const pdy = y - pointer.y;
            const pDistSq = pdx * pdx + pdy * pdy;
            if (pDistSq < 25600) {
              const pDist = Math.sqrt(pDistSq);
              const wave = Math.sin(pDist * 0.085 - now * 0.0055);
              const falloff = 1 - pDist / 160;
              rippleBoost = wave * falloff * falloff * 0.85;
            }
          }

          const combined = field + rippleBoost * 0.45;

          let glyph = " ";
          let useAccent = false;
          let intensity = 0;

          const isContourA = Math.abs(combined - 0.16) < 0.034;
          const isContourB = Math.abs(combined + 0.26) < 0.028;

          if ((isContourA || isContourB) && marginWeight > 0.18) {
            const eps = 0.04;
            const gx =
              noise3D(warpedX + eps, warpedY, t * 0.42 + scrollPhase * 0.35) - base;
            const gy =
              noise3D(warpedX, warpedY + eps, t * 0.42 + scrollPhase * 0.35) - base;
            glyph = contourGlyph(gx, gy);
            intensity = 0.85;
            useAccent = isContourA && Math.abs(rippleBoost) > 0.15;
          } else if (combined > 0.52 && marginWeight > 0.24) {
            const crestIdx =
              Math.abs(Math.floor(combined * 19 + r * 3 + c * 5)) % CREST_GLYPHS.length;
            glyph = CREST_GLYPHS[crestIdx];
            intensity = 0.92;
            useAccent = true;
          } else {
            const norm = Math.max(0, Math.min(1, (combined + 0.65) / 1.35));
            const rampIdx = Math.floor(norm * (DENSITY_RAMP.length - 1));
            glyph = DENSITY_RAMP[rampIdx];
            intensity = norm;
          }

          if (rippleBoost > 0.28 && marginWeight > 0.12) {
            glyph = rippleBoost > 0.5 ? "✦" : "✧";
            intensity = 1;
            useAccent = true;
          }

          if (glyph === " ") continue;

          const finalAlpha = Math.min(
            0.78,
            maxMarginAlpha * marginWeight * (0.35 + intensity * 0.85) * belowHeroAlpha,
          );
          if (finalAlpha < 0.015) continue;

          const bucketIdx = Math.min(
            ALPHA_BUCKETS - 1,
            Math.max(0, Math.floor((finalAlpha / 0.78) * ALPHA_BUCKETS)),
          );
          if (useAccent) {
            accentBuckets[bucketIdx].push([glyph, x, y]);
          } else {
            inkBuckets[bucketIdx].push([glyph, x, y]);
          }
        }
      }

      for (let b = 0; b < ALPHA_BUCKETS; b++) {
        const items = inkBuckets[b];
        if (items.length === 0) continue;
        const alpha = (((b + 0.5) / ALPHA_BUCKETS) * 0.78).toFixed(3);
        ctx.fillStyle = `rgba(${inkR}, ${inkG}, ${inkB}, ${alpha})`;
        for (let i = 0; i < items.length; i++) {
          ctx.fillText(items[i][0], items[i][1], items[i][2]);
        }
      }

      for (let b = 0; b < ALPHA_BUCKETS; b++) {
        const items = accentBuckets[b];
        if (items.length === 0) continue;
        const alpha = Math.min(0.85, ((b + 0.5) / ALPHA_BUCKETS) * 0.78 * 1.25).toFixed(3);
        ctx.fillStyle = `rgba(${accR}, ${accG}, ${accB}, ${alpha})`;
        for (let i = 0; i < items.length; i++) {
          ctx.fillText(items[i][0], items[i][1], items[i][2]);
        }
      }
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const renderLoop = (now: number) => {
      rafId = 0;
      if (!shouldAnimate()) {
        ctx.clearRect(0, 0, width, height);
        return;
      }
      if (now - lastFrameTime >= targetInterval) {
        lastFrameTime = now;
        drawFrame(now);
      }
      rafId = window.requestAnimationFrame(renderLoop);
    };

    const startLoop = () => {
      if (rafId !== 0 || !shouldAnimate()) return;
      rafId = window.requestAnimationFrame(renderLoop);
    };

    const onScroll = () => {
      if (prefersReducedMotion) {
        drawFrame(performance.now());
        return;
      }
      if (shouldAnimate()) {
        startLoop();
      } else {
        stopLoop();
        ctx.clearRect(0, 0, width, height);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else if (shouldAnimate()) {
        startLoop();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      pointer.tx = e.clientX;
      pointer.ty = e.clientY;
      pointer.active = 1;
    };

    const onPointerLeave = () => {
      pointer.active = 0;
    };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibilityChange);

    if (shouldAnimate()) {
      startLoop();
    }

    return () => {
      stopLoop();
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [prefersReducedMotion]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
    />
  );
}
