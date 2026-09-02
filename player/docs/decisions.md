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
