import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { openUrl as tauriOpenUrl } from "@tauri-apps/plugin-opener";
import {
  writeImage as tauriWriteImage,
  writeText as tauriWriteText,
} from "@tauri-apps/plugin-clipboard-manager";
import type {
  AnalyticsSummary,
  AppSettings,
  BookRecord,
  CatalogManifest,
  ParsedBook,
  ProcessKeystrokeBatchInput,
  ProcessKeystrokeBatchResult,
  TypingSessionInput,
} from "../types";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

/**
 * Checks if the application is running in a Tauri desktop environment.
 * 
 * @returns True if running in Tauri.
 */
function isDesktop() {
  return typeof window !== "undefined" && typeof window.__TAURI_INTERNALS__ !== "undefined";
}

/**
 * Internal helper to invoke a Tauri command.
 * 
 * @param command - The command name.
 * @param payload - Optional arguments.
 * @returns Promise resolving to the command result.
 */
async function call<T>(command: string, payload?: Record<string, unknown>): Promise<T> {
  if (!isDesktop()) {
    throw new Error("Desktop backend is unavailable. Run the application through Tauri to access local files.");
  }
  try {
    return await invoke<T>(command, payload);
  } catch (caught) {
    if (caught instanceof Error) {
      throw caught;
    }
    throw new Error(typeof caught === "string" ? caught : "An unexpected desktop backend error occurred.");
  }
}

/**
 * TypeRead API client for Tauri backend commands.
 */
export const api = {
  isDesktop,

  assetUrl: (path: string | null) => (path && isDesktop() ? convertFileSrc(path) : null),
  importBooks: () => call<BookRecord[]>("import_books"),
  importBookPaths: (paths: string[]) => call<BookRecord[]>("import_book_paths", { paths }),
  listBooks: () => call<BookRecord[]>("list_books"),
  loadBook: (bookId: number) => call<ParsedBook>("load_book", { bookId }),
  updateProgress: (bookId: number, currentIndex: number, currentChapter: number, progress?: number) =>
    call<void>("update_progress", { bookId, currentIndex, currentChapter, progress: progress ?? null }),
  updateReadProgress: (bookId: number, readIndex: number, readChapter: number, progress?: number) =>
    call<void>("update_read_progress", { bookId, readIndex, readChapter, progress: progress ?? null }),
  renameBook: (bookId: number, title: string) => call<void>("rename_book", { bookId, title }),
  setBookPinned: (bookId: number, pinned: boolean) => call<void>("set_book_pinned", { bookId, pinned }),
  deleteBook: (bookId: number) => call<void>("delete_book", { bookId }),
  saveSession: (session: TypingSessionInput) => call<void>("save_session", { session }),
  processKeystrokeBatch: (payload: ProcessKeystrokeBatchInput) =>
    call<ProcessKeystrokeBatchResult>("process_keystroke_batch", { payload }),
  getAnalytics: () => call<AnalyticsSummary>("get_analytics"),
  getSettings: () => call<AppSettings>("get_settings"),
  saveSettings: (settings: AppSettings) => call<AppSettings>("save_settings", { settings }),
  exportDatabase: () => call<boolean>("export_database"),
  importDatabase: () => call<boolean>("import_database"),
  clearSessionHistory: () => call<void>("clear_session_history"),
  deleteLibrary: () => call<void>("delete_library"),
  gainOneLevel: () => call<void>("gain_one_level"),
  updateBookCover: (bookId: number, imageDataBase64: string) =>
    call<void>("update_book_cover", { bookId, imageDataBase64 }),
  getBookCover: (path: string) => call<string>("get_book_cover", { path }),
  fetchCatalog: (forceRefresh?: boolean) =>
    call<CatalogManifest>("fetch_catalog", { forceRefresh: forceRefresh ?? false }),
  downloadCatalogBook: (bookId: string) =>
    call<BookRecord>("download_catalog_book", { bookId }),
  setWindowVibrancy: (enabled: boolean) =>
    isDesktop() ? call<boolean>("set_window_vibrancy", { enabled }) : Promise.resolve(false),
  prepareKeyboardSoundNative: (packId: string) =>
    call<void>("prepare_keyboard_sound_native", { packId }),
  loadCustomKeyboardSoundNative: (samples: Float32Array, sampleRate: number) => {
    const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
    return call<void>("load_custom_keyboard_sound_native", {
      samplesBase64: bytesToBase64(bytes),
      sampleRate,
    });
  },
  playKeyboardSoundNative: (code: string) =>
    invoke<void>("play_keyboard_sound_native", { code }),
  wakeKeyboardSoundNative: () =>
    isDesktop() ? invoke<void>("wake_keyboard_sound_native").catch(() => {}) : Promise.resolve(),
  stopKeyboardSoundNative: () =>
    isDesktop() ? call<void>("stop_keyboard_sound_native") : Promise.resolve(),
  openUrl: async (url: string) => {
    if (isDesktop()) {
      await tauriOpenUrl(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  },
  /**
   * Saves a PNG share card. On desktop this opens a native save dialog (returns false if cancelled);
   * in the browser it triggers a download.
   */
  saveShareImage: async (pngBytes: Uint8Array, defaultName: string): Promise<boolean> => {
    if (isDesktop()) {
      return call<boolean>("save_share_image", { imageBase64: bytesToBase64(pngBytes), defaultName });
    }
    const url = URL.createObjectURL(new Blob([pngBytes as BlobPart], { type: "image/png" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = defaultName;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },
  /** Copies PNG bytes to the system clipboard as an image. */
  copyImage: async (pngBytes: Uint8Array) => {
    if (isDesktop()) {
      await tauriWriteImage(pngBytes);
      return;
    }
    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": new Blob([pngBytes as BlobPart], { type: "image/png" }) }),
    ]);
  },
  /** Copies plain text to the system clipboard. */
  copyText: async (text: string) => {
    if (isDesktop()) {
      await tauriWriteText(text);
      return;
    }
    await navigator.clipboard.writeText(text);
  },
};

/**
 * Encodes bytes as a base64 string without blowing the call stack on large buffers.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

type BeforeCloseFlush = () => Promise<unknown> | void;
const beforeCloseFlushes = new Set<BeforeCloseFlush>();

/** Registers an async flush handler invoked before the desktop window closes. */
export function registerBeforeCloseFlush(fn: BeforeCloseFlush): () => void {
  beforeCloseFlushes.add(fn);
  return () => {
    beforeCloseFlushes.delete(fn);
  };
}

/** Runs all registered before-close flush handlers concurrently. */
export async function runBeforeCloseFlushes(): Promise<void> {
  const tasks = Array.from(beforeCloseFlushes, (fn) => Promise.resolve().then(fn).catch(() => {}));
  await Promise.allSettled(tasks);
}
