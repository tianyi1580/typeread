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
