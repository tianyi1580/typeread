import { readCustomSound, saveCustomSound } from "./custom-keyboard-sounds";
import { api } from "./tauri";
import { isCustomKeyboardSound, type KeyboardSound } from "../types";

type LoadedPack = { buffer: AudioBuffer; keys?: Record<string, [number, number]> };
type ActiveSound = {
  sound: KeyboardSound;
  ready: Promise<void>;
  backend?: "native" | "webaudio";
  pack?: LoadedPack;
};

let context: AudioContext | undefined;
let active: ActiveSound | undefined;
let nativeQueue: Promise<void> = Promise.resolve();

function enqueueNativeOp<T>(op: () => Promise<T>): Promise<T> {
  const result = nativeQueue.catch(() => {}).then(op);
  nativeQueue = result.then(
    () => {},
    () => {},
  );
  return result;
}

function getAudio() {
  context ??= new AudioContext({ latencyHint: "interactive" });
  return context;
}

function closeWebAudio() {
  if (context) {
    void context.close().catch(() => {});
    context = undefined;
  }
}

async function loadWebPack(
  audio: AudioContext,
  sound: Exclude<KeyboardSound, "off">,
  preloadedClip?: Awaited<ReturnType<typeof readCustomSound>> | null,
): Promise<LoadedPack> {
  if (isCustomKeyboardSound(sound)) {
    const clip = preloadedClip ?? await readCustomSound(sound);
    const buffer = audio.createBuffer(1, clip.samples.length, clip.sampleRate);
    buffer.copyToChannel(clip.samples, 0);
    return { buffer };
  }
  const path = `${import.meta.env.BASE_URL}keyboard-sounds/${sound}`;
  const [wave, index] = await Promise.all([fetch(path + ".wav"), fetch(path + ".json")]);
  if (!wave.ok || !index.ok) throw new Error("The bundled sound pack could not be loaded.");
  const [buffer, keys] = await Promise.all([
    wave.arrayBuffer().then(bytes => audio.decodeAudioData(bytes)),
    index.json(),
  ]);
  return { buffer, keys };
}

export async function prepareKeyboardSound(sound: KeyboardSound) {
  if (sound === "off") {
    active = undefined;
    closeWebAudio();
    if (api.isDesktop()) {
      await enqueueNativeOp(async () => {
        if (active !== undefined) return;
        await api.stopKeyboardSoundNative();
      }).catch(() => {});
    }
    return;
  }
  if (active?.sound === sound) return active.ready;

  const entry: ActiveSound = {
    sound,
    ready: Promise.resolve(),
  };
  active = entry;

  // Selection can change during loading. Only the currently selected pack can play.
  const ready = (async () => {
    let customClip: Awaited<ReturnType<typeof readCustomSound>> | null = null;
    if (api.isDesktop()) {
      // Read custom clip errors directly rather than masking missing IndexedDB clips as native errors.
      customClip = isCustomKeyboardSound(sound) ? await readCustomSound(sound) : null;
      if (active !== entry) return;
      try {
        const applied = await enqueueNativeOp(async () => {
          if (active !== entry) return false;
          if (customClip) {
            await api.loadCustomKeyboardSoundNative(customClip.samples, customClip.sampleRate);
          } else {
            await api.prepareKeyboardSoundNative(sound);
          }
          return true;
        });
        if (!applied) return;
        if (active === entry) {
          entry.backend = "native";
          closeWebAudio();
        }
        return;
      } catch {
        // Fall through to Web Audio if native audio output is unavailable (e.g. headless/no device).
        if (active !== entry) return;
      }
    }

    const audio = getAudio();
    // Eagerly warm the AudioContext so the first keystroke doesn't pay a 30-55ms cold resume().
    if (audio.state !== "running") {
      void audio.resume().catch(() => {});
    }
    const pack = await loadWebPack(audio, sound, customClip);
    if (active === entry) {
      entry.backend = "webaudio";
      entry.pack = pack;
    }
  })().catch(error => {
    if (active === entry) {
      active = undefined;
      if (api.isDesktop()) {
        void enqueueNativeOp(async () => {
          if (active !== undefined) return;
          await api.stopKeyboardSoundNative();
        }).catch(() => {});
      }
    }
    throw error;
  });

  entry.ready = ready;
  return ready;
}

export async function importKeyboardSound(file: File) {
  const created = !context;
  const audio = getAudio();
  try {
    return await saveCustomSound(file, audio);
  } finally {
    if (created && active?.backend !== "webaudio") {
      closeWebAudio();
    }
  }
}

export function wakeKeyboardAudio() {
  if (active?.backend === "native") {
    void api.wakeKeyboardSoundNative();
    return;
  }
  if (context && context.state !== "running") void context.resume().catch(() => {});
}

export function playKeyboardSound(sound: KeyboardSound, code = "KeyA") {
  if (active?.sound !== sound) return;

  if (active.backend === "native") {
    void api.playKeyboardSoundNative(code).catch(() => {});
    return;
  }

  if (!context || !active.pack) return;
  const { buffer, keys } = active.pack;
  const audio = context;
  const strike = () => {
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    if (keys) {
      const slice = keys[code] ?? keys.KeyA ?? Object.values(keys)[0];
      if (!slice) return;
      source.start(0, slice[0], slice[1]);
    } else {
      // A stable pitch per physical key keeps repeated letters recognizable.
      let hash = 0;
      for (const char of code) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
      const wide = ["Space", "Enter", "Backspace"].includes(code);
      source.playbackRate.value = (wide ? 0.94 : 1) * (0.977 + (hash % 47) / 1000);
      source.start();
    }
  };
  if (audio.state === "running") {
    strike();
    return;
  }
  const pressedAt = performance.now();
  void audio.resume().then(() => {
    if (active?.pack?.buffer === buffer && performance.now() - pressedAt < 40) strike();
  }).catch(() => {});
}
