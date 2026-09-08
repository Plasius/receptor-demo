# Minta Média Player

Android player for the Receptor DOOH network. Runs on 25 VisionFlow 55DM66D signage units
(55" 4K, mounted portrait, Android 11), polls the Receptor player API, caches ad creatives
locally, plays a fixed-timing loop 24/7, and reports hourly proof-of-play.

## The one requirement that matters most

**Never re-download a creative already held locally.** Correct behaviour costs ~450 MB per
device per month against a 10 GB budget. A client that re-fetches a 31 MB video on every
300 s poll costs ~260 GB — 100× over — and it is invisible from the server, because every
request looks legitimate.

The cache is keyed on `contentHash`, the only code able to issue a media request is
`internal` to `:data:media`, and `MediaCacheContractTest` fails the build if that regresses.

## Documentation

| File | What it is |
|---|---|
| `docs/player-api.md` | The API contract. Byte-identical to the Receptor original. |
| `docs/spec-notes.md` | Where the running server **differs** from that document. The server wins. |
| `docs/decisions.md` | Decisions that are not obvious from the code, and why. |
| `docs/glossary.md` | Hungarian ↔ English domain terms. |

Language convention (from the glossary): identifiers, APIs and code comments in English;
operator-facing UI strings and shell scripts in Hungarian.

## Build

Requires JDK 17+ and the Android SDK (platform 34, build-tools 34.0.0).

```bash
./gradlew :app:assembleDebug
```

## Provisioning a unit

On a **factory-reset device with no accounts** — `dpm set-device-owner` fails otherwise:

```bash
./provisioning/beallitas.sh --token <registration-token> --url https://receptor.example.hu \
    --wifi "SiteSSID" --wifi-jelszo "site-password"
```

Wi-Fi belongs in provisioning rather than being set up by hand first: once a unit is kiosked
lock task blocks Settings, so a screen that cannot reach the network also cannot be told how
to. To keep the password out of shell history and the process list, put it in a file instead
— one line, `SSID<tab>password`:

```bash
./provisioning/beallitas.sh --token <token> --url https://receptor.example.hu --wifi-fajl site-42.txt
```

If a site later changes its Wi-Fi password, the unit must be released with `kilepes.sh` or
re-pointed over adb — it cannot be fixed from the screen.

That installs the APK, takes device ownership, hands over the token and server URL, pins
the clock/rotation/screen-timeout settings, removes the stock signage app and starts the
player. Nothing is typed on the screen.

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

**Phase 0 — kiosk shell.** Complete. Boots into the app, survives reboot and process death,
cannot be exited, foreground service running, provisioning end-to-end.

**Phase 1 — API client, registration, heartbeat.** Complete. Verified against a real local
Receptor instance, not a mock: the emulator registers with a seeded token, appears in
`/lejatszok` with its clock offset and telemetry, and heartbeats on the server-supplied
60-second cadence (measured: exactly 3 in 185 s).

95 unit tests, all green, including `FakeReceptorServer` — an executable encoding of every
place the running server contradicts the spec document.

**Phase 2 — content-hash cache and downloader.** Complete. Verified on a device against a
real Receptor instance: 8 playlist polls produced exactly 4 media requests, one per distinct
creative, with zero redundant downloads. Changing only the network's house creative — which
leaves `playlistVersion` byte-identical — was still detected and fetched exactly one file,
which is the gap `LoopFingerprint` exists to close.

144 unit tests. The suite includes a simulated month (8 640 polls, two creative changes)
asserting total transfer stays under 600 MB, and that test gates the build.

**Phase 3 — playout engine.** Complete apart from hardware verification. A downloaded loop
now plays: six slots rendering in order, booked creatives on their slots, the house creative
on unsold and unfilled-programmatic slots, black where there is neither.

It also keeps playing offline: the last fully-downloaded loop is persisted, so a unit that
reboots during an outage resumes from storage rather than showing black. Verified with the
server stopped entirely.

179 unit tests. A simulated day of playout (8 640 slot boundaries) asserts **exact** timing
equality rather than a tolerance, because deadlines are computed from the loop origin rather
than accumulated.

**Still needs a real 55DM66D**, and cannot be signed off without one:

- whether a 4K slot transition is visually clean on that SoC (240 fps camera, count black
  frames across 20 transitions)
- the decoder probe's real output, which should then be frozen as assertions so a firmware
  update fails a test rather than silently degrading a screen
- whether the panel reports 2160×3840 natively or is rotated by the GPU

**Phase 4 — play logging.** Complete. Completed slots become hourly proof-of-play rows,
buffered locally and uploaded on the hour with per-device jitter.

212 unit tests. Verified end to end against a live Receptor: a recorded hour was uploaded and
stored server-side with matching hour, booking, media id, play count and measured airtime,
resolving to the right client. After four loop cycles exactly two rows existed — the two
booked slots — with nothing written for the unsold, programmatic or creative-less slots.

**Phase 5 — resilience and operations.** Complete. Four watchdog layers, a rotating
on-device log, a memory monitor for the leak that only appears after weeks of uptime, a
hidden diagnostics panel (five taps in the top-left corner), and a scheduled-restart
mechanism that ships **disabled** — to be enabled only if the pilot's memory trend justifies
it.

244 unit tests. Verified on a device, including a startup crash the graph had introduced:
once the object graph included the keystore and the database, Hilt's field injection alone
exceeded Android's foreground-service start deadline.

## Verified on real hardware

A vivo V2353DA (Android 14) stood in for the fleet. Confirmed end to end against the live
Receptor instance:

- **boots straight to playout unattended**, lock task `LOCKED`, nothing touched
- **4K H.264 decoding on a Qualcomm hardware decoder** — the probe reported
  `avc=c2.qti.avc.decoder(16x, hw=true) hevc=c2.qti.hevc.decoder(16x, hw=true)`
- six creatives downloaded in 12 seconds, then never re-fetched
- proof-of-play recorded and uploaded with matching hour, booking, media id and measured
  airtime
- offline: kept playing the stored loop through a DNS outage rather than going black

Four vendor behaviours had to be worked around, all of which may repeat on the 55DM66D:

| vivo behaviour | workaround |
|---|---|
| Ignores `addPersistentPreferredActivity` for HOME | device owner hides competing launchers |
| Refuses background activity starts | service foregrounds playout on every liveness tick |
| Strips `Log.d` | debug lines also written to the on-device log file |
| `cmd wifi connect-network` denied to the shell UID | the app configures Wi-Fi as device owner |

## Waiting on the 55DM66D

Cannot be signed off without the real units:

- **Transition quality at 4K** — 240 fps capture across 20 slot changes, counting black
  frames. Neither an emulator nor a phone panel can answer this.
- **The decoder probe's real output**, then frozen as assertions so a firmware update fails
  a test rather than silently degrading a screen.
- **Panel orientation** — 2160×3840 reported natively, or rotated by the GPU.
- **Whether the vendor honours** `stay_on_while_plugged_in`; vivo slept despite it.
- **Wi-Fi provisioning through the app** — built after the shell command proved unavailable,
  but not yet exercised on hardware.
- **Thermal behaviour** under 24/7 load in a sealed totem.

Independent of hardware, before rollout: a **release signing key** (the release APK is
currently unsigned and cannot be installed), and the **self-updater** — updating a kiosked
unit over adb needs a person at the screen twice (see `docs/decisions.md`, D36).

## Testing

```bash
./gradlew build          # compile, lint and all unit tests
```

The bandwidth guard specifically:

```bash
./gradlew :data:media:test
```

End-to-end against a real Receptor (no staging instance exists, so this is the real thing):

```bash
cd ../receptor && npm run dev
```

```bash
cd ../receptor && npm run db:seed
```

The seed prints a registration token for the first Demobox device. Then:

```bash
./provisioning/beallitas.sh --token <token> --url http://10.0.2.2:3000 --force
```

`10.0.2.2` is the host as seen from an Android emulator; cleartext to it is permitted in
debug builds only. `--force` re-provisions a bench unit and works only in debug builds —
see `docs/decisions.md` D11 for why a release unit needs a factory reset.
