import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LilyPondScene } from "../LilyPondScene";

describe("LilyPondScene clay jar & koi feeding", () => {
  let rafQueue: FrameRequestCallback[] = [];
  let now = 1000;

  beforeEach(() => {
    rafQueue = [];
    now = 1000;
    document.documentElement.setAttribute("data-effects", "full");
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function stepFrames(count: number, dtMs = 40) {
    for (let i = 0; i < count; i++) {
      now += dtMs;
      const batch = rafQueue.splice(0, rafQueue.length);
      batch.forEach((cb) => cb(now));
    }
  }

  it("collects a breadcrumb from the clay jar, drops it in the pond, and lets koi swim over to eat it", () => {
    const { container, getByRole } = render(<LilyPondScene />);
    const stage = container.querySelector(".pond-stage") as HTMLDivElement;
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 960,
      height: 640,
      right: 960,
      bottom: 640,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const jar = getByRole("button", { name: /breadcrumb/i });
    expect(jar.getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector(".pond-cursor-crumb")).toBeNull();

    // Tap the clay jar to pick up a breadcrumb onto the cursor.
    fireEvent.click(jar, { clientX: 900, clientY: 600 });
    expect(jar.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".pond-cursor-crumb")).not.toBeNull();

    // Drop the breadcrumb into the pond water near the upper-left kohaku koi (~74, 94 => 148, 188 in 960x640).
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 190, clientY: 210 }),
      );
    });
    expect(jar.getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector(".pond-cursor-crumb")).toBeNull();
    expect(container.querySelectorAll(".pond-floating-crumb")).toHaveLength(1);
    expect(container.querySelectorAll(".pond-eat-splash").length).toBeGreaterThanOrEqual(1);

    // Advance animation frames so the nearest koi steers over and eats the breadcrumb.
    act(() => {
      stepFrames(60, 40);
    });

    expect(container.querySelectorAll(".pond-floating-crumb")).toHaveLength(0);
    const hoveringKoi = container.querySelectorAll('.pond-koi-agent[data-state="hover"]');
    expect(hoveringKoi.length).toBeGreaterThanOrEqual(1);
  });

  it("layers floating lily pads above swimming koi and below perched frogs, and nudges crumbs off lily pads", () => {
    const { container, getByRole } = render(<LilyPondScene />);
    const stage = container.querySelector(".pond-stage") as HTMLDivElement;
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 480,
      height: 320,
      right: 480,
      bottom: 320,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const children = Array.from(stage.children);
    const lastKoiIdx = children.reduce(
      (acc, el, idx) => (el.classList.contains("pond-koi-agent") ? idx : acc),
      -1,
    );
    const padsIdx = children.findIndex((el) => el.classList.contains("pond-pads-layer"));
    const firstFrogIdx = children.findIndex((el) => el.classList.contains("pond-frog"));

    expect(lastKoiIdx).toBeGreaterThanOrEqual(0);
    expect(padsIdx).toBeGreaterThan(lastKoiIdx);
    expect(firstFrogIdx).toBeGreaterThan(padsIdx);

    // Dropping a crumb directly onto the center lily pad (216, 198) nudges it into adjacent open water.
    const jar = getByRole("button", { name: /breadcrumb/i });
    fireEvent.click(jar, { clientX: 440, clientY: 300 });
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 216, clientY: 198 }),
      );
    });
    const crumb = container.querySelector(".pond-floating-crumb") as HTMLElement;
    expect(crumb).not.toBeNull();
    const crumbX = (parseFloat(crumb.style.left) / 100) * 480;
    const crumbY = (parseFloat(crumb.style.top) / 100) * 320;
    const distFromPadCenter = Math.hypot((crumbX - 216) / 18, (crumbY - 198) / 10);
    expect(distFromPadCenter).toBeGreaterThanOrEqual(1);
  });

  it("cancels holding a breadcrumb on Escape or when clicking another UI button", () => {
    const { container, getByRole } = render(
      <>
        <LilyPondScene />
        <button type="button">Other Control</button>
      </>,
    );

    const jar = getByRole("button", { name: /breadcrumb/i });
    const otherButton = getByRole("button", { name: "Other Control" });

    fireEvent.click(jar, { clientX: 900, clientY: 600 });
    expect(container.querySelector(".pond-cursor-crumb")).not.toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(container.querySelector(".pond-cursor-crumb")).toBeNull();
    expect(container.querySelectorAll(".pond-floating-crumb")).toHaveLength(0);

    fireEvent.click(jar, { clientX: 900, clientY: 600 });
    expect(container.querySelector(".pond-cursor-crumb")).not.toBeNull();

    act(() => {
      otherButton.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 100 }),
      );
    });
    expect(container.querySelector(".pond-cursor-crumb")).toBeNull();
    expect(container.querySelectorAll(".pond-floating-crumb")).toHaveLength(0);
  });
});
