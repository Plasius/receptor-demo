# Minta Média Player

Android player for the Receptor DOOH network. Runs on the Demobox totems — Huidu RK3566
"3566MV" signage units, native 2160×3840 portrait, Android 11 — polls the Receptor player API,
caches ad creatives locally, plays a fixed-timing loop 24/7, and reports hourly
proof-of-play. All 25 screens were registered as of 2026-10-31.

**Sibling project:** the server is Receptor, in `~/Desktop/receptor` (Next.js; admin UI
`/lejatszok`, the player API, the update host). The two are developed side by side, each in
its own Claude Code session; the API contract lives in Receptor and is copied here.

## The one requirement that matters most

**Never re-download a creative already held locally.** Correct behaviour costs ~255 MB per
device per month against a 10 GB budget. A client that re-fetches a 31 MB video on every
300 s poll costs ~260 GB — 100× over — and it is invisible from the server, because every
request looks legitimate.

The cache is keyed on `contentHash`, the only code able to issue a media request is
`internal` to `:data:media`, and `MediaCacheContractTest` fails the build if that regresses.

## Documentation

| File | What it is |
|---|---|
| `docs/player-api.md` | The API contract. Byte-identical copy of `~/Desktop/receptor/docs/player-api.md`; re-copy after every Receptor change. |
| `docs/spec-notes.md` | Where the running server **differs** from that document. The server wins. |
| `docs/decisions.md` | Decisions that are not obvious from the code, and why (D1–D59). |
| `docs/handover.md` | **Start here:** project state, working rules, secrets locations, setup routine. |
| `docs/todo.md` | Open tasks in priority order. |
| `docs/self-update.md` | Releases: signing key, `kiadas.sh`, canary → fleet. |
| `docs/telepitesi-utmutato.md` | Operator walkthrough for setting up a screen on site (Hungarian). |
| `docs/glossary.md` | Hungarian ↔ English domain terms. |

Language convention (from the glossary): identifiers, APIs and code comments in English;
operator-facing UI strings and shell scripts in Hungarian.

## Build

Requires JDK 17–21 (Gradle is pinned to Java 21 via `org.gradle.java.home`; Java 27 breaks it) and the Android SDK (platform 34, build-tools 34.0.0).

```bash
./gradlew :app:assembleDebug
```

## Provisioning a unit

On a device with **no accounts** (`dpm set-device-owner` fails otherwise), one row of the
site-day sheet per unit (`provisioning/flotta.tsv`, see `flotta.example.tsv` and D48):

```bash
./provisioning/flotta.sh --sor TOTEM-07 --apk <signed release APK>
```

It snapshots the unit for a later handback, installs the APK, takes device ownership, sets the
escape PIN, registers with the token, waits for the playlist and a heartbeat, checks the
kiosk, and finally saves the site Wi-Fi without switching to it. Nothing is typed on the
screen. The operator-facing walkthrough is `docs/telepitesi-utmutato.md`.

Wi-Fi belongs in provisioning rather than being set up by hand: once a unit is kiosked lock
task blocks Settings. If a site later changes its Wi-Fi password, push the new one over adb
(`SET_WIFI`) or release the unit with `kilepes.sh` — it cannot be fixed from the screen.

Issue the registration token in the Receptor admin UI at `/lejatszok`.

## Releasing a unit

A device-owner app cannot be uninstalled, cleared or force-stopped — by design. To hand the
device back so it becomes an ordinary Android device again:

```bash
./provisioning/kilepes.sh --torles
```

That relinquishes device ownership, clears the restrictions, and (with `--torles`) uninstalls
the app. It works in release builds too, because decommissioning is a real lifecycle event.

If the app is somehow unreachable, a factory reset from **recovery mode** (power off, then
power + volume up) always works — it bypasses the OS entirely.

## Module layout

```
:app              kiosk Activity (HOME), foreground service, device-owner admin
:core:model       pure Kotlin domain types — ContentHash, PlaylistVersion, Loop
:core:time        the only place clock APIs may appear; makes 72h testable in 200ms
:core:common      dispatchers, errors, rotating local log
:data:db          Room — cache index, loop snapshots, play-log buffer
:data:network     Retrofit/OkHttp for register, playlist, heartbeat, playlog, health
:data:media       content-addressed cache; the ONLY module that can fetch media bytes
:feature:playout  decoder probe, drift-free loop clock, playout engine
:feature:sync     the three sync loops, play-log recorder and uploader
:testing          FakeReceptorServer, fake clocks, fixtures
```

## Status

Phases 0–5 (kiosk shell, API client, content-hash cache, playout engine, play logging,
resilience) are complete and in production. Unit tests gate every build (`./gradlew build`).

### What a unit does today (fleet 0.2.101; units set up since 2026-10-30 evening run 0.2.104)

| Feature | Since | Decision |
|---|---|---|
| Fixed-timing packed loop; empty slots shorten it; nothing booked = dark | — | — |
| Future loops (`upcoming`) pre-loaded and switched by the unit's own clock, offline too | 79 | D51 |
| Video on the hardware layer (SurfaceView); 8 px mask hides the scaler's grey rows | 75 | D50 |
| Filmstrip screenshots (4 frames over 2 s) on Receptor's request | 70s | D49 |
| Remote volume (`setVolume`), default silent; remote keys only in the maintenance window | 67 | D46 |
| Early playlist poll when a heartbeat reports a newer version — a booking change is on screen in about a minute | 90 | — |
| Remote brightness (`setBrightness`, 10–100 %) | 91 | — |
| Daily reboot at 04:30 Budapest + a stable 0–20 min per-unit offset | 92 | D52 |
| Remote reboot (`reboot`); checks for an update a minute after | 93 | — |
| Connection watchdog: Wi-Fi off/on at 10 min, reboot at 30 min without a heartbeat (max 1 per 3 h) | 94 | D53 |
| Player re-prepared after a playback error; a video that never advanced counts as an error in the play log | 97 | — |
| Update check as soon as the heartbeat's `updateManifestVersion` changes (6-hour check as fallback) | 99 | D54 |
| Anti-theft: Wi-Fi/Ethernet MACs and model daily; tamper events (boot, clean shutdown / power loss, USB, PIN) | 99 | D54 |
| Decoder reset after every slot that rendered nothing; reboot after ~1 min of frozen video (max 1 per 3 h) | 101 | D55 |
| Hidden site Wi-Fi (`SET_WIFI --ez hidden true`) | 104 | — |
| Tamper log: USB device serial (`usb_attached` `name; id=vid:pid; serial=…`), adb on/off and adb connections (TCP and USB) | next | D60 |

Known open problems (Wi-Fi left off by the watchdog, freezes only a reboot fixes) are in
`docs/todo.md` §1.

### The shipping hardware (Huidu RK3566, first unit 2026-10-26)

Userdebug firmware: network adb on port 5555 needs no authorisation and `su` gives root —
the November adb lockdown is essential. The keystore is broken (the device secret is stored
unencrypted in app-private storage). It shipped on Asia/Shanghai (the kiosk forces
Europe/Budapest). 4K H.264 drops ~12 % of frames (decoder rated exactly 4K30), so all media is
Full HD by decision (D56; 4K playback is dropped): since 2026-10-30 Receptor serves every video as a uniform copy (1080×1920, 30 fps,
H.264 High@4.1, stereo AAC), because the decoder stalled at slot changes that switched
profile or audio. An app restart can leave the decoder (in mediaserver) wedged; a device
reboot clears it (D55). The backlight follows Android's brightness
setting 1:1. Some site routers isolate clients (set those units up over the hotspot). Details
and the per-unit history: `docs/todo.md` and `docs/decisions.md`.

### Releases

`provisioning/kiadas.sh` builds, signs (release key, v3) and publishes to
`https://receptor.example.com/player-updates/`. `versionCode` is the git commit count. A
release goes to named canaries first, then `--meglevo <code>` widens the same APK to the
fleet. From 0.2.99 a unit hears of a new release on its next heartbeat. See
`docs/self-update.md`.

### Staging

Two demo screens on the operator's home LAN, STG-RETAIL-01 and STG-RETAIL-02, are registered to
`https://staging.receptor.example.com` (`flotta.sh --szerver …`; the server URL is
accepted once). They still take app updates from the production channel; `STG-` asset ids
keep them out of every production canary.

## Testing

```bash
./gradlew build          # compile, lint and all unit tests
```

The bandwidth guard specifically:

```bash
./gradlew :data:media:test
```

End-to-end against a local Receptor (a staging instance also exists, see Staging above):

```bash
cd ../receptor && npm run dev
```

```bash
cd ../receptor && npm run db:seed
```

The seed prints a registration token for the first Demobox device. Then:

```bash
# a one-row sheet with that token, then:
./provisioning/flotta.sh --sor <asset id> --tabla dev.tsv --szerver http://10.0.2.2:3000
```

`10.0.2.2` is the host as seen from an Android emulator; cleartext to it is permitted in
debug builds only. To re-provision a bench unit, debug builds have a reset receiver
(`am broadcast -a hu.receptor.player.action.DEV_RESET -p hu.receptor.player`) — see
`docs/decisions.md` D11 for why a release unit needs a factory reset instead.
