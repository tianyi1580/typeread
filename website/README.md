# TypeRead Website

Landing and download page for TypeRead, hosted on Vercel at [typeread-iota.vercel.app](https://typeread-iota.vercel.app).

## Local Development

```bash
cd website
npm install
npm run dev
```

The dev server runs at `http://127.0.0.1:4173`.

## Build & Typecheck

```bash
npm run lint
npm run build
```

Production assets output to `website/dist`.

## Downloads & Release Configuration

The page fetches the latest macOS (`.dmg`) and Windows (`.exe`/`.msi`) installers automatically from the GitHub Releases API (`tianyi1580/typeread`) with a fallback to the latest releases page.

Distribution settings live in `src/config/releases.ts`:

- `appStore.enabled` & `appStore.url`: Flip to `true` and add the Mac App Store URL once published to replace the "Coming soon" badge.
- `macosNotarized`: Flip to `true` once macOS `.dmg` builds are Apple-notarized to hide the Terminal `xattr` note on direct `.dmg` downloads.
- `windowsSigned`: Flip to `true` if Windows code signing is added to hide the SmartScreen note.

## Deploying on Vercel

The site is deployed to the `typeread` Vercel project (`vite` framework, `npm run build`, output directory `dist`).

To enable automatic deploys from GitHub, connect `tianyi1580/typeread` in the Vercel project settings and set **Root Directory** to `website`.
