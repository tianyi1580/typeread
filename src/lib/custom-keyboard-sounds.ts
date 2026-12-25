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

export async function deleteCustomSound(id: CustomKeyboardSound): Promise<void> {
  await accessClips("readwrite", store => store.delete(id));
}

/**
 * Finds the first real keystroke transient (ignoring low-level mic/room noise),
 * preserves a ~1 ms attack pre-roll snapped to a near-zero crossing, and normalizes peak gain.
 */
export function trimKeystrokeSamples(samples: Float32Array, sampleRate: number): Float32Array<ArrayBuffer> {
  const n = samples.length;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(samples[i]);
    if (v > peak) peak = v;
  }
  if (peak < 0.0001) {
    throw new Error("The recording is silent. Choose another clip.");
  }

  // Estimate leading room/mic noise floor from the first 4 ms if it's below 12% of peak.
  const leadCount = Math.min(n, Math.round(sampleRate * 0.004));
  let leadPeak = 0;
  for (let i = 0; i < leadCount; i++) {
    const v = Math.abs(samples[i]);
    if (v > leadPeak) leadPeak = v;
  }
  const noiseFloor = leadPeak < peak * 0.12 ? leadPeak : 0;
  const threshold = Math.min(peak * 0.22, Math.max(peak * 0.10, noiseFloor * 2.5));

  // Require at least 2 samples within a 0.3 ms window to reject single-sample glitches.
  const sustainWin = Math.max(2, Math.round(sampleRate * 0.0003));
  let hit = 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(samples[i]) >= threshold) {
      const end = Math.min(n, i + sustainWin);
      let count = 0;
      for (let j = i; j < end; j++) {
        if (Math.abs(samples[j]) >= threshold * 0.7) count++;
      }
      if (count >= 2 || i + 1 >= n) {
        hit = i;
        break;
      }
    }
  }

  let start = 0;
  if (hit > 0) {
    const minBack = Math.round(sampleRate * 0.0008);
    const maxBack = Math.round(sampleRate * 0.0015);
    const quiet = Math.max(peak * 0.025, noiseFloor * 1.15);
    start = Math.max(0, hit - minBack);
    const limit = Math.min(hit, maxBack);
    for (let k = minBack; k <= limit; k++) {
      const idx = hit - k;
      start = idx;
      if (Math.abs(samples[idx]) <= quiet) break;
    }

    // Snap to nearest minimum-amplitude sample around the trim point to avoid DC clicks.
    const lo = Math.max(0, start - Math.round(sampleRate * 0.00035));
    const hi = Math.min(hit, start + Math.round(sampleRate * 0.00015));
    let bestIdx = start;
    let bestAmp = Math.abs(samples[start]);
    for (let idx = lo; idx <= hi; idx++) {
      const amp = Math.abs(samples[idx]);
      if (amp < bestAmp) {
        bestAmp = amp;
        bestIdx = idx;
      }
    }
    start = bestIdx;
  }

  const trimmed = new Float32Array(new ArrayBuffer((n - start) * 4));
  const scale = 0.23 / peak;
  for (let i = 0; i < trimmed.length; i++) {
    trimmed[i] = samples[start + i] * scale;
  }

  // Apply a tiny 0.3 ms fade-in only if the trimmed boundary isn't already near zero.
  if (trimmed.length > 0 && Math.abs(trimmed[0]) > 0.004) {
    const fadeSamples = Math.min(trimmed.length, Math.max(1, Math.round(sampleRate * 0.0003)));
    for (let i = 0; i < fadeSamples; i++) {
      trimmed[i] *= i / fadeSamples;
    }
  }

  return trimmed;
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
  const trimmed = trimKeystrokeSamples(samples, buffer.sampleRate);
  const id: CustomKeyboardSound = `custom:${crypto.randomUUID()}/${file.name}`;
  await accessClips("readwrite", store => store.put({ samples: trimmed, sampleRate: buffer.sampleRate }, id));
  return id;
}
