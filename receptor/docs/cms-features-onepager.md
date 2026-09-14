# Receptor CMS — one-page feature checklist

Reduced to what actually matters for this deployment. Full traceability for the dropped
items stays in `docs/cms-features-checklist.md`.

| Ref | Feature (EN) | Funkció (HU) | Priority | ☐ |
|---|---|---|---|---|
| 01 | Play tracking: hourly, per-slot record of what aired and how many times — survives offline periods and crashes, never double-counted | Lejátszás-követés: óránkénti, slotonkénti napló arról, mi ment és hányszor — kiesést és összeomlást túlél, sosem duplázódik | Must | ☐ |
| 02 | Round-robin rotation across multiple creatives per slot, resolved locally by the player on its own loop clock | Körforgó rotáció több kreatívval egy sloton, a lejátszó saját hurok-óráján helyben feloldva | Must | ☐ |
| 03 | 4K (2160 × 3840) portrait video/image playback support | 4K (2160 × 3840) álló videó/kép lejátszás támogatás | Must | ☐ |
| 04 | Offline resilience: keeps playing the last good loop through reboot/outage; catches up correctly afterward, never inventing missed plays | Offline hibatűrés: kiesés/újraindítás után is a legutóbbi jó hurkot játssza; helyesen zárkózik fel, kimaradt lejátszást nem talál ki | Must | ☐ |
| 05 | App automatically restarts itself if it crashes | Az app összeomlás esetén automatikusan újraindul | Must | ☐ |
| 06 | Heartbeat: is the device online, and what's currently playing | Életjel: online-e az eszköz, és mi megy éppen rajta | Must | ☐ |
| 07 | Programmatic capability (SSP-filled slot) | Programmatic képesség (SSP által kitöltött slot) | Should | ☐ |

**Open question — screen grouping:** worth a feature to group screens so they play the same
creative in sync (a coordinated multi-screen takeover)? Flagging rather than adding outright —
it doesn't sit naturally under *programmatic* (that's SSP real-time bidding; this is closer to
a direct-sold, multi-screen booking). The CMS side would be small (resolve the same slot
content to every screen in a named group); *which* screens belong to a group is more of a
booking/campaign concept, i.e. business-management scope. Say the word and I'll size it
properly instead of guessing at where it belongs.

**Not a checklist item — pricing:** "source code / signing key ownership, no vendor lock-in,
no per-screen licence" was on the longer list as a feature; it's really a commercial/pricing
question, not something to check off here.
