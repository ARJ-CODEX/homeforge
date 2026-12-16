# HomeForge Research

Research recorded before building HomeForge 1.0.0 (2026-12-16). Product direction: an installable Android and Windows app; shared web/PWA code is the implementation foundation only.

## Market feature expectations

Home-inventory products compared in current round-ups converge on: room-by-room cataloguing with photos, serial numbers, receipts and valuations; warranty expiry reminders; maintenance/service schedules; insurance-ready reports and CSV/PDF export; offline use. Catalogue-focused products may lack dedicated warranty/maintenance features, while others tie inventory to maintenance, documents and budgets, or emphasise receipts and warranty reminders. HomeForge therefore ships all of these free in one offline app: rooms/categories, purchase and warranty tracking with automatic end dates, service history with next-due reminders, photo/document attachments, cost reports, printable insurance report, CSV and full JSON backup/transfer. Barcode camera scanning and cloud sync are deliberately out of scope for 1.0.0 (barcode values can be recorded as text).

## Standards and platform guidance applied

- **PWA/installability (foundation):** web app manifest with name, start URL, standalone display, 192/512 icons and a maskable 512 icon carrying the same complete framed mark (gold house, red warranty shield, service spark) with the whole brand frame inside the central safe zone and transparency outside it; service worker precaches the app shell for offline use with cache cleanup on activation. Sources: MDN PWA and manifest guidance, web.dev installability and maskable-icon guidance.
- **Android (Capacitor):** aligned Capacitor core/CLI/Android/app plugin versions (7.x); `webDir` prepared from shared code; HTTPS scheme, cleartext and mixed content disabled, no navigation allowlist; Android hardware Back handled through the App plugin (`backButton`), app-state changes flush saves; no extra Android permissions requested. A debug APK is installable for testing; a store/release APK/AAB requires A.R.J signing keys, which are never stored in the repository.
- **Windows (Electron):** official Electron security checklist applied — `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true` plus `app.enableSandbox()`, `webSecurity: true`, navigation and window-open restrictions, permission requests denied, one narrow validated IPC channel exposed through `contextBridge`, single-instance lock, and cleanup of windows/handlers on quit so no zombie processes remain. electron-builder produces an NSIS installer and a portable executable. Unsigned builds trigger SmartScreen warnings; code signing requires an A.R.J certificate.
- **Accessibility:** WCAG-oriented practice — visible focus, labels and ARIA on dialogs/navigation, 44px+ touch targets, colour-independent status text, `prefers-reduced-motion` plus an in-app reduced-motion setting, skip link, Escape/Back/Close on every dialog.
- **Security/data:** all stored and imported data is sanitised (types, enums, lengths, finite numbers, valid dates, caps); prototype-pollution keys reject an import; CSV export guards spreadsheet formula injection; attachments restricted to image/PDF/text data URLs matching their declared type with per-file and total size caps; rendering uses `textContent` (no HTML injection from item data); strict CSP with `object-src 'none'`.
- **Performance/lifecycle:** zero runtime dependencies, small static bundle, debounced search, lazy thumbnails, transform/opacity animations, timers tracked and cleared on page hide, no background workers beyond the service worker, no polling.

## Platform limits and honest limitations

- Local storage quotas (typically ~5–10 MB in WebViews/browsers) bound attachment storage; HomeForge caps attachments (1.5 MB each, 20 per item, ~8 MB total encoded), scales large photos down, checks projected storage before storing, verifies attachment type by file signature, and reports a failed save instead of claiming success. Originals should also be kept in device files.
- Distribution consistency: HomeForge is proprietary A.R.J software (see LICENSE), so it is not eligible for the F-Droid main repository, which requires free/open-source licensing; no F-Droid listing or metadata is claimed. Android distribution is the APK from A.R.J releases, Windows is the installer/portable build.
- No cloud sync, account, sharing, push notifications or camera barcode scanning in 1.0.0; reminders surface inside the app and via the navigation badge.
- Android release signing, Play Store listing, Windows code signing and auto-update require A.R.J keys/accounts and are not faked.
- Data is not encrypted at rest beyond platform storage; device lock is the protection boundary, stated in the guide.
