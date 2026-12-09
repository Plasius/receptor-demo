# Decision record

Decisions that are not obvious from the code, with the reasoning that produced them.
If you are about to "helpfully" change one of these, read the entry first.

---

## D1 — Native Kotlin, not a web app

Considered a Chrome-kiosk PWA / WebView player. Rejected.

Two things in this system must not fail: the content-hash media cache and the play-log
buffer. Those are exactly the two things a browser reserves the right to evict. Cache API
and IndexedDB are evictable under storage pressure and `navigator.storage.persist()` is a
request, not a guarantee. A silently cleared cache means re-downloading every creative,
which is the ~260 GB/month failure mode in `player-api.md` §9 — and it is invisible from
the server, because every request looks legitimate. A cleared play-log buffer loses billing
evidence outright.

Secondary: a browser cannot query `getMaxSupportedInstances()` or choose a codec, which
matters on a single-4K-decoder SoC; and getting kiosk lockdown requires a device-owner
native shell anyway, so "web app" really means "WebView inside a native app" — the
browser's constraints without shedding the native project.

Accepted cost: Kotlin is a second stack alongside the Next.js backend, and APK updates are
manual until the self-updater ships (D6).

## D2 — `minSdk = targetSdk = 30`

There is no Play Store in this deployment, so nothing forces a target level. Targeting 31+
only inherits exact-alarm permission gates, FGS-launch-from-background restrictions (31),
notification runtime permission (33) and FGS type enforcement (34) — every one of them pure
cost for a device-owner kiosk on Android 11 hardware.

Revisit only if the fleet hardware changes.

## D3 — Foreground service, not WorkManager, for the sync loops

WorkManager's minimum periodic interval is 15 minutes. It cannot express a 60 s heartbeat
or a 300 s playlist poll. The service owns three independent coroutine loops honouring the
server-supplied intervals; WorkManager appears only as a 15-minute watchdog that restarts
the service if it died.

## D4 — HOME registration is the real backstop

`KioskActivity` is registered as `category.HOME` and set as the persistent preferred HOME
activity by the device owner. The system then launches it at boot **and relaunches it
whenever the process dies**. Every other watchdog layer is insurance on top of this one.

Verified on an emulator: `am crash` produced a new pid with the Activity refocused and the
foreground service running, without any code of ours running to arrange it.

Corollary: `BOOT_COMPLETED` must not try to start the Activity — API 30 restricts
background activity starts. The receiver only starts the service.

## D5 — Single-decoder playout in v1; the capability probe still ships

Two concurrent 4K decoders on a quad Cortex-A55, plus TextureView GPU composition, is the
largest hardware risk in the app. `setPauseAtEndOfMediaItems(true)` plus a warm playlist,
`VIDEO_CHANGE_FRAME_RATE_STRATEGY_OFF` and image-slot pre-roll deliver most of the benefit
without it.

`DecoderCapabilities` ships regardless: it records HEVC availability and portrait-4K support
per unit, which belongs in the fleet record. Dual A/B mode gets written only if measurement
on a real 55DM66D demands it.

## D6 — Self-update deferred to post-pilot

Device owner can install silently via `PackageInstaller`, and the update download would
reuse the content-hash verify path already built for creatives, so the marginal cost is
near zero. But a self-updater is exactly the component you do not want shipping in v1
alongside everything else — a bad build would reach 25 screens simultaneously. During build
and pilot we have hands on the devices; wire it before fleet rollout.

Note the constraint that makes it necessary: the screens are at separate sites on separate
networks, so `adb install -r` means a site visit or a VPN per location, not a script from
one desk.

## D7 — Kiosk policies applied from the service, not the Activity

The service starts from `BOOT_COMPLETED`, from `Application.onCreate` and indirectly from
the device-admin receiver, so it is the earliest and most reliable point at which policies
can be asserted — including the persistent HOME registration that brings the Activity up in
the first place. Applying them only in the Activity is circular.

## D8 — Every kiosk policy is best-effort

`KioskController.attempt()` swallows and logs failures. A policy that one AOSP build
refuses must never stop playout: a crash there means a screen stuck at boot, which costs a
physical site visit.

This is not hypothetical. `DevicePolicyManager.setSystemSetting` accepts only a small
whitelist (screen brightness, screen-off timeout); `USER_ROTATION` and
`ACCELEROMETER_ROTATION` throw `SecurityException` — verified on API 31. Rotation is pinned
by the provisioning script via `settings put` instead, with `screenOrientation="nosensor"`
as the in-app half.

## D9 — Provisioning by broadcast to a self-disabling exported receiver

A mounted totem has no keyboard; typing a 43-character registration token on it is not a
plan. `dpm set-app-restrictions` does not exist as an adb subcommand, and neither `am
broadcast` nor `am start` can reach a non-exported component from the shell UID.

So `ProvisioningReceiver` is exported, and three things keep that acceptable:

1. it refuses an already-provisioned unit, so it cannot repoint a live screen;
2. it disables itself permanently on first success, so the window exists only between
   install and provisioning;
3. the token it carries is single-use and expires in 7 days.

Both defences verified on an emulator: the component appears under `disabledComponents`
after provisioning, and a hostile second broadcast left the stored server URL unchanged.

## D10 — The spec copy stays byte-identical

`docs/player-api.md` is kept identical to the Receptor original so the two cannot quietly
diverge. Verified server behaviour that contradicts it lives in `docs/spec-notes.md`, which
is the diff to fold in when the spec is next touched. Where doc and server disagree, the
server wins and the doc is a bug report.

## D11 — A provisioned unit cannot be re-provisioned in place

Discovered on the bench, not predicted. Once the app is device owner:

- `adb uninstall` fails with `DELETE_FAILED_APP_PINNED` (`setUninstallBlocked`)
- `adb shell pm clear` is refused for the same reason
- `am force-stop` is a no-op — device-admin packages are protected
- `dpm remove-active-admin` only works for apps declaring `testOnly`

So the stored server URL and registration token survive everything short of a **factory
reset**. Combined with `PlayerConfigStore` refusing a second provisioning, that is the
intended production posture: a unit is provisioned once, on a factory-reset box, and cannot
be silently repointed at another server afterwards.

It is also, however, an operational fact worth writing down: a returned unit, or one whose
token was invalidated before it registered, needs a factory reset before `beallitas.sh` can
run again. `--force` exists for bench work and drives a `DevResetReceiver` that lives only
in `src/debug`, so it does not exist in a release APK.

Ordering matters and cost an hour to find: `--force` must run **after** `install`, because
the receiver it calls ships inside the new APK.

## D12 — The API client is resolved per pass, not captured at startup

Found end-to-end against a real Receptor instance. The process is woken by the
`DEVICE_ADMIN_ENABLED` broadcast, `Application.onCreate` starts the service, and the
provisioning broadcast arrives moments **later**. A `PlayerApiClient` built at graph
creation therefore captured a null server URL and cached it as a `@Singleton` — the unit
never synced, and no amount of restarting the *service* helped, only restarting the process.

The reboot at the end of `beallitas.sh` would have hidden this permanently. Depending on a
reboot to paper over an ordering bug is how a fleet acquires a failure that only appears on
the one site where the sequence differs.

`ApiSource` resolves lazily per pass, and the sync loop polls for a server URL rather than
backing off into silence. Verified live: the log reads *"Not provisioned yet"*, then
*"Provisioned for …"*, then *"Registered as BETAT-SCR-01 on Demobox"*, with no restart.

## D13 — The fake server emits handcrafted JSON, not production DTOs

`FakeReceptorServer` does not depend on `:data:network`. If the fake and the client shared
a serializer, a bug in that serializer would be invisible to every test that used the fake —
both sides would agree, and both would be wrong.

It also stays a pure-JVM module for a practical reason: the simulated-month bandwidth test
that gates the build has to run in milliseconds, and Robolectric would make that
unaffordable.

## D14 — Logging and waiting are injected, not called directly

`android.util.Log` throws in plain JVM unit tests. The usual fix,
`unitTests.isReturnDefaultValues = true`, stubs out *every* platform call with a default —
trading one nuisance for a class of silently wrong tests. A `PlayerLog` interface costs
nothing and gives Phase 5 somewhere to add the rotating on-device log file.

`Sleeper` exists for a sharper reason. The sync loops interleave `delay()` with real network
I/O, and those do not share a clock: `runTest`'s virtual time advances the delays instantly
while OkHttp is still working on real threads, so a time-advancing test races the socket.
Injecting the wait removes the race and makes the interval directly observable — "honours
the server's cadence" is asserted as *the coordinator asked to wait 300 000 ms*, which is
the actual requirement.

## D15 — The bandwidth budget is guarded by four layers, and the guard is mutation-tested

The requirement — never re-download a creative already held — is protected by:

1. **Module boundary.** `:data:network` has no media endpoint; `MediaDownloader`,
   `MediaFetchGate` and `DownloadOutcome` are `internal` to `:data:media`. Kotlin's
   `internal` is module-scoped, so no other module can compile a call to them.
2. **Single funnel.** `MediaRepository.ensureAvailable` is the only download call site in
   the codebase. Its mutex also delivers strictly serialized downloads, which is what the
   shared 2.4 GHz link needs.
3. **A production assertion.** `MediaFetchGate.authorize` throws immediately before the
   socket opens if the hash is already VERIFIED. Layers 1, 2 and 4 protect the code as
   written; only this one catches a second call site added later *inside* the module.
4. **An architecture test.** Fails the build if a media request path appears outside
   `:data:media`. It strips comments first, because the honest way to keep the endpoint out
   of `:data:network` is to write a comment saying so.

The guard was verified by deliberately breaking it: replacing the cache check with `false`
fails eight tests, and `MediaFetchGate` fires in production code with its explanatory
message. A gate nobody has seen fail is not known to work.

`MediaCacheContractTest` includes a simulated month — 8 640 polls, two creative changes —
that asserts total transfer stays under 600 MB. It runs in three seconds, which is what
makes it affordable on every commit. A guard that is too slow to run is not a guard.

## D16 — The fixture bug that would have weakened the budget test

`FakeMediaAsset.content` seeded its PRNG with `seed.hashCode() or 1L`. Consecutive seeds
("a-0", "a-1") have hash codes differing by one, and `or 1` mapped both onto the same
value — so distinct creatives silently shared a byte stream and a content hash. Thirteen
creatives behaved as eight.

The budget test still passed. It would have kept passing while measuring a fleet that
downloaded less than the real one. Replaced with FNV-1a over the whole seed.

Worth remembering: a test fixture that makes the system look better than it is fails
silently, and in exactly the direction nobody investigates.

## D17 — Anything built from provisioning config must be resolved per use

Phase 1 fixed `ApiSource` after the API client captured a null server URL at graph creation
(D12). That fix was incomplete: `MediaRepository` was still created once in
`PlayerService.startSync()`, so a unit whose service started before provisioning landed
never started its playlist loop at all.

The resulting failure was **worse than the original**. The unit registered, heartbeated, and
reported itself online and healthy — while never downloading a single creative. An operator
looking at `/lejatszok` would have seen a green row in front of a blank screen.

Both are now `ApiSource` / `MediaSource`, resolved on every pass and cached once built. The
rule: nothing derived from provisioning config may be captured at construction.

## D18 — A 401 only means something about the credential that earned it

Found on a real device once the playlist loop was running alongside the heartbeat loop.

The heartbeat loop registered and stored a fresh secret while the playlist loop was already
in flight holding none. The playlist loop's 401 then called `onCredentialRejected()`, which
cleared the secret the heartbeat loop had *just* obtained. The two loops proceeded to
destroy each other's work in a registration loop that never settled.

`onCredentialRejected` now takes the credential the failing call actually presented and
clears only if it still matches. The playlist loop additionally declines to poll without a
credential, since the 401 it would earn is exactly what started the race.

This is the cost of two independent loops sharing mutable auth state, and it is why they are
worth testing together rather than only in isolation.

## D19 — Single-decoder playout, with the probe shipping anyway

Only `SINGLE_DECODER` is implemented. Dual A/B is the largest hardware risk in the app —
two concurrent 4K decoders on a quad Cortex-A55 plus TextureView GPU composition — for a
benefit that four cheaper decisions largely already deliver:

- `setPauseAtEndOfMediaItems(true)`, so the player can never advance on its own and media
  duration is *structurally incapable* of driving slot timing;
- `VIDEO_CHANGE_FRAME_RATE_STRATEGY_OFF`, because a display mode switch on TV-class hardware
  costs 500–1500 ms of black and is by far the most visible transition artefact;
- never `stop()` / `clearVideoSurface()` / `setMediaItems()` at a boundary — only
  `seekTo(index, 0)` then `play()`, so the surface holds the previous frame across the seek;
- images rendered by a dedicated `ImageView`, which needs no decoder and therefore turns
  every image slot into free pre-roll time for the next video.

`DecoderProbe` ships regardless, because what it records belongs in the fleet record.
Verified output on the test device:
`avc=c2.goldfish.h264.decoder(32x, hw=true) hevc=c2.android.hevc.decoder(32x, hw=false)` —
note HEVC resolving to a *software* codec, exactly the kind of fact that turns "video
stutters on that screen" from a mystery into a lookup.

One caveat is written into the probe because it is easy to get wrong:
`getMaxSupportedInstances()` is codec-wide and reported for the codec's advertised maximum
resolution. A codec claiming 32 instances may still fail to open two at 2160×3840. It is a
necessary condition for dual-decoder playout, never a sufficient one.

**No hardware 4K decoder is treated as a content error, not a reason to fall back to
software.** A software 4K decode on this SoC would run at a few frames per second and starve
everything else; black plus an error count is the honest outcome.

## D20 — The engine is pure logic behind a surface abstraction

Everything that decides *what is on screen and when* — deadline arithmetic, hard cuts,
catch-up after a stall, when a swap is safe — lives in `PlayoutEngine` and touches no
Android API. `ExoPlayoutSurface` is a thin adapter.

That is what allows a simulated day of playout (8 640 slot boundaries) to run in
milliseconds and assert **exact** equality rather than a tolerance. Pinning the engine to
ExoPlayer would have made drift testable only on a device, and only in real time.

What this cannot check is whether a transition *looks* clean on a 55-inch panel. That needs
the real hardware and a high-speed camera, and is an acceptance procedure rather than a test.

## D21 — `advance` is not a stall, and a test that confuses them tests nothing

`FakeScheduler.advance` faithfully runs every deadline in order — it models normal
operation. Reaching for it to simulate a frozen process really just asserts that the
scheduler works, which is why the first version of the catch-up test passed for the wrong
reason and then failed for the right one.

`FakeScheduler.freeze` moves time forward while running nothing, which is what a frozen
process, a display HAL stall, or an app the system stopped scheduling actually looks like.
The overdue deadlines then fire late on the next advance, exactly as the real handler does
on resume.

The behaviour it verifies matters: after a stall the engine jumps to the slot due **now**
and records a `TIMELINE_JUMP`. It does not replay what was missed. Fabricating plays that
were never on screen is worse than losing them, because this is the evidence a 97% delivery
guarantee is settled on.

## D22 — Loop phase belongs to the device, not to the Activity

The playout engine is built in the Activity, because the Activity owns the render planes.
The Activity can be recreated. A fresh engine anchoring the loop at "now" therefore restarts
the cycle at slot 0.

Observed at boot on a real device: two engine activations 8.5 seconds apart, the second
restarting the cycle. Once is survivable. Repeated recreation would mean **the later slots of
the loop never play at all** — a booking silently receiving no delivery while the screen
looks perfectly healthy and the heartbeat reports success. That is the worst shape a bug can
take in this system, because nothing about it is visible from the outside.

`LoopAnchorStore` holds the phase origin in the process (implemented by `PlayoutController`,
which already outlives the Activity), so a rebuilt engine resumes at the slot that is due
now. A genuine loop *swap* still starts a new phase, anchored exactly at the boundary where
the swap happens so nothing jumps.

## D23 — The last downloaded loop is persisted, or "offline playout" is not true

Recovery originally depended on a successful playlist poll: after a restart the unit
re-polled, and the cached creatives meant it cost no bandwidth. That works — while the
network is up.

A unit rebooting **during an outage** would have found no loop at all and shown black
indefinitely. That is precisely the case the offline requirement exists for, and precisely
the case where nobody is watching.

`RoomLoopStore` persists the loop whose assets are all local and verified, and the service
restores it before attempting any network call. Verified on a device with the server fully
stopped: cold boot, `Resumed stored loop 995708cd… (6 slots)`, slots rendering in order,
no network involved.

The creatives were already durable in the content-addressed cache, so restoring costs
nothing.

## D24 — What becomes evidence, and what deliberately does not

Only a `direct` slot playing **its own booked creative** produces a play-log row. Three
exclusions, each deliberate:

- an `empty` slot is unsold — nobody is owed anything;
- an unfilled `programmatic` slot belongs to Broadsign's proof-of-play, not Receptor's;
- a `direct` slot **whose booking has no creative** produces nothing either.

The third is the one worth arguing about. The house creative did play, so the screen was not
blank — but the *booking* delivered nothing. Recording it would let a client be billed, and a
97% delivery guarantee be met, on advertising that never aired. The absence is the honest
record; the anomaly raised at playout time is what makes it visible rather than silent.

The bias throughout is toward under-reporting. A missing play is a dispute; an invented one
is a false invoice.

Confirmed on a device: after four loop cycles, exactly two rows existed — slots 0 and 4, the
two booked slots — with real booking and media ids carried verbatim. Slots 1, 2, 3 and 5 wrote
nothing at all.

## D25 — Absolute totals, never increments

`recordSlot` updates a per-creative tally and then **restates** the hour's row as the sum over
its tallies. Incrementing would be simpler and wrong in both directions: a retried write
would double-count, and a lost write would under-count permanently.

Restating makes both self-correcting — whatever happened, the next completed slot in the same
hour writes the truth again. It also means a crash mid-hour costs nothing, because the
tallies are on disk rather than in memory.

The tallies exist because the server stores a single `mediaAssetId` per row while server-side
rotation can put several creatives through one slot in an hour. The row names the creative
that held the majority of the airtime; the tallies keep the rest as a local audit trail for
when a client disputes a number.

## D26 — A 422 is bisected, not discarded

The endpoint rejects an **entire batch** for one malformed entry, unlike its per-entry
rejections which come back as 200. Discarding the batch would throw away hours of valid
evidence to punish a single bad row, so the uploader halves until the offender is isolated,
marks it permanently rejected, and uploads everything else.

A single entry that still 422s is a client bug by definition, so it is logged at ERROR rather
than retried forever.

This is recovery code that should never run, which is exactly the kind that rots untested.
`FakeReceptorServer.playLogPoison` exists so it can be exercised: one poisoned row among
seven, and the six clean rows still land.

## D27 — Clock pre-correction makes device-clock tricks useless, which is the point

Attempting to force a completed hour by jumping the device clock forward did nothing: the
server computed `lastClockOffsetSec = -4797`, the corrected clock pulled the hour back, and
the rows stayed correctly in the open hour.

That is the mechanism working exactly as designed — the device's own clock cannot move
billing evidence into a different hour. Worth recording because it is a genuinely surprising
result while debugging, and because it means end-to-end upload testing has to cross a **real**
hour boundary rather than a simulated one.

The round trip was subsequently verified in full against the live server:

| | |
|---|---|
| Device recorded | hour `1788451200000` = 2026-09-03 16:00:00 UTC, slot 0, 1 play, 9977 ms |
| Sent | one `POST /api/player/playlog` → 200 |
| Server stored | `2026-09-03T16:00:00.000+00:00`, slot 0, `direct`, `seed-booking-1`, `seed-media-kavezo`, playCount 1, playedMs 9977, errorCount 0 |
| Attribution | resolves to booking `seed-booking-1`, client *Minta Kávézó Kft.*, network Demobox |

One trap for anyone querying this table by hand: Prisma stores `DateTime` as an **ISO string**
in SQLite, not epoch milliseconds. `datetime(hourStart/1000,'unixepoch')` silently coerces the
text to 0 and renders every row as 1970 — including the seed's own. Read the column directly.

## D28 — Startup has a hard deadline, and the graph nearly broke it

Android kills the process with `ForegroundServiceDidNotStartInTimeException` if
`startForeground` is not reached within a few seconds of `startForegroundService`. Once the
object graph grew to include the keystore-backed secret store and the database, **Hilt's
field injection alone blew that budget** — and injection happens in `super.onCreate()`,
before a single line of our own runs.

Observed as a crash on a device, which is fortunate: on the real 55DM66D, with slower eMMC,
it is *more* likely rather than less. And it is the one failure no watchdog can recover from,
because every watchdog depends on this service starting.

Two rules now keep it safe:

1. heavy dependencies are injected as `Lazy`, so injection itself costs nothing;
2. `startForeground` is the first real work, and everything else — device-owner policies
   (dozens of binder round trips), watchdogs, cache reconciliation, sync — runs afterwards,
   off the critical path.

Verified across four consecutive restarts: zero occurrences.

## D29 — Four watchdog layers, each covering what the others cannot see

1. **HOME registration** relaunches the process whenever it dies. The backstop, and the only
   layer that needs no code of ours running.
2. **`START_STICKY` + `onTaskRemoved`** brings the service back on its own.
3. **WorkManager *and* AlarmManager**, independently, restart a service that has stopped
   writing its liveness timestamp. Duplicated deliberately: JobScheduler is genuinely
   unreliable on some AOSP builds, and this fleet runs firmware nobody here controls.
   WorkManager needs no Play Services, which matters on an AOSP box.
4. **`PlayoutWatchdog`** catches the failure none of the others can: the screen frozen while
   the app reports itself perfectly healthy — online, heartbeating, on the right playlist.
   **Corrected 2026-10-31:** this class was never connected to anything, and it is deleted. A frozen
   decoder is caught by the engine (D55). Nothing watches the slot scheduler itself.

Layer 4 watches two independent signals, because either can fail alone: that the scheduler
ticked, *and* that frames actually rendered. A ticking scheduler in front of a wedged decoder
still shows a frozen screen. Still images explicitly report themselves static, so an image
slot is not mistaken for a stalled decoder.

Escalation is graded cheapest-first — re-render, rebuild the player, then let the process die
— because each step costs more visible black.

## D30 — The bandwidth counter has to survive a restart

The diagnostics overlay initially reported `0 MB / 0 kérés` while the cache plainly held four
files, because `MediaTransferStats` was in-memory only.

That defeats the entire purpose of the figure. A bandwidth blowout is invisible from the
server — every redundant request looks legitimate — so this counter is the only place the
truth is visible, and a number that resets on every restart cannot answer *how much has this
box pulled this month, against a 10 GB budget?*

Now persisted, and rolled over on the calendar month to match how the budget is stated.

## D31 — The diagnostics panel answers questions, it does not dump state

Three rounds of looking at it on a real screen, rather than reasoning about it:

- **Free storage** was rendered as `0 GB` by integer division — precisely useless in the
  range where free space starts to matter. Now scaled.
- **The decoder line** truncated to `avc=c…`, which looks like data while telling the reader
  nothing. The summary is now `1×dec avc:hw4k hevc:sw`; the full detail goes to the log,
  where there is room.
- **Two 71-character playlist hashes** were printed for the reader to compare by eye. The
  question is only ever *are these the same?*, so the panel answers that instead.

The tap window went from three seconds to five: five unhurried taps by someone standing in
front of a mounted totem take longer than they seem to, and a gesture nobody can reliably
perform is the same as no gesture at all.

## D28 — Every unit needs a way back to being an ordinary device

A device-owner app resists removal by design, and the emulator confirmed how thoroughly:
`adb uninstall` returns `DELETE_FAILED_APP_PINNED`, `pm clear` is refused, `am force-stop`
is a no-op, and `dpm remove-active-admin` only works for `testOnly` builds.

That is correct for a screen in a public underpass and wrong as a permanent state. Units get
returned, replaced, repurposed, or sold, and "hardware key combination in recovery mode" as
the only exit means taking a totem off a wall before you can do anything with it.

So `KioskReleaseReceiver` and `provisioning/kilepes.sh` hand the device back. Unlike the
debug-only reset receiver, this ships in **release builds too**, because decommissioning is a
lifecycle event rather than a development convenience. The exposure is proportionate: it
needs adb access to a device you are physically holding, it only acts while the app *is*
device owner, and the worst outcome is that the app stops controlling the device — a loss of
control, not a takeover.

Order matters in `releaseDeviceOwnership()`: ownership is relinquished **last**, because
every call before it requires the privileges being given up. Getting that backwards leaves a
half-locked device with nothing able to finish the job.

`DISALLOW_FACTORY_RESET` was also removed. Lock task already makes Settings unreachable, so
it added almost nothing — while removing the operator's simplest recovery route.

Verified as a full cycle on a device: provisioned (uninstall blocked) → released → uninstalled
successfully → zero device-owner sections remaining.

A footnote worth keeping: the first version of the release script checked ownership once,
two seconds after the broadcast, and reported "factory reset required" while the release had
actually succeeded. A verification that cries wolf about a wall-mounted screen is worse than
none, so it now polls for up to ten seconds and inspects the `Device Owner` section
specifically rather than any mention of the package.

## D29 — The player is direct-boot aware, and its storage is device-protected

A screen with a lock credential set does not come back after a power cut. Android encrypts
app data with a key derived from that credential, so until a human unlocks the device once,
the app cannot start **at all** — it is not the keyguard sitting on top of a running player,
there is no running player.

Observed on a vivo test device: after every reboot the screen sat on the lock screen, and
the app only appeared once someone unlocked it. On a totem bolted to a wall that is a site
visit after every power cut.

So the application, its boot receiver and its service are `directBootAware`, and everything
persistent — the database, the media cache, the config and secret stores, the transfer
counters, the log — lives in **device-protected storage**, which is readable from the moment
the system boots.

The trade is that device-protected storage is not credential-encrypted, and for this app it
costs nothing real:

- there is no personal data on a signage player; the content is public advertising;
- fleet units are provisioned with **no lock screen at all**, so their credential encryption
  is already derived from an empty credential and protects nothing;
- the device secret still sits in EncryptedSharedPreferences behind an AndroidKeyStore key,
  which this does not change.

Existing data is migrated on first use rather than abandoned. That matters for two things in
particular: unuploaded proof-of-play, which cannot be regenerated, and the media cache, where
starting again would cost ~140 MB against a 10 GB monthly budget — the exact failure the whole
caching design exists to prevent.

## D30 — Lock task blocks APK installation

Both `adb install` and `pm install` hang on a unit in lock task: the package installer's
confirmation cannot be displayed, so the request waits forever. Verified on the vivo device
with `mLockTaskModeState=LOCKED`.

This upgrades the self-updater (D6) from a convenience to a requirement. The earlier
reasoning was that the fleet sits on separate networks, so `adb install` means a site visit
per location. It is worse than that: once a unit is genuinely kiosked, adb installation does
not work at all without first releasing lock task.

`provisioning/kilepes.sh` is the manual route — release, install, re-provision — but that is
a three-step dance per unit. A device-owner silent installer, which needs no dialog and no
lock-task release, is the only sane way to update a locked fleet.

## D31 — Winning HOME requires removing the competition, not just declaring a preference

`addPersistentPreferredActivity` sets the HOME preference and on stock Android that is
enough. On this fleet's likely class of vendor it is not. A vivo test device reported
`resolve-activity` → `hu.receptor.player` while continuing to show its own launcher, and
pressing HOME went straight back to it.

The service's fallback — starting the Activity itself — did run (`Brought playout to the
foreground`) and was refused: vendor background-activity-start restrictions.

So the device owner now **hides competing launcher packages**. With one candidate left there
is no race to lose. Verified: `com.bbk.launcher2` `hidden=true`, HOME resolves to the player,
pressing HOME lands on it, `mLockTaskModeState=LOCKED`, and a reboot comes up playing video
with nothing touched.

Two safeguards, both load-bearing:

- **`com.android.settings` is never hidden.** It registers a HOME fallback, and hiding it
  would remove the operator's own route back into the device.
- **`releaseDeviceOwnership` unhides launchers first, before relinquishing ownership.** The
  order is not stylistic: a device with every launcher hidden and no device owner left to
  unhide them needs a recovery-mode reset to recover.

## D32 — Cross-storage migration cannot use renameTo

Credential-encrypted and device-protected storage are separate filesystems, so
`File.renameTo` between them always fails — and fails by returning `false` rather than
throwing. The first migration counted only successes, so every cached creative silently
stayed behind while the app reported a clean move.

The unit came up with an empty cache: ~140 MB of creatives it already held, queued to be
downloaded again against a 10 GB monthly budget — the precise failure the caching design
exists to prevent, reintroduced by the code meant to preserve it.

Now: attempt the rename, fall back to copy, verify the copied length matches, and only then
delete the original. Verified moving 8 files across the boundary with no re-download.

## D33 — Field logs are UTC; the device clock is not

`RotatingLog` timestamps in UTC. On a CEST device that is two hours behind local time, and
while debugging I read an 11:00 entry as two hours stale and concluded the service had not
started after a reboot. It had.

UTC is the right choice — it matches `hourStart` semantics in the play log, and a fleet
should not have its diagnostics shift twice a year — but anyone correlating the log with an
operator's account of when a screen misbehaved needs to know.

## D34 — Wi-Fi is provisioning, not setup

A kiosked unit cannot join a network from its own screen: lock task blocks Settings, so a
device that cannot reach the network also cannot be told how to. Configuring Wi-Fi by hand
before locking the device works exactly once and leaves nothing for the field.

`beallitas.sh` therefore takes `--wifi` / `--wifi-jelszo`, or `--wifi-fajl` pointing at a
one-line `SSID<tab>password` file. The file form exists because a password on the command
line lands in shell history and is visible in the process list, and a technician provisioning
25 units will otherwise paste 25 passwords into a terminal.

It waits for the network to come up rather than assuming, because "the script ran" and "the
screen is online" are different claims and only the second matters.

**The limitation to plan around:** if a site changes its Wi-Fi password, the unit is
stranded. It must be released with `kilepes.sh` or re-pointed over adb — both requiring
physical access. Whitelisting Settings in lock task would avoid that, at the cost of letting
anyone at the screen into system settings. That trade is worth deciding deliberately before
rollout rather than discovering at a site.

## D35 — Wi-Fi is configured by the app, not by the shell

`adb shell cmd wifi connect-network` is not available to the shell UID on every build. A vivo
device refused it outright:

```
SecurityException: Uid 2000 does not have access to connect-network wifi command
```

That matters because a kiosked unit cannot join a network from its own screen either — lock
task blocks Settings. If neither the shell nor the screen can configure Wi-Fi, a device that
cannot reach the network cannot be told how to.

A device owner has privileges the shell does not, so `WifiProvisioner` applies the network
from inside the app and the provisioning broadcast carries the credentials. `beallitas.sh`
hands them over rather than trying to configure Wi-Fi itself.

`WifiConfiguration` is deprecated in favour of network suggestions, and kept deliberately:
a suggestion only *offers* a network, leaving a notification for a user to accept, and there
is nobody standing in front of a signage screen to accept it. Device owners retain the direct
API for exactly this case.

Lint's `MissingPermission` on `getConfiguredNetworks` is suppressed rather than satisfied —
the permission it wants is `ACCESS_FINE_LOCATION`, which device owners do not need, and
declaring location access on an advertising player to silence a rule that does not apply is
a worse answer than explaining why it does not apply.

**Built but not yet proven end to end**: this session joined Wi-Fi manually, so the
device-owner path has not been exercised on hardware.

## D36 — Updating a kiosked unit needs two prompts on vivo

Installing over a locked unit fails twice, for two different reasons:

1. lock task blocks the install outright — `lastUpdateTime` simply never moves;
2. after releasing the kiosk, vivo *still* shows its own install confirmation, and an
   unanswered one returns `INSTALL_FAILED_ABORTED: User rejected permissions`.

So an adb update to a wall-mounted totem requires a person standing at the screen, twice.
That is the strongest argument yet for the deferred self-updater (D6): a device-owner silent
install needs neither prompt, because it bypasses both the installer UI and the lock-task
restriction.

**Addendum — finish with a reboot.** The manual sequence is release → install → tap →
`dpm set-device-owner`. Re-owning does not re-apply the kiosk policies: the service applies
them once, in `onCreate`, and after an install it has already started while the app was *not*
device owner. The unit came back `PINNED` (user-exitable screen pinning) with the vendor
launcher unhidden. A reboot restarts the service as device owner and it came up `LOCKED`,
launcher hidden, syncing.

**Addendum — adb can be lost entirely (2026-10-05).** The test unit came back `unauthorized`
over USB with this machine's adb key unchanged, i.e. the device had dropped its stored
authorization. Re-authorising needs the "Allow USB debugging" dialog, which lock task
suppresses — and releasing lock task needs adb. A kiosked unit in that state cannot be
reached over USB at all; the only remaining routes are the self-updater (D40) and a factory
reset via hardware recovery.

Two consequences for the fleet. The self-updater is not a convenience, it is the **only**
guaranteed way into a locked unit, which is why release builds always carry an update URL
(D40). And a unit must never be provisioned with a build whose update source is unreachable
from its site — a bench build pointing at a laptop is exactly that.

## D37 — Two of my own verification steps were wrong

Worth recording because both produced confident, false conclusions:

- `beallitas.sh` verified provisioning by reading `/data/data/<pkg>/shared_prefs/`, the
  credential-encrypted path, after the app had moved to device-protected storage. It reported
  "the configuration did not arrive" when it had. A check that looks in the wrong place is
  worse than no check, because it is believed.
- `WifiProvisioner` was wired with `PlayerLog.NoOp`, so its success or failure left no trace
  at all and the Wi-Fi step looked like it had never run.

Both fixed. The pattern in both: a diagnostic that cannot fail loudly will fail quietly.

## D38 — Loop phase comes from the wall clock, so a network plays in step

A network is sold as one inventory unit. Anchoring each device's loop at whenever it happened
to start playing leaves one screen on slot 3 while its neighbour shows slot 5 — the same
campaign sold as synchronised, delivered as a scatter.

`LoopClock.anchor` therefore takes the phase from the server-corrected wall clock:

```
origin = nowElapsed - (wallClockMs mod loopDurationMs)
```

Only the *phase* is taken, once. Timing still runs on the monotonic clock, so an NTP
correction mid-loop cannot stretch or skip a slot. Rotation is keyed the same way, so every
device on a network shows the same creative at the same moment without any shared state
beyond agreeing on wall time — which the heartbeat already ensures.

This made `LoopAnchorStore` (D22) redundant and it has been deleted. That mechanism existed
so a recreated Activity would resume the loop's phase rather than restart at slot 0; with
phase derived from the clock, any engine at any moment lands on the slot the loop is due to
be showing. The fix for fleet synchronisation removed a whole mechanism rather than adding
one.

## D39 — The device-protected context must survive `applicationContext`

D32 moved the player onto device-protected storage so a screen recovers from a power cut
without anyone unlocking it. It only half did. The database, logs and media cache used the
device-protected context as given; three preference stores — config, transfer stats and
service liveness — called `context.applicationContext` first. On a device-protected context
that returns the Application, whose storage is **credential-encrypted**. The same idiom sits
inside Tink and `EncryptedSharedPreferences`, so the device secret's keyset went the same way.

Meanwhile the migration ran on every process start and moved credential storage onto
device-protected storage, **overwriting** what was there. Together:

- each start moved the live files across, then the app went on reading the now-empty
  credential side. After the rotation update the test unit came up with **no server URL**:
  playing its stored loop, but no heartbeat, no polls, no play-log uploads;
- on starting, the secret store found no keyset on the credential side and generated a fresh
  one there. The **next** restart would have moved that empty keyset over the real device
  secret — a lost registration, which on a totem is a site visit and a new token.

Found by reading the unit's own log after an install, not by any test: nothing in the suite
distinguished the two storages. Recovered on the unit by backing up both copies and deleting
the stray empty keyset before anything restarted.

The fix is in one place. `DeviceStorage` hands out a `ContextWrapper` whose
`getApplicationContext()` returns itself, so every consumer — including the libraries we
cannot change — stays on device-protected storage whatever idiom it uses. The stores stop
normalising anyway, and both watchdogs now go through `DeviceStorage` too; left on the plain
context they would read a liveness timestamp the service no longer writes, and restart it
every fifteen minutes.

The migration now only moves into an **empty** slot. Once a file exists on the
device-protected side it is authoritative; a copy on the credential side is logged and
**left in place, not deleted**, because it could be the only other copy of a device secret.

`DeviceStorageTest` pins all of it under Robolectric, which does separate the two storages.

## D40 — The self-updater

Updating a kiosked unit by adb needs a person at the screen twice (D36), and the screens are
at 25 sites on 25 networks. Before fleet rollout the app has to update itself. D6 deferred
this with a warning that still stands: a self-updater is the one component that can put a
bad build on every screen at once. So most of it is about *not* installing.

**Source.** Receptor has no update endpoint, and the player does not wait for one: the build
names a manifest URL (`-Preceptor.updateManifestUrl`), and a release is two static files —
`manifest.json` and the APK — on any HTTPS host. The URL is baked in, not provisioned, so
there is no broadcast or setting that can repoint a unit's update source.

**Trust.** The signing key is the root of trust, not the host. Android will not replace an
app with one signed by a different key, so a compromised host can only offer builds we
signed. The manifest's SHA-256 guards transit and makes the download content-addressed. The
update client is built **without** the shared client's interceptors: that client adds the
device secret to every request, and the update host need not be Receptor.

**Refusals, cheapest first.**

- Already on that version or newer → nothing is fetched, and any cached APK is removed.
- Outside the rollout → nothing is fetched. Rollout names units first (a canary list of
  asset ids), then a percentage. The percentage bucket is the unit's `FleetStagger` value,
  so widening 10% → 50% never drops a unit that already had it.
- Refused by the platform three times → left alone until a newer build appears.
- Outside the install window (03:00–05:00 local, the scheduled-restart hour) → the APK is
  downloaded and verified now and **installed later**. Installing kills the process; at
  03:00 that is invisible, at 15:00 it is a gap in paid airtime. `installNow` overrides it
  for a hotfix. Units are staggered by up to an hour inside the window.

**Bandwidth.** The same discipline as the creative cache: files named by hash, a `.apk` only
ever produced by renaming a part file whose length and hash both matched, resumable
open-ended `Range`, and a body longer than the manifest promised is cut off. A unit checking
every six hours for a month fetches each build once.

**Install.** As device owner, a `PackageInstaller` session commits without any dialog —
bypassing both of D36's prompts. The APK's package, version and signer are checked first,
so a mismatch is a precise log line instead of a burned attempt. If the platform ever
answers `PENDING_USER_ACTION`, the confirmation is not shown: on a kiosk it would sit over
the loop with nobody to answer it. `MY_PACKAGE_REPLACED` restarts the service in the new
build, which re-applies the kiosk policies as device owner.

**No rollback.** Android refuses a lower `versionCode` from a non-system installer. A bad
release is fixed by publishing the previous code under a *higher* version — which is why
`versionCode` now comes from the commit count and can never repeat. The rollout stages are
the real protection: a build that breaks the canary never reaches the rest.

**Versioning and signing.** `versionCode` = `git rev-list --count HEAD` (override with
`-PversionCode`). Release signing reads `receptor.signing.*` from
`~/.gradle/gradle.properties`; the key is never in the repository. Losing it is severe: a
device-owner app cannot be uninstalled, so a unit that can no longer be updated needs a
factory reset.

**Verified on hardware (vivo, Android 11, 2026-09-10).** With the unit kiosked
(`mLockTaskModeState=LOCKED`) and nobody touching it, version 100 found 101 in a canary
manifest naming `TESZT-01`, downloaded and verified it, and committed a session:
`INSTALL_SUCCEEDED` **three seconds** after the check, no dialog. The new build started,
re-applied the kiosk policies and came back `LOCKED` with playout resumed 30 ms after
service start and slot boundaries still on the wall-clock grid. The next check logged
`Up to date` and emptied the update cache. This closes D36: device-owner silent install
bypasses both the lock-task block and vivo's confirmation.

**Host (decided 2026-09-10).** Releases live on Receptor's own host:
`https://receptor.example.com/player-updates/`, served by Caddy's `file_server` from
`/srv/player-updates`, in a `handle_path` block ahead of the Next.js proxy — so the Receptor
app is not changed and cannot break it. Every unit already trusts and reaches this host.
Release builds always compile the URL in; debug builds get none unless passed, since they are
debug-signed and could only fail to install release builds. `kiadas.sh --feltoltes` uploads the
APK before the manifest and then fetches both back through the public URL to confirm the
hashes. `--meglevo` widens a release with the exact bytes the canaries ran, because a rebuild
is not guaranteed to be byte-identical.

**Server applied (2026-09-10).** `/srv/player-updates` (debian:caddy, setgid) and the
`handle_path` block are live on receptor.example.com; the previous Caddyfile is kept as a
`.bak` beside it. Receptor itself was unaffected (`/` → login, `/api/health` → 200). The server
has no rsync, so `kiadas.sh` uploads with `scp` and renames the manifest into place. A test
release was published through the script, verified via the public URL — manifest `no-cache`,
APK `Range` → 206, no directory listing — and removed.

## D41 — Screenshots answer a question; they are not a feed

An operator looking at `/lejatszok` can see that a unit is online, on the right playlist and
reporting plays, and still not know what is on the glass. A screenshot answers that, and only
that — so it is built as a request/response, never as a stream.

**No new channel.** The command rides on the heartbeat the unit already sends, and the image
goes back on one POST. No polling loop, no socket, no push service — on this fleet that would
also mean Play Services, which these AOSP boxes do not have.

**Idempotent on both sides.** The server repeats a command every heartbeat until it has the
image or the request expires, so `requestId` is the dedupe key: an answered request — or one
deliberately given up on — is never captured twice. The set of settled ids is bounded and in
memory; commands live five minutes.

**Nothing is queued to disk.** An image of a screen as it was an hour ago answers nobody's
question, and a queue of them would compete for the storage the creative cache needs. A
capture that cannot be uploaded now is dropped and re-requested later, by the server.

**`PixelCopy`, not `getBitmap`.** Video renders on a `SurfaceView` (D19), a separate layer the
window's canvas cannot see, with the image and status planes above it. So a capture is a copy
of the video layer plus the visible planes drawn over it. Drawing the view tree alone would
paint the root's black background over the video — a convincing screenshot of nothing.

**Failure is normal and always cheap.** Between videos, before the surface exists, or with the
panel asleep, the copy fails; the overlays are drawn on black and that is sent, because a
black screen is itself the answer the operator is looking for. One capture at a time, three
attempts per request, and every path wrapped: a screenshot is never worth a frame of playout.

**Size.** Requested dimensions are a bounding box, not an exact size — the fleet's screens are
portrait 4K and the obvious request is landscape, which would hand back a squashed image.
Over 128 KB the image is re-encoded once at lower quality, then dropped; a 413 buys exactly
one smaller retry.

**Not in `docs/player-api.md`.** That copy stays byte-identical to Receptor's (D10), and the
endpoint is not in it yet. The contract implemented here is: `POST /api/player/screenshot`,
`X-Request-Id` header, raw `image/jpeg` body, Bearer auth like every other call; 200 with
`capturedAt`, 409 already fulfilled or expired, 413 too large, 422 rejected. A 409 here means
something entirely different from a 409 on registration, which is why this endpoint maps its
own statuses instead of sharing the client's table.

## D42 — A way back in from the front of the screen

A kiosked unit can strand itself. Lock task refuses to launch another package's screen, and
the "Allow USB debugging" prompt is exactly that — so a unit that loses its adb authorization
cannot be reached over USB, and releasing the kiosk needs adb. The test phone did it: every
replug and every reboot produced `unauthorized`, with the dialog never shown. On a totem the
remedy would have been a site visit and a factory reset.

So there is now a door at the front, which immediately raises the opposite risk — these
screens stand in public. The terms of that trade:

- **A PIN, not a gesture.** Stored salted-hashed, because whoever would abuse it can hold the
  device. Wrong guesses cost increasing time, capped at 15 minutes: six digits are trivial to
  brute-force at machine speed and hopeless at one guess per minute.
- **No PIN set means no door.** A fleet-wide default would be worse than the problem it
  solves. `beallitas.sh` generates a random PIN per unit when none is given, and prints it for
  the installer to record. Units provisioned before this can be given one over adb while that
  still works — a unit with adb is a unit that is not yet stranded.
- **Suspend, not release.** The correct PIN stops lock task for five minutes and the Activity
  re-locks itself. Device ownership is kept, so this costs no re-provisioning, and a
  technician who walks away cannot leave a public screen open. Decommissioning stays the
  deliberate, scripted route (`kilepes.sh`).

**The trigger has to work without a touchscreen**, because most of the fleet has none.
Plugging in a keyboard, numeric keypad, remote or mouse raises the prompt, and so does a
keypress on one already attached; the PIN is typed. Units that do have touch keep the hidden
corner the diagnostics panel uses, held rather than tapped, with an on-screen keypad. While
the prompt is open any key is accepted, including an injected one — which is what makes the
path testable at all, and costs nothing, since injecting keys needs a shell, and a unit with
a shell does not need this door.

Verified on the test phone: long press raised the prompt, `3204` suspended the kiosk
(`mLockTaskModeState=NONE`), and it re-locked itself afterwards.

## D43 — Wi-Fi can be changed after the unit is in service

D34 left a gap: a kiosked unit cannot join a network from its own screen, so when a site
changes its Wi-Fi password, a perfectly provisioned unit becomes unreachable. The provisioning
receiver cannot help — it disables itself after first use, and as a device-owner package its
components cannot be re-enabled from the shell at all (`Cannot disable a protected package`).

`WifiReceiver` closes it: `SET_WIFI` with an SSID and password, applied by the app, which has
the privileges the shell lacks on this hardware (D35). Exported like the others, and the trust
calculation is different from provisioning's: Wi-Fi credentials carry no authority over what
the unit plays or which server it trusts. The worst a hostile broadcast achieves is a screen
on a network that cannot reach Receptor — the state someone using this is trying to fix.

## D44 — Info screens are drawn by the player, and fetched sparingly

Spec §6a adds a house creative the player draws itself: date and name days, weather, air
quality, BKK disruptions near the screen, and a QR band. It is booked, rotated, hashed and
play-logged like any creative; only `mediaType: "info"` differs, and its "file" is a few
hundred bytes of template config.

**Capability gate.** Every playlist request carries `X-Player-Capabilities: info-v1`, built from
a list so later capabilities append. Without it Receptor never sends an info item — the slot
becomes `empty` and plays the house creative — which is what keeps every build already in the
field off black. `fromWire("info")` maps to `INFO`; anything else that is not an image is still
video.

**Nothing new on the bandwidth path.** The config downloads and verifies by content hash
through the same funnel as every creative, so it is fetched once per change. Exo's playlist only
ever takes `VIDEO` refs, so an info JSON can never reach the decoder.

**Parsed once, off the main thread.** The service parses a loop's info configs after its
downloads are verified; the slot boundary is a map lookup, because nothing on the deadline path
may touch the disk. An unknown template or version is a value, not an exception: the slot shows
black for its duration and raises `INFO_UNSUPPORTED`. The server is allowed to be ahead of the
fleet.

**Timing and evidence are untouched.** An info slot is dispatched like an image: drawn for
exactly its slot, rotated like any item, play-logged as a direct play with the info asset's id,
and pre-roll time for the next video.

**Drawn natively, not in a WebView.** A `View` on its own canvas — no browser engine to keep
alive for weeks on a quad A55, and no network access from the screen itself. Every size is a
percentage of the screen width, mirroring Receptor's reference renderer
(`src/components/info-screen.tsx`, which sizes in `cqw`), so the hierarchy matches on the phone
and on a 2160-pixel panel alike. Weather icons are drawn in code, keyed by OpenWeather icon
code: crisp at any resolution, and no third-party icon licence on public screens. The QR is
generated locally (ZXing core). The QR band is last and labelled "Hirdetés" — Hungarian
advertising law requires commercial content to be distinguishable — and the footer credits
every provider in `attributions`, as their licences require.

**A null panel is left out**, never drawn as an empty box. With no feed at all, only the date
is drawn, from the local clock. A feed from yesterday does not put yesterday's date on screen:
the date is recomputed locally and yesterday's name days dropped with it.

**Fetched every 15 minutes, never 01:00–04:30 Budapest time** — a deliberate deviation from
the spec's 60 s, at the operator's request. Weather, air quality and disruptions do not move
fast enough for a per-minute refresh to be visible, and in the small hours nobody is looking;
the clock and date are local and stay correct regardless. Receptor can still ask for *less*
(`refreshAfterSec` above 15 minutes is honoured, up to an hour), never more. After the quiet
window each unit waits a per-device stagger, so the fleet does not wake in one second. Only
while the active loop contains an info item; the last good feed is kept in memory and on disk.
Cost: roughly 80 requests a day, about 6 MB a month. Heartbeats stay at 60 s — Receptor marks a
screen offline after three minutes without one.

## D45 — What the supplier's demo panel taught us (2026-10-14)

The only signage hardware before the 25 units land is the supplier's demo panel: Amlogic T972
(`marconi`), Huidu firmware, Android 9 `userdebug`, 1920×1080, 2 GB RAM, RTL8723DS Wi-Fi. The
fleet will run a newer Android; the panel is a rehearsal rig. What it showed:

**The kiosk now locks the moment ownership is granted.** The fleet routine installs first and
grants device owner second, so the service has already started without ownership and applied
nothing. The device-admin receiver now applies the policies and brings playout forward on
grant, and `startLockTask` sets the allowlist itself if it is missing. Without the allowlist,
Android 9 does not fail quietly: it raises a "screen pinning" prompt over the player, which a
passer-by can answer — that is what appeared on the panel.

**Settings is found, not named.** On this firmware Settings is `com.android.tv.settings`, and it
registers as a launcher, so hiding launchers by a fixed exception would have removed the
operator's way back in. Whatever answers the Settings intent is now spared.

**The supplier's apps live in `/data`.** A factory reset would delete Huidu's player and tools,
so this panel is never reset; its APKs and a snapshot of its state were kept in `backups/` (removed 2026-11-22, after the panel went back)
(git-ignored — they are the supplier's property). The kiosk does not need to hide them: lock
task already blocks their remote hotkey and boot start from reaching the screen.

**4K portrait does decode here — the "green" was a screenshot blind spot (corrected
2026-10-15).** First recorded as "2160×3840 produces flat green frames", from screenshots and
the decoders' advertised 3840×2160 limit. Wrong: the Amlogic decoder renders a SurfaceView's
video through a hardware video layer that neither PixelCopy nor `screencap` can read, so every
video screenshot came back flat green whatever was on the glass. Through a TextureView (the
`-Preceptor.videoTextureView=true` experiment) the same 2160×3840 creatives screenshot as
playing video. The same layer **ignores a file's rotation flag**: a 3840×2160 clip flagged
"rotate 90" showed sideways on the glass, and upright through the TextureView. Note the panel
itself is 1920×1080, so nothing on it is ever shown sharper than Full HD.

**Network adb is open and unauthenticated by default** (`persist.adb.tcp.port=5555`, no
`ro.adb.secure`), before Developer options are ever touched. It stays open until the November
campaign start by decision; closing it is a self-update, not 25 site visits.

**Provisioned Wi-Fi joins unattended on Android 9**: `SET_WIFI` connected the panel to a hotspot
with nothing typed, and when the hotspot went away it fell back to the other saved network in
seconds. The Android 11+ failure seen on the vivo remains open.

## D46 — Sound is a per-screen setting, silent by default

**Changed 2026-10-26:** the default is silent again (operator decision); the level is set per
screen from Receptor (`setVolume`, player v67+), over adb, or with the remote in the PIN window.
**2026-10-22:** the default was briefly 50% (replacing "silent for at least three months").
`SET_AUDIO` 0 still silences a single screen, and that choice is now stored so it survives
updates. `flotta.sh` does not set the level (re-running it must not undo a hand-tuned volume); it only reports the level. App updates keep the stored level. **Volume keys** (remote or panel) work only in the
PIN maintenance window; the level left when the window closes is stored as the screen's level
for good (all the way down = silent). While locked the kiosk swallows volume keys, and the
one-minute tick puts back any change that reaches the mixer another way (verified on the demo
panel: forced to 30, restored to 50 within 4 s). The text below describes the
original, silent-by-default design.


The player was silent in three places at once: ExoPlayer at volume 0, creatives stripped of
audio, and the kiosk's `DISALLOW_ADJUST_VOLUME` — which stops passers-by changing the volume
and, as a side effect Android documents, mutes the master volume.

Sound is now a per-screen level, 0–100, set with `SET_AUDIO` over adb like the PIN and Wi-Fi.
0 — the default for every unit — changes nothing: the restriction stays and the panel stays
muted. A level above 0 drops the restriction, unmutes the master volume, sets the music stream
to that share of the panel's own range, and unmutes the player, live. The level is re-asserted
whenever policies are applied, so a stray press on a remote does not stick.

Nothing leaks between slots: an image or info slot pauses the player, and pre-roll leaves the
next video paused. All screens in a network play in step (D38), so neighbouring screens with
sound play the same audio at the same moment rather than over one another.

Verified on the demo panel: restriction removed, music volume at 60%, kiosk still locked.

**Operator rule: sound means full volume.** A screen either plays silent or at 100% of the
panel's range; the fleet routine sets 100 whenever sound is wanted. The 0–100 scale stays in
the receiver so a single loud site can be turned down without a new build.

**Operator decision, 2026-10-14: every screen stays silent for at least three months** (until
mid-January 2027 at the earliest). Silent is already the default, so this is a rule for the
fleet routine, not a code change: provisioning never sends `SET_AUDIO`, and the demo panel was
returned to silent after the sound test.

## D47 — The supplier's player is hidden, because the firmware launches it over the kiosk

Reboot tests on the demo panel: back to playing and `LOCKED` 82 s after the reboot command, the
stored loop resuming with no network. But the screen sequence showed the supplier's player on top
of ours for about four seconds on every boot — started by the firmware itself
(`huidu: System now ready and start server`, from uid 0) into an app running with the system uid.
Lock task cannot refuse a start from that high up.

As device owner the kiosk now hides that player — the app only, by an explicit list
(`SUPPLIER_PLAYERS`, today `cn.huidu.lcd.player`). Hidden, never removed: it stays installed with
its data, and release restores it immediately after the launchers and before ownership is given
up, because these panels may go back to the supplier. Their background services and toolbox are
left alone: they appear to drive the panel's controller (`writemcu`), and a working display
matters more than a tidy package list. After the change the panel was `LOCKED` 43 s after reboot.

Release verified on the panel: lock task off, ownership cleared, every restriction removed,
launcher and supplier player un-hidden, Settings untouched.

## D48 — The fleet script: one row per unit, every step verified

`provisioning/flotta.sh` sets up one unit on site, over the technician's hotspot. Input is a
tab-separated sheet — asset id, registration token, site Wi-Fi, password, PIN — kept out of git
because it holds secrets (`flotta.example.tsv` shows the shape).

**It finds the unit itself.** It scans the hotspot's subnet for adb, labels each device new or
already installed, and proceeds only when exactly one *new* unit is present; otherwise it says
which case it is and asks for `--serial`. Nobody types an IP address on site.

**Every step checks before acting, so it can be re-run.** An installed, owned, registered unit
skips those steps and is only verified — which is also how the routine is rehearsed on the demo
panel without spending a token.

**It verifies against the app's own view.** A read-only `STATUS` broadcast returns `key=value`
lines — provisioned, registered, asset id, ownership, lock-task state, heartbeat, playlist
loaded and up to date, PIN set, audio level, decoder, last playback error — never the secret.
Logs roll over and are unreadable on release builds; the app's answer is neither.

**The site Wi-Fi goes last, saved but not switched to** (`SET_WIFI --ez connect false`). The
script keeps its adb connection to the end; when the technician switches the hotspot off, the
unit joins the site network by itself (proven on the demo panel, D45).

**Every run leaves a receipt**: a line in `nyugtak.tsv` (time, asset, serial, model, Android,
version, RENDBEN or the number of deviations) and a folder with the unit's identity, a snapshot
in the format `visszaallitas.sh` restores from, the STATUS answer and a screenshot.

Rehearsal on the demo panel found three script bugs before any real unit did: `read` collapsed
empty tab-separated columns so the PIN slid into the Wi-Fi field; the discovery scan's expected
failures killed the script silently under `set -e`; the first heartbeat after an install was
sampled before it happened. All fixed; the final rehearsal ended `RENDBEN`.

**D42 verified on hardware (2026-10-15).** On the demo panel, plugging in a USB keyboard raised
the PIN prompt by itself; Num Lock, four numpad digits and numpad Enter reached the prompt
(logged as key names and a count, never the digits) and the kiosk suspended. An earlier
failure was an artefact of synthetic `sendevent` injection, not the app. The window then closed
itself: suspended at 08:33:37.2 UTC, re-locked at 08:38:37.4 — five minutes to the tenth of a
second — with the vendor launcher hidden again and Bluetooth still off.

**`beallitas.sh` retired (2026-10-16).** The single-unit script this replaced is removed; the
D-entries above that mention it describe its history. Two of its steps moved into `flotta.sh`
(rotation sensor off, battery-optimisation exemption); the rest the app now does itself as
device owner. Two were deliberately dropped: forcing `user_rotation=0` (the demo panel needs 3
to stand upright) and uninstalling the supplier's app (we hide it, so a unit can be handed back).

## D49 — A screenshot is a filmstrip: four frames over two seconds

A single still cannot tell a playing video from a frozen one, and the operator asked to "see
movement". A real clip would need a new command, endpoint and player in Receptor. Instead the
capturer takes four frames 0.67 s apart and lays them out in one JPEG — a row for a portrait
screen in a landscape box, a 2×2 grid when that gives bigger frames (`filmstripLayout`). The
protocol is unchanged: still one JPEG, same size box, same 128 KB cap (about 50 KB in
practice). Verified on the demo panel across a video→info slot change. Cost: the answer comes
two seconds later, and a re-encode at lower quality re-shoots the strip.

## D50 — Video on the hardware layer by default; TextureView only where a chip needs it

**Revised 2026-10-26 on the shipping unit (RK3566).** There the plain SurfaceView path plays
portrait 4K natively, honours rotation flags and is visible to screenshots, so routing video
through the GPU only added load and heat. Default is now the hardware layer;
`-Preceptor.videoTextureView=true` keeps the GPU route for chips like the Amlogic demo panel,
whose hardware layer screenshots cannot see. The original reasoning follows.

### Original (2026-10-15): video renders through a TextureView by default

On the demo panel's Amlogic chip, a SurfaceView's video goes through a hardware video layer
that screenshots cannot read (always flat green) and that ignores a file's rotation flag (D45).
Screenshots are the main remote debugging tool, so video now renders through a TextureView:
the GPU composites it into the window, `TextureView.getBitmap` feeds the filmstrip (D49), and
rotation flags are honoured. Verified on the demo panel: a filmstrip across a slot change shows
both videos moving, and a rotation-flagged 4K clip is upright.

Cost: every frame is read and drawn by the GPU instead of going straight to a display plane
— memory bandwidth, heat, and a little frame-pacing risk, largest at 4K. Not yet measured: a
10-minute A/B (CPU, GPU load, temperature, dropped frames) on the demo panel, then the same at
real 4K on unit #1. `-Preceptor.videoTextureView=false` restores the hardware layer.
External displays keep their SurfaceView for now.

## D51 — Future loops are pre-loaded and switched by the unit's own clock

Some units sit without Wi-Fi for weeks, and an offline unit cannot fetch a new playlist when a
campaign starts. So the playlist carries `upcoming` (player-api 2026-10-27): every future loop
with the UTC instant it takes effect. The player downloads all their creatives after the
current loop (never holding the current one back; missing ones are retried on every poll,
even an unchanged one), stores the whole playlist JSON, and on its one-minute tick publishes
whichever loop is active by the corrected clock — the engine swaps at the next loop boundary.
After a reboot the stored schedule is rebuilt, so a unit offline over 1 November still starts
November on time. The units have a battery-backed RTC (hym8563) that sets the clock at boot
without network, which this depends on. Plays from a pre-loaded loop are logged as usual and
uploaded when the unit is next online (accepted up to 60 days late).

## D52 — A daily device reboot at 04:30, staggered per unit

Operator decision, 2026-10-30. Every unit reboots once a night (device owner `reboot`), at
04:30 Budapest time plus its own stable 0–20 minute offset from the device id, and up to 05:30
if it missed its minute. Once a day is enough: each reboot is about a minute of black and
unlogged plays. Not at midnight, because campaigns and pre-loaded loops (D51) switch at 00:00;
after the 03:00–04:00 staggered installs, so it never cuts an update short. A 6-hour uptime
floor stops loops and spares a unit that already rebooted in the night. Skipped while the
maintenance window is open. The earlier disabled process-restart / weekly-reboot code is
replaced by this.

## D53 — Connection watchdog: Wi-Fi off/on at 10 min, a reboot at 30, judged by the server

Operator decision, 2026-10-30, after DEMO-03-1 (Ethernet) went silent. The Wi-Fi keeper acts
only when the unit has no network at all, and never for Ethernet; a unit still on a router
whose internet is gone, on a stale lease or on a wedged link looked healthy to it. So the
watchdog judges by the last successful heartbeat: 10 minutes without one switches Wi-Fi off
and on (once per outage), 30 minutes reboots the unit (device owner). Reboots are capped at one
per 3 hours (persisted), because when the site's internet itself is down a reboot cannot
help, and playout continues offline in between; a unit up for less than 30 minutes is not
rebooted. Only for a registered, active unit, never while the maintenance window is open.
The heartbeat reports `connectivityRebootAt` so the operator sees it happened.

**Changed 2026-10-31 (after 0.2.104, not yet released):** the Wi-Fi off/on step re-enabled Wi-Fi
with a single delayed call and no check; if that failed, Wi-Fi stayed off, across reboots too.
Suspected cause of DEMO-06-1 going dark on the network. The 10-minute step is now a
disconnect/reconnect, and the one-minute tick switches Wi-Fi on when the unit has no network.

## D54 — Update checks on the heartbeat; anti-theft MACs and tamper events

Operator decisions, 2026-10-30. **Updates:** every heartbeat response carries
`updateManifestVersion`, a fingerprint of the published manifest; when it differs from the
last one seen (persisted, so a restart is not a change) the player checks for an update at
once. The 6-hour check stays as the fallback, and the usual rules (rollout list, installNow,
03:00–05:00 window) still decide whether to install. **Anti-theft:** the heartbeat sends
`hardware { wifiMac, ethMac, model }` on the first heartbeat after start and then daily — no
serial number — and a persisted `events` queue resent until acknowledged: `boot` (system boot
count), `shutdown_clean` or `power_loss` (judged at the next boot from a flag the shutdown
broadcast leaves; the first run of a build judges nothing), `usb_attached`, `pin_ok`,
`pin_failed`. Display only on the server. Upside-down mounting was dropped as not needed.

## D55 — A stalled video resets the decoder; a minute of frozen video reboots the unit

2026-10-30. DEMO-02-1 froze on one frame after 0.2.99's install restarted the app on a
3-day-old boot: no exception, the RK decoder (in mediaserver, which outlives our process)
accepted the file and never output a frame. A device reboot fixed it; an app restart does not.
So every NOTHING_RENDERED slot now resets the player's codec (stop + prepare) before the next
slot, and six stalled video slots in a row (~1 min) reboot the unit — at most once per 3 hours
(persisted), never with the maintenance window open. Receptor at the same time moved every
video to uniform playback copies (one H.264 profile, constant audio), because both 07-1
failures came at slot changes that switched profile or audio and re-initialised the decoder.

**Changed 2026-10-31 (not yet released):** DEMO-07-3 failed about 93 % of plays for 5 hours because
the reboot that would have cleared it had to wait out the 3-hour cap. Stall reboots now come 30
minutes apart, four in a row, then one per 3 hours, and a quiet 6 hours starts the count again
(`StallRebootPolicy`). A minute of black every half hour costs little on a screen already failing.
All reboots now run on their own thread, so the shutdown broadcast can reach the tamper log.

## D61 — The connection watchdog reboots only when the unit has no network at all

Operator decision, 2026-12-09. DEMO-02-3 (Füge utca) lost its server for hours at a time
while it stayed associated to its mobile router with fair signal; its outage reports showed
`state=COMPLETED noNet=0`. The router's uplink was failing, and D53's watchdog rebooted the unit three
times for nothing, each costing about two minutes of black on a screen that plays and logs offline
anyway. Now the reboot needs 30 minutes with no network on the unit (a stuck chip or stack), at most
once per 6 hours; the 10-minute Wi-Fi reconnect stays. The trade: a wedged Ethernet link that still
reports "up" is no longer rebooted. Supersedes D53's reboot rule.

The same day, the HTTP client got a ping every minute on its single HTTP/2 connection. DEMO-02-3's
log showed calls timing out while it stayed associated; a stalled connection that never closes would
keep failing every call on it. The ping drops a dead connection so the next call opens a fresh one. It
restarts nothing. It cannot cure the site's packet loss (about 23 % to the router, measured on site).

## D60 — Debug connections and the phone's serial in the tamper log

2026-12-07, after an "Unisoc Unisoc Phone" was plugged into DEMO-05-2 dozens of times on the
nights of 3 and 5 December (player-api 2026-12-07). `usb_attached` now says
`<name>; id=<vid>:<pid>; serial=<serial>`. `UsbDevice.getSerialNumber()` needs a per-device USB
permission that only a dialog grants (device owner does not help), so the serial is read from sysfs
(`/sys/bus/usb/devices/*/serial`, matched by bus, device number and ids); every unit runs this
Huidu firmware with SELinux permissive, which leaves it readable. New events, each only from a
signal the app really sees: `adb_enabled` / `adb_disabled` (`usb` or `wifi`, from the
`adb_enabled` / `adb_wifi_enabled` settings, a change while the app was down is reported at the
next start); `adb_connected` / `adb_disconnected` `tcp <ip>` (an established connection to
adbd's port in `/proc/net/tcp{,6}`, seen on two 5-second polls in a row, loopback ignored) and
`usb` (the system's `USB_STATE`: a computer has connected and configured the unit's USB device
port with the adb function on). No host key fingerprint: the app cannot read `/data/misc/adb` or
adbd's log lines, so it is left out rather than guessed. Our own `adb connect` from the Mac
(flotta.sh, fixes) is reported the same way, so a Receptor alert can be us.

## D59 — Video waits until two minutes after a device boot

Operator decision, 2026-11-01; the nightly reboot (D52) stays. The after-reboot failures (DEMO-07-3,
03-1, 05-2) began with the first videos after boot, and a decoder not yet ready is one theory, unproven.
So the first video waits until the device has been up 2 minutes. Cost: about a minute more black per
reboot. An app restart on a long-running boot does not wait. Whether it helps shows only over nights.

## D58 — Single-purpose player: code the fleet never uses is removed

Operator decision, 2026-10-31. Removed: external-display routing, the TextureView video path (D50's
option), the Android 9 build option and branches (D45's rehearsal; the local git tag
`android9-demo-last` has them, should a separate Android 9 build be wanted), most of the decoder probe
(D5, D19), and the house creative (`fallbackMedia`, removed from the API on 2026-10-16; in-house
material now runs as a campaign). A slot with no creative shows black. The `fallback*` database
columns stay, always null: dropping them means a migration on the database holding unsent play logs,
which is not worth the risk. WorkManager stays as a safety layer (D29).

## D57 — Reading a unit's log and outages without a visit

2026-10-31. DEMO-07-3 and DEMO-06-1 went unexplained because their logs are reachable only by adb
from the unit's own network. Two additions, using no new connection (D41):

- **`outage` event:** after 5 minutes without an answered heartbeat, the unit tallies its Wi-Fi state,
  signal, saved-network count and temperature each minute, across reboots, and sends one heartbeat
  event on return. Receptor stores unknown event types as they are, so this needs no server change.
- **`uploadLog` command:** on the operator's request only, the newest 4 MB of log, gzipped, one POST
  (`/api/player/log`, `X-Request-Id`, `application/gzip`; statuses as for a screenshot, limit 2 MB). The
  contract is in `docs/player-api.md` §4. It fires only when an operator clicks „Napló kérése”. The log
  holds no secrets: digits of the PIN, tokens and Wi-Fi passwords are never written to it.

## D56 — All media is Full HD; 4K playback is dropped

Operator decision, 2026-10-31. Every creative plays at Full HD (1080×1920), upscaled by the panel,
which stays 2160×3840. On the RK3566, 4K H.264 dropped ~12 % of frames, and 4K HEVC or 25 fps tests
will not be run. Receptor enforces this, not the player, which has no resolution gate and plays what
it is given, and stays that way to keep the app small. The operator's rule: Receptor refuses 4K at
upload rather than converting it (`docs/player-api.md`, 2026-10-31). As of that date nothing above
Full HD is in production, but a new 4K upload could still reach a screen until Receptor's change is
deployed to production. The 4K check at startup is removed, since it only logged a false warning. The 8 px
mask stays, because the scaler's grey rows come from upscaling (D50). D5 and D19's dual-decoder and
4K reasoning, and the 4K figures in the bandwidth budget, are history.
