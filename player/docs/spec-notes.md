# Spec notes — verified server behaviour

`docs/player-api.md` is the contract. This file records where the **running Receptor
server behaves differently from that document**, verified by reading the server source
(`src/app/api/player/**`, `src/server/signage/**`, `prisma/schema.prisma`).

The spec copy in this repo is kept byte-identical to the Receptor original on purpose, so
the two cannot quietly diverge. This file is the diff to fold in when the spec is next
touched.

**Where the doc and the server disagree, the server wins and the doc is a bug report.**

Verified: 2026-09-02, against Receptor at `/Users/plasius/Desktop/receptor`.

---

## Behaviours the client depends on

`fallbackMedia` (§4, §5) and the `empty` kind were removed from the API on 2026-10-16, and from the
player on 2026-10-31 (D58). Those sections are history.

### 1. `contentHash` is bare hex; `playlistVersion` is prefixed

The doc (§3) shows `"contentHash": "sha256:ab12…"`. The server returns the raw column,
written by `createHash("sha256").…digest("hex")` — **64 lowercase hex characters, no
prefix**. `playlistVersion`, in the same response, **is** `sha256:`-prefixed.

Two hash-shaped strings in one payload with two different formats. Handled by modelling
them as separate types (`ContentHash`, `PlaylistVersion`), normalising once at the DTO
boundary. Verify downloads against bare hex; never add or strip a prefix.

### 2. ETag is the bare hex in quotes; `If-None-Match` is exact string equality

`ETag: "9f86d081…"`. The comparison does not strip `W/`, does not split comma lists, does
not handle `*`. Irrelevant to us — we check local storage first and never issue a
conditional request — but relevant to anyone adding one later.

`Cache-Control` is present on 200/206 only, **not** on the 304.

### 3. Range is stricter than "supports Range"

Single `bytes=a-b` only. Multi-range → 416. And crucially: **416 when `end >= size`, with
no clamping** — asking for `bytes=0-999999` on a 500-byte file is an error, not a whole
-file response. Therefore resume only ever sends open-ended `bytes=N-`, which makes a 416
unambiguously mean "the part file is stale", handled by restarting from zero.

### 4. `playlistVersion` excludes `fallbackMedia`

The hash covers loop geometry plus, per slot, `[slotIndex, kind, bookingId,
media.contentHash, durationSec]`. It does **not** cover `fallbackMedia`, `campaignId`,
`media.id` or timestamps.

Consequence: **the network's house creative can change with no `playlistVersion` change.**
A client that skips parsing the body on an unchanged version would never notice.

Handled with a locally computed `LoopFingerprint` (playlistVersion + per-slot fallback
hashes) which is what gates a loop swap. `playlistVersion` stays what we send the server.
Costs no extra requests — the 300 s poll already returns the whole body.

### 5. `fallbackMedia` is on every slot; `direct` slots can have `media: null`

The key is present on all slots, non-null exactly when that slot's `media` is null — which
includes a `kind:"direct"` slot whose booking has no bound creative (`Booking.mediaAssetId`
is nullable). The doc's example implies `direct` ⇒ media, which is wrong.

Slots resolve uniformly as `media ?: fallbackMedia ?: Black`, so this is data rather than a
special branch. `kind` is used only for play-log classification, never for rendering.

### 6. Play-log `kind` does not accept `"empty"`

Playlist emits `kind: "direct" | "programmatic" | "empty"`.
Play-log accepts `kind: "direct" | "programmatic" | "fallback"`, default `"direct"`.

Echoing `"empty"` back **422s the entire batch**, not just that entry. Our `PlayLogKind`
enum has no `EMPTY` member, so the bad value cannot be constructed.

`kind` is recorded as sent, with no cross-check against what the server thinks the slot is
— it is a claim, not a verified fact.

### 7. Batch bounds are undocumented

`entries` is `min(1).max(2000)`. An **empty array is a 422**, not a no-op success. The doc
cheerfully describes uploading "all 288 buffered hours" without mentioning a ceiling.

We chunk at 500 and skip the HTTP call entirely when there is nothing to send.

### 8. Upsert is a full field overwrite

`update: data` writes every column. Resubmitting an hour with `bookingId` omitted **nulls
the stored `bookingId`**. The doc says "overwrites that same row", which is true but reads
much weaker than it is.

We always replay complete entries.

### 9. Timestamps must be UTC with a literal `Z`

`z.string().datetime()` defaults to `offset: false`. `2026-09-01T11:00:00+02:00` and a
zoneless `2026-09-01T09:00:00` both **422 the whole batch**. Only `…Z` passes. Applies to
`hourStart` and to the heartbeat's `sentAt`.

### 10. Clock offset is reporting-only — the client must pre-correct

Confirmed by the backend owner. `checkHourStart` compares the submitted `hourStart`
directly against server time; `Device.lastClockOffsetSec` is stored and surfaced
(`clockDriftWarning` above 60 s) but **never applied to incoming timestamps**.

The doc's "interpreted in server-corrected time" (§4) is **wrong** — a doc bug, not a spec
change. Run NTP *and* apply the offset client-side before stamping `hourStart`.

### 11. Heartbeat returns 200 on malformed JSON

Unparseable bodies are treated as `{}` and return 200. So a client-side body bug looks
perfectly healthy from the device. This has to be caught by tests, because the server will
never tell us.

Also: **omitting `lastPlaybackError` clears the stored value** (`?? null`), unlike every
other field, which is `?? undefined` and preserves. Always send it explicitly.

`totalStorageBytes` and `pendingPlayLogHours` are accepted and **discarded** — no columns
exist. Harmless to send; do not expect them in any report.

### 12. `mediaAssetId` is never validated

`bookingId` is looked up and network-ownership-checked (silently nulled if unknown or
cross-network, entry still created). `mediaAssetId` is written straight through with no
check. Only ever send ids that came from a playlist response.

### 13. `playsPerHourPerSlot` is a fractional double

`3600 / loopDurationSec`, unrounded. A 7×10 s loop yields `51.42857142857143`. Decode as a
double, treat as informational, never validate counts against it.

### 14. Registration discards most of `hardware`

Only `model` (and only when the stored value is null) and `playerAppVersion` are persisted.
`androidVersion`, `manufacturer`, `screenWidthPx`, `screenHeightPx` are stored nowhere; the
resolution comparison is a log line, not a persisted data-quality exception as §2 implies.

`playerAppVersion` **always overwrites**, nulling it if omitted — so send it every time.

### 15. Miscellaneous

- Unauthenticated `GET /api/health` exists (200 `{"status":"ok"}` / 503 `degraded`) —
  a useful reachability probe that costs no credential.
- `Network.active` is never checked by any player route; only `Device.active` gates the
  API (403).
- 422 body shape is `{"error": "...", "issues": ["<message>", …]}` — a flat array of
  message strings with no field paths, so issues cannot be mapped back to fields
  programmatically.
- Malformed JSON is 422 on `register` and `playlog`, but 200 on `heartbeat` (see 11).
- Booking window is compared against the full current timestamp, not a truncated date.
- The seed sets **no** `Network.fallbackMediaAssetId`, so a freshly seeded local server
  returns `fallbackMedia: null` everywhere. Set one via `/mediatar` before concluding the
  field is broken. Seed media are PNGs, not video.

### 16. Rotation moved to the player (spec updated)

The original contract resolved round-robin creatives **server-side**, returning one `media`
per slot. That could not keep the promise the booking UI makes to the operator —
*"hálózati hurokként váltva a következőre"*, one step per network loop — because the server
can only change its answer when the player polls, five loops later at the default cadence. A
rotating slot held each creative for five minutes instead of one.

The spec now sends `mediaRotation` (the ordered list) and `mediaRotationLoops` (cycles per
item), and the player resolves
`mediaRotation[cycleNumber / mediaRotationLoops % length]` on its own loop clock.

Player-side consequences, all implemented:

- **All rotation items are downloaded before the loop is played.** Otherwise the first cycle
  looks fine and the second shows black.
- **The loop fingerprint covers rotation membership** — every creative's hash plus
  `mediaRotationLoops` — so a change to a creative that is not currently showing is still
  noticed. The cursor moving within an unchanged rotation is local and must *not* look like
  a playlist change.
- **The play log names the creative that actually played**, not `slot.media`. The
  `play_log_media_tally` table already held per-creative airtime, so the evidence model
  needed no change; the row names the majority holder for the hour.
- **The surface addresses creatives by content hash**, not by slot: a rotating slot plays
  several files, so "the video for slot 5" is not a single thing.

---

## Open questions for the backend owner

1. **A `direct` slot whose booking has no creative.** We emit no play-log row: that booking
   genuinely delivered nothing, and recording the house creative as delivered would corrupt
   the 97% delivery evidence. Raises a local anomaly instead. Needs a ruling.
2. **Null vs. omit in the play-log body.** We omit nulls (`explicitNulls = false`), since
   omission and explicit null store identically given (8), while an explicit null against a
   zod `.optional()` field would 422 the batch. To be confirmed with a deliberate probe.
