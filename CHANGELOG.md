# Changelog

Official downloads: https://github.com/ARJ-CODEX/homeforge/releases

All notable changes to HomeForge are recorded here. HomeForge is proprietary software by A.R.J.

## [1.0.2] - 2026-12-17

- Back law: Back on the main screen and closing the desktop window now ask Stay or Exit first, with a clear warning when unsaved work or a running operation would be lost. Internal Back stays immediate unless a form has unsaved changes.

## Unreleased

## 1.0.1 — 2026-12-16

- Added a prominent Download section near the top of the README and guide with version 1.0.1, honest platform availability, official GitHub Releases link, install steps, checksum guidance, signing status, and changelog link.


- Added an opt-in contributor-credit policy for verified bug reporters, with consent, privacy, and anti-spam safeguards.
- Re-review fixes: using HomeForge in two tabs no longer loses data — a save in one tab is loaded by the other, and a stale tab refuses to overwrite newer data; unreadable saved data is preserved with a visible banner and a download/delete recovery section in Settings, with an honest warning when preservation itself fails; a failed automatic safety backup is reported and any stale snapshot is removed so Undo is never offered falsely; merging an older backup keeps the newer edit of each item and reminder; narrow screens no longer force a wider layout (grids shrink to fit, tables wrap instead of hiding columns, nav labels stay readable at 11px).

- Data-safety pass: restore/CSV import now preview backup vs current data before Replace/Merge/Add, with an automatic on-device safety backup and Undo (also for delete-all and sample load); item/service/attachment/reminder/room/category deletes and reminder completion offer Undo; failed saves (storage quota) are reported and rolled back instead of claimed as success, with a near-full warning; unreadable saved data is preserved under a rescue key instead of being silently discarded; newer-format backups are rejected plainly.
- Date correctness: "today" is the local calendar day (not UTC) for warranty/service/reminder calculations; completing a repeating reminder several periods overdue lands in the future; snooze counts from today when overdue; far-future reminders no longer appear as due, and an All reminders list keeps them visible/editable.
- Needs attention: Home summary (overdue / due soon / items needing warranty-or-service attention) with a matching Items filter. Quick add: name + Enter, "Add & add another", possible-duplicate warning. Large inventory lists paint in pages so rendering stays smooth.
- Attachments: file type verified by signature and canonical base64 (corrupt/renamed files rejected, stored size taken from the actual bytes), large photos scaled down instead of rejected, projected-storage check before storing.
- CSV import accepts semicolon-delimited files and common date formats (ISO, MM/DD/YYYY, DD/MM/YYYY when unambiguous, DD.MM.YYYY, YYYY/MM/DD) with a preview.
- Offline/install: service worker precaches assets independently so one failed file cannot break the whole offline install (cache homeforge-v6); Android workflow now generates real HomeForge launcher icons (complete framed mark, glossy-black adaptive background, never the default icon or white); Install is reachable from Settings on phones.
- Docs consistency: competitor names removed from research notes; proprietary-license vs F-Droid eligibility stated honestly (no F-Droid listing claimed); README/GUIDE/in-app guide updated for preview/undo/needs-attention behaviour.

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
