import { create } from "zustand";
import {
  APP_FONTS,
  EFFECTS_INTENSITIES,
  INTERACTION_MODES,
  KEYBOARD_LAYOUT_IDS,
  isKeyboardSound,
  PRACTICE_WORD_BANK_TYPES,
  PROFILE_BIO_MAX_CHARS,
  READ_FONTS,
  USERNAME_MAX_CHARS,
  READER_MODES,
  THEME_NAMES,
  TYPE_TEST_DURATIONS,
} from "../types";
import type { ActiveTab, AnalyticsSummary, AppSettings, BookRecord, InteractionMode, ParsedBook, ReaderMode, ToastItem } from "../types";

/**
 * Global application state managed by Zustand.
 */
interface AppState {
  /** Currently active navigation tab. */
  activeTab: ActiveTab;
  /** List of available books. */
  books: BookRecord[];
  /** The currently loaded book with parsed text. */
  currentBook: ParsedBook | null;
  /** ID of the selected book. */
  selectedBookId: number | null;
  /** Index of the selected chapter in the current book. */
  selectedChapterIndex: number;
  /** Current reader mode (scroll or spread). */
  readerMode: ReaderMode;
  /** Current interaction mode (type or read). */
  interactionMode: InteractionMode;
  /** Application settings. */
  settings: AppSettings;
  /** Analytics summary data. */
  analytics: AnalyticsSummary | null;
  /** Map of per-chapter typing cursor indices (key format: "bookId-chapterIndex"). */
  chapterProgress: Record<string, number>;
  /** Map of per-chapter reading cursor indices (key format: "bookId-chapterIndex"). */
  chapterReadProgress: Record<string, number>;
  /** Whether the desktop environment is ready. */
  desktopReady: boolean;
  /** Active toast notifications. */
  toasts: ToastItem[];
  /** Optional custom keys/bigrams passed from Analytics into Practice Weak-Key Drill. */
  practiceDrillKeys: string[] | null;
  /** Whether Weak Keys targeting is enabled independently of Easy/Medium/Hard difficulty. */
  practiceWeakKeysEnabled: boolean;
  setDesktopReady: (ready: boolean) => void;
  setActiveTab: (tab: AppState["activeTab"]) => void;
  setBooks: (books: BookRecord[]) => void;
  setCurrentBook: (book: ParsedBook | null) => void;
  setSelectedBookId: (bookId: number | null) => void;
  setSelectedChapterIndex: (index: number) => void;
  setReaderMode: (mode: ReaderMode) => void;
  setInteractionMode: (mode: InteractionMode) => void;
  setSettings: (settings: AppSettings) => void;
  setAnalytics: (analytics: AnalyticsSummary | null) => void;
  setChapterProgress: (bookId: number, chapterIndex: number, index: number) => void;
  setChapterReadProgress: (bookId: number, chapterIndex: number, index: number) => void;
  updateBookTypingProgress: (bookId: number, currentIndex: number, currentChapter: number, progress?: number) => void;
  updateBookReadingProgress: (bookId: number, readIndex: number, readChapter: number, progress?: number) => void;
  clearChapterProgress: () => void;
  pushToast: (toast: Omit<ToastItem, "id"> & { id?: string }) => string;
  dismissToast: (id: string) => void;
  setPracticeDrillKeys: (keys: string[] | null) => void;
  setPracticeWeakKeysEnabled: (enabled: boolean) => void;
}


export const defaultSettings: AppSettings = {
  theme: "frosted-glass",
  font: "jetbrains-mono",
  readFont: "inter",
  readerMode: "spread",
  interactionMode: "type",
  baseFontSize: 18,
  lineHeight: 1.7,
  tabToSkip: true,
  ignoreQuotationMarks: false,
  ignoredCharacters: "",
  focusMode: true,
  keyboardSound: "off",
  keyboardLayout: "qwerty-us",
  customKeyboardLayout: "",
  smoothCaret: false,
  typeTestDuration: 60,
  versusBotCpm: 300,
  practiceWordBankType: "easy",
  errorColor: "#ed8796",
  successColor: "#a6da95",
  effectsIntensity: "full",
  username: "",
  profileBio: "",
};

function normalizeProfileText(value: unknown, max: number): string {
  if (typeof value !== "string") {
    return "";
  }
  return Array.from(value.trim()).slice(0, max).join("").trimEnd();
}

function isOneOf<T extends string | number>(value: unknown, allowedValues: readonly T[]): value is T {
  return allowedValues.some((allowedValue) => allowedValue === value);
}

function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const trimmed = value.trim();
  const shortMatch = /^#([0-9A-F]{3})$/i.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  if (/^#[0-9A-F]{6}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return fallback;
}

function normalizeAppSettings(settings: AppSettings): AppSettings {
  const s = settings || defaultSettings;

  return {
    ...defaultSettings,
    ...s,
    theme: isOneOf(s.theme, THEME_NAMES) ? s.theme : defaultSettings.theme,
    font: isOneOf(s.font, APP_FONTS) ? s.font : defaultSettings.font,
    readFont: isOneOf(s.readFont, READ_FONTS) ? s.readFont : defaultSettings.readFont,
    readerMode: isOneOf(s.readerMode, READER_MODES) ? s.readerMode : defaultSettings.readerMode,
    interactionMode: isOneOf(s.interactionMode, INTERACTION_MODES) ? s.interactionMode : defaultSettings.interactionMode,
    keyboardSound: isKeyboardSound(s.keyboardSound) ? s.keyboardSound : "off",
    keyboardLayout: isOneOf(s.keyboardLayout, KEYBOARD_LAYOUT_IDS) ? s.keyboardLayout : defaultSettings.keyboardLayout,
    typeTestDuration: isOneOf(s.typeTestDuration, TYPE_TEST_DURATIONS)
      ? s.typeTestDuration
      : defaultSettings.typeTestDuration,
    practiceWordBankType: isOneOf(s.practiceWordBankType, PRACTICE_WORD_BANK_TYPES)
      ? s.practiceWordBankType
      : defaultSettings.practiceWordBankType,
    effectsIntensity: isOneOf(s.effectsIntensity, EFFECTS_INTENSITIES)
      ? s.effectsIntensity
      : defaultSettings.effectsIntensity,
    username: normalizeProfileText(s.username, USERNAME_MAX_CHARS),
    profileBio: normalizeProfileText(s.profileBio, PROFILE_BIO_MAX_CHARS),

    // Numeric bounds and types
    baseFontSize: typeof s.baseFontSize === "number" && s.baseFontSize >= 8 && s.baseFontSize <= 72
      ? s.baseFontSize
      : defaultSettings.baseFontSize,
    lineHeight: typeof s.lineHeight === "number" && s.lineHeight >= 1 && s.lineHeight <= 3
      ? s.lineHeight
      : defaultSettings.lineHeight,
    versusBotCpm: typeof s.versusBotCpm === "number" && s.versusBotCpm >= 10 && s.versusBotCpm <= 2000
      ? s.versusBotCpm
      : defaultSettings.versusBotCpm,

    // Boolean flags
    tabToSkip: typeof s.tabToSkip === "boolean" ? s.tabToSkip : defaultSettings.tabToSkip,
    ignoreQuotationMarks:
      typeof s.ignoreQuotationMarks === "boolean" ? s.ignoreQuotationMarks : defaultSettings.ignoreQuotationMarks,
    focusMode: typeof s.focusMode === "boolean" ? s.focusMode : defaultSettings.focusMode,
    smoothCaret: typeof s.smoothCaret === "boolean" ? s.smoothCaret : defaultSettings.smoothCaret,

    // String fields
    customKeyboardLayout: typeof s.customKeyboardLayout === "string" ? s.customKeyboardLayout : defaultSettings.customKeyboardLayout,
    ignoredCharacters: typeof s.ignoredCharacters === "string" ? s.ignoredCharacters : defaultSettings.ignoredCharacters,
    errorColor: normalizeHexColor(s.errorColor, defaultSettings.errorColor),
    successColor: normalizeHexColor(s.successColor, defaultSettings.successColor),
  };
}

const WEAK_KEYS_STORAGE_KEY = "typeread_weak_keys_enabled";

function readStoredWeakKeysEnabled(): boolean | null {
  try {
    const raw = window.localStorage.getItem(WEAK_KEYS_STORAGE_KEY);
    if (raw === "true") return true;
    if (raw === "false") return false;
    return null;
  } catch {
    return null;
  }
}

function writeStoredWeakKeysEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(WEAK_KEYS_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage quota or restriction errors.
  }
}

const initialSettings = normalizeAppSettings(defaultSettings);

export const useAppStore = create<AppState>((set) => ({
  activeTab: "library",
  books: [],
  currentBook: null,
  selectedBookId: null,
  selectedChapterIndex: 0,
  readerMode: initialSettings.readerMode,
  interactionMode: initialSettings.interactionMode,
  settings: initialSettings,
  analytics: null,
  chapterProgress: {},
  chapterReadProgress: {},
  desktopReady: false,
  toasts: [],
  practiceDrillKeys: null,
  practiceWeakKeysEnabled: readStoredWeakKeysEnabled() ?? false,
  setDesktopReady: (desktopReady) => set({ desktopReady }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setBooks: (books) => set({ books }),
  setCurrentBook: (currentBook) => set({ currentBook }),
  setSelectedBookId: (selectedBookId) => set({ selectedBookId }),
  setSelectedChapterIndex: (selectedChapterIndex) => set({ selectedChapterIndex: Math.max(0, selectedChapterIndex) }),
  setReaderMode: (readerMode) =>
    set((state) => {
      const validMode = isOneOf(readerMode, READER_MODES) ? readerMode : defaultSettings.readerMode;
      return {
        readerMode: validMode,
        settings: {
          ...state.settings,
          readerMode: validMode,
        },
      };
    }),
  setInteractionMode: (interactionMode) =>
    set((state) => {
      const validMode = isOneOf(interactionMode, INTERACTION_MODES) ? interactionMode : defaultSettings.interactionMode;
      return {
        interactionMode: validMode,
        settings: {
          ...state.settings,
          interactionMode: validMode,
        },
      };
    }),
  setSettings: (settings) => {
    const normalizedSettings = normalizeAppSettings(settings);
    return set((state) => {
      const storedWeak = readStoredWeakKeysEnabled();
      const nextWeakKeysEnabled =
        normalizedSettings.practiceWordBankType === "smart" && storedWeak === null
          ? true
          : state.practiceWeakKeysEnabled;
      return {
        settings: normalizedSettings,
        readerMode: normalizedSettings.readerMode,
        interactionMode: normalizedSettings.interactionMode,
        practiceWeakKeysEnabled: nextWeakKeysEnabled,
      };
    });
  },
  setAnalytics: (analytics) => set({ analytics }),
  setChapterProgress: (bookId, chapterIndex, index) =>
    set((state) => ({
      chapterProgress: {
        ...state.chapterProgress,
        [`${bookId}-${Math.max(0, chapterIndex)}`]: Math.max(0, index),
      },
    })),
  setChapterReadProgress: (bookId, chapterIndex, index) =>
    set((state) => ({
      chapterReadProgress: {
        ...state.chapterReadProgress,
        [`${bookId}-${Math.max(0, chapterIndex)}`]: Math.max(0, index),
      },
    })),
  updateBookTypingProgress: (bookId, currentIndex, currentChapter, progress) =>
    set((state) => {
      const safeChapter = Math.max(0, currentChapter);
      const safeIndex = Math.max(0, currentIndex);
      const chapterKey = `${bookId}-${safeChapter}`;
      const progressMapChanged = state.chapterProgress[chapterKey] !== safeIndex;

      const existingBook = state.books.find((b) => b.id === bookId);
      const nextBookProgress = progress ?? existingBook?.typeProgress ?? 0;
      const booksChanged = Boolean(
        existingBook &&
          (existingBook.currentIndex !== currentIndex ||
            existingBook.currentChapter !== currentChapter ||
            Math.abs(existingBook.typeProgress - nextBookProgress) > 1e-6),
      );

      const active = state.currentBook;
      const nextActiveProgress = active ? (progress ?? active.typeProgress) : 0;
      const activeChanged = Boolean(
        active &&
          active.id === bookId &&
          (active.currentIndex !== currentIndex ||
            active.currentChapter !== currentChapter ||
            Math.abs(active.typeProgress - nextActiveProgress) > 1e-6),
      );

      if (!progressMapChanged && !booksChanged && !activeChanged) {
        return state;
      }

      return {
        ...(progressMapChanged
          ? {
              chapterProgress: {
                ...state.chapterProgress,
                [chapterKey]: safeIndex,
              },
            }
          : {}),
        ...(booksChanged
          ? {
              books: state.books.map((b) =>
                b.id === bookId
                  ? {
                      ...b,
                      currentIndex,
                      currentChapter,
                      typeProgress: progress ?? b.typeProgress,
                    }
                  : b,
              ),
            }
          : {}),
        ...(activeChanged && active
          ? {
              currentBook: {
                ...active,
                currentIndex,
                currentChapter,
                typeProgress: nextActiveProgress,
              },
            }
          : {}),
      };
    }),
  updateBookReadingProgress: (bookId, readIndex, readChapter, progress) =>
    set((state) => {
      const safeChapter = Math.max(0, readChapter);
      const safeIndex = Math.max(0, readIndex);
      const chapterKey = `${bookId}-${safeChapter}`;
      const progressMapChanged = state.chapterReadProgress[chapterKey] !== safeIndex;

      const existingBook = state.books.find((b) => b.id === bookId);
      const nextBookProgress = progress ?? existingBook?.readProgress ?? 0;
      const booksChanged = Boolean(
        existingBook &&
          (existingBook.readIndex !== readIndex ||
            existingBook.readChapter !== readChapter ||
            Math.abs(existingBook.readProgress - nextBookProgress) > 1e-6),
      );

      const active = state.currentBook;
      const nextActiveProgress = active ? (progress ?? active.readProgress) : 0;
      const activeChanged = Boolean(
        active &&
          active.id === bookId &&
          (active.readIndex !== readIndex ||
            active.readChapter !== readChapter ||
            Math.abs(active.readProgress - nextActiveProgress) > 1e-6),
      );

      if (!progressMapChanged && !booksChanged && !activeChanged) {
        return state;
      }

      return {
        ...(progressMapChanged
          ? {
              chapterReadProgress: {
                ...state.chapterReadProgress,
                [chapterKey]: safeIndex,
              },
            }
          : {}),
        ...(booksChanged
          ? {
              books: state.books.map((b) =>
                b.id === bookId
                  ? {
                      ...b,
                      readIndex,
                      readChapter,
                      readProgress: progress ?? b.readProgress,
                    }
                  : b,
              ),
            }
          : {}),
        ...(activeChanged && active
          ? {
              currentBook: {
                ...active,
                readIndex,
                readChapter,
                readProgress: nextActiveProgress,
              },
            }
          : {}),
      };
    }),
  clearChapterProgress: () => set({ chapterProgress: {}, chapterReadProgress: {} }),
  pushToast: (toast) => {
    const id = toast.id ?? `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    set((state) => ({
      toasts: [...state.toasts.filter((item) => item.id !== id).slice(-3), { ...toast, id }],
    }));
    return id;
  },
  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((item) => item.id !== id),
    })),
  setPracticeDrillKeys: (practiceDrillKeys) => set({ practiceDrillKeys }),
  setPracticeWeakKeysEnabled: (practiceWeakKeysEnabled) => {
    writeStoredWeakKeysEnabled(practiceWeakKeysEnabled);
    set({ practiceWeakKeysEnabled });
  },
}));
