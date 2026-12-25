# TypeRead Release & Verification Guide

This guide covers pre-release verification, code signing, version bumping, publication, and smoke testing for TypeRead desktop releases.

## Pre-Release Verification

Run the full verification suite on the candidate commit before bumping or tagging a release:

```bash
# TypeScript typecheck, unit tests, and frontend production build
npm run lint
npm test
npm run build

# Rust backend, parser, DB, and golden snapshot tests
cd src-tauri && cargo test --locked --no-default-features

# Curated catalog schema, checksum, and EPUB cleanliness check
python3 scripts/build_catalog.py --verify-only

# Download website build (and typecheck)
npm --prefix website run lint
npm --prefix website run build
```

Also run dependency advisory checks (`npm audit --audit-level=high`, `npm --prefix website audit --audit-level=high`, and `cargo audit --file src-tauri/Cargo.lock`), matching [`.github/workflows/release.yml`](.github/workflows/release.yml). If Cargo dependencies changed, regenerate or verify third-party notices in [`src-tauri/licenses/native.txt`](src-tauri/licenses/native.txt) and credit any new bundled media or fonts in [`src-tauri/licenses/asset-credits.txt`](src-tauri/licenses/asset-credits.txt).

## Code Signing & Notarization

Signing credentials are stored as GitHub Actions secrets in the release environment and passed to [`.github/workflows/release.yml`](.github/workflows/release.yml).

### macOS (universal build)

Configure the following secrets to sign, notarize, and staple `TypeRead.app`:

- `APPLE_CERTIFICATE`
- `APPLE_CERTIFICATE_PASSWORD`
- `APPLE_SIGNING_IDENTITY`
- `APPLE_ID`
- `APPLE_PASSWORD`
- `APPLE_TEAM_ID`

When `APPLE_SIGNING_IDENTITY` is set, the workflow runs `codesign --verify --deep --strict`, `spctl --assess --type execute --verbose`, and `xcrun stapler validate`, and omits the quarantine-removal `postflight` block from the generated Homebrew cask.

### Windows (NSIS installer and MSI)

Configure your Authenticode signing provider for Tauri bundling and set:

- `WINDOWS_SIGNING_ENABLED=true`

When enabled, the workflow checks `Get-AuthenticodeSignature` on both `nsis/*-setup.exe` and `msi/*.msi` before publishing.

### Website Signing Flags

Only update the public flags in [`website/src/config/releases.ts`](website/src/config/releases.ts) **after** signed artifacts have been published and verified on clean machines:

- `macosNotarized`: set to `true` once Apple Developer signing and notarization are active.
- `windowsSigned`: set to `true` once Windows Authenticode signing is active.
- `appStore.enabled` / `appStore.url`: update once listed on the Mac App Store.

Reference: [Tauri macOS signing](https://v2.tauri.app/distribute/sign/macos/) · [Tauri Windows signing](https://v2.tauri.app/distribute/sign/windows/)

## Version Bumping & Publication

1. Ensure the working tree is clean on `main` and all verification commands above pass.
2. Bump the version with npm:

   ```bash
   npm version <patch|minor|major>
   ```

   This runs [`scripts/sync_version.cjs`](scripts/sync_version.cjs) to keep `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, and `fallbackVersion` in `website/src/config/releases.ts` in sync, then commits and creates the `vX.Y.Z` tag.
3. Push the commit and tag:

   ```bash
   git push origin main --follow-tags
   ```

4. Pushing a `v*` tag triggers [`.github/workflows/release.yml`](.github/workflows/release.yml), which verifies version consistency, runs tests and advisory checks, creates a draft GitHub Release, builds macOS (universal) and Windows (`x86_64-pc-windows-msvc`) installers, verifies signatures (when configured), publishes the release, and updates the Homebrew tap cask.
5. After publication, confirm the GitHub Release assets, Homebrew cask SHA-256 checksum, and download links on the website (including the release API fallback).

## Smoke-Test Checklist

Test the packaged installers downloaded through a browser on clean Apple Silicon macOS, Intel macOS, and Windows x64 environments (and verify an upgrade from a copy of an existing user profile before broad promotion):

- [ ] Installer launches with the expected publisher and OS trust status.
- [ ] First-run tour completes and skips cleanly; welcome book opens and saves typing progress across quit/reopen.
- [ ] Keyboard-only navigation, narrow viewport, larger text sizes, and reduced-motion preference work cleanly.
- [ ] Import each supported book format, a scanned PDF (graceful error/handling), and a catalog edition.
- [ ] Offline reopen of an imported book works without network access.
- [ ] Database export and restore work in a disposable profile; canceling either file picker shows no success message.
- [ ] Practice word banks, keyboard sound packs, themes, and font switching work without console or CSP errors.
- [ ] External links open in the system browser; local app data directory remains intact after upgrade.

## Recovery & Rollback

If a published release introduces data loss, broken upgrades, or a signature failure:

1. Pause promotion, withdraw affected download links, and point users to the last verified release.
2. Advise users to back up their application data directory before downgrading and verify database compatibility on a copy first.
3. Never reuse a published tag or silently replace released binaries; publish a new patch version with the fix.
