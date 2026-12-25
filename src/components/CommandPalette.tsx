import React, { useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "./ui/modal";
import {
  BookOpenIcon,
  ChartIcon,
  KeyboardIcon,
  SearchIcon,
  SettingsIcon,
  SlidersIcon,
  TargetIcon,
  TrophyIcon,
  UploadIcon,
  CloseIcon,
} from "./ui/icons";
import { themeMap } from "../theme";
import { cn, MOD_KEY } from "../lib/utils";
import { progressPercent } from "../lib/progression";
import type { ActiveTab, AppSettings, BookRecord, ParsedBook, ProfileProgress, ThemeName } from "../types";

interface CommandItem {
  id: string;
  group: string;
  label: string;
  subtitle?: string;
  active?: boolean;
  shortcut?: string;
  icon: React.ReactNode;
  keywords?: string;
  onSelect: () => void;
}

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  books: BookRecord[];
  currentBook: ParsedBook | null;
  activeTab: ActiveTab;
  settings: AppSettings;
  profile: ProfileProgress | null;
  desktopReady: boolean;
  onNavigateTab: (tab: ActiveTab) => void;
  onOpenBook: (bookId: number) => void;
  onSelectChapter: (chapterIndex: number) => void;
  onOpenSettings: () => void;
  onImportBooks: () => void;
  onBrowseCatalog: () => void;
  onStartSmartDrill: () => void;
  onSettingsChange: (settings: AppSettings) => void;
}

export function CommandPalette({
  isOpen,
  onClose,
  books,
  currentBook,
  activeTab,
  settings,
  profile,
  desktopReady,
  onNavigateTab,
  onOpenBook,
  onSelectChapter,
  onOpenSettings,
  onImportBooks,
  onBrowseCatalog,
  onStartSmartDrill,
  onSettingsChange,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setSelectedIndex(0);
      const timer = window.setTimeout(() => inputRef.current?.focus(), 15);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen]);

  const unlocks = profile?.unlocks;

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      {
        id: "nav-library",
        group: "Navigation",
        label: "Library",
        active: activeTab === "library",
        shortcut: `${MOD_KEY}1`,
        icon: <BookOpenIcon size={16} />,
        keywords: "books home collection browse search resume",
        onSelect: () => onNavigateTab("library"),
      },
      {
        id: "nav-practice",
        group: "Navigation",
        label: "Practice",
        active: activeTab === "type-test",
        shortcut: `${MOD_KEY}2`,
        icon: <KeyboardIcon size={16} />,
        keywords: "practice wpm speed timed drill warm up",
        onSelect: () => onNavigateTab("type-test"),
      },
      {
        id: "nav-smart-drill",
        group: "Navigation",
        label: "Weak-Key Drill",
        icon: <TargetIcon size={16} />,
        keywords: "start drill weak keys mistakes heatmap smart transitions",
        onSelect: () => onStartSmartDrill(),
      },
      {
        id: "nav-analytics",
        group: "Navigation",
        label: "Analytics",
        active: activeTab === "analytics",
        shortcut: `${MOD_KEY}3`,
        icon: <ChartIcon size={16} />,
        keywords: "stats profile level xp heatmap graphs analytics",
        onSelect: () => onNavigateTab("analytics"),
      },
      {
        id: "nav-achievements",
        group: "Navigation",
        label: "Achievements",
        active: activeTab === "achievements",
        shortcut: `${MOD_KEY}4`,
        icon: <TrophyIcon size={16} />,
        keywords: "awards badges milestones speed volume endurance",
        onSelect: () => onNavigateTab("achievements"),
      },
      {
        id: "action-settings",
        group: "Actions",
        label: "Open Settings",
        shortcut: `${MOD_KEY},`,
        icon: <SettingsIcon size={16} />,
        keywords: "preferences appearance font layout themes backups",
        onSelect: () => onOpenSettings(),
      },
      {
        id: "action-browse-classics",
        group: "Actions",
        label: "Browse Free Classics…",
        icon: <BookOpenIcon size={16} />,
        keywords: "catalog free classics public domain download epub books",
        onSelect: () => onBrowseCatalog(),
      },
    ];

    if (desktopReady) {
      list.push({
        id: "action-import",
        group: "Actions",
        label: "Import Books…",
        shortcut: `${MOD_KEY}O`,
        icon: <UploadIcon size={16} />,
        keywords: "upload add epub pdf txt md markdown",
        onSelect: () => onImportBooks(),
      });
    }

    if (currentBook) {
      list.push(
        {
          id: "mode-type",
          group: "Reader Mode",
          label: `Type "${currentBook.title}"`,
          active: activeTab === "reader" && settings.interactionMode === "type",
          icon: <KeyboardIcon size={16} />,
          keywords: "typing type mode",
          onSelect: () => {
            onSettingsChange({ ...settings, interactionMode: "type" });
            onNavigateTab("reader");
          },
        },
        {
          id: "mode-read",
          group: "Reader Mode",
          label: `Read "${currentBook.title}"`,
          active: activeTab === "reader" && settings.interactionMode === "read",
          icon: <BookOpenIcon size={16} />,
          keywords: "reading read mode",
          onSelect: () => {
            onSettingsChange({ ...settings, interactionMode: "read" });
            onNavigateTab("reader");
          },
        },
        {
          id: "mode-versus",
          group: "Reader Mode",
          label: `Race Pace Bot in “${currentBook.title}”`,
          active: activeTab === "reader" && settings.interactionMode === "versus",
          icon: <TargetIcon size={16} />,
          keywords: "versus race bot pace mode",
          onSelect: () => {
            onSettingsChange({ ...settings, interactionMode: "versus" });
            onNavigateTab("reader");
          },
        },
      );

      if (activeTab === "reader") {
        list.push(
          {
            id: "layout-spread",
            group: "Reader Layout",
            label: "Spread",
            active: settings.readerMode === "spread",
            icon: <BookOpenIcon size={16} />,
            keywords: "reader layout spread two page pages",
            onSelect: () => onSettingsChange({ ...settings, readerMode: "spread" }),
          },
          {
            id: "layout-scroll",
            group: "Reader Layout",
            label: "Scroll",
            active: settings.readerMode === "scroll",
            icon: <BookOpenIcon size={16} />,
            keywords: "reader layout scroll continuous vertical",
            onSelect: () => onSettingsChange({ ...settings, readerMode: "scroll" }),
          },
        );
        currentBook.chapters.forEach((ch, index) => {
          list.push({
            id: `chapter-${ch.id}-${index}`,
            group: `Chapters · ${currentBook.title}`,
            label: `${index + 1}. ${ch.title}`,
            icon: <BookOpenIcon size={16} />,
            keywords: `chapter ${index + 1} ${ch.title}`,
            onSelect: () => onSelectChapter(index),
          });
        });
      }
    }

    books.forEach((book) => {
      const pct = progressPercent(book.typeProgress);
      list.push({
        id: `book-${book.id}`,
        group: "Books",
        label: book.title,
        subtitle: `${book.author ? `${book.author} · ` : ""}${pct}% typed`,
        icon: <BookOpenIcon size={16} />,
        keywords: `${book.title} ${book.author ?? ""} ${book.format}`,
        onSelect: () => onOpenBook(book.id),
      });
    });

    (Object.entries(themeMap) as Array<[ThemeName, (typeof themeMap)[ThemeName]]>).forEach(([key, def]) => {
      const locked =
        (key === "dracula" && !unlocks?.draculaTheme) ||
        (key === "nord" && !unlocks?.nordTheme) ||
        (key === "rosewood" && !unlocks?.rosewoodTheme) ||
        (key === "mocha-blush" && !unlocks?.mochaBlushTheme);
      if (locked) return;

      list.push({
        id: `theme-${key}`,
        group: "Themes",
        label: def.name,
        active: settings.theme === key,
        icon: (
          <span
            className="inline-block h-3.5 w-3.5 rounded-full border border-white/20"
            style={{ backgroundColor: def.accent }}
          />
        ),
        keywords: `theme color ${def.name} ${key}`,
        onSelect: () => onSettingsChange({ ...settings, theme: key }),
      });
    });

    (["full", "subtle", "off"] as const).forEach((level) => {
      list.push({
        id: `effects-${level}`,
        group: "Visual Effects",
        label: level.charAt(0).toUpperCase() + level.slice(1),
        active: settings.effectsIntensity === level,
        icon: <SlidersIcon size={16} />,
        keywords: `effects intensity motion particles ${level} animation`,
        onSelect: () => onSettingsChange({ ...settings, effectsIntensity: level }),
      });
    });

    return list;
  }, [
    activeTab,
    books,
    currentBook,
    desktopReady,
    onBrowseCatalog,
    onImportBooks,
    onNavigateTab,
    onOpenBook,
    onOpenSettings,
    onSelectChapter,
    onSettingsChange,
    onStartSmartDrill,
    settings,
    unlocks,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      let bookCount = 0;
      let chapterCount = 0;
      return items.filter((item) => {
        if (item.id.startsWith("book-")) {
          bookCount += 1;
          return bookCount <= 6;
        }
        if (item.id.startsWith("chapter-")) {
          chapterCount += 1;
          return chapterCount <= 6;
        }
        return true;
      });
    }
    const terms = q.split(/\s+/);
    return items
      .map((item, idx) => {
        const labelLower = item.label.toLowerCase();
        const haystack = `${labelLower} ${(item.subtitle ?? "").toLowerCase()} ${item.group.toLowerCase()} ${(item.keywords ?? "").toLowerCase()}`;
        if (!terms.every((term) => haystack.includes(term))) {
          return null;
        }
        let score = 0;
        if (labelLower === q) score = 100;
        else if (labelLower.startsWith(q)) score = 60;
        else if (terms.every((term) => labelLower.includes(term))) score = 30;
        else if (terms.some((term) => labelLower.includes(term))) score = 10;
        return { item, idx, score };
      })
      .filter((entry): entry is { item: CommandItem; idx: number; score: number } => entry !== null)
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx))
      .map((entry) => entry.item);
  }, [items, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    setSelectedIndex((prev) => Math.min(prev, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(`[data-cmd-index="${selectedIndex}"]`);
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % filtered.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
    } else if (event.key === "Enter") {
      // Let native button activation handle non-input buttons (e.g. Clear search button).
      if (event.target !== inputRef.current && (event.target as HTMLElement | null)?.tagName === "BUTTON") {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const target = filtered[selectedIndex];
      if (target) {
        target.onSelect();
        onClose();
      }
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel="Command Palette"
      zIndexClassName="z-[110]"
      panelClassName="w-full max-w-xl overflow-hidden rounded-[28px] p-0"
    >
      <div onKeyDown={handleKeyDown} className="flex flex-col">
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-5 py-4">
          <SearchIcon size={18} className="shrink-0 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            data-autofocus
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Jump to a book, screen, chapter, or theme…"
            className="w-full bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--text-muted)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear command search"
              className="rounded-full p-1 text-[var(--text-muted)] hover:bg-[var(--panel-soft)] hover:text-[var(--text)]"
            >
              <CloseIcon size={14} />
            </button>
          )}
          <kbd className="hidden rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)] sm:inline-block">
            Esc
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[380px] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-sm text-[var(--text-muted)]">
              No matching commands or books for “{query}”.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const prevGroup = idx > 0 ? filtered[idx - 1].group : null;
              const showGroup = item.group !== prevGroup;
              const isSelected = idx === selectedIndex;

              return (
                <React.Fragment key={item.id}>
                  {showGroup && (
                    <div className={cn("px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]", idx === 0 ? "pt-1.5" : "pt-3")}>
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-cmd-index={idx}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onFocus={() => setSelectedIndex(idx)}
                    onClick={() => {
                      item.onSelect();
                      onClose();
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2 text-left transition-colors",
                      isSelected
                        ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                        : "text-[var(--text)] hover:bg-[var(--panel-soft)]",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className={cn("shrink-0", isSelected ? "text-[var(--accent-fg)]" : "text-[var(--text-muted)]")}>
                        {item.icon}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{item.label}</p>
                        {item.subtitle && (
                          <p
                            className={cn(
                              "truncate text-xs",
                              isSelected ? "text-[var(--accent-fg)]/80" : "text-[var(--text-muted)]",
                            )}
                          >
                            {item.subtitle}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {item.active && (
                        <span
                          className={cn(
                            "text-[11px] font-semibold",
                            isSelected ? "text-[var(--accent-fg)]/85" : "text-[var(--accent)]",
                          )}
                        >
                          Active
                        </span>
                      )}
                      {item.shortcut && (
                        <kbd
                          className={cn(
                            "rounded-lg border px-2 py-0.5 text-[11px] font-medium",
                            isSelected
                              ? "border-[var(--accent-fg)]/25 bg-[var(--accent-fg)]/10 text-[var(--accent-fg)]"
                              : "border-[var(--border)] bg-[var(--panel-soft)] text-[var(--text-muted)]",
                          )}
                        >
                          {item.shortcut}
                        </kbd>
                      )}
                    </div>
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border)] px-5 py-2.5 text-[11px] text-[var(--text-muted)]">
          <span>↑↓ to navigate · ↵ to select</span>
          <span>{`${MOD_KEY}K`}</span>
        </div>
      </div>
    </Modal>
  );
}
