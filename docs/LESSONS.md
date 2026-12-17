# HomeForge Lessons Learned

Recorded during HomeForge 1.0.0 development (2026-12-16) for reuse across FORGE apps.

## Decisions

- Installable-first framing: Android APK and Windows installer/portable are the product; the shared web/PWA code is described only as the implementation foundation in README, guide and metadata.
- One dependency-free core module (`core.js`) holds all validation, statistics, filtering, CSV and backup logic so it is unit-testable in Node and identical on Android, Windows and web.
- Attachments are stored as capped data URLs inside the single state document so JSON backup is a complete, portable transfer format; quotas are guarded with explicit limits and user-facing errors.
- Warranty end dates are derived from purchase date + warranty months unless explicitly overridden, matching how users actually know their coverage.

## Bugs and risks addressed during development

- Hostile imports: prototype-pollution keys, non-object payloads, wrong-app backups, oversized item lists, duplicate IDs, invalid enums/dates, non-finite numbers and script-bearing attachment types are rejected or neutralised; covered by tests.
- CSV formula injection (`=HYPERLINK(...)` item names) is escaped on export; quoted commas round-trip correctly.
- Unsaved-change protection must compare a serialised form snapshot, not rely on input events, so programmatic fills do not mark forms dirty.
- Modal Back/Close/Escape and Android/browser Back share one request-close path so confirmation behaviour is identical everywhere.
- Icon artwork must sit well inside the maskable safe zone; the framing proof (original/circle/squircle/rounded at 192/96/64/48/32px) caught early oversizing before release. The redesigned mark integrates the warranty shield as the house doorway with a service spark, so the concept survives at 32px without fine detail; highlights stay saturated gold/red, never white or off-white.

## Testing notes

- Node test suite run three times; Chromium headless desktop (1280px) and mobile (390px) screenshots inspected visually; in-app self-test verifies sample data, hostile-import rejection, CSV round trip, navigation and horizontal overflow in the real DOM.
- Static validation covers manifest icons, Capacitor config, Electron security flags, workflow presence, license and single-brand rule.

## Reuse in later apps

- Reuse the core/app split, modal stack with dirty-checking, due-list derivation pattern, attachment caps, backup envelope (`{app, version, exportedAt, data}`) and the icon generator + framing proof workflow.
- Keep presenting native install flows first whenever an app ships Android/Windows builds.

## Usability law audit (2026-12-16)

- Empty states must teach, not just report: empty Items previously showed seven filter controls and “No items match”; Rooms/Reports showed zeros. Every empty view now states what will appear there and offers one primary action (plus the sample home where useful).
- Count phone bottom-bar destinations against the smallest width: seven 64px-minimum buttons overflowed a 390px screen and hid Settings behind a sideways scroll. Labels were shortened (Dashboard→Home, Inventory→Items) and buttons made flexible so all seven always fit.
- Hide dead controls: Back on the root screen and global search with zero items did nothing; both now appear only when usable. Conversely, essential actions must not hide: room management and backup were buried in Settings, so Rooms links to its manager and Backup sits directly under Household, with destructive actions separated into “Start over”.
- First-item form: 19 fields at once overwhelms. Only a name is required; basics first, purchase/warranty optional, and eight less-common fields under “More details (optional)” that auto-opens when editing an item that uses them.
- Confirmation buttons must name the outcome (“Delete item” / “Keep item”, “Discard changes” / “Keep editing”), never a generic “Yes, continue”.
- Credits audit: A.R.J is the sole owner/author everywhere (UI, guide, README, LICENSE, package metadata, manifest); the canonical project URL is https://github.com/ARJ-CODEX/HomeForge and is linked from the app footer, Guide, Settings → About, README and GUIDE.md.

## Robustness pass (2026-12-16)

- A save function must return whether data really reached storage; success toasts after a quota failure are data loss in disguise. Roll back the in-memory change or keep the form open.
- Destructive/replacing flows need three layers: preview (backup vs current), an automatic on-device safety snapshot, and Undo. Targeted undo (restore the exact record at its index) beats whole-state revert for single deletes.
- "Today" is a local-calendar concept: UTC dates make warranties expire a day early/late depending on timezone. Date-only strings must pass through unchanged for tests/imports.
- Due lists must only contain what is due within the warning window, but far-future reminders still need an All list or they become unmanageable.
- Attachment trust: declared MIME type and size can lie; verify magic bytes + canonical base64 and derive size from decoded bytes. Budget overflow that strips file content must surface in the restore preview, never silently.
- `cache.addAll` is atomic — one missing icon kills the whole offline install; precache independently. Generated native projects ship default launcher icons/white adaptive backgrounds unless the build replaces them.
- Repeating reminders completed late must advance until future; snooze must count from today when overdue.

## Monetization architecture (2026-12-16)

- Entitlements live in one `FEATURES` table in `core.js`: every shipped feature is `free`; planned Pro extras (cloud sync, automatic backups, multiple homes, advanced reports) are declared but not built or locked.
- License keys (`HF-XXXX-XXXX-XXXX-XXXC` with a check character) are format-validated locally and stored only as a masked hint with `pending` status. Local data can never grant Pro — sanitising downgrades any imported/edited `active` status to `pending` until real A.R.J verification exists. No fake activation, checkout, wallet addresses or sponsor links; placeholders say “coming soon” and point to the official project page as the only future source of payment details (anti-scam).

## Re-review lessons

- **Two tabs are two writers.** Without a `storage` listener, the stale tab's next save silently overwrites the other tab's work. Track the last storage text this tab read/wrote, load external changes when idle, defer while a dialog is open, and refuse a stale save.
- **Preserved data needs a way out.** Keeping corrupt bytes under a rescue key is only half a recovery path; without a download/delete UI they are stranded, and a 4-second toast is not notice. Show a persistent banner plus a Settings recovery section, and say plainly when preservation itself failed.
- **A failed snapshot must delete the stale one.** Otherwise Undo restores an earlier state while claiming to undo the latest operation.
- **`minmax(270px, 1fr)` forces layout width on a 280px phone.** Use `minmax(min(270px, 100%), 1fr)` everywhere, let tables wrap under 640px instead of hiding columns behind sideways scrolling, and keep nav labels at a readable size that wraps.
- **Merge by timestamp.** Incoming-wins merge lets an old backup overwrite newer edits; compare `updatedAt` per record (reminders need the field too) and keep the newer version.

## Contributor credit policy

- Verified bug reporters may opt in to public credit by chosen display name and GitHub profile.
- Never publish contributor credit without both verification and explicit consent; anonymous and pseudonymous reporting must remain available.
- Keep private data, secrets, and sensitive security details out of public reports and contributor entries.
- Credit is recognition only and does not change A.R.J ownership, copyright, licensing, payment, or decision authority.

## Back law (2026-12-17)

- Root-exit prompt was missing: Android Back / desktop close exited silently. The shipped Android shell is the manual WebView shell in `native-build/build-android-shells.py`, not Capacitor, so Capacitor `backButton` listeners never fire in the APK; the shell now delegates Back to `window.__arjBack()` and the web layer asks Stay/Exit at root, with stronger wording for unsaved data or running operations. Desktop close asks through `window.__arjRequestExit()`.
- Lesson: verify which native shell actually ships before trusting framework back handlers; test root Back, dirty-form Back, and window close on a real device/desktop before release.
