# HomeForge

**HomeForge** is an installable home inventory app for **Android** and **Windows** by **A.R.J** (FORGE brand). Record everything in your home — rooms, categories, purchase details, warranties, service history, photos, receipts and documents — with reminders before warranties expire or service falls due. HomeForge works fully offline, needs no account, and keeps all data on your device.

**Project page:** [github.com/ARJ-CODEX/HomeForge](https://github.com/ARJ-CODEX/HomeForge) · Owner/author: A.R.J

<!-- download-status:start -->
## Download

**Current version:** 1.0.0 (development version on `main`)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/homeforge/releases)

No GitHub Release has been published for this app yet, so there is no official installer to download from that page today. The link is kept here so the first official release is easy to find.

| Platform | Availability | Install |
| --- | --- | --- |
| Android | APK build configured; not published as a GitHub Release | When published, download the official APK, open it, and allow installation from that source if Android asks. |
| Windows | NSIS installer and portable builds configured; not published as a GitHub Release | When published, run the installer or portable executable from the official release. |
| Linux | No dedicated Linux package | No Linux installer is currently offered; do not use unofficial packages claiming to be this app. |

### Verify before installing

- Download only from the official GitHub Releases page above.
- When release assets are published, verify the SHA-256 checksum if a checksum file is provided with that release. No checksum is claimed here for an unpublished or older asset.
- Android release signing and Windows code signing require owner signing material. Until a release explicitly states otherwise, treat Android builds as debug-signed or unsigned and Windows builds as unsigned; operating-system warnings may appear.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## Install

### Android (APK)
1. Download `HomeForge` APK from the release provided by A.R.J (built by the `HomeForge Android APK` workflow in `.github/workflows/android.yml`).
2. Open the APK on your phone. If Android asks, allow installation from your browser or file manager — only for APKs you received from A.R.J.
3. Tap **Install**. The gold house icon with its red warranty shield and service spark appears on your home screen; the app opens full-screen and works offline.

### Windows (installer or portable)
1. **Installer:** run `HomeForge-Setup-<version>.exe` and follow the setup steps. Shortcuts are created on the Desktop and Start Menu.
2. **Portable:** run `HomeForge-Portable-<version>.exe` directly — no installation, works from any folder or USB drive.
3. Windows SmartScreen may warn about unsigned builds. Only continue for files you received from A.R.J.

Both Windows builds are produced by the `HomeForge Windows installer and portable` workflow (`.github/workflows/windows.yml`) using Electron with a sandboxed renderer, context isolation and no Node integration.

> The shared web code in this repository is the implementation foundation used by the Android and Windows apps. It can also be installed as a PWA from a browser, but the supported products are the Android and Windows apps above.

## Features

- **Inventory:** items with room, category, brand, model, serial number, barcode, quantity, condition, status, exact location, tags and notes; quick add (name + Enter, or “Add & add another”), possible-duplicate warning, duplicate, and delete with confirmation plus Undo.
- **Rooms & categories:** house-plan room tiles with counts and values; add, rename and remove rooms/categories (in-use ones are protected).
- **Purchase & warranty:** purchase date/price/store, replacement value, warranty provider, warranty length with automatic end-date calculation or manual override, warranty status chips.
- **Service history:** per-item records with date, type, provider, cost, notes and next-due date feeding reminders and cost reports.
- **Photos & documents:** attach receipts, manuals and photos (PNG/JPEG/GIF/WebP/PDF/text, up to 1.5 MB stored each, 20 per item; large photos are scaled down to a clear copy), preview, open/download, delete with Undo. File type is verified from the file itself, so corrupt or renamed files are rejected.
- **Reminders:** a Needs attention view on Home (overdue, due soon, items needing warranty/service attention), overdue/upcoming warranties and service due dates, and custom one-off/monthly/quarterly/yearly reminders with done, snooze, edit, delete with Undo, and an All reminders list so far-future reminders stay manageable. Dates use your local calendar day.
- **Search & organisation:** multi-word search across names, serials, tags and notes; room/category/status/warranty filters and six sort orders under one “Filters & sort” control.
- **Costs & reports:** purchase total, replacement value, service spend, value by room/category, service spend by year; printable/PDF inventory report; CSV export.
- **Backup & transfer:** full JSON backup including attachments; restore shows a preview (backup vs current data) before Replace or Merge, keeps an automatic on-device safety backup so a restore, merge, sample load or delete-all can be undone, and CSV import previews before adding. Hostile, malformed or newer-format files are validated and rejected safely without touching current data.
- **Offline & private:** no account, no tracking, no network data; data stays on the device.
- **Navigation & accessibility:** plain menu labels (Home, Items, Rooms, Reminders, Reports, Guide, Settings) that all fit the phone bottom bar with no sideways scrolling; guided first-run and empty states with one clear next action; Back appears only away from Home; Close/Escape and Android/browser Back support, unsaved-change confirmations, keyboard focus, screen-reader labels, reduced-motion support.
- **First run:** only an item name is required to start; optional fields are grouped so the form stays short, and a removable sample home is offered for exploring.

## Free and Pro

Everything in HomeForge today is free and stays free — inventory, rooms, warranty/service reminders, photos and documents, reports, and full backup/restore; nothing is locked. The app includes entitlement flags and a **Settings → HomeForge Pro & support** section ready for planned Pro extras (cloud sync, automatic scheduled backups, multiple homes, advanced valuation reports) activated by license key (`HF-XXXX-XXXX-XXXX-XXXX`, format-validated locally; keys are not issued yet and a saved key stays pending verification). Sponsor links and a crypto payment gateway are placeholders only for now: no wallet addresses or checkout are published in the app, and official payment details will only ever appear on the project page above.

## User guide

See [GUIDE.md](GUIDE.md) — the same complete guide is built into the app under **Guide**.

## Build from source

```bash
# Tests (Node 22+)
node --test tests/*.test.mjs

# Android APK (requires Android SDK / Android Studio)
cd mobile && npm install && npx cap add android && npm run apk:debug

# Windows installer + portable (on Windows)
cd desktop && npm install && npm run dist:win
```

Release builds are unsigned unless A.R.J provides signing keys; see `docs/RESEARCH.md` for platform notes and limitations.

## Bug reports and contributor credit

A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the contributor's chosen display name and GitHub profile may be listed in `CONTRIBUTORS.md` and linked from the README or guide.

Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.

Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See `CONTRIBUTING.md` for the reporting and opt-in process.

## License

Proprietary. Copyright (c) A.R.J. All rights reserved. See [LICENSE](LICENSE).
