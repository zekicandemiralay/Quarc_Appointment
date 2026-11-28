# Quarc Appointment — notes for Claude sessions

Doctor ↔ patient appointments, treatment and payment plans. Quarc suite conventions (Express + better-sqlite3,
React + Vite + Tailwind + Dexie + zustand + i18next en/tr, nginx with the Tailscale cert, Capacitor 6 Android, Tauri 2 desktop),
port **4010** (backend 3010, dev 3910, e2e 39920/44183). See README.md for features and commands.

## Decisions made with the owner (don't re-litigate)

- **Fully separate logins.** Own accounts for doctors AND patients — no quarc-auth, no Quarc Store SSO, no
  `quarcnet-shared` network. Cookie is `qa_session` (never `token`: that is the shared Quarc cookie on the same
  host, and cookies don't separate by port). Secret is `APP_SECRET`, never the Quarc `JWT_SECRET`.
- **First sign-in = username + 6-digit code** (QR carries both). Doctor creates patients, admin doctor creates
  doctors. Same flow resets a forgotten password. 6 wrong codes kill a code.
- **Notifications without Google**: SSE live, Web Push (VAPID), Android WorkManager poll of `/api/notify/feed`
  with a device token (~15 min). Firebase only if/when going to Google Play.
- **Adding an existing patient requires the patient's approval** (link `pending` → `active`).
- **Turkish is the default language**; English only when chosen (`settings.language === 'en'`, anything else → tr). Server-rendered push texts default to tr too (`accounts.lang`).
- Stand-alone: weather is copied from Quarc Calendar (`lib/weather/provider.js`, `codes.js`, `WeatherIcon.jsx`),
  not shared. Adding the app to Quarc Store / MIGRATION.md is the owner's step — leave `Quarc_Store` alone.

## How it works (the parts that are easy to break)

- **The table spec is the contract**: `backend/src/sync/tables.js` defines every synced table (scope / server /
  fields), who receives which rows (`pull`), what each role may change (`writable`, `deletable`, `validate`),
  tombstoning for rows a user may know of but not see (`redact`), and side effects (`afterWrite` → notifications,
  `touch` to re-send rows whose visibility changed). The DB schema is generated from it (`db.js`). The client
  mirrors table names / scope columns in `frontend/src/lib/db.js`.
- **Field-level LWW**: mutations carry `fields` + `fts` (per-field edit times). Server keeps `fts` per row, clamps
  future timestamps, answers `ok|stale|forbidden|invalid|error` with its row. `seq` is one global counter = the
  pull cursor. `meta.epoch` changes on a fresh DB → clients reset (`sync.js`).
- **Visibility changes must bump seq** (`ctx.touch`): accepting a link re-sends profile/clinics/records; toggling
  a plan's `shared` re-sends its items (`plan_shared` copy). A pull query can't see "newly visible but old" rows.
- Patient cancel: only `scheduled → cancelled`, only if the **status field's edit time** is before the start
  (offline cancels count). `cancelled_by/at` are server-set in `beforeSave`.
- Outbox is ordered by `n` (creation order) so parents (payment plan) push before children (payments).
- `useSetupStore` (not a per-route live query) decides the /setup redirect: `<Protected>` is reused across
  routes, so a per-instance query was stale for a moment after saving and bounced the user back to /setup.
- SSE: `lib/sync.js startEvents` closes the stream on `pagehide` (bfcache kept old streams open → 6-connection
  HTTP/1.1 limit → page loads hung). nginx serves HTTP/2 (`http2 on;`) for the same reason.

## Gotchas

- **Never `window.confirm`/`alert`** — use `ask()` from `store/uiStore.js` (ConfirmDialog; supports a text input).
- Grids that hold the weather card's hour strip need `grid-cols-1` / `minmax(0,…)` columns, or the page scrolls
  sideways on phones (the e2e `noSideways` check catches it).
- Phone toasts are at the TOP (bottom ones covered the note box of an open sheet).
- Proton Drive may create `File (# Name clash … #)` copies when a write races its sync — check after big edits.
- e2e: `waitUntil: 'load'` (never `networkidle0` — the SSE stream never idles); `waitText` is case-insensitive
  (CSS uppercase) — but Turkish `ı/İ` don't round-trip through `toLowerCase`, so match non-uppercased text.

## Tests

`cd backend && npm test` (22) · `cd frontend && npm test` (39) · `cd frontend && npm run build && cd ../tests &&
npm test` (18 browser checks; screenshots in `tests/out` or `$E2E_OUT`; `E2E_DEBUG=1` shows server output).

## Not done / next

- Desktop autostart with the system (tauri-plugin-autostart), so the tray app is always there for alerts.
- iOS native app; Android App Links (the QR's https link opening the installed app directly) — needs a real
  domain on port 443 for assetlinks. Today the in-app scanner reads the QR.
- Clinic location for the weather (it uses the device's / chosen place).
- Firebase push for instant Android notifications when going to Google Play.

## Desktop and releases

- `desktop/` (Tauri 2) opens the SERVER's page (like Quarc Calendar), not a bundled copy. `capabilities/default.json`
  grants `notification:default` + `shell:allow-open` to `https://quarcnet0.tail84500c.ts.net:4010/*` only. Close =
  hide to tray (`main.rs` `CloseRequested` → `prevent_close`); single-instance plugin brings it forward.
  The page detects it via `window.__TAURI__` (`lib/native.js desktop()`, `openExternal`); notifications go through
  `__TAURI__.notification` (no Web Push in WebView2). Local builds: put `CARGO_TARGET_DIR` outside Proton Drive.
- Android signing key: `mobile/quarc-appointment.keystore`, password `mobile/keystore-password.txt` (git-ignored),
  repo secrets `KEYSTORE_BASE64` / `KEYSTORE_PASSWORD`. Never regenerate it.
- **Updates** (`lib/updates.js`, `components/Updates.jsx`): banner + Settings section from GitHub releases/latest (Android: `UpdaterPlugin.java` downloads the APK and opens the installer; desktop: opens the installer/release page). "Update required" comes from this app's OWN server (`GET /api/app` → `MIN_APP_VERSION`), not from Quarc Store — the app stays standalone; fails open when offline.
- Release = push a `v*` tag; `release.yml` builds desktop (4 targets) + APK into one release.
