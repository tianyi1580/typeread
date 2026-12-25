import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";

export type BackdropMode = "rain" | "snow" | "nebula" | "satin";

interface ThemeBackdropCanvasProps {
  mode?: BackdropMode;
  subtle?: boolean;
  className?: string;
}

/**
 * Lightweight, authentic adaptations of TypeRead's 4 animated themes.
 * - Stops scheduling requestAnimationFrame completely when offscreen, hidden, or zero-sized.
 * - Pre-renders rain, splat, crystal, nebula cloud, and heart sprites onto offscreen canvases
 *   to avoid per-frame gradient allocations.
 */
export function ThemeBackdropCanvas({
  mode,
  subtle = false,
  className = "",
}: ThemeBackdropCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;

  useEffect(() => {
    if (!mode || prefersReducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let width = 0;
    let height = 0;
    let isVisible = true;
    let running = false;
    let last = performance.now();
    let stepFrame: (now: number) => void = () => {};
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const canRun = () => !document.hidden && isVisible && width > 0 && height > 0;

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      running = false;
    };

    const tick = (now: number) => {
      rafId = 0;
      if (!canRun()) {
        running = false;
        return;
      }
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      stepFrame(dt);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (running || !canRun()) return;
      running = true;
      last = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      if (width <= 0 || height <= 0) {
        stopLoop();
        return;
      }
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      startLoop();
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    resize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    const io =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            ([entry]) => {
              isVisible = Boolean(entry?.isIntersecting);
              if (isVisible) startLoop();
              else stopLoop();
            },
            { rootMargin: "120px" },
          )
        : null;
    io?.observe(canvas);
    document.addEventListener("visibilitychange", onVisibilityChange);

    const density = subtle ? 0.42 : 1;

    // -------------------------------------------------------------------------
    // 1. Rainy Window (pre-rendered drop stems & glass splat sprite)
    // -------------------------------------------------------------------------
    if (mode === "rain") {
      const makeRainStemSprite = (w: number, h: number, opacity: number) => {
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.ceil(w * dpr));
        c.height = Math.max(1, Math.ceil(h * dpr));
        const sctx = c.getContext("2d");
        if (!sctx) return c;
        sctx.scale(dpr, dpr);
        const grad = sctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, "rgba(255,255,255,0)");
        grad.addColorStop(1, `rgba(125,180,182,${opacity})`);
        sctx.fillStyle = grad;
        sctx.fillRect(0, 0, w, h);
        return c;
      };

      const makeSplatSprite = () => {
        const size = 24;
        const c = document.createElement("canvas");
        c.width = size * dpr;
        c.height = size * dpr;
        const sctx = c.getContext("2d");
        if (!sctx) return c;
        sctx.scale(dpr, dpr);
        const r = size / 2;
        const grad = sctx.createRadialGradient(r * 0.75, r * 0.75, 0, r, r, r);
        grad.addColorStop(0, "rgba(255,255,255,0.32)");
        grad.addColorStop(1, "rgba(102,153,155,0.06)");
        sctx.fillStyle = grad;
        sctx.beginPath();
        sctx.arc(r, r, r, 0, Math.PI * 2);
        sctx.fill();
        return c;
      };

      const splatSprite = makeSplatSprite();
      const layerSpecs = [
        { count: Math.max(8, Math.floor(34 * density)), w: 1, h: subtle ? 26 : 48, opacity: 0.45, speedMin: 95, speedMax: 150 },
        { count: Math.max(5, Math.floor(18 * density)), w: 1.4, h: subtle ? 38 : 78, opacity: 0.55, speedMin: 170, speedMax: 250 },
        { count: Math.max(3, Math.floor(7 * density)), w: 2, h: subtle ? 52 : 115, opacity: 0.42, speedMin: 280, speedMax: 390 },
      ];
      const stemSprites = layerSpecs.map((l) => makeRainStemSprite(l.w, l.h, l.opacity));

      const drops = layerSpecs.flatMap((l, layerIdx) =>
        Array.from({ length: l.count }, () => ({
          x: Math.random() * Math.max(width, 300),
          y: Math.random() * Math.max(height, 160),
          w: l.w,
          h: l.h,
          layerIdx,
          speed: l.speedMin + Math.random() * (l.speedMax - l.speedMin),
        })),
      );

      const splatCount = subtle ? 5 : 16;
      const splats = Array.from({ length: splatCount }, () => ({
        x: Math.random() * Math.max(width, 300),
        y: Math.random() * Math.max(height, 160),
        r: (subtle ? 2 : 3) + Math.random() * (subtle ? 3 : 6),
        age: Math.random() * 5,
        life: 3.5 + Math.random() * 3.5,
      }));

      stepFrame = (dt) => {
        ctx.clearRect(0, 0, width, height);

        for (const s of splats) {
          s.age += dt;
          if (s.age >= s.life) {
            s.x = Math.random() * width;
            s.y = Math.random() * height;
            s.age = 0;
          }
          const t = s.age / s.life;
          const alpha = t < 0.15 ? t / 0.15 : t > 0.7 ? (1 - t) / 0.3 : 1;
          ctx.globalAlpha = alpha;
          const size = s.r * 2;
          ctx.drawImage(splatSprite, s.x - s.r, s.y - s.r, size, size);
        }

        ctx.globalAlpha = 1;
        for (const d of drops) {
          d.y += d.speed * dt;
          if (d.y > height + d.h) {
            d.y = -d.h;
            d.x = Math.random() * width;
          }
          ctx.drawImage(stemSprites[d.layerIdx], d.x, d.y, d.w, d.h);
        }
      };

      startLoop();
      return () => {
        stopLoop();
        document.removeEventListener("visibilitychange", onVisibilityChange);
        ro?.disconnect();
        io?.disconnect();
      };
    }

    // -------------------------------------------------------------------------
    // 2. Winter Night (Dendrite crystals, bokeh & soft snow dots)
    // -------------------------------------------------------------------------
    if (mode === "snow") {
      const makeCrystalSprite = (kind: "dendrite" | "bokeh" | "dot") => {
        const size = kind === "dendrite" ? 24 : kind === "bokeh" ? 28 : 10;
        const c = document.createElement("canvas");
        c.width = size * dpr;
        c.height = size * dpr;
        const sctx = c.getContext("2d");
        if (!sctx) return c;
        sctx.scale(dpr, dpr);
        sctx.translate(size / 2, size / 2);

        if (kind === "dendrite") {
          sctx.strokeStyle = "rgba(248, 250, 252, 0.88)";
          sctx.lineWidth = 1.1;
          sctx.lineCap = "round";
          const r = 8.5;
          for (let i = 0; i < 6; i++) {
            sctx.beginPath();
            sctx.moveTo(0, 0);
            sctx.lineTo(0, -r);
            sctx.moveTo(0, -r * 0.55);
            sctx.lineTo(-r * 0.24, -r * 0.75);
            sctx.moveTo(0, -r * 0.55);
            sctx.lineTo(r * 0.24, -r * 0.75);
            sctx.stroke();
            sctx.rotate(Math.PI / 3);
          }
        } else if (kind === "bokeh") {
          const g = sctx.createRadialGradient(0, 0, 0, 0, 0, 12);
          g.addColorStop(0, "rgba(248, 250, 252, 0.28)");
          g.addColorStop(0.55, "rgba(186, 230, 253, 0.10)");
          g.addColorStop(1, "rgba(186, 230, 253, 0)");
          sctx.fillStyle = g;
          sctx.beginPath();
          sctx.arc(0, 0, 12, 0, Math.PI * 2);
          sctx.fill();
        } else {
          const g = sctx.createRadialGradient(0, 0, 0, 0, 0, 4);
          g.addColorStop(0, "rgba(248, 250, 252, 0.92)");
          g.addColorStop(0.6, "rgba(224, 242, 254, 0.42)");
          g.addColorStop(1, "rgba(186, 230, 253, 0)");
          sctx.fillStyle = g;
          sctx.beginPath();
          sctx.arc(0, 0, 4, 0, Math.PI * 2);
          sctx.fill();
        }
        return c;
      };

      const sprites = [
        { canvas: makeCrystalSprite("dendrite"), dim: 24 },
        { canvas: makeCrystalSprite("bokeh"), dim: 28 },
        { canvas: makeCrystalSprite("dot"), dim: 10 },
      ];

      const count = Math.max(14, Math.floor(54 * density));
      const flakes = Array.from({ length: count }, () => {
        const depth = 0.3 + Math.random() * 0.7;
        const spriteIdx = depth > 0.68 ? 0 : Math.random() < 0.28 ? 1 : 2;
        return {
          x: Math.random() * Math.max(width, 300),
          y: Math.random() * Math.max(height, 160),
          vy: (subtle ? 14 : 22) + depth * (subtle ? 18 : 34),
          sway: 10 + Math.random() * 18,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 0.7 + Math.random() * 1.1,
          rot: Math.random() * Math.PI * 2,
          rotSpeed: (Math.random() - 0.5) * 0.8,
          scale: (subtle ? 0.42 : 0.62) + depth * (subtle ? 0.32 : 0.48),
          alpha: (subtle ? 0.2 : 0.35) + depth * (subtle ? 0.34 : 0.55),
          spriteIdx,
        };
      });

      stepFrame = (dt) => {
        ctx.clearRect(0, 0, width, height);

        for (const f of flakes) {
          f.phase += f.phaseSpeed * dt;
          f.rot += f.rotSpeed * dt;
          f.y += f.vy * dt;
          f.x += Math.sin(f.phase) * f.sway * dt;

          if (f.y > height + 16) {
            f.y = -16;
            f.x = Math.random() * width;
          }
          if (f.x < -16) f.x = width + 16;
          if (f.x > width + 16) f.x = -16;

          const sp = sprites[f.spriteIdx];
          const drawSize = sp.dim * f.scale;
          ctx.save();
          ctx.globalAlpha = f.alpha;
          ctx.translate(f.x, f.y);
          ctx.rotate(f.rot);
          ctx.drawImage(sp.canvas, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
          ctx.restore();
        }
      };

      startLoop();
      return () => {
        stopLoop();
        document.removeEventListener("visibilitychange", onVisibilityChange);
        ro?.disconnect();
        io?.disconnect();
      };
    }

    // -------------------------------------------------------------------------
    // 3. Nebula Drift (pre-rendered cloud sprites + twinkling stars)
    // -------------------------------------------------------------------------
    if (mode === "nebula") {
      const makeCloudSprite = (color: string) => {
        const size = 256;
        const c = document.createElement("canvas");
        c.width = size;
        c.height = size;
        const sctx = c.getContext("2d");
        if (!sctx) return c;
        const r = size / 2;
        const grad = sctx.createRadialGradient(r, r, 0, r, r, r);
        grad.addColorStop(0, color);
        grad.addColorStop(1, "rgba(10, 11, 30, 0)");
        sctx.fillStyle = grad;
        sctx.fillRect(0, 0, size, size);
        return c;
      };

      const starCount = Math.max(18, Math.floor(72 * density));
      const stars = Array.from({ length: starCount }, () => ({
        x: Math.random() * Math.max(width, 300),
        y: Math.random() * Math.max(height, 160),
        r: 0.6 + Math.random() * 1.4,
        phase: Math.random() * Math.PI * 2,
        twinkleSpeed: 1.2 + Math.random() * 2.4,
        vy: -(3 + Math.random() * 7),
        alpha: 0.35 + Math.random() * 0.65,
      }));

      const clouds = [
        { cx: 0.22, cy: 0.3, r: 0.55, sprite: makeCloudSprite("rgba(147, 51, 234, 0.24)"), speed: 0.22, phase: 0 },
        { cx: 0.78, cy: 0.68, r: 0.6, sprite: makeCloudSprite("rgba(37, 99, 235, 0.20)"), speed: 0.18, phase: 2.1 },
        { cx: 0.52, cy: 0.5, r: 0.45, sprite: makeCloudSprite("rgba(219, 39, 119, 0.14)"), speed: 0.26, phase: 4.2 },
      ];

      let elapsed = 0;
      stepFrame = (dt) => {
        elapsed += dt;
        ctx.clearRect(0, 0, width, height);

        for (const c of clouds) {
          const x = width * (c.cx + Math.sin(elapsed * c.speed + c.phase) * 0.08);
          const y = height * (c.cy + Math.cos(elapsed * c.speed * 0.8 + c.phase) * 0.08);
          const rad = Math.max(width, height) * c.r;
          ctx.drawImage(c.sprite, x - rad, y - rad, rad * 2, rad * 2);
        }

        ctx.fillStyle = "rgb(232, 224, 255)";
        for (const s of stars) {
          s.phase += s.twinkleSpeed * dt;
          s.y += s.vy * dt;
          if (s.y < -4) {
            s.y = height + 4;
            s.x = Math.random() * width;
          }
          ctx.globalAlpha = s.alpha * (0.45 + 0.55 * Math.sin(s.phase));
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      };

      startLoop();
      return () => {
        stopLoop();
        document.removeEventListener("visibilitychange", onVisibilityChange);
        ro?.disconnect();
        io?.disconnect();
      };
    }

    // -------------------------------------------------------------------------
    // 4. Satin Heart (Rising parametric blush/rose hearts)
    // -------------------------------------------------------------------------
    const heartColors = [
      "rgba(255, 182, 193, 0.82)",
      "rgba(255, 105, 180, 0.65)",
      "rgba(219, 112, 147, 0.78)",
      "rgba(232, 55, 90, 0.62)",
    ];

    const heartSprites = heartColors.map((color) => {
      const size = 28;
      const c = document.createElement("canvas");
      c.width = size * dpr;
      c.height = size * dpr;
      const sctx = c.getContext("2d");
      if (!sctx) return c;
      sctx.scale(dpr, dpr);
      sctx.translate(size / 2, size / 2 + 1.5);
      sctx.fillStyle = color;
      sctx.beginPath();
      const sc = 0.52;
      for (let t = 0; t <= Math.PI * 2; t += 0.12) {
        const hx = 16 * Math.pow(Math.sin(t), 3) * sc;
        const hy =
          -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * sc;
        if (t === 0) sctx.moveTo(hx, hy);
        else sctx.lineTo(hx, hy);
      }
      sctx.closePath();
      sctx.fill();
      return c;
    });

    const heartCount = Math.max(8, Math.floor(26 * density));
    const hearts = Array.from({ length: heartCount }, () => ({
      x: Math.random() * Math.max(width, 300),
      y: Math.random() * Math.max(height, 160),
      vy: -(12 + Math.random() * 20),
      sway: 10 + Math.random() * 14,
      phase: Math.random() * Math.PI * 2,
      phaseSpeed: 0.9 + Math.random() * 1.1,
      rot: (Math.random() - 0.5) * 0.5,
      rotSpeed: (Math.random() - 0.5) * 0.5,
      scale: (subtle ? 0.42 : 0.58) + Math.random() * 0.52,
      alpha: 0.35 + Math.random() * 0.45,
      spriteIdx: Math.floor(Math.random() * heartSprites.length),
    }));

    stepFrame = (dt) => {
      ctx.clearRect(0, 0, width, height);

      for (const h of hearts) {
        h.phase += h.phaseSpeed * dt;
        h.rot += h.rotSpeed * dt;
        h.y += h.vy * dt;
        h.x += Math.sin(h.phase) * h.sway * dt;

        if (h.y < -20) {
          h.y = height + 20;
          h.x = Math.random() * width;
        }

        const sp = heartSprites[h.spriteIdx];
        const drawSize = 28 * h.scale;
        ctx.save();
        ctx.globalAlpha = h.alpha;
        ctx.translate(h.x, h.y);
        ctx.rotate(h.rot);
        ctx.drawImage(sp, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
        ctx.restore();
      }
    };

    startLoop();
    return () => {
      stopLoop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      ro?.disconnect();
      io?.disconnect();
    };
  }, [mode, subtle, prefersReducedMotion]);

  if (!mode || prefersReducedMotion) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
    />
  );
}
