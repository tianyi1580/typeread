import { memo, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

type Coat = "tabby" | "siamese" | "blue-loaf" | "tuxedo" | "cream-loaf" | "calico" |
  "tortie" | "snow" | "silver" | "spotted" | "midnight" | "marmalade" | "ragdoll";

// Coordinates are the left edge and paw line in source-art pixels. The room
// uses a 480 × 320 painting. Each case tile contains eight 64 × 58 cubbies.
type Perch = readonly [coat: Coat, x: number, paws: number, width: number];
const room: readonly Perch[] = [
  ["blue-loaf", 43, 144, 27], ["snow", 106, 144, 24], ["cream-loaf", 225, 141, 26],
  ["ragdoll", 373, 144, 28], ["calico", 63, 196, 30], ["spotted", 175, 196, 25],
  ["silver", 276, 196, 26], ["tuxedo", 411, 196, 29], ["siamese", 127, 208, 19],
];
// Floor routes stay clear of furniture. Distance is measured in the same room pixels as x.
const floorRoutes = [
  { coat: "tortie", x: 28, paws: 273, size: 24, distance: 58, duration: 46, phase: 5 },
  { coat: "tabby", x: 174, paws: 291, size: 31, distance: 94, duration: 54, phase: 21 },
  { coat: "midnight", x: 365, paws: 281, size: 29, distance: 64, duration: 50, phase: 34 },
];

const cases: Record<"left" | "right", readonly Perch[]> = {
  left: [
    ["tabby", 17, 52, 25], ["silver", 31, 40, 25], ["snow", 6, 26, 20],
    ["calico", 5, 52, 28], ["midnight", 5, 52, 27], ["spotted", 33, 52, 26],
    ["cream-loaf", 5, 52, 28], ["tortie", 33, 52, 25],
  ],
  right: [
    ["siamese", 21, 52, 24], ["cream-loaf", 5, 41, 18], ["blue-loaf", 6, 52, 28],
    ["marmalade", 32, 40, 27], ["ragdoll", 5, 52, 28], ["tuxedo", 33, 52, 25],
    ["calico", 4, 52, 26], ["snow", 32, 52, 26],
  ],
};

function Resident({ perch, width, height, index }: {
  perch: Perch; width: number; height: number; index: number;
}) {
  const [coat, x, paws, size] = perch;
  const style = {
    left: `${100 * x / width}%`,
    bottom: `${100 * (height - paws) / height}%`,
    width: `${100 * size / width}%`,
    backgroundImage: `url("/cat-cafe/${coat}.png")`,
    "--cat-cycle": `${7 + index % 9}s`,
    "--cat-phase": `-${(index * 1.73).toFixed(2)}s`,
  } as CSSProperties;
  return <i className={coat === "tabby" ? "cafe-cat cafe-tabby" : "cafe-cat"} style={style} />;
}

function Bookcase({ side }: { side: "left" | "right" }) {
  const ref = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current!;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width) setRows(Math.ceil(height / (width * 58 / 64)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className={`cafe-case cafe-case-${side}`}>
      {Array.from({ length: rows }, (_, row) => {
        const slot = row % 8;
        // Position each cubby's art and resident together to avoid fractional
        // rounding drift between tiled backgrounds and separately laid-out cats.
        return (
          <div key={row} className="cafe-shelf" style={{ backgroundPositionY: `${slot * 100 / 7}%` }}>
            <Resident perch={cases[side][slot]} width={64} height={58} index={row + (side === "right" ? 19 : 0)} />
          </div>
        );
      })}
    </div>
  );
}

export const CatCafeScene = memo(function CatCafeScene({ occluded = false }: { occluded?: boolean }) {
  return (
    <div aria-hidden="true" className="cat-cafe-scene">
      {!occluded && (
        <div className="cafe-room-cats">
          {room.map((perch, index) => (
            <Resident key={perch[0]} perch={perch} width={480} height={320} index={index + 37} />
          ))}
          {floorRoutes.map(({ coat, x, paws, size, distance, duration, phase }) => (
            <div key={coat} className="cafe-route" style={{
              left: `${100 * x / 480}%`, bottom: `${100 * (320 - paws) / 320}%`,
              width: `${100 * size / 480}%`, "--route-end": `${100 * distance / size}%`,
              "--route-stop": `${50 * distance / size}%`, "--route-time": `${duration}s`,
              "--route-phase": `-${phase}s`, "--route-art": `url("/cat-cafe/${coat}-route.png")`,
            } as CSSProperties}>
              <i className="cafe-cat cafe-walker"><i className="cafe-gait" /><i className="cafe-activity" /></i>
            </div>
          ))}
          <div className="cafe-windowsill-cup" />
        </div>
      )}
      <Bookcase side="left" />
      <Bookcase side="right" />
    </div>
  );
});
