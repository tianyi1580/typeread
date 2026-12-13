# TypeRead Free Classics Catalog

This directory hosts TypeRead's curated collection of **100 classic EPUBs selected for a U.S. audience** (authors and translators deceased >= 70 years ago / pre-1928 works) across six literary forms:

- **Novel** (45)
- **Short Stories** (13)
- **Poetry** (11)
- **Drama** (9)
- **Biography & Memoir** (9)
- **Essays & Philosophy** (13)

## Static Hosting Setup (GitHub Pages — $0/month)

`.github/workflows/deploy-catalog.yml` deploys only the `catalog/` directory to GitHub Pages whenever changes to `catalog/**` or `.github/workflows/deploy-catalog.yml` are pushed to `main` (or via manual `workflow_dispatch`).

### One-Time Repository Setup

1. Open the repository on GitHub: **Settings -> Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. Once `main` is pushed (or the **Deploy Classics Catalog** workflow is dispatched), the catalog is served statically at:
   - Primary URL: `https://tianyi1580.github.io/typeread/catalog.json`
   - Fallback mirror: `https://raw.githubusercontent.com/tianyi1580/typeread/main/catalog/catalog.json`
   - Relative book asset URLs (`books/<id>.epub`) resolve against the directory of `catalog.json`.

For local development or custom static mirrors, TypeRead also honors the `TYPEREAD_CATALOG_URL` environment variable (e.g. `http://127.0.0.1:8080/catalog.json`).

## `catalog.json` Schema

```json
{
  "version": 1,
  "generatedAt": "2026-12-08T00:00:00Z",
  "books": [
    {
      "id": "pride-and-prejudice",
      "title": "Pride and Prejudice",
      "author": "Jane Austen",
      "form": "Novel",
      "genre": "Classics",
      "language": "en",
      "year": 1813,
      "description": "Elizabeth Bennet navigates society, family expectations, and pride in Regency England.",
      "source": "Public Domain (adapted from Standard Ebooks)",
      "filename": "pride-and-prejudice.epub",
      "path": "books/pride-and-prejudice.epub",
      "sizeBytes": 412345,
      "sha256": "...",
      "wordCount": 122189,
      "charCount": 684210,
      "chapterCount": 61
    }
  ]
}
```

### Invariants

- `books` is deterministically sorted by `id` (kebab-case ASCII slug, unique across all entries).
- Each `.epub` under `catalog/books/<id>.epub` is `<= 5 MiB` (`5,242,880` bytes), and the total size of `catalog/books/` is `<= 80 MiB` (`83,886,080` bytes).
- `sizeBytes` and `sha256` match the on-disk `.epub` files byte-for-byte.
- `title`, `author`, `chapterCount`, `charCount` (UTF-16 length), and `wordCount` match TypeRead's Rust parser (`parser::parse_file`).
- EPUBs are trademark-clean TypeRead adaptations of CC0 1.0 public-domain source files (Standard Ebooks publisher/cover/colophon branding stripped, `<dc:publisher>TypeRead</dc:publisher>`).

## Verification & Maintenance Commands

```bash
# Offline integrity, schema, trademark-cleanliness, size-budget, and EPUB structure check
python3 scripts/build_catalog.py --verify-only

# Full Rust parser quality gate against every EPUB in catalog/books/
# (marked #[ignore] so local `cargo test` stays fast; run whenever touching catalog/ or parser.rs)
cargo test --manifest-path src-tauri/Cargo.toml verify_curated_catalog_epubs -- --ignored

# Rebuild EPUBs from CC0 Standard Ebooks sources (uses /usr/bin/curl)
python3 scripts/build_catalog.py --build

# Sanitize existing catalog EPUBs in-place for trademark cleanliness
python3 scripts/build_catalog.py --sanitize-existing

# Sync exact Rust parser stats (title, author, chapterCount, charCount, wordCount)
cargo test --manifest-path src-tauri/Cargo.toml dump_catalog_parser_stats -- --ignored --nocapture > /tmp/catalog_stats.tsv
python3 scripts/build_catalog.py --sync-from-rust /tmp/catalog_stats.tsv
```
