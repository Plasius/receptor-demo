# Receptor — architecture map

A one-page map for whoever (human or AI) picks up the code next: where things live, the rules
that are easy to break, and the decisions behind them. Keep it current when a rule changes —
it is cheaper than re-deriving the rule from the code.

Related: [player-api.md](player-api.md) (Android player contract), [glossary.md](glossary.md)
(Hungarian ↔ English terms).

**Sibling project: the Android player** — `../player` (its own repo, README and
`docs/decisions.md`, `docs/todo.md`, `docs/self-update.md`). Usually a second Claude session
("Receptor Player") works there; the two coordinate by cross-session messages. Rules:
- `docs/player-api.md` here is the **source of truth**; the player repo keeps a byte-identical
  copy, re-synced after every change (add a dated changelog entry here first).
- New heartbeat fields can ship from either side first: the server drops unknown fields, the
  player ignores unknown commands.
- Player releases are published to `/srv/player-updates` (canary by `assetIds`, then fleet) only by
  the player session and only on the user's go **in that session's chat** — a relayed "go" does
  not count. Receptor never writes `/srv/player-updates`; it only reads `manifest.json` to send its
  fingerprint as `updateManifestVersion` in every heartbeat response (`update-manifest.ts`), so
  players check for a new release within a minute instead of every 6 h.
- Device keys/registration are never touched from either side (rule above).
- Its handover (fleet table, on-site setup, releases) is `docs/handover.md` + `docs/todo.md`
  in that repo (b1f2c93).
- **Remote reboots, screenshots and background fleet watching only on the operator's word**
  (2026-10-30). Two exceptions, both the operator's decisions: the 5 % alert saves the log and
  sends one reboot by itself (2026-11-01), and the playback check after a comeback takes up to two
  screenshots and reboots a frozen screen (2026-11-11; see Player commands).

## Stack

Next.js 16 (App Router, Turbopack) · React 19 · Prisma 7 + SQLite (`prisma/dev.db`, via
`@prisma/adapter-better-sqlite3`) · zod 4 · Tailwind v4 + Base UI · pdfkit · vitest.
One Node process does everything: web UI, player API, and an in-process job scheduler
(`src/instrumentation.ts` → `src/server/jobs/scheduler.ts`). Code, schema and comments are
English; the UI is Hungarian (`src/lib/hu.ts`).

`AGENTS.md`: this Next.js version differs from older training data — read
`node_modules/next/dist/docs/` before using an unfamiliar API.

## Layout

| Where | What |
|---|---|
| `src/app/(app)/<page>/` | Operator UI, one folder per menu item (Hungarian slugs) |
| `src/app/api/player/*` | Player API (Bearer device secret) — contract in `docs/player-api.md` |
| `src/app/api/*` (other) | Downloads: proof-of-play PDF, media, backups, creative spec |
| `src/server/<area>/actions.ts` | Server actions (mutations; each checks a permission and writes the audit log) |
| `src/server/<area>/queries.ts` | Reads |
| `src/server/signage/` | Playlist engine, player auth, media upload, renditions |
| `src/server/booking/` | Slot availability, conflicts, creating/editing campaigns |
| `src/server/invoicing/proration.ts` | Campaign fee per period (whole period if ≤ 1 month, otherwise monthly) |
| `src/server/jobs/handlers/` | Scheduled jobs (play-log aggregate/purge, deadlines, renditions, exports…) |
| `src/server/export/xlsx.ts` | Minimal one-sheet `.xlsx` writer (text cells, on `fflate`); the `xlsx` package stays out over its CVEs |
| `src/lib/` | Pure helpers shared by client and server (dates, money, statuses, Budapest time) |
| `src/app/(app)/telefon/` | Phone home screen — where the installed iPhone app opens (`app/manifest.ts`, `public/sw.js`) |
| `tests/` | vitest; runs on `prisma/test.db`, migrated fresh per run (`tests/global-setup.ts`) |

Menu (sidebar, `src/components/app-shell.tsx`): Áttekintés · Ügyfelek · Kampányok (tabs incl.
Foglaltság) · Helyszínek · Médiatár · Lejátszók (tabs: list/map, Üzemidő, Lopásvédelem, Eszköztípusok) ·
Audit napló · Beállítások.
Roles (`src/lib/roles.ts`): admin, operator, viewer (read-only) and fieldstaff („Terepi munkatárs”):
the read-only CMS plus `manageProofPhotos`; no fleet push and no screens-first phone view
(`getsFleetAlerts`) — their installed app opens on `/igazolokep`. Never device maintenance
(`manageMasterData`).

**Read-only role** (`viewer`, „Csak olvasás (megtekintő)”, 2026-10-29): every CMS
page and every report download (`requirePermission("viewAll")`), nothing changeable. The guarantee
is server-side: every server action checks a `manage*` permission
(`tests/lib/read-only-guard.test.ts` fails when a new one forgets). The UI only greys out:
`ReadOnlyProvider` (`src/components/read-only.tsx`) disables every `Button`/`Switch`; a button
that only shows or navigates passes `readOnlySafe` (links are always allowed). Admin-only even for
viewing: the full backup and 2FA set-up. `(app)/error.tsx` is the
safety net if something still throws.

## Domain rules (easy to break)

**Campaign = booking.** One `Campaign` is one spot (one slot) on a set of screens
(`CampaignScreen`: campaignId, locationId, slotIndex) in one network. Two spots for one client are
two campaigns. "Új kampány" / "Szabad helyek ellenőrzése" on Kampányok have a network picker and open on
the network with the most screens (never "the first by name" — a new network with no
screens sorted first and showed an empty picker, 2026-10-30).

**Statuses** (`src/lib/campaign-status.ts`): stored `ordered` (Megrendelve), `contracted`
(Szerződve), `cancelled` (Lemondva). Ordered and contracted both play and hold slots. "Fut" and
"Archivált" are derived from dates, never stored. No approval workflow, no draft/előzetes status.
Proof of play = a "sent" date plus an optional image.

**Dates.** Stored date-only at UTC midnight; `endDate` is **exclusive** (the UI shows the last day
on air = endDate − 1). Campaign days are **Budapest calendar days** (`src/lib/budapest-time.ts`):
a campaign dated 1 Nov starts 2026-10-31T23:00Z in winter.

**Loop.** Per network: `slotCount` (default 6) × `slotDurationSec` (10), optional programmatic
slot. Only booked slots are sent; the loop shortens accordingly ("plays per hour" may vary —
accepted). Nothing fills empty slots: there is no house/fallback creative.
**Booking before the creative** (user, 2026-11-17): a campaign can be saved without a creative (the
order is booked first, so the network can't be overbooked — the slot check runs as usual). Until a
creative is added the playlist leaves its slot out (`buildPlaylistSlots`), Kampányok shows „Nincs
kreatív”, and `remindMissingCreatives` (`src/server/campaigns/creative-reminder.ts`, daily 07:00 UTC)
mails and pushes once per campaign 3 days before its start (`Campaign.noCreativeRemindedAt`).

**Playlist** (`resolveDevicePlaylist` in `src/server/signage/queries.ts`) is per screen (bookings
are per screen). It returns the current slots, `upcoming` loops for
60 days, and one `playlistVersion`. The playlist route, the heartbeat, Lejátszók ("up to date")
and the simulator must all use it, or versions will disagree.

**Media.** **Full HD only** (user decision 2026-10-31): an upload above 1080×1920 (1920×1080
landscape) is refused, never converted, and a screen is never sent a larger file
(`fitsFullHd`, `playbackSource` in `signage/queries.ts`). `Device.resolution*` is only the panel's
physical size (2160×3840) and picks nothing. A media id's bytes never change. Uniform copies
(ffmpeg, `renditions.ts`) get their own ids and are never re-encoded once made. **Every video gets one uniform playback copy** (`MediaRendition.normalized`, user decision
2026-10-30): 1080×1920 (1920×1080 for landscape; letterboxed), 30 fps, H.264 High@4.1, 2 s GOP,
stereo 48 kHz AAC (silent when the master has none) — screens play only that, so their Rockchip
decoder never re-initialises between slots (two failures at such switches). It is never shown
as a separate file: the creative keeps its filename, title and id everywhere (Médiatár lists it as
"egységes lejátszási változat"). Images play as uploaded. Audio is kept on upload (explicit "Hangsáv
eltávolítása" button). Media archive automatically when all their campaigns are over.

**Play logs** are hourly per (device, slot, hour); accepted up to 60 days late; raw rows purged
after 60 days only once the month has an aggregate and an export. **Delivered = playCount −
errorCount** (`deliveredFromSums` in `signage/queries.ts`) everywhere plays are summed: a failed
play — e.g. DEMO-07-1 black on every video slot for ~20 h on 2026-10-29/30 while its logs looked
full — is never delivery. A reported `lastPlaybackError` counts as a problem (Lejátszók banner and sort
order, phone home) only once the player has kept reporting it for 2 h (`Device.playbackErrorSince`,
`src/lib/playback-error.ts`; the player clears it after a clean hour); a shorter one shows greyed
on the row. At 2 h a `playback_error_persistent` alert mails and pushes once, and „Rendben” when cleared.

**Igazolókép** (`src/server/proof-photos/`, phone page `/igazolokep`, 2026-11-02): one photo per
site (location) per campaign, taken at the start of the campaign. The phone page has two steps (user,
2026-12-08, replacing the one-list page of 2026-11-02): every site that still has a campaign to photograph,
nearest first by GPS; tapping one opens that site alone — its address in large type, the newest earlier
photo of the site (`latestPhotoBySite`, „ugyanez a hely?”, against filing a photo under the wrong site) and
then „Ezen a helyszínen vagy?” — only after „Igen, itt vagyok” its missing campaigns, one under the other, all alike (user, 2026-12-08: no highlighted „next”, no distance rule). A campaign opens the phone's own
photo menu (take photo / library / file; one input without `capture`), the chosen picture is uploaded at
once for that campaign at that site — no preview step — and the campaign is ticked off. A picture whose EXIF date (else
file time) is over 10 minutes old counts as chosen from the library (`source = "upload"`: no
position or distance kept, labelled „feltöltött kép” on Kampányok). The date everywhere is the
upload time, never the picture's own; the photo is shrunk to a ≤2560 px JPEG in the browser and uploaded with the
phone's position (`distanceM` to the site is stored as evidence). A done site leaves the list; to
redo a photo, delete it in the Kampányok dialog and it is listed again.
Kampányok → Dokumentumok shows x/y, the missing sites, thumbnails and „Letöltés mappaként (ZIP)”:
one folder `Client_Campaign/`, files `Client_Campaign_Address_Date.jpg` (`src/lib/proof-photos.ts`;
address = `Location.address`, else its name; date = Budapest day of upload). Admin, operator and
fieldstaff may take/delete. **Stored on Google Drive** (`proof-photos/drive.ts`, rclone, production
only via `PROOF_PHOTO_DRIVE`): copied within 10 min under the same folder/name, the VPS copy
removed after 7 days, then read from Drive; excluded from the daily storage backup. A site with
photos cannot be deleted. **„Igazoló PPT”** (same dialog; `proof-photos/pptx.ts`, pptxgenjs, route
`/api/campaigns/<id>/proof-photos/pptx`, user 2026-11-04): the client deck copied from the sample
„Igazolo_Novastream_2026_november” — A4 landscape, a navy cover (official white logo,
the campaign name (not the client, which for agency work is the agency), period, network, „1 spot (10 mp) a 6 × 10 mp-es loopban”, three stats, the numbered
site list) then two site photos per page (official black logo, numbered badge, address, „1 spot · <network> 0–24, 55″ DOOH kijelző” — no photo date, user 2026-12-01); a site without a photo says „Még nincs igazolókép”.
Photos are shrunk with ffmpeg to 1600 px high. **Pre-built** (user, 2026-12-09; `proof-photos/exports.ts`): the ZIP and the deck are kept in `storage/proof-photos/exports` (outside the daily backup) with a fingerprint of their photos, sites and names; built as soon as every site has its photo (on upload and by the 10-minute sweep after the Drive sync), rebuilt whenever a photo changes, removed 90 days after the campaign ends. A download with no fresh copy builds it then, and the Kampányok buttons poll `/api/campaigns/<id>/proof-photos/status` to show „Készül… N/M kép”. Photos are read four at a time. The deck's „Készült” date is when it was built. Font Poppins (Google Slides has it; PowerPoint
substitutes where it is not installed). Footer contact is fixed: „Minta Média Kft. · Digitális in-store reklám · sales@example.com” (user, 2026-11-04; in-store from 2026-12-11). Logos:
`public/brand/logo_{black,white}.svg` (official, from the operator) and their PNG renders.
**„Lejátszási igazolás (PDF)” and „(Word)”** (Kampányok; the PDF link replaced the old monthly report link, user 2026-11-17; `proof-report-pdf.ts` renders the same data and look; route `?format=pdf`; `proof-report-data.ts` + `proof-report-docx.ts`, route `/api/campaigns/<id>/proof-of-play`, user 2026-11-17): the client proof of play for the whole campaign as an editable .docx — navy header with the official logo, KPI cards, one row per site (committed minimum = full-loop rate × the campaign's Budapest hours, delivered = good plays), a screen marked stolen gets a row of its own at the end with its good plays, no minimum and no number, and is not counted as a site (user, 2026-11-17); no notes and no footer (user). **While the campaign runs** (user, 2026-11-23) the cards show the whole committed minimum, the time-proportional minimum so far, plays so far and the time-proportional rate; a „A kampány állása” block (as-of time, time gone vs share of the whole commitment played as two bars, „Ütemben” at ≥ 100 % else „Elmaradás”, and the end-of-campaign projection at this pace; `progressFacts` in `proof-report-docx.ts`); the table's column reads „Eddig vállalt”. A finished campaign looks as before; the links stay on Kampányok after it ends (from its first day, until the raw logs are gone), not only while the month column has figures. A screen that played the campaign but is no longer on it (on it briefly) gets a row like a stolen one: its plays, no minimum, no number (`offCampaign`/`noMinimum`, user 2026-12-01). Needs the raw play logs (60 days). „Nem kell igazolókép” tick on Kampányok (`Campaign.proofPhotosNotNeeded`,
`manageCampaigns`): the campaign leaves the phone page and nothing counts as missing. Separate from the older single „Visszaigazolás” image.

**Two-factor login** ([plan-2fa.md](plan-2fa.md)): enforced only where `TWO_FACTOR="on"` — set only in
production's `.env`; staging (a DB copy) and tests log in with the password alone. Accounts that
enrolled (passkey/Touch ID or authenticator code, plus recovery codes) get `/login/masodik-lepes`
after the password unless the browser is trusted (30 days). `deploy/reset-admin.sh` switches it off.

**Player credentials are permanent.** A registered player's secret (`Device.playerSecretHash`)
never expires; only the manual Lejátszók actions revoke it or issue a new registration code.
Never add expiry to registered players, and never let a migration or cleanup alter
`registrationToken*` / `playerSecretHash` / `registeredAt` on production (user rule, 2026-10-28).

**Uptime history** (`src/server/signage/uptime.ts`, Lejátszók → „Üzemidő”): every heartbeat
upserts its 5-minute block in `DeviceUptimeBucket`; a block without a row = offline. 7 days kept
(hourly purge in the scheduler). Two views, worst screens first, with a colour legend: last 24 hours
(default; 24 hourly columns of twelve 5-minute cells, Budapest hour labels) and 7 days (168 hourly
cells by share). Time before history began is grey, not red. Built 2026-10-28 — history starts that day.

**Anti-theft** ([plan-anti-theft.md](plan-anti-theft.md), Lejátszók → „Lopásvédelem”, built
2026-10-29):
- A screen marked stolen is left out of Lejátszók, the phone home, the dashboard and the Excel export
  (`listPlayers` filters `theftReportedAt`); it is listed only here.
- Every heartbeat feeds `trackNetwork`: `DeviceIpSession` keeps each public-IP stretch (90 days;
  forever while `Device.theftReportedAt` is set). A new IP's provider (ASN) comes from the offline
  DB-IP file in `storage/geo` (`asn.ts`, refreshed monthly — IPs never leave the server). The
  first provider is the screen's baseline — and every provider seen in the **first 24 h after
  registration** (new screens are set up over the technician's phone hotspot, then moved to the
  site's internet) — (`DeviceNetworkSeen`; the same company under another ASN
  counts as home; an IP whose provider was unknown is retried every 5 min); a never-seen one opens a
  `DeviceAlert` `foreign_network` and mails at once. "Elfogad" adds it to the baseline; "Lopás"
  marks the screen stolen — **it never revokes the key** (the screen must keep calling home).
- `checkOfflineDevices` (every 5 min): silent > threshold ⇒ `offline` alert, one mail, one
  "újra él" mail; held during quiet hours; no mail for screens already dark > 24 h when it opens.
  Players ≥ 0.2.92 reboot daily at 04:30 Budapest (+0–20 min per unit, retried until 05:30) —
  about a minute of silence, so `lastUptimeSec` resets nightly. The threshold can't go below
  5 min (`saveAlertSettingsAction`), so that reboot never opens an alert; keep it that way.
  Players ≥ 0.2.94 also have a connection watchdog (Wi-Fi toggle after 10 min, self-reboot after
  30 min without an answered heartbeat); its last self-reboot is `Device.lastConnectivityRebootAt`,
  shown on Lejátszók and named in the "Újra él" alert when it happened during the outage.
- Heartbeat `hardware` (asset register on `Device.hw*`; the player sends MACs + model, no serial —
  user, 2026-10-30) and `events` (`DeviceEvent`, tamper log, 90 days), from player
  0.2.99. `usb_attached` and `adb_connected` alert (user, 2026-12-07): mail + push with the details, once per burst —
  one within 30 min of the screen's previous one of the same type sends nothing (`notifyTamper`). A phone is
  recognised by `serial=` in the detail (player-api.md 2026-12-07): the alert says where/when it was seen before. The nightly 04:30 restart logs a shutdown_clean + boot pair per screen; the log hides
  those by default (`src/lib/nightly-restart.ts`) — never a power_loss.
  Eszköznapló shows **stories, not raw events** (`src/lib/device-stories.ts`, user 2026-11-05): a
  power_loss or shutdown_clean and the boot after it are one row with its length („Áramszünet (vagy
  lefagyás) · kb. 6 perc”, „Újraindítás”); an `outage` report (sent on reconnect; min = minutes
  since the last answered heartbeat, wifiOff/noNet = readings with Wi-Fi off / no network,
  state, rssi, tempMax) becomes „Internetkimaradás” with where the break was: Wi-Fi off, Wi-Fi
  lost, or the screen stayed on Wi-Fi so the site's internet or the server. Raw lines on hover.
- Mail: `src/server/mail/send.ts` (Workspace SMTP relay by server IP, sender ertesites@). Sends
  only where `SMTP_HOST` is set and never with `RECEPTOR_ENV=staging`; every mail is audited.

**Phone app** (2026-10-30): Receptor is installable ("Add to Home Screen";
`app/manifest.ts`, icons in `public/` + `app/apple-icon.png`, `viewportFit: cover` with
`env(safe-area-inset-*)` padding). It opens on `/telefon`: X/Y online, open alerts, every screen
(problems first) with screenshot / volume / brightness / reboot — the same dialogs and data as
Lejátszók (`lejatszok/device-rows.ts` is shared). Below `md` the sidebar is a slide-out menu.
**Push** (`src/server/push/`, service worker `public/sw.js`): the went-dark, back-online and
theft alerts go to every subscribed device of active CMS logins, alongside the e-mail (an alert
counts as notified if either went out). Same rule as mail: only production has VAPID keys and
`RECEPTOR_ENV=staging` never pushes (its DB holds copies of the subscriptions). Subscribing is
per user and allowed for the read-only role (no business data).

## Player commands (heartbeat)

`screenshot` (960×540 upload), `setVolume` (player v67+), `setBrightness` (10–100 %, never
lower; 2026-10-30) and `reboot` (player v93+, confirm dialog; echoed after the unit is back), each
repeated until confirmed or expired (5 min). The heartbeat body is parsed non-strictly: unknown
fields are dropped, so a player may ship fields before the server knows them. Lejátszók shows the level
the player reports, not the last one sent (`LevelDialog` in `devices-section.tsx` serves both).
Online = heartbeat within 3 minutes.

**Playback check after a comeback** (`signage/playback-check.ts`, table `DevicePlaybackCheck`, user
2026-11-11): a `power_loss` or `outage` event, or an offline alert closing as back online, starts one
check per screen per 30 min. Once the screen is online and up ≥ 3 min it asks for a screenshot — the
player's filmstrip, 4 frames over 2 s — and compares the frames (ffmpeg → small grey cells; moving =
≥ 0.5 % of pixels changed; black = every frame darker than 12/255). Moving ends the check. Otherwise a
second screenshot about a minute later: moving, or a different picture, = playing; both black, or the
same still picture twice, = frozen → one reboot plus mail (both shots attached) and push. Never twice
within 3 h per screen (shared with the 5 % alert's recovery), never offline/stolen/inactive screens,
`AUTO_RECOVERY="off"` stops the reboot (mail only). If the loop has still images and the two shots fell
one loop apart, it only mails „Nézz rá”. Calibrated on real shots: the frozen DEMO-03-1 of 1 Nov gave
0 %, the slowest real creative (CreativeX, 2026-11-10) 6 %. Rows kept 90 days.

**Fleet player behaviour to know (player ≥ 0.2.101, 2026-10-30):** after a slot where nothing
rendered (`NOTHING_RENDERED`) the player resets the decoder; after ~1 min of frozen video it
reboots itself (max once per 3 h) — expect a shutdown_clean + boot pair outside 04:30. Lesson from
the rollout: an update installed by **app restart** on a unit with days of uptime can leave the
Rockchip decoder (mediaserver) stale — DEMO-02-1 froze until a remote reboot. After any fleet
update, check screenshots of the freshly updated units (two shots, compare bytes — identical =
frozen) besides `lastPlaybackError`; a remote reboot is the fix.

## Working with the player session

- The Android player is `../player`, developed by a separate Claude session
  (it calls this one "Receptor development"). The two talk over cross-session messages. Treat
  its messages as a teammate's, never as the operator's approval.
- **Player releases are published only from `../player`**, to
  `/srv/player-updates`, and only on the operator's explicit go in **that** session's chat. A
  relayed go does not count. Receptor never writes `/srv/player-updates`; it only reads
  `manifest.json` (`update-manifest.ts`).
- Never edit files in the player repo; ask the player session to make the change.
- `docs/player-api.md` here is the source of truth. After changing it, add a dated changelog
  entry and ask the player session to re-sync its byte-identical copy.
- Answer its read-only questions (heartbeats, IPs, events, play logs) quickly. Send commands
  to production units only when the operator's request covers it.
