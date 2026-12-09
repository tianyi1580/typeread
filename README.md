# TypeRead

TypeRead is a local desktop application for reading books and practicing typing at the same time. Import your own books and either read them normally or type through them with live metrics and analytics.

Website & downloads: [typeread-iota.vercel.app](https://typeread-iota.vercel.app)

## Features

- **Local library**: Import `.epub`, `.md`, `.txt`, and `.pdf` files with chapter detection and local SQLite persistence.
- **Free Classics Catalog**: Browse and download 100 curated worldwide public-domain EPUBs directly inside TypeRead with SHA-256 verification and filtering by literary form, genre, length, and search.
- **Typing engine**:
  - Loose typing with word anchors so mistakes highlight without blocking input.
  - Punctuation normalization (maps curly quotes and em-dashes to standard ASCII characters) and customizable auto-skipped characters.
  - Spacebar realignment and optional `Tab` word skipping.
- **Reading modes**: Switch between **Type**, **Read**, and **Versus** (race a configurable pace bot) in either a **2-Page Spread** or **Infinite Scroll** layout.
- **Practice & analytics**: Timed tests, weak-key drills, rolling WPM/accuracy charts, keyboard accuracy and finger-drift heatmaps, bigram transition tables, and achievements.

## Tech Stack

- **Desktop runtime**: [Tauri v2](https://tauri.app/) (Rust)
- **Frontend**: React 18, TypeScript, Vite, TailwindCSS, Framer Motion
- **State**: [Zustand](https://zustand.docs.pmnd.rs/)
- **Database**: SQLite via `rusqlite`

## Project Structure

```text
typeread/
├── src-tauri/
│   └── src/
│       ├── main.rs        # Tauri commands and app setup
│       ├── catalog.rs     # Remote classics catalog fetch, SHA-256 verification, and import
│       ├── db.rs          # SQLite schema, migrations, and queries
│       ├── parser.rs      # EPUB, Markdown, TXT, and PDF parsing
│       ├── analytics.rs   # Typing metrics and transition analysis
│       └── models.rs      # Shared Rust data models
├── catalog/               # Curated public-domain EPUB catalog and manifest (deployed via GitHub Pages)
├── scripts/               # Catalog build/verify and release sync scripts
├── src/
│   ├── components/        # Views and UI primitives
│   ├── hooks/             # Keystroke batching and effects hooks
│   ├── lib/               # Achievements, layouts, progression, Tauri IPC
│   ├── store/             # Zustand store
│   └── utils/             # Pagination and typing engine logic
└── website/               # Standalone landing and download page (deployed on Vercel)
```

## Installation

Download the latest release from [typeread-iota.vercel.app](https://typeread-iota.vercel.app) or [GitHub Releases](https://github.com/tianyi1580/typeread/releases/latest).

### macOS (Homebrew)

```bash
brew tap tianyi1580/tap
brew install --cask typeread
```

To update:

```bash
brew update
brew upgrade --cask typeread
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

Release links fetch dynamically from GitHub Releases. Mac App Store and code-signing toggles live in `website/src/config/releases.ts`.

## Local Development

Requires [Rust (1.75+)](https://www.rust-lang.org/), [Node.js (v18+)](https://nodejs.org/), and `npm`.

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

## Versioning

To release a new version:

```bash
npm version <patch|minor|major>
git push origin main --follow-tags
```

The `version` script runs `scripts/sync_version.cjs` to keep `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json` in sync before committing and tagging.

## License

MIT License. See [LICENSE](LICENSE) for details.
