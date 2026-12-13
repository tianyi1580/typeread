import { memo, type CSSProperties } from "react";

type FrogVariant =
  | "leaf-frog"
  | "moss-toad"
  | "lotus-frog"
  | "amber-frog"
  | "rain-frog"
  | "sleepy-frog"
  | "hat-frog"
  | "crown-frog"
  | "hop-frog"
  | "peek-frog";

type FrogBehavior = "idle" | "curious" | "hop" | "peek";
type KoiStyle = "kohaku" | "sanke" | "gold" | "orange" | "asagi";
type CatchKind = "dragonfly" | "fly-left" | "fly-right";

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

// Five colorful koi swimming peacefully along clear open-water channels.
const koiRoutes: ReadonlyArray<{
  style: KoiStyle;
  x: number;
  y: number;
  size: number;
  distance: number;
  duration: number;
  phase: number;
}> = [
  { style: "kohaku", x: 24, y: 94, size: 29, distance: 84, duration: 50, phase: 6 },
  { style: "asagi", x: 332, y: 100, size: 27, distance: 92, duration: 56, phase: 19 },
  { style: "gold", x: 22, y: 230, size: 28, distance: 74, duration: 54, phase: 31 },
  { style: "sanke", x: 158, y: 256, size: 31, distance: 112, duration: 68, phase: 44 },
  { style: "orange", x: 344, y: 242, size: 28, distance: 84, duration: 60, phase: 13 },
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

export const LilyPondScene = memo(function LilyPondScene() {
  return (
    <div aria-hidden="true" className="lily-pond-scene">
      <div className="pond-stage">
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
        {koiRoutes.map(({ style, x, y, size, distance, duration, phase }) => (
          <div
            key={style}
            className="pond-koi-route"
            style={
              {
                left: `${(100 * x) / 480}%`,
                bottom: `${(100 * (320 - y)) / 320}%`,
                width: `${(100 * size) / 480}%`,
                "--route-end": `${(100 * distance) / size}%`,
                "--route-stop": `${(50 * distance) / size}%`,
                "--route-time": `${duration}s`,
                "--route-phase": `-${phase}s`,
                "--route-art": `url("/lily-pond/koi-${style}-route.png")`,
              } as CSSProperties
            }
          >
            <i className="pond-koi">
              <i className="pond-koi-swim" />
              <i className="pond-koi-hover" />
            </i>
          </div>
        ))}
        {pondFrogs.map(([variant, x, paws, size, behavior, cycle], index) => (
          <i
            key={`${variant}-${index}`}
            className={`pond-frog pond-frog-${behavior}`}
            style={
              {
                left: `${(100 * x) / 480}%`,
                bottom: `${(100 * (320 - paws)) / 320}%`,
                width: `${(100 * size) / 480}%`,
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
                left: `${(100 * x) / 480}%`,
                top: `${(100 * y) / 320}%`,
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
  );
});
