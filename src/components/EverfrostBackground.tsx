import React, { useRef, useEffect, memo } from "react";
import { cn } from "../lib/utils";

interface Snowflake {
  x: number;          // Horizontal position (CSS px)
  y: number;          // Vertical position (CSS px)
  vx: number;         // Horizontal sway amplitude (px/s)
  vy: number;         // Base vertical fall speed (px/s)
  size: number;       // Render scale multiplier
  spriteIdx: number;  // Index of pre-rendered snowflake sprite
  phase: number;      // Phase offset for sine wave sway
  phaseSpeed: number; // Frequency of sine wave oscillation (rad/s)
  depth: number;      // Layer depth (0.25 = far, 1.0 = near)
  rotation: number;   // Current rotation angle (radians)
  rotSpeed: number;   // Rotational velocity (rad/s)
  opacity: number;    // Personal opacity multiplier
}

interface SpriteMetric {
  sw: number;
  sh: number;
}

const MAX_FLAKES = 140;
const SUBTLE_FLAKES = 45;

// Sprite indices:
// 0: dendrite (near/mid detailed crystal)
// 1: plate (near/mid hex crystal)
// 2: needle (near/mid shard)
// 3: bokeh (soft foreground/depth glow)
// 4: softDot (far anti-aliased snow speck — avoids sub-pixel hairline shimmer)
function createSnowflakeSprites(dpr: number): { sprites: HTMLCanvasElement[]; metrics: SpriteMetric[] } {
  const shapes = [
    { type: "dendrite", size: 15, glow: 3, opacity: 0.9 },
    { type: "plate", size: 11, glow: 1.5, opacity: 0.82 },
    { type: "needle", size: 7.5, glow: 1, opacity: 0.92 },
    { type: "bokeh", size: 22, glow: 6, opacity: 0.42 },
    { type: "softDot", size: 5, glow: 2, opacity: 0.88 },
  ] as const;

  const sprites: HTMLCanvasElement[] = [];
  const metrics: SpriteMetric[] = [];

  for (const cfg of shapes) {
    const pad = 12 + cfg.glow * 2;
    const canvasSize = cfg.size * 2 + pad * 2;
    const c = document.createElement("canvas");
    c.width = Math.ceil(canvasSize * dpr);
    c.height = Math.ceil(canvasSize * dpr);
    const ctx = c.getContext("2d");

    if (ctx) {
      ctx.scale(dpr, dpr);
      ctx.translate(canvasSize / 2, canvasSize / 2);

      if (cfg.glow > 0) {
        ctx.shadowBlur = cfg.glow;
        ctx.shadowColor = "rgba(186, 230, 253, 0.45)";
      }

      ctx.fillStyle = `rgba(248, 250, 252, ${cfg.opacity})`;
      ctx.strokeStyle = `rgba(248, 250, 252, ${cfg.opacity})`;
      ctx.lineWidth = 1.35;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      const r = cfg.size;

      if (cfg.type === "dendrite") {
        for (let i = 0; i < 6; i++) {
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(0, -r);
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(0, -r * 0.5);
          ctx.lineTo(-r * 0.25, -r * 0.7);
          ctx.moveTo(0, -r * 0.5);
          ctx.lineTo(r * 0.25, -r * 0.7);

          ctx.moveTo(0, -r * 0.8);
          ctx.lineTo(-r * 0.18, -r * 0.92);
          ctx.moveTo(0, -r * 0.8);
          ctx.lineTo(r * 0.18, -r * 0.92);
          ctx.stroke();

          ctx.rotate(Math.PI / 3);
        }
      } else if (cfg.type === "plate") {
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const x = Math.cos((i * Math.PI) / 3) * r;
          const y = Math.sin((i * Math.PI) / 3) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.stroke();

        for (let i = 0; i < 6; i++) {
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos((i * Math.PI) / 3) * (r * 0.6), Math.sin((i * Math.PI) / 3) * (r * 0.6));
          ctx.stroke();
        }
      } else if (cfg.type === "needle") {
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.35, 0);
        ctx.lineTo(0, r);
        ctx.lineTo(-r * 0.35, 0);
        ctx.closePath();
        ctx.fill();
      } else if (cfg.type === "bokeh") {
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        grad.addColorStop(0, "rgba(248, 250, 252, 0.25)");
        grad.addColorStop(0.5, "rgba(186, 230, 253, 0.08)");
        grad.addColorStop(1, "rgba(186, 230, 253, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Soft anti-aliased snow dot for distant layers
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        grad.addColorStop(0, "rgba(248, 250, 252, 0.95)");
        grad.addColorStop(0.55, "rgba(224, 242, 254, 0.45)");
        grad.addColorStop(1, "rgba(186, 230, 253, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    sprites.push(c);
    metrics.push({ sw: c.width / dpr, sh: c.height / dpr });
  }

  return { sprites, metrics };
}

function createFlake(w: number, h: number): Snowflake {
  const depth = 0.25 + Math.random() * 0.75;
  // Distant flakes use smooth radial sprites so thin crystal strokes never alias/shimmer
  const isNear = depth >= 0.58;
  const spriteIdx = isNear
    ? Math.floor(Math.random() * 4)
    : Math.random() < 0.72
      ? 4
      : 3;

  const size = isNear
    ? 0.48 + Math.random() * 0.55
    : 0.45 + Math.random() * 0.6;

  return {
    x: Math.random() * w,
    y: Math.random() * h,
    vx: (4 + Math.random() * 9) * (Math.random() > 0.5 ? 1 : -1),
    vy: 14 + Math.random() * 18,
    size,
    spriteIdx,
    phase: Math.random() * Math.PI * 2,
    phaseSpeed: 0.35 + Math.random() * 0.45,
    depth,
    rotation: Math.random() * Math.PI * 2,
    rotSpeed: spriteIdx <= 2 ? (Math.random() - 0.5) * 0.32 : 0,
    opacity: 0.32 + Math.random() * 0.58,
  };
}

/** Static atmospheric gradient + dither + vignette rendered once per viewport resize. */
const EverfrostBackdropLayer = memo(function EverfrostBackdropLayer() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const paint = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;

      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const bgGrad = ctx.createRadialGradient(w / 2, h * 0.4, 0, w / 2, h * 0.4, Math.max(w, h) * 0.85);
      bgGrad.addColorStop(0, "#080c18");
      bgGrad.addColorStop(0.6, "#030409");
      bgGrad.addColorStop(1, "#010103");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Subtle dither to prevent gradient banding
      const noise = document.createElement("canvas");
      noise.width = 128;
      noise.height = 128;
      const nCtx = noise.getContext("2d");
      if (nCtx) {
        const idata = nCtx.createImageData(128, 128);
        const data = idata.data;
        for (let i = 0; i < data.length; i += 4) {
          const val = Math.random() * 255;
          data[i] = data[i + 1] = data[i + 2] = val;
          data[i + 3] = 12;
        }
        nCtx.putImageData(idata, 0, 0);
        ctx.globalCompositeOperation = "overlay";
        ctx.globalAlpha = 0.35;
        for (let nx = 0; nx < w; nx += 128) {
          for (let ny = 0; ny < h; ny += 128) {
            ctx.drawImage(noise, nx, ny);
          }
        }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
      }

      const vignette = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
      vignette.addColorStop(0, "rgba(186, 230, 253, 0.0)");
      vignette.addColorStop(0.5, "rgba(15, 23, 42, 0.03)");
      vignette.addColorStop(1, "rgba(2, 4, 10, 0.75)");
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, w, h);
    };

    paint();
    window.addEventListener("resize", paint);
    return () => {
      window.removeEventListener("resize", paint);
    };
  }, []);

  return <canvas ref={canvasRef} className="absolute inset-0 pointer-events-none" />;
});

export const EverfrostParticles = memo(function EverfrostParticles({
  density = 1,
  opacity = 1,
  isSubtle = false,
  className,
}: {
  density?: number;
  opacity?: number;
  isSubtle?: boolean;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const flakesRef = useRef<Snowflake[]>([]);
  const spritesRef = useRef<HTMLCanvasElement[]>([]);
  const spriteMetricsRef = useRef<SpriteMetric[]>([]);
  const metricsRef = useRef({ w: 0, h: 0, dpr: 1 });
  const propsRef = useRef({ density, opacity, isSubtle });
  const lastTimeRef = useRef(0);

  propsRef.current = { density, opacity, isSubtle };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    let animId = 0;
    lastTimeRef.current = 0;

    const targetCount = isSubtle ? SUBTLE_FLAKES : Math.max(0, Math.floor(MAX_FLAKES * density));

    const syncPool = (w: number, h: number) => {
      const pool = flakesRef.current;
      if (pool.length < targetCount) {
        const toAdd = targetCount - pool.length;
        for (let i = 0; i < toAdd; i++) {
          pool.push(createFlake(w, h));
        }
      } else if (pool.length > targetCount) {
        pool.length = targetCount;
      }
      for (let i = 0; i < pool.length; i++) {
        if (pool[i].x > w + 40) pool[i].x = Math.random() * w;
        if (pool[i].y > h + 40) pool[i].y = Math.random() * h;
      }
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const parent = canvas.parentElement;
      const w = parent?.clientWidth || window.innerWidth;
      const h = parent?.clientHeight || window.innerHeight;
      const dprChanged = dpr !== metricsRef.current.dpr || spritesRef.current.length === 0;
      metricsRef.current = { w, h, dpr };

      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      if (dprChanged) {
        const built = createSnowflakeSprites(dpr);
        spritesRef.current = built.sprites;
        spriteMetricsRef.current = built.metrics;
      }

      syncPool(w, h);

      if (flakesRef.current.length === 0) {
        ctx.clearRect(0, 0, w, h);
      }
    };

    window.addEventListener("resize", resize);
    resize();

    if (targetCount <= 0) {
      return () => {
        window.removeEventListener("resize", resize);
      };
    }

    const isActive = () => !document.hidden && document.hasFocus();

    const render = (time: number) => {
      if (!isActive() || flakesRef.current.length === 0) {
        animId = 0;
        return;
      }

      if (lastTimeRef.current === 0) {
        lastTimeRef.current = time;
        animId = requestAnimationFrame(render);
        return;
      }

      const dt = Math.min(Math.max((time - lastTimeRef.current) / 1000, 0), 0.05);
      lastTimeRef.current = time;

      const { w, h, dpr } = metricsRef.current;
      const { opacity: baseOpac } = propsRef.current;
      const t = time * 0.001;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const flakes = flakesRef.current;
      const sprites = spritesRef.current;
      const spriteMetrics = spriteMetricsRef.current;

      for (let i = 0; i < flakes.length; i++) {
        const p = flakes[i];
        const sway = Math.sin(t * p.phaseSpeed + p.phase) * p.vx * p.depth;

        p.x += sway * dt;
        p.y += p.vy * p.depth * dt;
        if (p.rotSpeed !== 0) {
          p.rotation += p.rotSpeed * dt;
        }

        if (p.y > h + 40) {
          p.y = -30;
          p.x = Math.random() * w;
        }
        if (p.x < -40) {
          p.x = w + 30;
        } else if (p.x > w + 40) {
          p.x = -30;
        }

        const sprite = sprites[p.spriteIdx];
        const metric = spriteMetrics[p.spriteIdx];
        if (!sprite || !metric) continue;

        const renderScale = p.size * p.depth * dpr;
        const tx = p.x * dpr;
        const ty = p.y * dpr;

        if (p.rotSpeed !== 0) {
          const cos = Math.cos(p.rotation) * renderScale;
          const sin = Math.sin(p.rotation) * renderScale;
          ctx.setTransform(cos, sin, -sin, cos, tx, ty);
        } else {
          ctx.setTransform(renderScale, 0, 0, renderScale, tx, ty);
        }

        ctx.globalAlpha = p.opacity * baseOpac;
        ctx.drawImage(sprite, -metric.sw * 0.5, -metric.sh * 0.5, metric.sw, metric.sh);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      animId = requestAnimationFrame(render);
    };

    const syncAnimationState = () => {
      if (!isActive()) {
        if (animId) {
          cancelAnimationFrame(animId);
          animId = 0;
        }
      } else if (flakesRef.current.length > 0 && !animId) {
        lastTimeRef.current = 0;
        animId = requestAnimationFrame(render);
      }
    };

    document.addEventListener("visibilitychange", syncAnimationState);
    window.addEventListener("focus", syncAnimationState);
    window.addEventListener("blur", syncAnimationState);
    if (isActive()) {
      animId = requestAnimationFrame(render);
    }

    return () => {
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", syncAnimationState);
      window.removeEventListener("focus", syncAnimationState);
      window.removeEventListener("blur", syncAnimationState);
      if (animId) cancelAnimationFrame(animId);
      lastTimeRef.current = 0;
    };
  }, [density, isSubtle]);

  return (
    <canvas
      ref={canvasRef}
      className={cn("absolute inset-0 pointer-events-none", className)}
    />
  );
});

export const EverfrostBackground = memo(function EverfrostBackground({
  density = 1,
}: {
  density?: number;
}) {
  return (
    <div className="fixed inset-0 z-0 overflow-hidden bg-[#020408] transform-gpu">
      <EverfrostBackdropLayer />
      {density > 0 && <EverfrostParticles density={density} />}
    </div>
  );
});
