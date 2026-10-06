# Prompt: info screen in the Android player

Paste this into the player project session (`player`).

---

Receptor now has an **info screen**: a house creative the player draws itself instead of playing
a file. The contract is in Receptor's `docs/player-api.md` §6a. Copy that section into this repo's
`docs/player-api.md`. Skip preamble, go straight to implementation.

**What to build**

1. **Capability.** Send `X-Player-Capabilities: info-v1` on every `GET /api/player/playlist`.
   Without it the server never sends info items, so the header turns the feature on. Keep the
   header a comma-separated list, so later capabilities can be appended.

2. **Model.** Add `MediaType.INFO`.
   - `MediaType.fromWire` maps `"info"` to `INFO`.
   - Anything else not `"image"` still maps to `VIDEO`; keep that existing rule.
   - The asset downloads and verifies by `contentHash` like any other. Its body is the template
     config JSON (`template`, `version`, `title`, `panels`, `qr`); parse it once after download.
   - An unknown `template` or `version` shows black and raises a `PlayoutAnomaly`. It must not crash.

3. **Feed.** While the active loop contains at least one info slot, fetch `GET /api/player/info`
   every `refreshAfterSec` (60), off the playout thread.
   - Keep the last good response in memory and on disk.
   - On failure, keep showing the last good feed; if there is none yet, draw only the date panel
     from the local clock.
   - Never call BKK or OpenWeather directly.

4. **Rendering.** Add an info surface next to the image and video surfaces: a native view or
   Compose layer, not a WebView.
   - Portrait, dark, sized from the screen width.
   - The visual reference is Receptor › Médiatár › the info screen › "Megtekintés", which renders
     the same feed in the browser. Match its layout and hierarchy, not pixel-exact.
   - Clock: the player's own, Europe/Budapest, `HH:mm`.
   - Draw only the panels listed in `panels`, in that order. A panel whose feed value is `null`
     is left out entirely, with no empty boxes.
   - `transitAlerts`: amber warning block titled "⚠ Forgalmi változás". Each alert shows its line
     badges (use `color`/`textColor`; otherwise BUS #009FE3, TRAM #FFD800 with black text,
     TROLLEYBUS #E41F18, SUBWAY #333, RAIL #4AA02C), then the small `title`, then the `description`.
   - Weather: bundle a small icon set keyed by the OpenWeather `icon` code (01d…50n).
   - QR band: generate the QR locally (ZXing core) from `qr.url`. Draw it last, separated by a
     dashed border on a light background, labelled **"Hirdetés"** (Hungarian advertising law), with
     `qr.label` beside it.
   - Footer: "Közérdekű információ · " followed by every string in `attributions`. This is required
     by the providers' licence terms.

5. **Timing and evidence.**
   - An info slot is an ordinary slot: drawn for exactly its `durationSec` with no drift.
   - It takes part in rotation like any item.
   - It is play-logged as a direct play with the info asset's id.
   - Like an image slot, it is free pre-roll time for the next video.

6. **Tests.**
   - `fromWire("info")` maps to `INFO`.
   - Config parsing, including an unknown template.
   - The panel list respects `null`s.
   - Feed fallback when offline.
   - The capability header is present on playlist requests (via `FakeReceptorServer`).
   - An info slot inside a rotation.

**Done when**
- A device on the new build shows the info screen in a slot booked with the info creative.
- A device on the old build shows the house creative there and never shows black.
- Both report "playlist up to date" on Receptor's Lejátszók page.
