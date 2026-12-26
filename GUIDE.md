# HomeForge User Guide

HomeForge is an installable app for Android and Windows by A.R.J (FORGE brand). Everything works offline and your records stay on your device. Project page: [github.com/ARJ-CODEX/HomeForge](https://github.com/ARJ-CODEX/HomeForge).

<!-- download-status:start -->
## Download

**Current version:** 1.0.4 (2026-12-26)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/homeforge/releases) (tag `v1.0.4`)

Version 1.0.4 is a native Android release by A.R.J. Download `HomeForge-1.0.4-android.apk` from the official GitHub Releases page above; it is signed with the A.R.J Android release key. There is no Web/PWA release.

### Verify before installing

- Download only from the official GitHub Releases page above.
- Verify the SHA-256 checksum of every downloaded asset against `SHA256SUMS` published with this release before installing or running it; checksum verification does not replace code signing.
- No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee (donate) icon in the app or the official donate page: https://arj-donate.pages.dev. The free version is complete.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## Quick start (1 minute)

1. Tap **Add item** and give the item a name — that is the only required field.
2. Open the item and attach a photo, receipt or manual.
3. Add a purchase date and warranty length, and HomeForge will warn you before the warranty expires.

Everything else can be added later. Prefer to look around first? Load the sample home from the Home screen; remove it any time in **Settings → Delete all data**.

## Getting started

HomeForge is an installable app for Android and Windows by A.R.J. Everything works offline and your records stay on your device — there is no account and no cloud copy. The menu is: **Home** (overview), **Items** (everything you own), **Rooms**, **Reminders**, **Reports**, **Guide** and **Settings**. The **+ Add item** button is always at the top.

## Install on Android

Install the HomeForge APK provided with your release, or open the app in Chrome and choose “Install app” when offered. Android may ask you to allow installation from your browser or file manager for a direct APK; only install APKs you received from A.R.J. After installing, the gold house icon with its red warranty shield and service spark appears on your home screen and the app opens full-screen.

## Install on Windows

Run the HomeForge installer (.exe) and follow the setup steps, or use the portable .exe which needs no installation and can run from a folder or USB drive. Windows SmartScreen may warn about unsigned builds — only continue for files you received from A.R.J. Your data is stored locally in the app profile.

## Add and edit items

Use “Add item” for anything in the home: appliances, furniture, electronics, tools, documents and valuables. Only a name is required — type the name and press Enter for a quick record, or use “Add & add another” when cataloguing a whole room. If an item with the same serial number, or the same name in the same room, already exists, HomeForge warns you before adding a possible duplicate. The basics are room, category, brand, model, serial number and quantity; purchase and warranty details are optional, and less-common fields (condition, status, exact location, barcode, store, warranty provider, tags, notes) sit under “More details (optional)” so the form stays short. Serial numbers and photos are the most valuable fields for insurance and warranty claims.

## Rooms and categories

The Rooms view is your house plan: each tile shows item count and replacement value, and tapping a room filters the inventory. Add, rename or remove rooms and categories in Settings. A room or category that still contains items cannot be removed until those items are moved.

## Photos and documents

Open an item and use “Add photo / document” to attach receipts, manuals, warranty cards and photos (images, PDF or plain text, up to 1.5 MB stored each, 20 per item). Large photos are scaled down to a clear storage-friendly copy automatically; other large files are rejected to protect local storage, so keep originals in your files as well. HomeForge checks the file itself, so a corrupt file or a file renamed to look like a photo is rejected. Attachments are stored inside the app on this device and are included in JSON backups.

## Service history

In an item, add service records with date, type, provider, cost, notes and the next due date. Service costs feed the Reports totals, and a next-due date creates a reminder automatically.

## Warranties and reminders

Warranty end dates are calculated from purchase date plus warranty months when you do not enter an end date. Dates use your local calendar day. Home shows a Needs attention summary (overdue, due soon, and items whose warranty or service needs attention — tap through to just those items). The Reminders view lists overdue and upcoming warranties, service due dates and your own reminders (one-off, monthly, quarterly or yearly); the All reminders list below it keeps every reminder visible and editable, including ones due far in the future. Mark a repeating reminder done and it moves to its next future date, even if it was several periods overdue. Snoozing moves a reminder 7 days from today or its due date, whichever is later. Adjust how many days ahead HomeForge warns you in Settings.

## Search, filter and sort

On the Items screen, search matches names, brands, models, serials, barcodes, rooms, locations, stores, tags and notes; every word must match. Tap “Filters & sort” to filter by room, category, status or warranty, or to change the sort order; the button shows how many filters are on. “Clear search & filters” resets everything.

## Reports and printing

Reports shows purchase total, replacement value, service spend, value by room and category, and service spend by year. “Print / PDF report” produces a clean inventory report you can print or save as PDF for insurance records.

## Backup, import and export

In Settings → Backup and transfer, download a full backup file (JSON, including attachments) or a spreadsheet (CSV). Restoring a backup first shows a preview — what the backup contains next to your current data, including any invalid records that would be skipped — and nothing changes until you choose Replace (swap your current data for the backup) or Merge (add the backup to what you have, keeping your current settings; for items in both, the newer edit wins, so an older backup never overwrites newer work, and items, reminders, service records or attachments you deleted after the backup was made stay deleted — the preview tells you when this applies; Replace, by contrast, brings the backup back exactly as it was). Before either is applied, HomeForge keeps one automatic safety backup of your current data on this device; undo from the message after restoring, or later in Settings → Backup and transfer. If storage is too full to keep that safety backup, HomeForge stops and changes nothing until you free space. If you use HomeForge in two tabs, a save in one tab is loaded by the other instead of being overwritten by its older copy. Adding items from a CSV spreadsheet (with a Name column) also previews first; spreadsheet dates may be YYYY-MM-DD, MM/DD/YYYY (or DD/MM/YYYY when the first number is over 12), DD.MM.YYYY or YYYY/MM/DD, and semicolon-delimited files are accepted. Back up before changing phones or computers, then import on the new device. Imports are validated and hostile, malformed or newer-format files are rejected without touching your current data.

## Data safety

Data is stored only on this device (browser/app local storage). Deleting an item, service record, attachment or reminder can be undone straight after from the message that appears. If storage fills up, HomeForge tells you the save failed instead of pretending it worked — download a backup and remove large attachments. If saved data ever becomes unreadable, HomeForge preserves the original bytes, shows a banner, and lets you download them from Settings → Preserved damaged data instead of discarding them. Clearing app data or browser site data deletes everything, including the automatic safety backup, so keep JSON backups somewhere safe. HomeForge never sends your inventory anywhere. Anyone with access to your unlocked device can open the app, so use your device lock.

## Navigation and accessibility

The Back button appears whenever you are away from Home, and every dialog has Back and Close controls; Escape closes dialogs, and the Android/browser Back button steps back through views. If you close an editor with unsaved changes, HomeForge asks before discarding them. The app supports keyboard focus, screen-reader labels, large touch targets and reduced-motion settings.

## HomeForge Pro and support

Everything in HomeForge today is free and stays free: inventory, rooms, warranty and service reminders, photos and documents, reports, and full backup/restore. Planned Pro extras (not available yet) are cloud sync, automatic scheduled backups, multiple homes and advanced valuation reports. In **Settings → HomeForge Pro & support** you can save a license key (form `HF-XXXX-XXXX-XXXX-XXXX`); keys are not issued yet, so saving one only checks its format and remembers its last 4 characters as pending verification — it does not pay for or unlock anything. To support A.R.J, use the coffee (donate) icon in the A.R.J panel in Settings (or in the side menu on larger screens), which opens the official donate page: https://arj-donate.pages.dev. Only trust donation details on that official page; never send payment to an address or link from anywhere else.

## Troubleshooting

If storage is full, download a backup, then remove large attachments or clear old items; HomeForge warns before storage runs out and never claims a failed save succeeded. If an import fails, check it is a HomeForge JSON backup or a CSV with a Name column. If reminders look wrong, check the device date and the warning-days setting. Reinstalling the app does not delete data on Android/Windows unless you clear app data; on the web version, do not clear site data without a backup.

## Version

HomeForge 1.0.4 · FORGE · © A.R.J. Proprietary software; see LICENSE. Project page: [github.com/ARJ-CODEX/HomeForge](https://github.com/ARJ-CODEX/HomeForge).

## Bug reports and contributor credit

A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the contributor's chosen display name and GitHub profile may be listed in `CONTRIBUTORS.md` and linked from the README or guide.

Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.

Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See `CONTRIBUTING.md` for the reporting and opt-in process.

## Back button and exiting

Back inside the app returns to the previous screen or closes the open dialog immediately. If a form has unsaved changes, or an operation is running, Back first asks whether to discard or keep editing. On the main (root) screen, the Android Back button and closing the desktop window ask Stay or Exit before the app closes, with a clear warning when unsaved work or a running operation would be lost.
