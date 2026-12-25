import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { hasOpenModal } from "./ui/modal";

type FrogVariant =
  | "leaf-frog"
  | "moss-toad"
  | "rain-frog"
  | "sleepy-frog"
  | "hat-frog"
  | "crown-frog"
  | "hop-frog"
  | "peek-frog";

type FrogBehavior = "idle" | "curious" | "hop" | "peek";
type KoiStyle = "kohaku" | "sanke" | "gold" | "orange" | "asagi";
type CatchKind = "dragonfly" | "fly-left" | "fly-right";

interface PondCrumb {
  id: number;
  x: number; // 0..480 pond stage coords
  y: number; // 0..320 pond stage coords
}

interface EatSplash {
  id: number;
  x: number;
  y: number;
}

interface KoiConfig {
  style: KoiStyle;
  homeX: number;
  homeY: number;
  radiusX: number;
  radiusY: number;
  size: number;
  cruiseSpeed: number;
  initialAngle: number;
}

interface KoiAgent {
  x: number;
  y: number;
  angle: number;
  speed: number;
  targetX: number;
  targetY: number;
  pauseTimer: number;
  mode: "swim" | "hover" | "eager";
}

// Coordinates are the left edge and paw/water line in source-art pixels (480 × 320).
type FrogPerch = readonly [
  variant: FrogVariant,
  x: number,
  paws: number,
  width: number,
  behavior: FrogBehavior,
  cycle: number,
];

const pondFrogs: readonly FrogPerch[] = [
  ["hat-frog", 148, 125, 28, "curious", 11],
  ["sleepy-frog", 242, 115, 28, "idle", 12],
  ["rain-frog", 312, 137, 27, "idle", 9],
  ["moss-toad", 28, 207, 29, "idle", 13],
  ["leaf-frog", 202, 201, 26, "idle", 10],
  ["hop-frog", 416, 209, 28, "hop", 19],
  ["crown-frog", 310, 289, 29, "idle", 14],
  ["peek-frog", 128, 174, 26, "peek", 16],
  ["peek-frog", 342, 180, 25, "peek", 18],
];

// Three staggered fly/dragonfly-catching frogs positioned on dedicated lily pads.
const catchVignettes: ReadonlyArray<{
  kind: CatchKind;
  x: number;
  y: number;
  duration: number;
  phase: number;
}> = [
  { kind: "fly-right", x: 48, y: 132, duration: 38, phase: 7 },
  { kind: "dragonfly", x: 390, y: 134, duration: 44, phase: 21 },
  { kind: "fly-left", x: 52, y: 254, duration: 52, phase: 36 },
];

// Five colorful koi patrolling clear open-water zones; they eagerly steer toward dropped crumbs.
const koiConfigs: readonly KoiConfig[] = [
  { style: "kohaku", homeX: 74, homeY: 94, radiusX: 52, radiusY: 16, size: 29, cruiseSpeed: 13, initialAngle: 0.1 },
  { style: "asagi", homeX: 386, homeY: 100, radiusX: 56, radiusY: 16, size: 27, cruiseSpeed: 12, initialAngle: Math.PI - 0.15 },
  { style: "gold", homeX: 66, homeY: 230, radiusX: 46, radiusY: 22, size: 28, cruiseSpeed: 11.5, initialAngle: -0.2 },
  { style: "sanke", homeX: 224, homeY: 256, radiusX: 74, radiusY: 22, size: 31, cruiseSpeed: 12.5, initialAngle: Math.PI + 0.1 },
  { style: "orange", homeX: 394, homeY: 242, radiusX: 50, radiusY: 20, size: 28, cruiseSpeed: 13.5, initialAngle: Math.PI - 0.2 },
];

// Subtle water-surface ripple rings in calm open blue water.
const ripples = [
  { left: "21%", top: "48%", duration: "14s", delay: "-3s" },
  { left: "77%", top: "64%", duration: "17s", delay: "-9s" },
  { left: "46%", top: "86%", duration: "19s", delay: "-13s" },
] as const;

// Subtle twilight fireflies tucked near the upper reeds, away from reading text.
const fireflies = [
  { left: "9%", top: "13%", duration: "11s", delay: "-2.1s" },
  { left: "24%", top: "17%", duration: "13.5s", delay: "-6.4s" },
  { left: "73%", top: "15%", duration: "12s", delay: "-4.2s" },
  { left: "90%", top: "12%", duration: "10.5s", delay: "-8.7s" },
] as const;

const POND_WIDTH = 480;
const POND_HEIGHT = 320;
const WATER_MIN_X = 16;
const WATER_MAX_X = 464;
const WATER_MIN_Y = 74;
const WATER_MAX_Y = 306;
const MAX_ACTIVE_CRUMBS = 6;
const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, label, [role="dialog"], [role="alertdialog"], [role="menu"], [role="menuitem"], [role="option"], [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [contenteditable="true"], [data-tauri-drag-region]';

// Elliptical footprints (cx, cy, rx, ry) matching pond-pads.png so dropped crumbs
// float in open water beside pads and koi don't pause invisibly beneath leaves.
const LILY_PAD_FOOTPRINTS: ReadonlyArray<readonly [number, number, number, number]> = [
  [62, 152, 22, 12], [418, 154, 24, 12], [80, 274, 23, 12],
  [162, 122, 19, 11], [256, 112, 20, 11], [326, 134, 19, 10],
  [42, 204, 21, 12], [216, 198, 18, 10], [430, 206, 22, 12], [324, 286, 21, 11],
  [24, 114, 13, 7], [112, 116, 12, 7], [208, 98, 12, 7], [298, 96, 11, 6],
  [458, 118, 13, 8], [22, 248, 14, 8], [132, 232, 12, 7], [272, 218, 12, 7],
  [342, 210, 12, 7], [460, 272, 15, 8], [44, 304, 14, 8], [184, 302, 15, 8],
  [252, 296, 13, 7], [418, 302, 16, 9],
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isUnderLilyPad(x: number, y: number, padMargin = 2): boolean {
  for (let i = 0; i < LILY_PAD_FOOTPRINTS.length; i++) {
    const [cx, cy, rx, ry] = LILY_PAD_FOOTPRINTS[i];
    const dx = (x - cx) / (rx + padMargin);
    const dy = (y - cy) / (ry + padMargin);
    if (dx * dx + dy * dy < 1) return true;
  }
  return false;
}

function nudgeToOpenWater(x: number, y: number, margin = 4): { x: number; y: number } {
  let nx = clamp(x, WATER_MIN_X, WATER_MAX_X);
  let ny = clamp(y, WATER_MIN_Y, WATER_MAX_Y);
  for (let pass = 0; pass < 3; pass++) {
    let pushed = false;
    for (let i = 0; i < LILY_PAD_FOOTPRINTS.length; i++) {
      const [cx, cy, rx, ry] = LILY_PAD_FOOTPRINTS[i];
      const erx = rx + margin;
      const ery = ry + margin;
      const dx = (nx - cx) / erx;
      const dy = (ny - cy) / ery;
      const d = Math.hypot(dx, dy);
      if (d < 1) {
        const ux = d > 0.001 ? dx / d : 0;
        const uy = d > 0.001 ? dy / d : 1;
        nx = clamp(cx + ux * (erx + 1), WATER_MIN_X, WATER_MAX_X);
        ny = clamp(cy + uy * (ery + 1), WATER_MIN_Y, WATER_MAX_Y);
        pushed = true;
      }
    }
    if (!pushed) break;
  }
  return { x: nx, y: ny };
}

function wrapAngleDiff(target: number, current: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function pickHomeWaypoint(cfg: KoiConfig): { x: number; y: number } {
  for (let attempt = 0; attempt < 12; attempt++) {
    const theta = Math.random() * Math.PI * 2;
    const scale = 0.45 + Math.random() * 0.55;
    const x = clamp(cfg.homeX + Math.cos(theta) * cfg.radiusX * scale, WATER_MIN_X + 6, WATER_MAX_X - 6);
    const y = clamp(cfg.homeY + Math.sin(theta) * cfg.radiusY * scale, WATER_MIN_Y + 4, WATER_MAX_Y - 6);
    if (!isUnderLilyPad(x, y, 5)) {
      return { x, y };
    }
  }
  return nudgeToOpenWater(cfg.homeX, cfg.homeY, 6);
}

function createInitialKoiAgents(): KoiAgent[] {
  return koiConfigs.map((cfg, idx) => {
    const wp = pickHomeWaypoint(cfg);
    return {
      x: cfg.homeX + (idx % 2 === 0 ? -12 : 12),
      y: cfg.homeY,
      angle: cfg.initialAngle,
      speed: cfg.cruiseSpeed,
      targetX: wp.x,
      targetY: wp.y,
      pauseTimer: idx === 1 ? 1.4 : 0,
      mode: idx === 1 ? "hover" : "swim",
    };
  });
}

function readAmbientMotionMode(): "full" | "subtle" | "off" {
  if (typeof window === "undefined") return "off";
  if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return "off";
  }
  const attr = document.documentElement.getAttribute("data-effects");
  if (attr === "off" || attr === "subtle") return attr;
  return "full";
}

interface LilyPondSceneProps {
  interactive?: boolean;
}

export const LilyPondScene = memo(function LilyPondScene({ interactive = true }: LilyPondSceneProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const jarRef = useRef<HTMLButtonElement>(null);
  const cursorCrumbRef = useRef<HTMLElement>(null);
  const koiElementRefs = useRef<Array<HTMLDivElement | null>>([]);
  const stageSizeRef = useRef<{ width: number; height: number }>({ width: POND_WIDTH, height: POND_HEIGHT });
  const hasMeasuredStageRef = useRef(false);
  const koiAgentsRef = useRef<KoiAgent[] | null>(null);
  if (!koiAgentsRef.current) {
    koiAgentsRef.current = createInitialKoiAgents();
  }
  const crumbsRef = useRef<PondCrumb[]>([]);
  const nextIdRef = useRef(1);
  const pointerPosRef = useRef<{ x: number; y: number }>({ x: -100, y: -100 });
  const splashTimersRef = useRef<Set<number>>(new Set());
  const jarPopTimerRef = useRef<number | null>(null);
  const ensureLoopRunningRef = useRef<() => void>(() => {});

  const holdingCrumbRef = useRef(false);
  const [holdingCrumb, setHoldingCrumb] = useState(false);
  holdingCrumbRef.current = holdingCrumb;
  const [crumbs, setCrumbs] = useState<PondCrumb[]>([]);
  const [splashes, setSplashes] = useState<EatSplash[]>([]);
  const [jarPopping, setJarPopping] = useState(false);

  const readStageSize = useCallback(() => {
    if (hasMeasuredStageRef.current) {
      return stageSizeRef.current;
    }
    const stage = stageRef.current;
    if (stage) {
      const rect = stage.getBoundingClientRect();
      const width = rect.width || stage.clientWidth;
      const height = rect.height || stage.clientHeight;
      if (width > 0 && height > 0) {
        stageSizeRef.current = { width, height };
        hasMeasuredStageRef.current = true;
        return stageSizeRef.current;
      }
    }
    return stageSizeRef.current;
  }, []);

  const syncKoiDom = useCallback(
    (index: number, agent: KoiAgent) => {
      const el = koiElementRefs.current[index];
      if (!el) return;
      const stageSize = readStageSize();
      const px = (agent.x / POND_WIDTH) * stageSize.width;
      const py = (agent.y / POND_HEIGHT) * stageSize.height;
      // Koi sprites face left (π), so adding π aligns snout with movement heading.
      el.style.transform = `translate3d(${px.toFixed(2)}px, ${py.toFixed(2)}px, 0) translate(-50%, -50%) rotate(${(agent.angle + Math.PI).toFixed(3)}rad)`;
      if (el.dataset.state !== agent.mode) {
        el.dataset.state = agent.mode;
      }
    },
    [readStageSize],
  );

  const spawnSplash = useCallback((x: number, y: number) => {
    const id = nextIdRef.current++;
    setSplashes((prev) => [...prev, { id, x, y }]);
    const timerId = window.setTimeout(() => {
      splashTimersRef.current.delete(timerId);
      setSplashes((prev) => prev.filter((item) => item.id !== id));
    }, 950);
    splashTimersRef.current.add(timerId);
  }, []);

  // Clean up all pending splash and jar-pop timers on unmount.
  useEffect(() => {
    const splashTimers = splashTimersRef.current;
    return () => {
      splashTimers.forEach((timerId) => window.clearTimeout(timerId));
      splashTimers.clear();
      if (jarPopTimerRef.current !== null) {
        window.clearTimeout(jarPopTimerRef.current);
        jarPopTimerRef.current = null;
      }
    };
  }, []);

  const dropCrumbAtClientPoint = useCallback((clientX: number, clientY: number) => {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const rawX = ((clientX - rect.left) / rect.width) * POND_WIDTH;
    const rawY = ((clientY - rect.top) / rect.height) * POND_HEIGHT;
    const { x: pondX, y: pondY } = nudgeToOpenWater(rawX, rawY, 4);

    const crumb: PondCrumb = { id: nextIdRef.current++, x: pondX, y: pondY };
    const nextCrumbs = [...crumbsRef.current.slice(-(MAX_ACTIVE_CRUMBS - 1)), crumb];
    crumbsRef.current = nextCrumbs;
    setCrumbs(nextCrumbs);
    spawnSplash(pondX, pondY);
    ensureLoopRunningRef.current();
  }, [spawnSplash]);

  // Apply initial koi coordinates synchronously before first paint and track stage size changes.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const syncAllKoi = () => {
      if (stage) {
        const rect = stage.getBoundingClientRect();
        const width = rect.width || stage.clientWidth;
        const height = rect.height || stage.clientHeight;
        if (width > 0 && height > 0) {
          stageSizeRef.current = { width, height };
          hasMeasuredStageRef.current = true;
        }
      }
      koiAgentsRef.current?.forEach((agent, idx) => syncKoiDom(idx, agent));
    };

    syncAllKoi();

    const observer =
      typeof ResizeObserver === "function" && stage
        ? new ResizeObserver(() => syncAllKoi())
        : null;
    if (observer && stage) {
      observer.observe(stage);
    }
    window.addEventListener("resize", syncAllKoi);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", syncAllKoi);
    };
  }, [syncKoiDom]);

  useEffect(() => {
    if (!interactive) {
      setHoldingCrumb(false);
    }
  }, [interactive]);

  // Smooth rAF koi steering & breadcrumb-eating loop (updates DOM transforms directly, 0 React renders/frame).
  // Automatically pauses when non-interactive (Reader mode), hidden, or when effects are off with no active crumbs.
  useEffect(() => {
    let rafId = 0;
    let cancelled = false;
    let lastTime = performance.now();

    const shouldRun = () =>
      !cancelled &&
      interactive &&
      !document.hidden &&
      (holdingCrumbRef.current || crumbsRef.current.length > 0 || (document.hasFocus() && readAmbientMotionMode() !== "off"));

    const tick = (now: number) => {
      rafId = 0;
      const agents = koiAgentsRef.current;
      if (cancelled || !agents || !shouldRun()) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const motionMode = readAmbientMotionMode();
      const activeCrumbs = crumbsRef.current;
      const speedScale = motionMode === "subtle" ? 0.68 : 1;
      const eatenIds = new Set<number>();

      for (let i = 0; i < agents.length; i++) {
        const agent = agents[i];
        const cfg = koiConfigs[i];

        // Find nearest uneaten breadcrumb in the pond.
        let targetCrumb: PondCrumb | null = null;
        let nearestDist = Infinity;
        for (let c = 0; c < activeCrumbs.length; c++) {
          const crumb = activeCrumbs[c];
          if (eatenIds.has(crumb.id)) continue;
          const d = Math.hypot(crumb.x - agent.x, crumb.y - agent.y);
          if (d < nearestDist) {
            nearestDist = d;
            targetCrumb = crumb;
          }
        }

        if (targetCrumb) {
          // Wake immediately and swim gracefully toward the breadcrumb!
          agent.pauseTimer = 0;
          const desiredAngle = Math.atan2(targetCrumb.y - agent.y, targetCrumb.x - agent.x);
          const diff = wrapAngleDiff(desiredAngle, agent.angle);
          const maxTurn = 4.2 * dt;
          agent.angle += clamp(diff, -maxTurn, maxTurn);

          const targetSpeed = nearestDist < 28 ? 26 : 40 + (i % 3) * 4;
          agent.speed += (targetSpeed - agent.speed) * Math.min(1, dt * 4.5);

          // Snout sits slightly ahead of the koi center (~8 pond px).
          const snoutX = agent.x + Math.cos(agent.angle) * 8;
          const snoutY = agent.y + Math.sin(agent.angle) * 8;
          const snoutDist = Math.hypot(targetCrumb.x - snoutX, targetCrumb.y - snoutY);

          if (snoutDist < 8.5 || nearestDist < 10) {
            eatenIds.add(targetCrumb.id);
            agent.pauseTimer = 1.9;
            agent.speed = 3;
            agent.mode = "hover";
            const nextWp = pickHomeWaypoint(cfg);
            agent.targetX = nextWp.x;
            agent.targetY = nextWp.y;
            spawnSplash(targetCrumb.x, targetCrumb.y);
          } else {
            agent.x = clamp(agent.x + Math.cos(agent.angle) * agent.speed * dt, WATER_MIN_X, WATER_MAX_X);
            agent.y = clamp(agent.y + Math.sin(agent.angle) * agent.speed * dt, WATER_MIN_Y, WATER_MAX_Y);
            agent.mode = "eager";
          }
        } else if (motionMode !== "off") {
          // Calm meandering home-zone cruising with occasional gentle hover pauses.
          if (agent.pauseTimer > 0) {
            agent.pauseTimer -= dt;
            agent.speed += (1.2 - agent.speed) * Math.min(1, dt * 3);
            agent.x = clamp(agent.x + Math.cos(agent.angle) * agent.speed * dt * 0.4, WATER_MIN_X, WATER_MAX_X);
            agent.y = clamp(agent.y + Math.sin(agent.angle) * agent.speed * dt * 0.4, WATER_MIN_Y, WATER_MAX_Y);
            agent.mode = "hover";
          } else {
            const dx = agent.targetX - agent.x;
            const dy = agent.targetY - agent.y;
            const dist = Math.hypot(dx, dy);

            if (dist < 10) {
              const nextWp = pickHomeWaypoint(cfg);
              agent.targetX = nextWp.x;
              agent.targetY = nextWp.y;
              if (Math.random() < 0.42) {
                agent.pauseTimer = 2.2 + Math.random() * 2.4;
              }
            } else {
              const desiredAngle = Math.atan2(dy, dx);
              const diff = wrapAngleDiff(desiredAngle, agent.angle);
              const maxTurn = 1.35 * speedScale * dt;
              agent.angle += clamp(diff, -maxTurn, maxTurn);
              const cruise = cfg.cruiseSpeed * speedScale;
              agent.speed += (cruise - agent.speed) * Math.min(1, dt * 2.5);
              agent.x = clamp(agent.x + Math.cos(agent.angle) * agent.speed * dt, WATER_MIN_X, WATER_MAX_X);
              agent.y = clamp(agent.y + Math.sin(agent.angle) * agent.speed * dt, WATER_MIN_Y, WATER_MAX_Y);
              agent.mode = "swim";
            }
          }
        }

        syncKoiDom(i, agent);
      }

      if (eatenIds.size > 0) {
        const remaining = activeCrumbs.filter((crumb) => !eatenIds.has(crumb.id));
        crumbsRef.current = remaining;
        setCrumbs(remaining);
      }

      if (shouldRun()) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const ensureLoopRunning = () => {
      if (rafId !== 0 || !shouldRun()) return;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    ensureLoopRunningRef.current = ensureLoopRunning;
    ensureLoopRunning();

    const syncAnimationState = () => {
      if (!shouldRun() && rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      } else {
        ensureLoopRunning();
      }
    };

    const effectsObserver =
      typeof MutationObserver === "function"
        ? new MutationObserver(() => ensureLoopRunning())
        : null;
    effectsObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-effects"],
    });

    const motionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    motionQuery?.addEventListener?.("change", ensureLoopRunning);
    document.addEventListener("visibilitychange", syncAnimationState);
    window.addEventListener("focus", syncAnimationState);
    window.addEventListener("blur", syncAnimationState);

    return () => {
      cancelled = true;
      ensureLoopRunningRef.current = () => {};
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      effectsObserver?.disconnect();
      motionQuery?.removeEventListener?.("change", ensureLoopRunning);
      document.removeEventListener("visibilitychange", syncAnimationState);
      window.removeEventListener("focus", syncAnimationState);
      window.removeEventListener("blur", syncAnimationState);
    };
  }, [interactive, spawnSplash, syncKoiDom]);

  // While holding a breadcrumb in interactive mode, track the cursor and drop it into the pond on click.
  useEffect(() => {
    if (!interactive || !holdingCrumb) return;
    ensureLoopRunningRef.current();

    const updateCursorEl = (x: number, y: number) => {
      pointerPosRef.current = { x, y };
      if (cursorCrumbRef.current) {
        cursorCrumbRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      }
    };
    updateCursorEl(pointerPosRef.current.x, pointerPosRef.current.y);

    const onPointerMove = (event: PointerEvent) => {
      updateCursorEl(event.clientX, event.clientY);
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) {
        setHoldingCrumb(false);
        return;
      }
      const target = event.target as HTMLElement | null;
      if (jarRef.current && target && jarRef.current.contains(target)) {
        return; // Let the clay jar click handler toggle holding state.
      }
      if (hasOpenModal() || target?.closest(INTERACTIVE_SELECTOR)) {
        // Clicking an app control, titlebar, or anything while a modal is open puts the crumb away cleanly.
        setHoldingCrumb(false);
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      dropCrumbAtClientPoint(event.clientX, event.clientY);
      setHoldingCrumb(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHoldingCrumb(false);
      }
    };

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      setHoldingCrumb(false);
    };

    const onWindowBlur = () => {
      setHoldingCrumb(false);
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { capture: true });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown, { capture: true });
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [dropCrumbAtClientPoint, holdingCrumb, interactive]);

  const handleJarClick = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (event.clientX === 0 && event.clientY === 0 && jarRef.current) {
      const rect = jarRef.current.getBoundingClientRect();
      pointerPosRef.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    } else {
      pointerPosRef.current = { x: event.clientX, y: event.clientY };
    }
    setHoldingCrumb((prev) => !prev);
    setJarPopping(true);
    if (jarPopTimerRef.current !== null) {
      window.clearTimeout(jarPopTimerRef.current);
    }
    jarPopTimerRef.current = window.setTimeout(() => {
      jarPopTimerRef.current = null;
      setJarPopping(false);
    }, 260);
  }, []);

  return (
    <>
      <div aria-hidden="true" className="lily-pond-scene">
        <div ref={stageRef} className="pond-stage">
          {ripples.map((r, index) => (
            <i
              key={index}
              className="pond-ripple"
              style={
                {
                  left: r.left,
                  top: r.top,
                  "--ripple-time": r.duration,
                  "--ripple-delay": r.delay,
                } as CSSProperties
              }
            />
          ))}
          {koiConfigs.map((cfg, index) => (
            <div
              key={cfg.style}
              ref={(el) => {
                koiElementRefs.current[index] = el;
              }}
              className="pond-koi-agent"
              style={
                {
                  width: `${(100 * cfg.size) / POND_WIDTH}%`,
                  "--route-art": `url("/lily-pond/koi-${cfg.style}-route.png")`,
                  "--route-phase": `-${(index * 0.37).toFixed(2)}s`,
                } as CSSProperties
              }
            >
              <i className="pond-koi-swim" />
              <i className="pond-koi-hover" />
            </div>
          ))}
          <div className="pond-pads-layer" />
          {crumbs.map((crumb) => (
            <i
              key={crumb.id}
              className="pond-floating-crumb"
              style={{
                left: `${(100 * crumb.x) / POND_WIDTH}%`,
                top: `${(100 * crumb.y) / POND_HEIGHT}%`,
              }}
            />
          ))}
          {splashes.map((splash) => (
            <i
              key={splash.id}
              className="pond-eat-splash"
              style={{
                left: `${(100 * splash.x) / POND_WIDTH}%`,
                top: `${(100 * splash.y) / POND_HEIGHT}%`,
              }}
            />
          ))}
          {pondFrogs.map(([variant, x, paws, size, behavior, cycle], index) => (
            <i
              key={`${variant}-${index}`}
              className={`pond-frog pond-frog-${behavior}`}
              style={
                {
                  left: `${(100 * x) / POND_WIDTH}%`,
                  bottom: `${(100 * (POND_HEIGHT - paws)) / POND_HEIGHT}%`,
                  width: `${(100 * size) / POND_WIDTH}%`,
                  backgroundImage: `url("/lily-pond/${variant}.png")`,
                  "--frog-cycle": `${cycle}s`,
                  "--frog-phase": `-${(index * 2.37).toFixed(2)}s`,
                } as CSSProperties
              }
            />
          ))}
          {catchVignettes.map(({ kind, x, y, duration, phase }) => (
            <div
              key={kind}
              className="pond-catch-vignette"
              style={
                {
                  left: `${(100 * x) / POND_WIDTH}%`,
                  top: `${(100 * y) / POND_HEIGHT}%`,
                  backgroundImage: `url("/lily-pond/frog-catch-${kind}.png")`,
                  "--catch-time": `${duration}s`,
                  "--catch-phase": `-${phase}s`,
                } as CSSProperties
              }
            />
          ))}
          {fireflies.map((ff, index) => (
            <i
              key={index}
              className="pond-firefly"
              style={
                {
                  left: ff.left,
                  top: ff.top,
                  "--ff-time": ff.duration,
                  "--ff-delay": ff.delay,
                } as CSSProperties
              }
            />
          ))}
        </div>
      </div>

      {interactive && (
        <button
          ref={jarRef}
          type="button"
          onClick={handleJarClick}
          aria-label={holdingCrumb ? "Put breadcrumb back in clay jar" : "Take a breadcrumb from the clay jar"}
          aria-pressed={holdingCrumb}
          data-holding={holdingCrumb ? "true" : "false"}
          data-pop={jarPopping ? "true" : "false"}
          className="pond-clay-jar"
        />
      )}

      {interactive && holdingCrumb && (
        <i
          ref={cursorCrumbRef}
          aria-hidden="true"
          className="pond-cursor-crumb"
          style={{
            transform: `translate3d(${pointerPosRef.current.x}px, ${pointerPosRef.current.y}px, 0)`,
          }}
        />
      )}
    </>
  );
});
