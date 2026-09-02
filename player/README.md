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
./provisioning/beallitas.sh --token <registration-token> --url https://receptor.example.hu
```

That installs the APK, takes device ownership, hands over the token and server URL, pins
the clock/rotation/screen-timeout settings, removes the stock signage app and starts the
player. Nothing is typed on the screen.

Issue the registration token in the Receptor admin UI at `/lejatszok`.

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

Phase 0 (skeleton + kiosk shell) complete and verified on an emulator: boots into the app,
survives reboot and process death, cannot be exited, foreground service running,
provisioning end-to-end. See `docs/decisions.md` for what was learned doing it.

Next: Phase 1 — API client, registration, heartbeat.
