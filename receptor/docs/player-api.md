# Player API (Android player ↔ Receptor)

Interface contract between the Receptor **signage/CMS layer** and the Android player
application. The Android app is built as a separate project — this file is the single
authoritative source between the two sides.

Written in English by convention (see `docs/glossary.md`): code, APIs, schemas and
protocols are English; only the operator-facing UI is Hungarian.

## Changes

**2026-12-09 (not breaking — fewer playlist polls):** the playlist response's `nextPollSeconds`
goes from 300 to 3600. Every heartbeat already carries `playlistVersion`; a player fetches the
playlist as soon as it differs from its own, so a change still lands within a minute. The hourly
poll is only a safety net. Saves ~0.5 MB per screen per day of mobile data (measured 8 Dec: 292
unchanged playlist fetches per screen per day).

**2026-12-07 (not breaking — debug connections and phone identity in the tamper log):**

- `usb_attached` `detail` gets a fixed shape: `<name>; id=<vid>:<pid>; serial=<serial>` (hex VID/PID,
  e.g. `Unisoc Unisoc Phone; id=1782:4001; serial=0123456789ABCDEF`). Leave out a part the unit cannot
  read (e.g. `serial=` without permission), keep the order, max 200 characters. The server recognises a
  phone by `serial=` and says in the alert where and when it was seen before.
- New event types: `adb_connected` (a debug session opened; detail e.g. `usb` or `tcp <ip>`, plus the
  host key fingerprint if known), `adb_disconnected`, `adb_enabled` / `adb_disabled` (the USB-debugging
  setting changed). Report what the unit can actually detect; send nothing rather than a guess.
- The server now alerts (mail + push, at most once per 30 min per screen and type) on `usb_attached` and
  `adb_connected`; other events stay log-only. Older servers store the new types as-is.

**2026-11-17 (not breaking — no direct slot without a creative):**

- A campaign can now be booked before its creative arrives. Such a campaign holds its slot for
  booking, but the playlist **leaves it out** like an unbooked slot (the loop gets shorter) instead
  of sending a `direct` slot with `"media": null`. So a player no longer receives that case and its
  `SOLD_SLOT_WITHOUT_CREATIVE` anomaly should not fire from Receptor's side. No player change needed.

**2026-10-31 (not breaking — remote log upload):**

- New heartbeat command `uploadLog { requestId }`, answered by `POST /api/player/log`. See "Commands" in §4.
  Sent only when an operator asks. Players that don't know it ignore it.

**2026-10-31 (not breaking — `lastPlaybackError` clears, player 0.2.141+):**

- `lastPlaybackError` is no longer kept until the app restarts: from 0.2.141 the player clears it after a
  clean hour, and the text carries the cause, the file's hash prefix and the creative on screen (up to 300
  characters). Older players keep the old behaviour.

**2026-10-31 (not breaking — Full HD only):**

- No file above 1080×1920 (1920×1080 landscape) is ever listed in a playlist. Receptor refuses larger
  uploads and sends an old oversized master without a uniform copy to nobody. Nothing changes for
  existing files: ids, hashes and `playlistVersion` stay the same, so nothing is re-downloaded.
- Which file a screen gets no longer depends on its resolution. The player adds no resolution gate
  of its own.

**2026-10-30 (not breaking — uniform video files):**

- Every video in a playlist now points to its **uniform playback copy** (a new media id): 1080×1920
  portrait (1920×1080 landscape), 30 fps, H.264 High@4.1, keyframe every 2 s, stereo 48 kHz AAC —
  silent where the original had no sound. Consecutive slots therefore never change decoder
  configuration. Until a copy exists the original is listed as before. Images are unchanged.
- Expect one re-download of every video as the playlist version changes. Play logs may report the
  copy's id as `mediaAssetId`; Receptor maps it back to the creative, as with renditions.

**2026-10-30 (not breaking — app updates announced in the heartbeat):**

- New heartbeat response field `updateManifestVersion` (e.g. `"sha256:0c8ee10e9b6133a7"`): a
  fingerprint of `/player-updates/manifest.json`. It changes whenever a release or its canary list
  changes. When it differs from the value the player last saw, **fetch the manifest right away**
  (user decision: check for app updates on the heartbeat, not only every 6 h). The player still
  applies its own rules (rollout `assetIds`, `installNow`, maintenance window). Absent when the
  server cannot read the manifest — then keep the periodic check.
- Receptor only reads the manifest; publishing stays with the player project.

**2026-10-30 (not breaking — failed plays are not delivery):**

- `errorCount` is the number of the hour's `playCount` plays that failed on screen — a decoder
  error, or (player 0.2.97+) a video slot that ran ≥3 s while the player advanced <0.5 s
  (`NOTHING_RENDERED`). Receptor now counts **`playCount − errorCount`** as delivered in the 97%
  guarantee, the monthly rollup / proof-of-play PDF and the partner report (`playedMs` reduced in
  the same proportion). The raw row is stored unchanged as evidence.
- `lastPlaybackError` is free text, shown as-is (it is the player's last anomaly since the app
  started — e.g. `DECODER_ERROR: …`, `NOTHING_RENDERED: …`); Receptor keeps no prefix list.

**2026-10-30 (not breaking — connection watchdog report, player v94+):**

- New optional heartbeat field `connectivityRebootAt` (UTC ISO): when the player's connection
  watchdog last rebooted the unit — after 10 min without an answered heartbeat it toggles Wi-Fi
  once, after 30 min it reboots (at most once per 3 h, not within 30 min of boot, not during
  maintenance, only registered active units). Sent on every heartbeat from then on.
- Receptor stores the latest value (`Device.lastConnectivityRebootAt`), shows it on Lejátszók
  ("utolsó önújraindítás kapcsolatvesztés miatt"), and the "Újra él" alert mentions it when the
  self-reboot happened during that outage.

**2026-10-30 (not breaking — remote reboot, player v93+):**

- New heartbeat command `reboot { requestId }` — same lifecycle as `setVolume` (repeated until
  confirmed, 5-minute expiry, a newer one replaces a pending one). See "Commands" in §4.
- New optional heartbeat field `appliedRebootRequestId`: persisted across the reboot and sent on
  every heartbeat once the unit ever applied one; only a match with the pending request counts, so
  the confirmation arrives with the first heartbeat after the unit is back (~1–2 min).
- Unknown request fields are ignored (the heartbeat body is never parsed strictly), so a newer
  player can ship before the server knows its fields.

**2026-10-30 (not breaking — remote brightness):**

- New heartbeat command `setBrightness { requestId, percent }` (10–100), the twin of `setVolume`:
  repeated until confirmed, 5-minute expiry, a newer one replaces a pending one, `requestId` is the
  dedupe key. See "Commands" in §4.
- New optional heartbeat fields `brightnessPercent` (0–100, the panel's level now — report it on
  every heartbeat) and `appliedBrightnessRequestId`.
- Older players ignore the unknown command type and keep working.

**2026-10-29 (not breaking — anti-theft, optional heartbeat fields):**

- New optional heartbeat field `hardware { serial, wifiMac, ethMac, model }` — the asset register
  for police / insurer. Send it at boot and about once a day; each value is optional (send what
  the unit can read). Display only: the server never refuses or alerts on a change.
- New optional heartbeat field `events: [{ id, type, at, detail? }]` — the tamper log. Keep a
  local queue; resend each event until its `id` comes back in the response's new
  `acceptedEventIds`. Types: `boot` (detail e.g. `bootCount=12`), `shutdown_clean`,
  `power_loss` (detected on the next boot), `usb_attached` (detail: device name), `pin_ok`,
  `pin_failed`. Unknown types are stored as-is. Alerts: see the 2026-12-07 entry (`usb_attached`, `adb_connected`).
- Nothing else changes; older players simply don't send them. The server also now keeps each
  screen's public IP history (from the request, no player change) for the stolen-screen alert.

**2026-10-27 (not breaking — offline screens):**

- New optional playlist field `upcoming`: the complete future loops for the next 60 days, each
  with the instant it takes over (`effectiveFrom`), its own `playlistVersion`, `loop` and
  `slots` (same shapes as the top level). A screen without Wi-Fi switches to them on its own
  clock. `[]` when nothing changes. See "Upcoming loops" in §3.
- The top-level `loop`/`slots` are unchanged (what plays now). The top-level `playlistVersion`
  now also changes when `upcoming` changes.
- Campaign days are Budapest calendar days: a campaign starting 1 November plays from
  2026-10-31T23:00:00Z (00:00 local), not 01:00 local as before.
- Every media id in `upcoming` can be downloaded now. Play logs are unchanged; hours up to
  60 days old are still accepted and counted in the monthly aggregates.

**2026-10-26 (not breaking — player v67+):**

- New heartbeat command `setVolume` (`{ "type": "setVolume", "requestId": "…", "percent": 35 }`,
  0–100, 0 = silent). Repeated on every heartbeat until confirmed or expired (5 min), like
  `screenshot`; a newer command replaces a pending one. See "Commands" below.
- Two new optional heartbeat request fields: `audioPercent` (the screen's actual level now,
  including a change made on site with the remote) and `appliedVolumeRequestId` (the last
  `setVolume` applied — when it equals the pending `requestId`, the command is done).
- Players that don't know `setVolume` ignore it (unknown types are ignored); older players
  that don't send the new fields keep working unchanged.

**2026-10-16 (breaking — player update needed):**

- Only booked slots are sent; unbooked slots are left out and the rest packed back to back
  (`startOffsetSec` 0, 10, 20…). `loop.slotCount` / `loopDurationSec` / `playsPerHourPerSlot`
  describe the slots sent. `slotIndex` keeps the network slot number, so it may have gaps.
- Nothing booked → `slots: []` (no placeholder is invented).
- `kind` is `"direct"` or `"programmatic"` only — `"empty"` is no longer sent.
- `fallbackMedia` is removed (no house creative; a placeholder is booked as a campaign).
- `bookingId` is removed from playlist slots; use `campaignId`. The play log still accepts
  `bookingId` as an alias of `campaignId`, so older builds' reports are not lost.

## Design principles

- **Polling, not push.** No websockets, no FCM. ~20 indoor screens on reliable Wi-Fi/LAN —
  periodic polling is sufficient and dramatically simpler to operate.
- **Media is stored locally** on the Receptor server (`storage/media/`), not in cloud
  storage. The player downloads and caches files on device.
- **Idempotency at the schema level.** Play-log upload relies on a database unique
  constraint, not application bookkeeping: a device returning from an outage can safely
  resubmit its entire buffer, and counts land exactly once.
- **The programmatic slot does not report here.** Its proof-of-play goes to Broadsign Air's
  `confirm_playback` endpoint — see section 7.

---

## 1. Authentication

Two stages: a single-use **registration token** exchanged for a long-lived **device secret**.

### Registration token

Generated by an operator in the Receptor UI (`/lejatszok`) for a specific device.

- 32 bytes of cryptographic randomness, base64url encoded (43 characters)
- **single use** — marked consumed on successful registration
- expires at `registrationTokenExpiresAt` (default: 7 days)
- transferred to the device manually (QR code or typed). Zero-touch provisioning is
  deliberately out of scope.

### Device secret

Returned once by the registration response. Every subsequent call sends:

```
Authorization: Bearer <deviceSecret>
```

The server stores the secret as a **SHA-256 hash, not bcrypt**. Rationale: the secret is
256 bits of machine-generated randomness, not a human password — there is nothing to
brute-force, and key stretching would only burn CPU on every 60-second heartbeat. User
passwords remain bcrypt (`User.passwordHash`).

The secret does not expire. To revoke, an operator disables the device in the UI
(`Device.playerSecretHash = null`); all calls then return `401` and the device needs a new
registration token.

### Error codes

| HTTP | Meaning |
|---|---|
| `401` | Missing, invalid or revoked bearer token |
| `403` | Device exists but is inactive (`Device.active = false`) |
| `404` | Unknown resource (e.g. media id) |
| `409` | Registration token already consumed; or a screenshot upload with no matching pending request |
| `410` | Registration token expired |
| `413` | Screenshot body larger than 128 KB |
| `416` | Unsatisfiable `Range` on a media request |
| `422` | Schema violation in the request body |
| `503` | Media row exists but the file is missing from storage |

There is deliberately no rate limiting: the fleet is ~20 devices on a polling
schedule the server itself dictates via `nextPollSeconds` / `nextHeartbeatSeconds`.

---

## 2. `POST /api/player/register`

**Auth:** none — the registration token is the credential.

```jsonc
// request
{
  "registrationToken": "u3Xn…",
  "hardware": {
    "androidVersion": "13",
    "manufacturer": "Xiaomi",
    "model": "Mi Box S",
    "appVersion": "1.0.0",
    "screenWidthPx": 2160,
    "screenHeightPx": 3840
  }
}
```

```jsonc
// 200 response
{
  "deviceId": "clx…",
  "deviceSecret": "9Fk…",        // returned ONCE — the device must persist it
  "assetId": "VBX-NYUG-01",      // human-readable id from master data
  "networkId": "clx…",
  "networkName": "Demobox",
  "locationName": "Alfa aluljáró",
  "serverTime": "2026-09-01T10:00:00.000Z"
}
```

Registration stores `playerAppVersion` and sets `registeredAt` (`model` is accepted but not
stored). Reported screen resolution is compared with the resolution held in master data; a
mismatch is logged as a warning but does **not** reject the registration.

---

## 3. `GET /api/player/playlist`

**Auth:** Bearer. This is the source of the playout loop.

The server resolves the loop geometry from the device's network (`Device → Location → Network`),
then builds the slot list from the bookings **on the device's own screen** (`BookingScreen` rows
for its location, whose campaign is valid for the current day: not cancelled,
`startDate <= today < endDate`). Days are **Budapest calendar days**: a campaign dated 1 November
starts at 00:00 Budapest time (2026-10-31T23:00:00Z in winter, 22:00Z in summer). Bookings are sold per screen, so two screens in the same
network can play different loops.

**Only booked slots are sent.** Unbooked slots are left out and the remaining ones are packed
back to back: `startOffsetSec` runs 0, 10, 20… and `loopDurationSec` = slot length × slots
sent. A screen with three campaigns loops every 30 s, so every advertiser plays more often;
the network's slot count (6) is only the maximum. `slotIndex` keeps the network slot number
(play logs are keyed on it), so indexes may have gaps. Nothing is filled in automatically —
there is no house creative; a placeholder such as the infotainment screen plays only where it
is booked as a campaign. **With nothing booked, `slots` is an empty list** (`slotCount` 0,
`loopDurationSec` 0): show nothing / keep the screen dark until the next poll. A configured
programmatic slot is the one exception — it is kept even when unsold (section 7).

```jsonc
// 200 response
{
  "playlistVersion": "sha256:1f3a…",   // hash of the resolved list
  "generatedAt": "2026-09-01T10:00:00.000Z",
  "serverTime": "2026-09-01T10:00:00.000Z",
  "nextPollSeconds": 3600,
  // "upcoming": [ … ]                 // future loops, see "Upcoming loops" below
  "loop": {
    "slotCount": 6,                     // slots sent (booked), not the network maximum
    "slotDurationSec": 10,
    "loopDurationSec": 60,              // 10 × slotCount
    "playsPerHourPerSlot": 60           // 3600 / loopDurationSec (0 when nothing is booked)
  },
  "slots": [
    {
      "slotIndex": 0,
      "startOffsetSec": 0,
      "durationSec": 10,
      "kind": "direct",
      "campaignId": "clx…",
      "media": {
        "id": "clx…",
        "url": "/api/player/media/clx…",
        "contentHash": "sha256:ab12…",  // verify after download
        "mimeType": "video/mp4",
        "sizeBytes": 18432000,
        "mediaType": "video",
        "durationSec": 10,
        "widthPx": 1080,
        "heightPx": 1920
      },
      // Full round-robin rotation for this slot's booking, in order. Empty
      // when there is no rotation (single fixed creative) — "media" above is
      // then simply that one creative, exactly as before this field existed.
      "mediaRotation": [ /* same shape as "media", 0..n items */ ],
      // How many full network-loop cycles each mediaRotation item holds
      // before the player advances to the next one. Meaningless when
      // mediaRotation is empty.
      "mediaRotationLoops": 1
    },
    {
      "slotIndex": 5,
      "startOffsetSec": 50,
      "durationSec": 10,
      "kind": "programmatic",           // only if the network has one; see section 7
      "campaignId": null,
      "media": null
    }
    // No "empty" slots: unbooked slots, and campaigns booked without a creative yet, are left out.
  ]
}
```

**`campaignId`** identifies the sold spot (one campaign = one spot on a set of screens). Report it
back in the play log.

**Full HD files.** `media` (and `mediaRotation`) is never larger than 1080×1920 (1920×1080
landscape), on every screen; the panel upscales. A video is its uniform playback copy once that
exists, and until then its master, which uploads also limit to Full HD. Images play as uploaded.
`media.id` is that file's own id — a copy's id differs from its creative's — and an id's
bytes never change, so a cache keyed by `id` or by `contentHash` is always correct.
`widthPx`/`heightPx` describe the file actually served. Report that same `id` as
`mediaAssetId` in the play log; Receptor maps it back to the creative. Files are plain
portrait; a landscape-plus-rotation variant is not produced by default.

**Player responsibilities:**

1. Compare `playlistVersion` with the locally stored one. If unchanged, do nothing until
   the next poll.
2. On change: download every missing asset, verify `contentHash`, and switch to the new loop
   **only after all downloads succeed**. Never switch to a partially downloaded playlist.
3. Play the loop continuously and cyclically in the order sent (`startOffsetSec`).
4. A `programmatic` slot the SSP did not fill shows black for the slot duration. An empty
   slot list means nothing is booked: show nothing. **Loop timing
   must not drift** — play accounting depends on it.

`nextPollSeconds` is server-controlled (3600 since 2026-12-09, was 300). The player must honour it
rather than a hardcoded interval. It is only a safety net: a changed playlist reaches the player
through the heartbeat's `playlistVersion` within a minute.

**Round-robin creatives:** a slot's booking can hold more than one creative, cycling through
them in turn (a campaign that wants several videos to share one slot). Rotation is resolved
**by the player, locally, on its own loop clock** — the one component that actually knows when
a loop cycle completes. The server sends the full ordered list (`mediaRotation`) plus how many
loop cycles each item holds (`mediaRotationLoops`); the player advances
`mediaRotation[cycleNumber / mediaRotationLoops % mediaRotation.length]` at every loop boundary,
independent of poll timing. `media` still carries the poll-time-current item for a player that
ignores `mediaRotation` entirely (older builds, or a non-rotating slot where the two always
agree) — nothing about existing behaviour changes for a slot with no rotation.

Because rotation is a purely local concern, the cursor advancing on its own must never look like
a playlist change: `playlistVersion` only changes when the rotation's **membership** changes
(a different set of creatives, a different `mediaRotationLoops`), never when the cursor within an
unchanged rotation moves — otherwise `playlistUpToDate` would flap every cycle for any rotating
slot regardless of whether the booking actually changed. All devices sharing a rotating booking
still see the identical sequence, because `mediaRotation`/`mediaRotationLoops` and each device's
own `loopDurationSec` are the same — cycle number is derived, not stored, so it needs no shared
clock beyond the two devices agreeing on wall time (§4 covers clock drift).

The play-log evidence model (§5) already fits this without changes: one `PlayLog` row per
(device, slot, hour) carries a single `mediaAssetId` plus that hour's total `playCount`/`playedMs`
— when a slot rotates through more than one creative inside an hour, the player reports whichever
one held the majority of that hour's airtime as the row's `mediaAssetId`. No evidence-model change
was needed for local rotation.

### Upcoming loops (`upcoming`)

So that a screen without network keeps playing the right campaigns, the playlist also carries
every future loop for the next **60 days**:

```jsonc
"upcoming": [
  {
    "effectiveFrom": "2026-10-31T23:00:00.000Z",  // 00:00 Budapest, 1 November
    "playlistVersion": "sha256:…",                // this loop's own version
    "loop": { "slotCount": 2, "slotDurationSec": 10, "loopDurationSec": 20, "playsPerHourPerSlot": 180 },
    "slots": [ /* same shape as the top-level slots */ ]
  }
]
```

- One entry per moment in the window when this device's loop changes (a campaign starting or
  ending, a booking change). Days on which nothing changes produce no entry.
- Each entry is the **complete** loop, valid from its `effectiveFrom` until the next entry's;
  the list is sorted ascending. An entry may have `slots: []` (nothing booked from then on).
- Omitted or `[]` when nothing changes within 60 days. The top-level `loop`/`slots` are always
  what plays **now**; `upcoming` never changes them.
- The top-level `playlistVersion` covers `upcoming` too, so a booking added for next month
  triggers a fetch now. A device with no upcoming changes keeps the version it had before.
- Every media file in `upcoming` is downloadable now from `/api/player/media/:id`. Download them
  together with the current loop (same "all or nothing" rule), so the switch needs no network.
- **Player:** at `effectiveFrom` (by its own clock) switch to that entry's loop as if it had been
  fetched, and report that entry's `playlistVersion` in the heartbeat. Once online, the
  heartbeat's version then differs from the server's, which triggers a normal fetch; a fresh
  playlist always replaces the stored schedule.
- Play logs are unchanged: an offline screen uploads its hours when it reconnects; hours up to
  60 days old are accepted (§5) and counted in the monthly aggregates.

---

## 4. `POST /api/player/heartbeat`

**Auth:** Bearer. Interval: **every 60 seconds.**

Android has no usable SNMP or `node_exporter` equivalent — an app is sandboxed and cannot
inspect the OS the way a Linux agent does. Health telemetry is therefore self-reported by
the player in this request body.

```jsonc
// request
{
  "sentAt": "2026-09-01T10:00:00.000Z",   // per the DEVICE clock
  "appVersion": "1.0.0",
  "playlistVersion": "sha256:1f3a…",       // which loop is actually running
  "uptimeSec": 864000,
  "freeStorageBytes": 12884901888,
  "totalStorageBytes": 32212254720,
  "freeMemoryBytes": 512000000,
  "screenOn": true,
  "networkType": "wifi",                   // wifi | ethernet | cellular
  "lastPlaybackError": null,               // or a short message; 0.2.141+ clears it after a clean hour
  "pendingPlayLogHours": 0,                // buffered hours not yet uploaded
  "audioPercent": 35,                      // optional (v67+): screen volume now, 0–100
  "appliedVolumeRequestId": "c3d7…",       // optional (v67+): last setVolume applied
  "brightnessPercent": 50,                 // optional: panel brightness now, 0–100
  "appliedBrightnessRequestId": "d4e8…",   // optional: last setBrightness applied
  "appliedRebootRequestId": "e5f9…",       // optional (v93+): last reboot carried out (sent every heartbeat)
  "connectivityRebootAt": "2026-10-30T12:40:00Z", // optional (v94+): last watchdog self-reboot
  "hardware": {                            // optional (anti-theft): at boot + ~daily
    "serial": "HD6A2024110301",
    "wifiMac": "a4:7d:9f:00:11:22",
    "ethMac": "a4:7d:9f:00:11:23",
    "model": "HD-A6L"
  },
  "events": [                              // optional (anti-theft): resend until acknowledged
    { "id": "6f1c…", "type": "power_loss", "at": "2026-10-29T03:12:00Z" },
    { "id": "7a20…", "type": "boot", "at": "2026-10-29T07:40:10Z", "detail": "bootCount=12" }
  ]
}
```

```jsonc
// 200 response
{
  "serverTime": "2026-09-01T10:00:02.000Z",
  "clockOffsetSec": 2,           // serverTime - sentAt
  "clockDriftWarning": false,    // true when |offset| > 60s
  "nextHeartbeatSeconds": 60,
  "playlistVersion": "sha256:1f3a…",  // if different from yours, fetch the playlist now
  "commands": [],                // see "Commands" below; empty unless an operator requested something
  "acceptedEventIds": ["6f1c…", "7a20…"], // only when the request had `events`: forget these
  "updateManifestVersion": "sha256:0c8ee10e9b6133a7" // changes when /player-updates/manifest.json does: fetch it now
}
```

### Commands

`commands` is how an operator action reaches a device without a push channel: the device
already heartbeats every 60 s, so a queued command is delivered within one interval. A command
is repeated on every heartbeat until it is fulfilled or expires, so **`requestId` is the dedupe
key** — never act on the same `requestId` twice.

```jsonc
"commands": [
  { "type": "screenshot", "requestId": "b1c9…", "width": 960, "height": 540 },
  { "type": "setVolume", "requestId": "c3d7…", "percent": 35 },
  { "type": "setBrightness", "requestId": "d4e8…", "percent": 70 },
  { "type": "reboot", "requestId": "e5f9…" },
  { "type": "uploadLog", "requestId": "f6a0…" }
]
```

Unknown `type` values must be ignored (forward compatibility).

#### `screenshot` → `POST /api/player/screenshot`

Capture what is currently on screen and upload one JPEG fitting `width × height`. The player
sends a filmstrip: 4 frames taken over 2 seconds, side by side, so the operator can see whether
the screen is moving (shown as "4 képkocka, 2 mp" on Lejátszók). Keep it under 128 KB.

```
POST /api/player/screenshot
Authorization: Bearer <deviceSecret>
X-Request-Id: <requestId from the command>
Content-Type: image/jpeg

<raw JPEG bytes>
```

`200 { "capturedAt": "…" }` on success (server time — the device clock is not trusted).
Only the latest screenshot per device is kept; a new upload overwrites it.

| Status | Meaning | Player action |
|---|---|---|
| `409` | No matching pending request (already fulfilled, expired, or superseded) | Drop it, do not retry |
| `413` | Body over 128 KB | Re-encode at lower quality; retry once |
| `422` | Missing `X-Request-Id`, or body is not a JPEG | Drop it |

A request the device does not pick up within **5 minutes** expires server-side (screen is
presumably offline) and stops appearing in `commands`. The capture is a one-off: if the upload
fails with a network error, retry while the command is still being delivered; otherwise let it go.

#### `setVolume` (player v67+)

Set the screen's volume to `percent` (integer 0–100; 0 = silent). There is no upload: the
player confirms on its next heartbeat by sending `appliedVolumeRequestId` = the command's
`requestId`, together with `audioPercent` = the resulting level. Receptor then stops sending
the command.

- **Always report `audioPercent`** on every heartbeat, not only after a command: a technician
  can change the level with the remote during a PIN maintenance window, and Lejátszók shows the
  reported level, never the last value sent.
- A newer `setVolume` for the same device replaces a pending one (new `requestId`); apply only
  the latest. A confirmation of an older `requestId` does not clear the newer command.
- Like `screenshot`, a command not confirmed within **5 minutes** expires and stops appearing.
  While it is pending, Lejátszók shows "beállítás folyamatban" (setting in progress).

#### `setBrightness`

Set the panel brightness to `percent` (integer 10–100). Same protocol as `setVolume`: confirm
on the next heartbeat with `appliedBrightnessRequestId` = the command's `requestId` and
`brightnessPercent` = the resulting level; a newer command replaces a pending one; unconfirmed
commands expire after **5 minutes**.

- The server never sends less than 10 % (a screen must not go black by a slip of the slider);
  the player clamps to 10–100 as well.
- On the Huidu units the backlight follows Android's `SCREEN_BRIGHTNESS` 1:1 (written via
  `DevicePolicyManager.setSystemSetting` as device owner), mapped linearly:
  value = round(percent × 255 / 100); report back round(setting × 100 / 255). Set
  `SCREEN_BRIGHTNESS_MODE` to manual with every change, and re-apply the stored level at start.
- **Always report `brightnessPercent`** on every heartbeat, so a change made on site (or by the
  vendor's own services app) shows on Lejátszók. Factory default is 128/255 = 50 %.

#### `reboot` (player v93+)

Restart the unit. The player stores `requestId` synchronously, then reboots as device owner; after
coming back it sends `appliedRebootRequestId` = that id on every heartbeat (persisted), and
Receptor clears the request and records the time (Lejátszók: "utolsó távoli újraindítás").

- Never act on an id already applied — the echo of an old id never clears a newer request, and a
  repeated command must not cause a reboot loop.
- If the on-site maintenance window is open, ignore the command and do not echo it: it expires
  after **5 minutes** and Lejátszók shows "újraindítás nem történt meg".
- About 60 s after a remote reboot the player checks the update manifest right away (normally
  5–35 min) — the button doubles as the quick way to land a release on one screen.
- A reboot never touches the registration or the device secret.

#### `uploadLog` → `POST /api/player/log`

Upload the player's log. Same lifecycle as `screenshot`, but it expires after **10 minutes**, and only the
latest log per device is kept.

```
POST /api/player/log
Authorization: Bearer <deviceSecret>
X-Request-Id: <requestId from the command>
Content-Type: application/gzip

<raw gzip bytes, about 1 MB at most>
```

`200 { "receivedAt": "…" }` on success.

| Status | Meaning | Player action |
|---|---|---|
| `409` | No matching pending request | Drop it, do not retry |
| `413` | Body over 2 MB | Retry once with less |
| `422` | Missing `X-Request-Id`, or body is not gzip | Drop it |

**Clock synchronisation.** FMEA FM-30 names unsynchronised device clocks as a cause of
evidence loss. The server computes the offset on every heartbeat, stores it
(`Device.lastClockOffsetSec`), and raises a data-quality exception above 60 seconds. The
player must run NTP; play-log `hourStart` values are interpreted in server-corrected time.

**Online/offline** is derived, not stored: a device is `online` when `lastSeenAt` is newer
than 3 minutes (3 missed heartbeats), otherwise `offline`, and `unregistered` when
`registeredAt` is null.

---

## 5. `POST /api/player/playlog`

**Auth:** Bearer. Interval: **hourly**, batching completed hours.

Proof of play, recorded **per hour** rather than per play: one row = one device + one slot +
one hour. Rationale: 20 screens × 6 slots × 60 plays/hour × 24 hours ≈ **5.2 million rows
per month** at per-play granularity, versus **~86,000 rows per month** hourly. Hourly
granularity is still defensible as evidence and is more than sufficient to verify the 97%
delivery guarantee.

```jsonc
// request
{
  "entries": [
    {
      "hourStart": "2026-09-01T09:00:00.000Z",  // UTC, exact hour
      "slotIndex": 0,
      "campaignId": "clx…",         // as supplied by the playlist ("bookingId" accepted as an alias)
      "mediaAssetId": "clx…",
      "playCount": 60,
      "playedMs": 600000,
      "errorCount": 0
    },
    {
      "hourStart": "2026-09-01T09:00:00.000Z",
      "slotIndex": 5,
      "kind": "programmatic",
      "externalRef": "bsn-air-9f2c…",   // Broadsign play id, when available
      "playCount": 58,
      "playedMs": 580000,
      "errorCount": 2
    }
  ]
}
```

```jsonc
// 200 response
{
  "created": 2,                // new (deviceId, slotIndex, hourStart) rows
  "updated": 0,                // hours that already existed and were overwritten
  "rejected": [],              // [{ index, reason }] — see reasons below
  "serverTime": "2026-09-01T10:05:00.000Z"
}
```

Rejection reasons: `future_hour`, `older_than_retention`, `not_hour_aligned`,
`slot_index_out_of_range`, `invalid_timestamp`. Rejections are per entry — the
valid entries in the same batch are still stored.

An entry naming a `campaignId` the server no longer knows is **accepted**, not
rejected: the campaign may legitimately have been deleted since the device
cached its playlist, and the play still happened. The row keeps its
denormalised `networkId` so the evidence stays attributable.

**Idempotency.** `PlayLog` carries `@@unique([deviceId, slotIndex, hourStart])`. The endpoint
upserts: resubmitting an already-uploaded hour **overwrites that same row** rather than
creating a second one or double-counting. A device offline for two days uploads all 288
buffered hours; if the response is lost it may resubmit them unchanged.

**Late submission** is accepted up to **60 days** back (the retention window). Anything older
is rejected — that month's aggregate and exported report are already closed.

**Future `hourStart`** (more than 1 hour ahead of server time) is rejected as suspected
clock drift.

---

## 6. `GET /api/player/media/[id]`

**Auth:** Bearer. Serves the file from `storage/media/`. `id` is a creative's or a
rendition's id, exactly as the playlist named it.

- Supports `Range` (video seeking, resuming interrupted downloads) → `206 Partial Content`
- `ETag` = the asset's `contentHash`; `If-None-Match` → `304`
- `Cache-Control: private, max-age=31536000, immutable` — content-hash addressing means a
  given id's bytes never change

The player **must** verify `contentHash` after download. On mismatch, discard and re-fetch;
never enter the loop with corrupted media.

---

## 6a. Info screen (`mediaType: "info"`) and `GET /api/player/info`

An info screen is our own creative the **player draws itself** — date and name day, weather,
air quality, BKK disruptions near the screen, an optional QR band — instead of playing a file.
It is booked, rotated, hashed and play-logged exactly like any creative; only `mediaType` differs.

**Capability gate.** A player that can render it sends `X-Player-Capabilities: info-v1` on
`GET /api/player/playlist` (comma-separated list; future capabilities append). Without it, the
server removes info items from the loop: a slot left with nothing is left out (the rest is
packed), a rotation keeps its other items. `playlistVersion` is the same either way.

**The media item.** `mediaType: "info"`, `mimeType: "application/vnd.receptor.info+json"`.
Download and verify it like any asset (`/api/player/media/[id]`, `contentHash`); the body is the
template config, a few hundred bytes:

```jsonc
{
  "template": "budapest-info",   // the only template so far; unknown → treat as black + anomaly
  "version": 1,
  "title": "Budapest ma",
  "panels": ["day", "weather", "airQuality", "transitAlerts", "qr"],  // draw only these, in this order
  "qr": { "url": "https://example.com", "label": "Hirdessen nálunk" }  // null when "qr" is off
}
```

**Live data:** `GET /api/player/info` (Bearer). Fetch while the active loop contains an info slot,
every `refreshAfterSec` (60), and keep the last good response for offline use. Never call the
data providers directly — Receptor caches them centrally. Typical size: 1–2 KB.

```jsonc
{
  "generatedAt": "2026-10-06T20:11:00.000Z",
  "refreshAfterSec": 60,
  "day": { "date": "2026-10-06", "label": "2026. október 6.", "weekday": "kedd",
           "nameDays": ["Brúnó", "Renáta", "Renátó"] },          // show at most 3
  "weather": { "tempC": 14, "feelsLikeC": 13, "minC": 9, "maxC": 17,
               "description": "tiszta égbolt", "icon": "01n",       // OpenWeather icon code → bundled icon
               "sunrise": "…ISO…", "sunset": "…ISO…" },             // or null
  "airQuality": { "index": 2, "label": "Jó", "pm25": 8, "pm10": 14 },  // OpenWeather AQI 1–5, or null
  "transitAlerts": { "alerts": [                                      // null when there is no disruption
    { "id": "BKK_bkkinfo-118288", "title": "megállóáthelyezés",
      "description": "A 15-ös autóbusz … áthelyezték a Victor Hugo utcába …",  // ≤160 chars, plain text
      "routes": [{ "name": "15", "type": "BUS", "color": "#009FE3", "textColor": "#FFFFFF" }],
      "start": "…ISO…", "end": "…ISO…" } ] },
  "attributions": ["Közlekedési információ: BKK", "Időjárás és levegő: OpenWeather"]  // must be shown
}
```

**Drawing rules** (reference rendering: Receptor › Médiatár › the info screen › Megtekintés):

- Portrait, dark background; clock (the player's own, Budapest time), date line, name days on top.
- A `null` panel is **left out**, not shown as empty. `transitAlerts` only appears during a disruption.
- Public-interest data first; the QR band last, visually separated and labelled **"Hirdetés"**
  (Hungarian advertising law: commercial content must be distinguishable).
- Footer: "Közérdekű információ" + every entry of `attributions` (provider licence terms).
- The slot is drawn for its full `durationSec`; loop timing must not drift (same as media slots).
- Play-log it like a direct creative, with the info asset's id as `mediaAssetId`.

---

## 7. Slot 6: Broadsign Air (programmatic)

**No bidding logic is built in this phase.** Schema and API only record that the slot exists,
is programmatic, and reports outward.

Broadsign Air's architecture, per public documentation:

- the player requests a list from a **`generate`** endpoint (JSON: start times, durations,
  media locations)
- actual playback is confirmed via **`confirm_playback`** — their proof-of-play
- creatives can be pre-fetched up to 48 hours ahead, with offline playlists available

Consequences for this design:

1. **Receptor's playlist response is deliberately the same shape** as Broadsign's `generate`
   (ordered slots, offset + duration + media URL). The Android app therefore runs one
   internal model and only switches the *source* per slot: 0–4 → Receptor, 5 → Broadsign Air.
2. The authoritative proof-of-play for the programmatic slot is the device's
   `confirm_playback` call to Broadsign. The same plays are reported to Receptor's `playlog`
   **for reconciliation only** (`kind: "programmatic"`, `externalRef` = Broadsign play id),
   which later supports revenue reconciliation.
3. **Known gap:** Broadsign's exact `confirm_playback` field names and timing requirements
   are not public — they require a Broadsign account and API key. Until then slot 6 exists in
   the schema via `programmaticSlotIndex` and the player shows black in it.
   **Obtain the Broadsign Air API documentation before starting this integration.**

---

## 8. Retention and evidence

| Data | Retention | Rationale |
|---|---|---|
| `PlayLog` (raw hourly) | **60 days**, then purged by job | Operational decision; keeps raw row count bounded |
| `CampaignPlayAggregate` (monthly) | **indefinite** | The billing and 97%-guarantee evidence |
| Exported PoP report + evidence pack | **indefinite**, `storage/exports/` | FM-52: one-click, content-hashed dispute evidence |

**Safety invariant:** the purge job must never delete a month lacking both a monthly
aggregate and an exported report. If either is missing it skips that month and logs an error.

---

## 9. Bandwidth budget

Target (operator constraint): **under 10 GB per device per month**, with creatives changed
**at most twice a month**. The numbers below show the current cadence lands nowhere near that
ceiling, and identify the one thing that actually could blow it.

**Metadata (heartbeat + playlist), at the cadence in §10, all networks:**

| Call | Volume/month | Size each | Total/month |
|---|---|---|---|
| `heartbeat` (60 s) | ~43,200 | ~1 KB round trip | ~45 MB |
| `playlist` (300 s) | ~8,640 | ~3 KB round trip (6-slot response) | ~30 MB |

**Media downloads**, assuming every slot re-downloads on both monthly changes (worst case —
in practice a change usually touches one slot, not the whole loop), at the 12 Mbps ceiling of the
Full HD uniform copies:

| Network | Loop | Per-slot size @12 Mbps | Full-loop refresh | × 2 changes/month |
|---|---|---|---|---|
| Demobox | 6 × 10 s | ~15 MB | ~90 MB | ~180 MB |
| RETAIL | 4 × 15 s | ~23 MB | ~90 MB | ~180 MB |

**Worst-case total: ~255 MB/device/month — about 3% of the 10 GB budget**, roughly 40× margin.
Even a materially higher bitrate or every slot changing every time stays comfortably under.

**The one thing that actually risks the budget** is not polling frequency — it's the Android
client re-downloading a creative it already has. The server already supports avoiding this
(§6: `ETag` = `contentHash`, `Cache-Control: immutable`), but enforcing it is a client
responsibility, and getting it wrong is the only realistic way to blow through 10 GB: a player
that naively re-fetches a 30 MB video on every 300 s poll instead of checking its local cache
first would transfer **~260 GB/month** — two orders of magnitude over budget, and entirely
invisible from the server's perspective (every request looks like a legitimate download).

**Requirement for the Android implementation:** before requesting `GET
/api/player/media/[id]`, check whether a file matching that `contentHash` already exists in
local storage, and skip the request entirely if it does. Do not rely on `If-None-Match` alone
— a conditional request still costs a round trip, and at this device count that round trip
cost is negligible, but the *decision* to skip it must happen locally, not after asking the
server. `playlistVersion` (§3) already tells the player when anything changed at all, so the
common case (no change) needs no media request whatsoever.

---

## 10. Schedule summary

| Call | Interval | Notes |
|---|---|---|
| `heartbeat` | 60 s | server may override via `nextHeartbeatSeconds` |
| `playlist` | 3600 s (300 s before 2026-12-09) | server sets `nextPollSeconds`; a changed heartbeat `playlistVersion` triggers a fetch at once |
| `playlog` | hourly | after the hour completes, batched |
| `media` download | on demand | only when `playlistVersion` changes |

Offline behaviour (the local cache itself lives in the Android app, not here): the player
keeps playing the last successfully downloaded loop, buffers play logs locally, and uploads
them when connectivity returns. `playlog` idempotency makes this always safe.
