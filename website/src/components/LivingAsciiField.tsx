import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { createNoise3D } from "simplex-noise";
import type { ShowcaseTheme } from "../config/themes";

interface LivingAsciiFieldProps {
  theme: ShowcaseTheme;
}

const DENSITY_RAMP = [" ", " ", "·", ".", ":", "-", "=", "+", "∘", "*", "◦", "░", "▒", "%"];
const CREST_GLYPHS = ["✦", "✧", "⊹", "*", "+", "∘"];
const LITERARY_WORDS = [
  "EX·LIBRIS",
  "GATSBY",
  "RHYTHM",
  "ODYSSEY",
  "FOLIO",
  "MEDITATIONS",
  "SHERLOCK",
  "STILLNESS",
  "CHAPTER",
  "KEYSTROKE",
  "PAPER",
  "LIGHT",
];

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
  const norm = ((angle / Math.PI) + 1) % 1; // 0..1
  if (norm < 0.125 || norm >= 0.875) return "│";
  if (norm < 0.375) return "╱";
  if (norm < 0.625) return "─";
  return "╲";
}

/**
 * Gallery-grade generative living ASCII art tapestry rendered on high-DPI canvas:
 * - Domain-warped 3D simplex noise marbled endpaper currents (ebru-inspired)
 * - Directional topographic iso-contour ribbons (─ │ ╱ ╲)
 * - Whispered literary concrete-poetry words emerging along margin currents
 * - Pointer-reactive concentric ink ripples
 * - Smart margin-focused readability mask: rich sculptural detail in the margins,
 *   whisper-quiet attenuation behind the central reading column
 * - Smoothly fades in below the Hero so the opening spread stays serene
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

    // Smooth pointer state
    const pointer = { x: -9999, y: -9999, tx: -9999, ty: -9999, active: 0 };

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
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave);

    let lastFrameTime = 0;
    const targetInterval = 1000 / 32; // Crisp ~32fps calligraphic cadence, super low CPU

    const renderFrame = (now: number) => {
      if (!prefersReducedMotion) {
        if (document.hidden || now - lastFrameTime < targetInterval) {
          rafId = window.requestAnimationFrame(renderFrame);
          return;
        }
      }
      lastFrameTime = now;

      const scrollY = window.scrollY;
      const heroThreshold = Math.max(360, height * 0.48);
      const fadeSpan = Math.max(260, height * 0.42);
      const rawFade = Math.max(0, Math.min(1, (scrollY - heroThreshold) / fadeSpan));
      // Smoothstep easing for graceful bloom below the hero
      const belowHeroAlpha = rawFade * rawFade * (3 - 2 * rawFade);

      ctx.clearRect(0, 0, width, height);

      if (belowHeroAlpha <= 0.005) {
        if (!prefersReducedMotion) {
          rafId = window.requestAnimationFrame(renderFrame);
        }
        return;
      }

      // Smooth pointer tracking
      pointer.x += (pointer.tx - pointer.x) * 0.14;
      pointer.y += (pointer.ty - pointer.y) * 0.14;

      const activeTheme = themeRef.current;
      const [inkR, inkG, inkB] = parseColorToRgb(activeTheme.text);
      const [accR, accG, accB] = parseColorToRgb(activeTheme.accent);
      const isLight = Boolean(activeTheme.isLight);

      const cols = Math.ceil(width / cellW) + 1;
      const rows = Math.ceil(height / cellH) + 1;

      const t = prefersReducedMotion ? 1.8 : now * 0.00038;
      const scrollPhase = scrollY * 0.0011;
      const scrollCellOffset = scrollY / cellH;

      // Center content safe zone (~1120px max-w-6xl reading column)
      const halfW = width * 0.5;
      const safeHalfCol = Math.min(width * 0.42, 545);
      const marginBand = Math.max(95, halfW - safeHalfCol);

      // Alpha scaling tuned for crisp visibility in margins without hurting readability
      const maxMarginAlpha = isLight ? 0.44 : 0.40;
      const minCenterAlpha = isLight ? 0.016 : 0.014;

      for (let r = 0; r < rows; r++) {
        const y = r * cellH + cellH * 0.5;
        const worldRow = r + scrollCellOffset * 0.42;
        const ny = worldRow * 0.042;

        for (let c = 0; c < cols; c++) {
          const x = c * cellW + cellW * 0.5;
          const distFromCenter = Math.abs(x - halfW);

          // Margin mask: 0 inside center column -> 1 in left & right margins
          let marginWeight = 0;
          if (distFromCenter > safeHalfCol - 90) {
            const m = Math.max(0, Math.min(1, (distFromCenter - (safeHalfCol - 90)) / (marginBand + 90)));
            marginWeight = m * m * (3 - 2 * m);
          }

          // On narrower screens, boost the outer 14% edge gracefully so marginalia still breathes
          const edgeRatio = distFromCenter / Math.max(1, halfW);
          if (edgeRatio > 0.78) {
            const edgeBoost = (edgeRatio - 0.78) / 0.22;
            marginWeight = Math.max(marginWeight, edgeBoost * edgeBoost * 0.92);
          }

          // Skip ~half of center-column cells for airy whisper texture + faster perf
          if (marginWeight < 0.08 && ((r + c) & 1) === 1) continue;

          const nx = c * 0.038;

          // 1. Domain-warped 3D simplex noise (marbled book-endpaper flow)
          const wx = noise3D(nx * 0.75, ny * 0.75, t * 0.55);
          const wy = noise3D(nx * 0.75 + 4.7, ny * 0.75 - 2.1, t * 0.55);

          const warpedX = nx + wx * 1.25;
          const warpedY = ny + wy * 1.25;

          const base = noise3D(warpedX, warpedY, t * 0.42 + scrollPhase * 0.35);
          const fine = noise3D(nx * 2.0 - wy * 0.55, ny * 2.0 + wx * 0.55, t * 0.72);
          const field = base * 0.74 + fine * 0.26; // ~[-1, 1]

          // 2. Pointer ink-ripple disturbance
          let rippleBoost = 0;
          if (pointer.active > 0 && !prefersReducedMotion) {
            const pdx = x - pointer.x;
            const pdy = y - pointer.y;
            const pDistSq = pdx * pdx + pdy * pdy;
            if (pDistSq < 25600) {
              // 160px radius
              const pDist = Math.sqrt(pDistSq);
              const wave = Math.sin(pDist * 0.085 - now * 0.0055);
              const falloff = 1 - pDist / 160;
              rippleBoost = wave * falloff * falloff * 0.85;
            }
          }

          const combined = field + rippleBoost * 0.45;

          // Determine glyph & styling
          let glyph = " ";
          let useAccent = false;
          let intensity = 0;

          // Layer A: Topographic Iso-Contour Ribbons (engraved map lines)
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
            // Layer B: Luminous Crest Ornaments
            const crestIdx =
              Math.abs(Math.floor((combined * 19 + r * 3 + c * 5))) % CREST_GLYPHS.length;
            glyph = CREST_GLYPHS[crestIdx];
            intensity = 0.92;
            useAccent = true;
          } else {
            // Layer C: Marbled Density Tapestry
            const norm = Math.max(0, Math.min(1, (combined + 0.65) / 1.35));
            const rampIdx = Math.floor(norm * (DENSITY_RAMP.length - 1));
            glyph = DENSITY_RAMP[rampIdx];
            intensity = norm;
          }

          // Layer D: Whispered Literary Words drifting along margin currents
          if (marginWeight > 0.52 && field > 0.28 && field < 0.48) {
            const laneSeed = Math.floor(worldRow / 7);
            const word = LITERARY_WORDS[Math.abs(laneSeed) % LITERARY_WORDS.length];
            const charIdx = Math.abs(c + laneSeed * 3) % (word.length + 10);
            if (charIdx < word.length && Math.floor(worldRow) % 7 === 0) {
              glyph = word[charIdx];
              intensity = 0.95;
              useAccent = true;
            }
          }

          // Pointer ripple highlight override
          if (rippleBoost > 0.28 && marginWeight > 0.12) {
            glyph = rippleBoost > 0.5 ? "✦" : "✧";
            intensity = 1;
            useAccent = true;
          }

          if (glyph === " ") continue;

          const baseAlpha =
            minCenterAlpha + (maxMarginAlpha - minCenterAlpha) * marginWeight;
          const finalAlpha = Math.min(
            0.78,
            baseAlpha * (0.35 + intensity * 0.85) * belowHeroAlpha,
          );

          if (finalAlpha < 0.012) continue;

          if (useAccent) {
            ctx.fillStyle = `rgba(${accR}, ${accG}, ${accB}, ${Math.min(0.85, finalAlpha * 1.25)})`;
          } else {
            ctx.fillStyle = `rgba(${inkR}, ${inkG}, ${inkB}, ${finalAlpha})`;
          }

          ctx.fillText(glyph, x, y);
        }
      }

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);

    // Also re-render on scroll if reduced motion is enabled so fade-in still works
    const onScrollReduced = () => {
      if (prefersReducedMotion) {
        renderFrame(performance.now());
      }
    };
    window.addEventListener("scroll", onScrollReduced, { passive: true });

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("scroll", onScrollReduced);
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
