# Prompt for the Receptor Claude project

Paste the block below into a Claude Code session opened on the **Receptor** repo.

---

I want to reset this instance to a minimal, realistic test configuration for the Android
player, which is now running against `https://receptor.example.com`.

**This is the live instance, so confirm the destructive step with me before running it.**

## 1. Clear the master data (törzsadat)

Delete all existing master data and the records that hang off it — landlords, sites,
networks, devices, clients, campaigns, bookings, media assets, play logs. I want a clean
slate, not a merge on top of the seed.

Keep: user accounts (I still need to log in), and anything required for the app to boot.

Tell me what you are about to delete and roughly how many rows before you do it.

## 2. One network, one site, one screen

Create exactly one of each:

- **Network** — name `Demobox`, `slotCount = 6`, `slotDurationSec = 10`, and
  **`programmaticSlotIndex = null`**.
  Null matters: if slot 5 is programmatic, the player treats it as unfilled, shows the house
  creative, and deliberately writes **no play-log row** for it — so I would only ever see 5
  slots reporting. With null, all six are direct-sold and all six report.
- **Location** — any plausible Budapest site, attached to that network.
- **Device** — `assetId` `TESZT-01`, `resolutionWidth = 2160`, `resolutionHeight = 3840`
  (portrait 4K, matching the real 55DM66D panels), active.

Then issue a registration token for it and print the token, so I can provision the player.

Note: the device currently registered as `TESTANDROID` will be deleted by step 1. Its stored
secret becomes invalid, the player gets a 401, clears the secret and waits for a new token —
that is the designed behaviour, and I want to watch it happen.

## 3. Six sample creatives — 10 seconds, portrait 4K

Generate six test videos and add them to the media library (`/mediatar`):

- **2160×3840** (portrait), exactly **10 seconds**, **H.264** in an MP4 container
- around 25 Mbps, which is the bitrate the bandwidth budget in `docs/player-api.md` §9
  assumes — roughly 31 MB per file
- each one **visually unmistakable at a glance**: a large slot number (1–6) on a distinct
  solid background, plus a moving element and a running timecode

The moving element is the important part. A static frame cannot tell me whether video is
actually decoding or whether the player is showing a frozen first frame, and that is exactly
the failure I am trying to rule out. The timecode also lets me see hard cuts at slot
boundaries.

ffmpeg will do it, for example:

```bash
ffmpeg -f lavfi -i color=c=0x1E88E5:s=2160x3840:d=10:r=30 \
  -vf "drawtext=text='SLOT 1':fontsize=400:fontcolor=white:x=(w-tw)/2:y=(h-th)/2, \
       drawtext=text='%{pts\\:hms}':fontsize=160:fontcolor=white:x=(w-tw)/2:y=h*0.75, \
       drawbox=x='mod(t*200\\,w)':y=h*0.9:w=200:h=120:color=white:t=fill" \
  -c:v libx264 -b:v 25M -pix_fmt yuv420p -g 30 -keyint_min 30 -sc_threshold 0 \
  slot1.mp4
```

`-g 30 -keyint_min 30 -sc_threshold 0` forces a keyframe every second including at PTS 0.
The player seeks to the start of each item at a slot boundary, so a creative without a
leading IDR takes noticeably longer to show its first frame — which is the difference
between an invisible transition and a visible one.

Vary the colour and slot number for each of the six.

## 4. Six bookings, one per slot

Create a client and a campaign, then six bookings — slots 0 through 5 — each bound to one of
the six videos, with a date range that covers today, and `status = confirmed`.

I want all six slots direct-sold and reporting, so I can check the play log has exactly six
rows per hour with the right booking and media ids.

Optionally also set `Network.fallbackMediaAssetId` to one of the creatives, so I can exercise
the house-creative path. Note the seed leaves it null, which is why that path has been easy
to miss.

## 5. Tell me when it is done

Report back with: the registration token, the six media asset ids and their content hashes,
and the six booking ids with their slot indices. I will compare those against what the device
downloads and what it reports back, so I need the exact values.
