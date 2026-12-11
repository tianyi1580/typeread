import { readCustomSound, saveCustomSound } from "./custom-keyboard-sounds";
import { isCustomKeyboardSound, type KeyboardSound } from "../types";

type LoadedPack = { buffer: AudioBuffer; keys?: Record<string, [number, number]> };
let context: AudioContext | undefined;
let active: { sound: KeyboardSound; ready: Promise<void>; pack?: LoadedPack } | undefined;

function getAudio() {
  context ??= new AudioContext({ latencyHint: "interactive" });
  return context;
}

async function loadPack(audio: AudioContext, sound: Exclude<KeyboardSound, "off">): Promise<LoadedPack> {
  if (isCustomKeyboardSound(sound)) {
    const clip = await readCustomSound(sound);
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
    if (context) void context.close().catch(() => {});
    context = undefined;
    return;
  }
  if (active?.sound === sound) return active.ready;
  const audio = getAudio();
  // Selection can change during decoding. Only the currently selected pack can play.
  const ready = loadPack(audio, sound).then(pack => {
    if (active?.ready === ready) active.pack = pack;
  }).catch(error => {
    if (active?.ready === ready) active = undefined;
    throw error;
  });
  active = { sound, ready };
  return ready;
}

export function importKeyboardSound(file: File) {
  return saveCustomSound(file, getAudio());
}

export function wakeKeyboardAudio() {
  if (context && context.state !== "running") void context.resume().catch(() => {});
}

export function playKeyboardSound(sound: KeyboardSound, code = "KeyA") {
  if (!context || active?.sound !== sound || !active.pack) return;
  const { buffer, keys } = active.pack;
  const audio = context;
  const strike = () => {
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    if (keys) {
      const [start, duration] = keys[code] ?? keys.KeyA;
      source.start(0, start, duration);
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
