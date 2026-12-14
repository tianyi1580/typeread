import { beforeEach, describe, expect, it, vi } from "vitest";
import { trimKeystrokeSamples } from "../custom-keyboard-sounds";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => path,
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeImage: vi.fn(),
  writeText: vi.fn(),
}));

describe("trimKeystrokeSamples", () => {
  it("strips leading room-noise floor before the actual transient while preserving ~1ms pre-roll", () => {
    const sampleRate = 48000;
    const total = Math.round(sampleRate * 0.15); // 150ms
    const samples = new Float32Array(total);

    // 45ms of low-level ambient mic noise (~3% of peak, which previously tripped the 1.2% threshold)
    const strikeAt = Math.round(sampleRate * 0.045);
    for (let i = 0; i < strikeAt; i++) {
      samples[i] = Math.sin(i * 0.2) * 0.025;
    }
    // Sharp keystroke transient peaking at 0.8
    for (let i = strikeAt; i < strikeAt + 400; i++) {
      const env = Math.exp(-(i - strikeAt) / 120);
      samples[i] = Math.sin((i - strikeAt) * 0.5 + 0.3) * 0.8 * env;
    }

    const trimmed = trimKeystrokeSamples(samples, sampleRate);
    // Should have trimmed at least 42ms of leading dead air
    expect(trimmed.length).toBeLessThan(total - Math.round(sampleRate * 0.042));
    // First 10% peak transient should arrive within 2.0ms
    let peak = 0;
    for (let i = 0; i < trimmed.length; i++) peak = Math.max(peak, Math.abs(trimmed[i]));
    expect(peak).toBeCloseTo(0.23, 2);

    const first10 = trimmed.findIndex(v => Math.abs(v) >= peak * 0.1);
    const onsetMs = (first10 / sampleRate) * 1000;
    expect(onsetMs).toBeLessThanOrEqual(2.0);
  });

  it("rejects completely silent clips", () => {
    expect(() => trimKeystrokeSamples(new Float32Array(1024), 48000)).toThrow(/silent/i);
  });

  it("ignores an isolated single-sample glitch before the real keystroke transient", () => {
    const sampleRate = 48000;
    const total = Math.round(sampleRate * 0.12);
    const samples = new Float32Array(total);
    // Single-sample electrical pop at 5 ms
    samples[Math.round(sampleRate * 0.005)] = 0.35;
    // Real keystroke at 40 ms
    const strikeAt = Math.round(sampleRate * 0.04);
    for (let i = strikeAt; i < strikeAt + 300; i++) {
      samples[i] = Math.sin((i - strikeAt) * 0.4 + 0.2) * 0.8 * Math.exp(-(i - strikeAt) / 100);
    }

    const trimmed = trimKeystrokeSamples(samples, sampleRate);
    // Should skip past the 5ms glitch and trim ~38ms of leading silence
    expect(trimmed.length).toBeLessThan(total - Math.round(sampleRate * 0.036));
  });

  it("preserves already-trimmed clips that start immediately at t=0", () => {
    const sampleRate = 48000;
    const total = 4800;
    const samples = new Float32Array(total);
    for (let i = 0; i < 400; i++) {
      samples[i] = Math.sin(i * 0.5 + 0.2) * 0.7 * Math.exp(-i / 100);
    }
    const trimmed = trimKeystrokeSamples(samples, sampleRate);
    expect(trimmed.length).toBe(total);
  });
});

describe("keyboard-sound backend routing and eager resume", () => {
  const resumeMock = vi.fn().mockResolvedValue(undefined);
  const closeMock = vi.fn().mockResolvedValue(undefined);
  const startMock = vi.fn();
  const connectMock = vi.fn();

  class FakeAudioContext {
    state: AudioContextState = "suspended";
    sampleRate = 48000;
    destination = {} as AudioDestinationNode;
    resume = resumeMock.mockImplementation(async () => {
      this.state = "running";
    });
    close = closeMock;
    decodeAudioData = vi.fn().mockResolvedValue({ duration: 1, sampleRate: 48000 } as AudioBuffer);
    createBuffer = vi.fn().mockReturnValue({ copyToChannel: vi.fn() } as unknown as AudioBuffer);
    createBufferSource = vi.fn().mockImplementation(() => ({
      buffer: null,
      playbackRate: { value: 1 },
      connect: connectMock,
      start: startMock,
    }));
  }

  beforeEach(async () => {
    vi.resetModules();
    invokeMock.mockReset();
    resumeMock.mockClear();
    closeMock.mockClear();
    startMock.mockClear();
    connectMock.mockClear();
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.endsWith(".json")) {
          return { ok: true, json: async () => ({ KeyA: [0.01, 0.1] }) };
        }
        return { ok: true, arrayBuffer: async () => new ArrayBuffer(16) };
      }),
    );
  });

  it("eagerly resumes AudioContext during prepareKeyboardSound on web", async () => {
    const mod = await import("../keyboard-sound");
    await mod.prepareKeyboardSound("mchose-k99");
    expect(resumeMock).toHaveBeenCalledTimes(1);

    mod.playKeyboardSound("mchose-k99", "KeyA");
    expect(startMock).toHaveBeenCalledWith(0, 0.01, 0.1);
    await mod.prepareKeyboardSound("off");
  });

  it("uses native Tauri audio commands on desktop and falls back to Web Audio on native failure", async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    invokeMock.mockResolvedValue(undefined);

    const mod = await import("../keyboard-sound");
    await mod.prepareKeyboardSound("wallhack-k-001");
    expect(invokeMock).toHaveBeenCalledWith("prepare_keyboard_sound_native", {
      packId: "wallhack-k-001",
    });

    mod.playKeyboardSound("wallhack-k-001", "Space");
    expect(invokeMock).toHaveBeenCalledWith("play_keyboard_sound_native", { code: "Space" });
    expect(startMock).not.toHaveBeenCalled();

    // Turning off stops native stream
    await mod.prepareKeyboardSound("off");
    expect(invokeMock).toHaveBeenCalledWith("stop_keyboard_sound_native", undefined);

    // If native audio fails (e.g. no output device), seamlessly fall back to Web Audio
    invokeMock.mockRejectedValueOnce(new Error("No audio output device available."));
    await mod.prepareKeyboardSound("mchose-k99");
    mod.playKeyboardSound("mchose-k99", "KeyA");
    expect(startMock).toHaveBeenCalledWith(0, 0.01, 0.1);
    await mod.prepareKeyboardSound("off");
  });

  it("serializes rapid native pack switches, skips superseded loads, and never leaks stream on off", async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    let resolveFirst!: () => void;
    let firstStarted!: () => void;
    const firstStartedPromise = new Promise<void>(r => {
      firstStarted = r;
    });
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "prepare_keyboard_sound_native" && !resolveFirst) {
        firstStarted();
        return new Promise<void>(resolve => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(undefined);
    });

    const mod = await import("../keyboard-sound");
    const p1 = mod.prepareKeyboardSound("mchose-k99");
    await firstStartedPromise;
    // While mchose-k99 is in flight, rapidly switch through topre -> wallhack
    const p2 = mod.prepareKeyboardSound("topre-purple-hybrid-pbt");
    const p3 = mod.prepareKeyboardSound("wallhack-k-001");

    // Release the first in-flight native call
    resolveFirst();
    await Promise.all([p1, p2, p3]);

    const prepareCalls = invokeMock.mock.calls
      .filter(([cmd]) => cmd === "prepare_keyboard_sound_native")
      .map(([, args]) => (args as { packId: string }).packId);
    // Intermediate pack "topre-purple-hybrid-pbt" must be skipped completely
    expect(prepareCalls).toEqual(["mchose-k99", "wallhack-k-001"]);

    // Switching to "off" while a load is in flight must stop AFTER the load finishes
    invokeMock.mockClear();
    let resolveLoad!: () => void;
    let loadStarted!: () => void;
    const loadStartedPromise = new Promise<void>(r => {
      loadStarted = r;
    });
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "prepare_keyboard_sound_native") {
        loadStarted();
        return new Promise<void>(resolve => {
          resolveLoad = resolve;
        });
      }
      return Promise.resolve(undefined);
    });
    const loadP = mod.prepareKeyboardSound("mchose-k99");
    await loadStartedPromise;
    const offP = mod.prepareKeyboardSound("off");
    // Stop must not have raced ahead of the in-flight prepare
    expect(invokeMock).not.toHaveBeenCalledWith("stop_keyboard_sound_native", undefined);
    resolveLoad();
    await Promise.all([loadP, offP]);
    const orderedCmds = invokeMock.mock.calls.map(([cmd]) => cmd);
    expect(orderedCmds).toEqual(["prepare_keyboard_sound_native", "stop_keyboard_sound_native"]);
  });

  it("closes temporary AudioContext on desktop if importKeyboardSound fails", async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const mod = await import("../keyboard-sound");
    const oversized = new File([new Uint8Array(6 * 1024 * 1024)], "big.wav", { type: "audio/wav" });
    await expect(mod.importKeyboardSound(oversized)).rejects.toThrow(/5 MB/i);
    expect(closeMock).toHaveBeenCalledTimes(1);
  });
});
