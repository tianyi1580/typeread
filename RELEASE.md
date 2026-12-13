# TypeRead U.S. desktop release

## Release decision, December 11, 2026

Hold broad promotion. Version 0.1.16 already has public Mac and Windows downloads. The public v0.1.16 Homebrew cask currently removes the macOS quarantine attribute. Remove that post-install command from the live tap and deploy the corrected website guidance first. The desktop fixes in this checkout require a new release. Direct GitHub downloads and the catalog are publicly accessible internationally. A U.S. launch plan alone does not geographically restrict either service.

## Before tagging

1. Obtain an Apple Developer ID Application identity and configure signing and notarization for the universal macOS build. Configure a Windows Authenticode provider for both the NSIS installer and MSI. Store signing credentials in the release environment and scope them to the release jobs. The workflow verifies signatures and notarization before publication. Its current build step still needs the provider configuration. [macOS signing](https://v2.tauri.app/distribute/sign/macos/) · [Windows signing](https://v2.tauri.app/distribute/sign/windows/)
2. Review the entries at the end of [native notices](src-tauri/licenses/native.txt) against the compiled dependencies for each platform. Recover copyright notices from the exact source revisions and review source-availability obligations, including MPL-licensed code. The cross-platform inventory also includes crates for other targets. Regenerate the inventory after Cargo updates. The current inventory was collected with cargo-bundle-licenses 5.0.0 and supplemented with upstream notices. Frontend builds regenerate the npm notices from each project's lockfile.
3. For each bundled book and catalog edition, record the exact text, translation, illustration and cover sources, the U.S. redistribution basis, and the upstream revision. The catalog builder currently refers to moving branches. Original TypeRead artwork is credited in [asset credits](src-tauri/licenses/asset-credits.txt). Review the actual distribution territories and any planned paid offering before making claims about rights. [Standard Ebooks cover-source guidance](https://standardebooks.org/contribute/how-tos/how-to-choose-and-create-a-cover-image)
4. Run the README test matrix, including the full catalog parser check. Review RustSec maintenance warnings and check the JavaScript and Rust advisories again on the proposed release commit. Assign an owner for the six packages flagged as unmaintained in this review.
5. Test a draft candidate on a clean Windows x64 machine, Apple Silicon Mac and Intel Mac. Download through a browser so the operating system evaluates the actual installer. Verify the expected publisher and OS acceptance. Repeat from a copy of a v0.1.16 profile. Keep an independent copy of the whole application data directory with the application closed.

## Pilot acceptance

Ask first-time users to install the app, finish or skip the tour, open the welcome book, type a paragraph, quit, and reopen at the saved position. Repeat with keyboard-only navigation, a small display, increased text size, and reduced motion. Record where anyone needs help.

Try each supported import type, one scanned PDF, and a catalog download. Disconnect the network and reopen an imported book. Export and restore a database in a disposable profile. Cancel both file pickers and verify no success message appears. A SQLite export records paths, settings, statistics and progress. Book content and covers live separately.

## Publication and recovery

Use a new patch version for the tested changes. Build draft artifacts and smoke-test them before pushing the release tag. The tag workflow rebuilds both platforms and checks the installers before publishing. Verify the final assets, Homebrew checksum, tap update, and both website download links. Use a Vercel preview to check the release API fallback and the mobile downloads drawer. Update the website signing flags only after verifying the public artifacts.

Give pilot users a support route and enable private vulnerability reporting on the repository before promotion. Record the installer version, OS, observed behavior and reproduction steps. Ask users to omit their books and typing history from public reports.

If a release causes data loss or a signature failure, pause promotion, withdraw the affected download links, and point users to a verified build. Preserve their app data before any downgrade. Test database compatibility on a copy before advising users to reopen an older build. Avoid reusing a published tag or replacing its binaries silently.
