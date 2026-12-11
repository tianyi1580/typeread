import type { CustomKeyboardSound } from "../types";

interface CustomClip {
  samples: Float32Array<ArrayBuffer>;
  sampleRate: number;
}

// Keep imported audio in the local WebView, independent of the original file.
async function accessClips<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("typeread-keyboard-sounds", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("clips");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction("clips", mode);
      const request = action(transaction.objectStore("clips"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function listCustomSounds() {
  const keys = await accessClips("readonly", store => store.getAllKeys());
  return keys.filter((key): key is CustomKeyboardSound => typeof key === "string" && key.startsWith("custom:"));
}

export async function readCustomSound(id: CustomKeyboardSound): Promise<CustomClip> {
  const clip = await accessClips("readonly", store => store.get(id));
  if (!clip) throw new Error("This recording is missing on this device. Import it again.");
  return clip;
}

export async function saveCustomSound(file: File, audio: AudioContext): Promise<CustomKeyboardSound> {
  if (file.size > 5 * 1024 * 1024) throw new Error("Choose a recording under 5 MB.");
  const buffer = await audio.decodeAudioData(await file.arrayBuffer()).catch(() => {
    throw new Error("This audio file could not be decoded. Try a WAV or MP3 recording.");
  });
  if (buffer.duration > 2) throw new Error("Choose a single keystroke up to two seconds long.");
  const samples = new Float32Array(buffer.length);
  // Use the strongest channel so opposite-phase stereo can't cancel a quiet strike.
  let peak = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const values = buffer.getChannelData(channel);
    let channelPeak = 0;
    for (const value of values) channelPeak = Math.max(channelPeak, Math.abs(value));
    if (channelPeak > peak) {
      peak = channelPeak;
      samples.set(values);
    }
  }
  if (peak < 0.0001) throw new Error("The recording is silent. Choose another clip.");
  const onset = samples.findIndex(value => Math.abs(value) >= peak * 0.012);
  const trimmed = samples.slice(Math.max(0, onset - Math.round(buffer.sampleRate * 0.0003)));
  for (let i = 0; i < trimmed.length; i++) trimmed[i] *= 0.23 / peak;
  const id: CustomKeyboardSound = `custom:${crypto.randomUUID()}/${file.name}`;
  await accessClips("readwrite", store => store.put({ samples: trimmed, sampleRate: buffer.sampleRate }, id));
  return id;
}
