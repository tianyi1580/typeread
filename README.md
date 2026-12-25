# TypeRead

TypeRead is a local-first desktop application for reading books and practicing typing at the same time. Import your own books or browse the built-in classics catalog, then read normally or type through chapters with live metrics and detailed analytics.

Website & downloads: [typeread-iota.vercel.app](https://typeread-iota.vercel.app)

## Features

- **Local library & starter classics**: Starts with an interactive *Getting Started* guide and four bundled public-domain classics (*The Great Gatsby*, *The Adventures of Sherlock Holmes*, *The Time Machine*, and *Meditations*). Import `.epub`, `.md`, `.txt`, and `.pdf` files via the picker or drag-and-drop with automatic chapter detection, column-aware PDF layout extraction, custom titles, pinning, custom cropped covers, and local SQLite persistence.
- **Free Classics Catalog**: Browse and download 100 curated classic EPUBs directly inside TypeRead with SHA-256 verification and filtering by literary form, genre, length, and search.
- **Forgiving typing engine**:
  - Loose typing with word anchors so mistakes highlight without blocking input.
  - Automatic punctuation normalization (maps curly quotes, en/em-dashes, ellipses, and non-breaking spaces to standard ASCII equivalents) plus customizable auto-skipped character presets and custom rules.
  - Spacebar realignment, word-level deletion (`Option`/`Ctrl + Backspace`), and optional `Tab` word skipping.
- **Reading modes & layouts**: Switch between **Type**, **Read**, and **Versus** (race a configurable CPM pace bot) in either a **2-Page Spread** or **Infinite Scroll** layout, with independent cursor persistence for reading and typing.
- **Themes, sound & accessible typography**:
  - 16 themes, including the animated *Pixel Cat Café* and *Pixel Lily Pond* themes, the matte *E‑Paper* theme, 4 live animated particle backgrounds (*Rainy Window*, *Winter Night*, *Nebula Drift*, *Satin Heart*), *Frosted Glass* window vibrancy (macOS vibrancy & Windows 11 Mica), light and dark classics (*Sepia*, *Solarized Light*, *Catppuccin Macchiato*, *Gruvbox Dark*), and level-unlockable themes (*Dracula*, *Rosewood*, *Nord*, *Mocha Blush*).
  - Bundled mechanical keyboard sound packs (*Topre Purple Hybrid PBT*, *MCHOSE K99*, *Wallhack K-001*) with optional custom keystroke audio imports.
  - Separate typing and reading font selectors include *Georgia* for a book-style serif, alongside *JetBrains Mono*, *Fira Code*, *Geist Mono*, *Atkinson Hyperlegible Mono*, *OpenDyslexic Mono*, *Inter*, *Atkinson Hyperlegible*, *Lexend*, and *OpenDyslexic*.
  - Configurable font size, line height, focus mode, smooth caret, custom success/error colors, and effects intensity (`full`, `subtle`, `off`, plus OS reduced-motion support).
- **Practice, analytics & sharing**:
  - Timed tests (`15s` / `30s` / `60s` / `120s`), difficulty word banks (*Easy*, *Medium*, *Hard*), and targeted Weak-Key Drills.
  - Rolling WPM/accuracy charts, rhythm/focus/consistency scores, keyboard accuracy and finger-drift heatmaps (QWERTY, Colemak, Dvorak, or custom layouts), and bigram transition tables (fastest, slowest, and error-prone).
  - XP, levels, daily streaks with a 2x Rested buffer, 24 achievements, and a customizable **Typing Passport** with PNG/text share cards for sessions, finished books, achievements, and your profile.
- **Local-first & portable**: `Cmd/Ctrl + K` command palette, SQLite database export/import, and zero accounts or telemetry.

## Tech Stack

- **Desktop runtime**: [Tauri v2](https://tauri.app/) (Rust)
- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, Framer Motion
- **State**: [Zustand](https://zustand.docs.pmnd.rs/)
- **Database**: SQLite via `rusqlite`

## Project Structure

```text
typeread/
├── src-tauri/
│   ├── assets/starter_books/ # Bundled public-domain starter EPUBs
│   └── src/
│       ├── main.rs           # Tauri commands, IPC, and app setup
│       ├── catalog.rs        # Remote classics catalog fetch, SHA-256 verification, and import
│       ├── db.rs             # SQLite schema, migrations, backups, and queries
│       ├── parser.rs         # EPUB, Markdown, TXT, and PDF parsing
│       ├── parser/           # Column-aware PDF layout extraction
│       ├── analytics.rs      # Typing metrics, heatmaps, and bigram transition analysis
│       ├── models.rs         # Shared Rust data models
│       ├── starter_books.rs  # Bundled starter library definitions
│       └── welcome.rs        # Built-in Getting Started guide
├── public/fonts/             # Bundled OpenDyslexic and Atkinson Hyperlegible Mono fonts
├── catalog/                  # Curated public-domain EPUB catalog and manifest (GitHub Pages)
├── scripts/                  # Catalog build/verify and release/Homebrew sync scripts
├── src/
│   ├── components/           # Views, reader, analytics, modals, and UI primitives
│   ├── hooks/                # Keystroke batching, font loading, and effects hooks
│   ├── lib/                  # Achievements, catalog helpers, layouts, progression, share cards, Tauri IPC
│   ├── store/                # Zustand store
│   └── utils/                # Pagination, practice drills, and typing engine logic
├── tests/books/              # Typing Lab test fixtures, import edge cases, and golden parser snapshots
└── website/                  # Standalone landing and download page (deployed on Vercel)
```

## Installation

Download the latest release from [typeread-iota.vercel.app](https://typeread-iota.vercel.app) or [GitHub Releases](https://github.com/tianyi1580/typeread/releases/latest).

### macOS (Homebrew)

```bash
brew install --cask tianyi1580/tap/typeread
```

Or tap and install separately:

```bash
brew tap tianyi1580/tap
brew install --cask typeread
```

To update:

```bash
brew update && brew upgrade --cask typeread
```

### Windows

Download and run the latest `x64` setup `.exe` from [GitHub Releases](https://github.com/tianyi1580/typeread/releases/latest).

## Website

The landing and download page lives in [`website/`](website/README.md) as a standalone Vite + React app deployed on Vercel at [typeread-iota.vercel.app](https://typeread-iota.vercel.app).

```bash
cd website
npm install
npm run dev
```

Release links fetch dynamically from GitHub Releases. Mac App Store and code-signing toggles live in [`website/src/config/releases.ts`](website/src/config/releases.ts).

## Local Development

Requires [current stable Rust](https://www.rust-lang.org/), [Node.js (22.12+ on the 22.x line)](https://nodejs.org/), and `npm`.

```bash
git clone https://github.com/tianyi1580/typeread.git
cd typeread
npm install
npm run tauri dev
```

To build a release bundle:

```bash
npm run tauri build
```

## Testing & Verification

```bash
# TypeScript typecheck, Vitest suite, and frontend build
npm run lint
npm test
npm run build

# Rust backend, parser, DB, and golden snapshot tests
cd src-tauri && cargo test --no-default-features

# Curated catalog schema, checksum, and EPUB cleanliness check
python3 scripts/build_catalog.py --verify-only

# Website typecheck and build
npm --prefix website run lint
npm --prefix website run build
```

See [`tests/books/README.md`](tests/books/README.md) for the Typing Lab manual and automated fixture test matrix, and [`catalog/README.md`](catalog/README.md) for catalog maintenance and full EPUB parser verification commands.

## Versioning

Complete the [release checklist](RELEASE.md) before tagging a public release. Once the candidate has passed those checks:

```bash
npm version <patch|minor|major>
git push origin main --follow-tags
```

The `version` script runs `scripts/sync_version.cjs` to keep `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, and `website/src/config/releases.ts` in sync before committing and tagging. Pushing a `v*` tag triggers [`.github/workflows/release.yml`](.github/workflows/release.yml) to build macOS and Windows installers, publish the GitHub Release, and update the Homebrew tap cask.

## License

TypeRead’s code uses the [MIT License](LICENSE). The three bundled keyboard sound packs use CC BY 4.0. The [recording credits](public/keyboard-sounds/CREDITS.txt) identify the creators, sources and edits for each pack. Desktop installations include the credits and license in the application resources under `licenses/keyboard-sounds/`.
