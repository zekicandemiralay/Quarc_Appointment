# Quarc Appointment

Appointments between doctors and their patients: an appointment calendar, treatment plans,
payment plans with monthly installments, clinical notes, and instant notifications — on the
web, Android, and as a home-screen app on iPhone. **Works offline** and syncs across devices.

Part of the Quarc suite, but **stand-alone**: it has its own accounts (doctors and patients
are not Quarc users) and its own weather. It needs no other Quarc app.

**For doctors**
- Create a patient account by choosing a username → the app shows a **QR code + 6-digit code**
  to hand over (print, share, or show on screen). Re-show it until the patient signs in; make a
  new one any time (that is also how a forgotten password is reset).
- Add a patient who already has an account (from another doctor) by username — the patient
  **approves** the request in their app.
- Calendar (month / week / day / list) with the weather forecast; tap a free slot to book. The
  booking form shows that day's schedule beside it (tap a free time to pick it, ‹ › for other days).
  Overlap warning, clinic colours, completed / no-show.
- Per patient: profile and health information, appointments, **clinical notes** (private unless
  shared), **treatment plans** with steps, **payment plans**: total, initial payment, number of
  months → monthly amount and due dates calculated; mark each payment paid (date, method),
  overdue ones highlighted, uneven amounts re-spread with one tap.
- **Clinics** list (name, address, phone, colour) — patients pick from it where they are treated.
- An **important notification** the moment a patient cancels (red banner, push, Android
  high-priority notification).
- Admin doctors manage doctor accounts (add, reset, disable, make admin).

**For patients**
- First sign-in: scan the QR code (or type username + code), see the username, set a password
  twice (with "show password").
- Fill in personal information (photo recommended; T.C. Kimlik No checked for typos, optional),
  health information and emergency contact; see **which doctor created the account**; pick the
  clinic from the doctor's list.
- Home: today's weather where you are, the next appointment (with the forecast for that hour),
  payments due, treatment progress, your doctors — and a doctor switcher when you have several.
- Calendar of your appointments, notes on each appointment (both sides), **cancel** with a reason
  (stays in the calendar as cancelled, with its notes).
- Records: treatment, payments and shared notes — read only.
- Reminders before appointments (1 day / 3 h / 2 h / 1 h / 30 min).

Türkçe by default, English selectable (Settings → Language, or the button on the sign-in screen); light / dark / system theme.

---

## Part 1 — Server setup

Same pattern as the other Quarc apps: Docker + Tailscale with HTTPS certificates. Public port
**4010** (backend 3010 inside Docker). It does **not** use the shared `quarc-auth` service or the
`quarcnet-shared` network.

```bash
git clone https://github.com/zekicandemiralay/Quarc_Appointment.git
cd Quarc_Appointment
cp .env.example .env
#   APP_SECRET=$(openssl rand -hex 32)       ← its own secret, NOT the Quarc JWT_SECRET
#   ADMIN_PASSWORD=…                          ← or leave empty and read it from the logs
#   VAPID keys (optional, for web push):  cd backend && npx web-push generate-vapid-keys
bash deploy.sh
bash check.sh
```

Open `https://quarcnet0.tail84500c.ts.net:4010`, choose **Doctor**, sign in as `admin` and set up
your profile and first clinic. Add other doctors in Settings → Doctor accounts.

No `ADMIN_PASSWORD`? It is printed once: `docker compose logs backend | grep -A3 "first admin"`.

| Variable | Default | Purpose |
|---|---|---|
| `APP_SECRET` | — (required) | Signs this app's sessions. Changing it signs everyone out. |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | `admin` / random | First admin doctor, created only when no admin exists |
| `PUBLIC_URL` | `https://quarcnet0…:4010` | Address in the QR codes |
| `SECURE_COOKIE` | `true` | HTTPS-only cookies (needed for the Android app) |
| `SESSION_LIFETIME_DAYS` | `365` | Sign-in lifetime, renewed while used |
| `ACTIVATION_DAYS` | `14` | How long a first-sign-in / reset code is valid |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | empty | Web Push; without them notifications still work in the app and on Android |
| `CORS_ORIGINS` | empty | Extra origins allowed to call the API with the session (the app's own address and the Android app are always allowed) |
| `MIN_APP_VERSION` | empty | Oldest Android / desktop version that still works with the server (e.g. `1.2.0`); older apps show **Update required** |

### Updating, backup, restore

```bash
bash deploy.sh                 # git pull + rebuild (or: deploy.sh frontend|backend)
bash backup.sh                 # → ./backup_YYYYMMDD_HHMMSS/ (appointment.db + .env)
bash restore.sh <backup-dir>
bash check.sh                  # containers, HTTPS + HTTP/2, API, sign-in
```

`appointment.db` holds **medical and personal information**: keep backups private (the script
makes them readable by you only) and off the server. After a restore, devices notice the
database changed and download everything again by themselves.

To include it in a server move, add it to `../MIGRATION.md` next to the other apps.

---

## Part 2 — Getting people started

Everyone needs to reach the server (Tailscale connected, for now).

Downloads are on the [latest release](https://github.com/zekicandemiralay/Quarc_Appointment/releases/latest):

- **Android**: `Quarc-Appointment-Android.apk`.
- **Windows**: `Quarc Appointment_<version>_x64-setup.exe` (installs for the current user, no admin prompt).
- **macOS**: `…_aarch64.dmg` (Apple silicon) or `…_x64.dmg` (Intel); the first time, right-click → Open.
- **Linux**: `.deb` or `.AppImage`.
- **iPhone**: open the address in Safari → Share → **Add to Home Screen** (needed for notifications).
- **Any browser** also works: open the address.

The desktop app shows the app from the server (so it is always the current version) and **keeps
running in the tray when its window is closed**, so a doctor still gets a cancellation pop-up.
Quit it from the tray icon's menu.

**A new patient**: Patients → **Add patient** → type the name (a username is suggested; change it
if you like) → **Create and show QR**. The patient opens the app → **Scan QR code** (or **Enter
code**: username, then the 6 digits) → sets a password → fills in their information.

**A patient of another doctor**: Patients → Add patient → **Has an account** → their username.
They accept in their app; until then you see only the username.

**Forgotten password**: open the patient → **Reset password** → give them the new QR/code.

**Updates**: the Android and desktop apps check the latest GitHub release on start (and every 6 h) and show an **Update available** bar; **Install** downloads the APK and opens Android's installer, or downloads the Windows installer (Mac/Linux: the download page). Settings → Updates shows the installed and latest version. When a server change breaks older apps, set `MIN_APP_VERSION` in `.env` and run `docker compose up -d backend`: older apps then show **Update required** until updated. The web version is always current.

**Notifications**: allow them when asked (Settings → Notifications). On Android the app checks in
the background about every 15 minutes (and instantly while open); the desktop app shows them
instantly while it runs (also from the tray); browsers and the iPhone home-screen app get Web Push
instantly when VAPID keys are set.

---

## Part 3 — How it works

```
backend/    Express + SQLite. Own accounts, field-level sync, SSE live updates, Web Push, Android feed
frontend/   React 18 + Vite + Tailwind + Dexie (IndexedDB) + zustand + i18next (en/tr) + date-fns
mobile/     Capacitor 6 Android wrapper (bundles the web build) + QuarcNotify plugin (WorkManager)
desktop/    Tauri 2 (Windows/macOS/Linux): loads the server, tray, native notifications
tests/      Browser end-to-end test (real backend + production build + headless Chrome)
```

**Accounts.** Doctors and patients are accounts of this app only (cookie `qa_session`, signed with
`APP_SECRET`). Nobody signs up: a doctor creates a patient (an admin creates a doctor) and gets an
activation code; 6 wrong codes kill it; codes expire. Patients' data is visible to a doctor only
through an *active* link (created with the account, or approved by the patient).

**Offline-first sync.** Each device keeps everything its account may see in IndexedDB and works
on that copy; edits go to an outbox and upload when possible (start, ~0.5 s after an edit, focus,
coming online, every 60 s, and immediately when the server says something changed over SSE).
Merging is **per field, last write wins by the time of the edit** — a doctor moving an appointment
and the patient cancelling it at the same moment both survive. The server checks every field
against the role (a patient can only cancel, only before the start; only the doctor marks
payments paid…) and the client undoes anything refused. Things a patient may not see (private
notes, unshared plans) reach their devices as tombstones, so un-sharing also removes them there.

**Notifications.** Created by the server as a side effect of a change (cancellation → the doctor,
high priority; new / moved / cancelled appointment, note, payment → the patient), then delivered
in the app (live), by Web Push, and by the Android background check.

**Weather.** Straight from Open-Meteo on the device (the same approach as Quarc Calendar, copied,
not shared) — current conditions on the home screen, the forecast in the calendar and for each
appointment's hour. Cached for offline use.

### Development

```bash
cd backend  && npm install && PORT=3910 APP_SECRET=dev SECURE_COOKIE=false ADMIN_PASSWORD=admin-pass npm start
cd frontend && npm install && npm run dev      # proxies /api → :3910
```

### Tests

```bash
cd backend  && npm test     # 22 API tests: activation, roles, field merge, redaction, paging, feed, CORS
cd frontend && npm test     # 39 tests: payment maths, money, T.C. no, i18n, sync engine vs real backend
cd frontend && npm run build && cd ../tests && npm install && npm test
                            # 18 browser checks, doctor + patient side by side; screenshots in tests/out
```

### Android

```bash
cd frontend && VITE_API_URL=https://quarcnet0.tail84500c.ts.net:4010 npm run build
cd ../mobile && npm install && node scripts/copy-web.cjs && npx cap sync android
cd android && ./gradlew assembleDebug        # JAVA_HOME = Android Studio's jbr
```

The signing key is `mobile/quarc-appointment.keystore` (alias `quarc-appointment`, password in
`mobile/keystore-password.txt`; both git-ignored, and stored as the repository secrets
`KEYSTORE_BASE64` / `KEYSTORE_PASSWORD`). **Never regenerate or lose it**: Android only installs
updates signed with the same key.

### Desktop

```bash
cd desktop && npm install && npm run build    # needs Rust (rustup.rs); WebView2 is built into Windows 10/11
```

The window opens `https://quarcnet0.tail84500c.ts.net:4010`; `capabilities/default.json` lets that
address (and only it) use the notification and shell plugins. Closing hides to the tray.

### Releases

Bump nothing by hand: tag `vX.Y.Z` and push. `.github/workflows/release.yml` builds the Windows,
macOS (both chips) and Linux installers and the signed APK, attaches them to one release and
publishes it (version and Android versionCode come from the tag).

```bash
git tag v1.0.1 && git push origin v1.0.1
```

### Logo

The master is `QuarcNet/logos/appointment.svg` (the shared Quarc icon style); `logos/adaptive/
appointment-maskable.svg` is the full-bleed variant. `frontend/public/logo.png` (512 px),
`logo-maskable.png` and `mobile/resources/icon.png` (1024 px) are renders of them; after a change
run `cd mobile && npm run icons`.
