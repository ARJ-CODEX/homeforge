# Changelog

All notable changes to HomeForge are recorded here. HomeForge is proprietary software by A.R.J.

## Unreleased

- Icon framing-law fix: the maskable icon now carries the same complete framed mark as every other size — transparent outside the brand frame, glossy black only inside it — instead of full-bleed black with the frame removed. The frame lies entirely inside circle, squircle, and rounded-square launcher masks, so the complete icon is never cropped; faint resampling halo removed so outside-frame pixels are strictly transparent at every size. Framing proof regenerated masking the framed icon itself.

## 1.0.0 — 2026-12-16

- Initial release of the installable HomeForge app for Android (APK via Capacitor) and Windows (installer and portable via Electron), built on shared offline web code.
- Home inventory with rooms, categories, purchase and warranty tracking, service history, photo/document attachments, reminders, search/filter/sort, cost reports, print/PDF report, CSV export/import and full JSON backup with replace/merge import.
- FORGE visual identity: glossy black, shiny gold and glossy red; distinct house-plan menu; distinctive flat 2D icon — gold house, glossy red warranty-shield doorway with gold check, and service spark — with transparent frame exterior, maskable safe zone and launcher framing proof (original/circle/squircle/rounded at 192/96/64/48/32px).
- Complete user guide in GUIDE.md and inside the app; research and lessons recorded in docs/.
- Security and robustness: hostile import validation, prototype-pollution and formula-injection guards, attachment type/size limits, CSP, sandboxed Electron renderer with context isolation, cleartext disabled on Android.
- Usability pass: plain Home/Items labels, all seven menu destinations fit the phone bottom bar, guided first-run and empty states (Items/Rooms/Reminders/Reports) with a clear primary action, filters collapsed behind “Filters & sort”, shorter item form (only a name required; optional fields grouped), no dead Back/search controls on an empty Home screen, clearer backup/restore and confirmation wording, and the project page (github.com/ARJ-CODEX/HomeForge) linked from the app, guide and README. Sole owner/author credit: A.R.J.
- Pro/support foundation: entitlement flags (all current features free, planned Pro extras declared), Settings → HomeForge Pro & support with license-key format validation and pending-verification state (no fake activation, no payment taken), and sponsor/crypto placeholders only — no invented wallet addresses or checkout. Free version remains fully useful.
- Heavy testing: Node test suite (run three times), Chromium desktop/mobile rendering, screenshots, console and overflow checks, syntax/manifest/workflow validation.
