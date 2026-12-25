import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LilyPondScene } from "../LilyPondScene";
import { Modal } from "../ui/modal";

describe("LilyPondScene clay jar & koi feeding", () => {
  let rafQueue: FrameRequestCallback[] = [];
  let now = 1000;

  beforeEach(() => {
    rafQueue = [];
    now = 1000;
    document.documentElement.setAttribute("data-effects", "full");
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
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

  it("cancels holding cleanly on non-primary click, titlebar drag, window blur, or open modal backdrop", () => {
    const onCloseModal = vi.fn();
    const { container, getByRole, rerender } = render(
      <>
        <LilyPondScene />
        <header data-tauri-drag-region>Titlebar</header>
        <Modal isOpen={false} onClose={onCloseModal} ariaLabel="Test Dialog">
          <div>Modal Body</div>
        </Modal>
      </>,
    );

    const jar = getByRole("button", { name: /breadcrumb/i });
    const titlebar = container.querySelector("[data-tauri-drag-region]") as HTMLElement;

    // Middle-click cancels instead of dropping a crumb.
    fireEvent.click(jar, { clientX: 900, clientY: 600 });
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 1, clientX: 200, clientY: 200 }),
      );
    });
    expect(container.querySelector(".pond-cursor-crumb")).toBeNull();
    expect(container.querySelectorAll(".pond-floating-crumb")).toHaveLength(0);

    // Clicking a desktop titlebar drag region cancels instead of dropping a crumb.
    fireEvent.click(jar, { clientX: 900, clientY: 600 });
    act(() => {
      titlebar.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 200, clientY: 12 }),
      );
    });
    expect(container.querySelector(".pond-cursor-crumb")).toBeNull();
    expect(container.querySelectorAll(".pond-floating-crumb")).toHaveLength(0);

    // Window blur puts the crumb away cleanly.
    fireEvent.click(jar, { clientX: 900, clientY: 600 });
    fireEvent.blur(window);
    expect(container.querySelector(".pond-cursor-crumb")).toBeNull();

    // When a modal is open, clicking the modal backdrop cancels holding without blocking modal dismissal or dropping a crumb.
    fireEvent.click(jar, { clientX: 900, clientY: 600 });
    rerender(
      <>
        <LilyPondScene />
        <header data-tauri-drag-region>Titlebar</header>
        <Modal isOpen={true} onClose={onCloseModal} ariaLabel="Test Dialog">
          <div>Modal Body</div>
        </Modal>
      </>,
    );
    const pointerDown = new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 20,
      clientY: 20,
    });
    act(() => {
      document.body.dispatchEvent(pointerDown);
    });
    expect(pointerDown.defaultPrevented).toBe(false);
    expect(container.querySelector(".pond-cursor-crumb")).toBeNull();
    expect(container.querySelectorAll(".pond-floating-crumb")).toHaveLength(0);
  });

  it("positions the cursor crumb at the jar center when activated via keyboard and pauses idle rAF when effects are off", () => {
    document.documentElement.setAttribute("data-effects", "off");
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

    // When effects are off and no crumbs exist, no idle animation frame is scheduled.
    expect(rafQueue).toHaveLength(0);

    const jar = getByRole("button", { name: /breadcrumb/i });
    vi.spyOn(jar, "getBoundingClientRect").mockReturnValue({
      left: 900,
      top: 580,
      width: 42,
      height: 46,
      right: 942,
      bottom: 626,
      x: 900,
      y: 580,
      toJSON: () => ({}),
    });

    // Keyboard activation reports clientX=0, clientY=0; crumb should anchor to jar center (921, 603).
    fireEvent.click(jar, { clientX: 0, clientY: 0 });
    const cursorCrumb = container.querySelector(".pond-cursor-crumb") as HTMLElement;
    expect(cursorCrumb).not.toBeNull();
    expect(cursorCrumb.style.transform).toBe("translate3d(921px, 603px, 0)");

    // Dropping a crumb wakes the rAF loop even with effects="off", lets a koi eat it, then pauses again.
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 190, clientY: 210 }),
      );
    });
    expect(rafQueue.length).toBeGreaterThan(0);

    act(() => {
      stepFrames(60, 40);
    });
    expect(container.querySelectorAll(".pond-floating-crumb")).toHaveLength(0);
    expect(rafQueue).toHaveLength(0);
  });

  it("positions koi using GPU translate3d transforms without mutating inline left/top", () => {
    const { container } = render(<LilyPondScene />);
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

    act(() => {
      stepFrames(3, 40);
    });

    const koiEls = Array.from(container.querySelectorAll<HTMLElement>(".pond-koi-agent"));
    expect(koiEls).toHaveLength(5);
    for (const el of koiEls) {
      expect(el.style.left).toBe("");
      expect(el.style.top).toBe("");
      expect(el.style.transform).toMatch(/^translate3d\([\d.]+px, [\d.]+px, 0\) translate\(-50%, -50%\) rotate\([-\d.]+rad\)$/);
    }
  });

  it("disables the clay-jar crumb mode and pauses the koi rAF loop when interactive is false (Reader mode)", () => {
    const { container, getByRole, queryByRole, rerender } = render(<LilyPondScene interactive={true} />);

    // Pick up a breadcrumb while interactive, and verify rAF loop is scheduled.
    const jar = getByRole("button", { name: /breadcrumb/i });
    fireEvent.click(jar, { clientX: 900, clientY: 600 });
    expect(container.querySelector(".pond-cursor-crumb")).not.toBeNull();
    expect(rafQueue.length).toBeGreaterThan(0);

    // Entering Reader mode (`interactive={false}`) hides clay jar, clears held crumb, and pauses rAF.
    rerender(<LilyPondScene interactive={false} />);
    expect(queryByRole("button", { name: /breadcrumb/i })).toBeNull();
    expect(container.querySelector(".pond-cursor-crumb")).toBeNull();

    // Pointerdowns while non-interactive must not drop crumbs or prevent default.
    const pointerDown = new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 190,
      clientY: 210,
    });
    act(() => {
      document.body.dispatchEvent(pointerDown);
    });
    expect(pointerDown.defaultPrevented).toBe(false);
    expect(container.querySelectorAll(".pond-floating-crumb")).toHaveLength(0);

    // Draining any queued callback does not reschedule another rAF while non-interactive.
    act(() => {
      stepFrames(1, 40);
    });
    expect(rafQueue).toHaveLength(0);

    // Returning to non-Reader mode restores the clay jar and resumes the koi rAF loop cleanly.
    rerender(<LilyPondScene interactive={true} />);
    expect(getByRole("button", { name: /breadcrumb/i })).toBeTruthy();
    expect(container.querySelector(".pond-cursor-crumb")).toBeNull();
    expect(rafQueue.length).toBeGreaterThan(0);
  });
});
