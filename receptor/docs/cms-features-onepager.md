# Receptor CMS — one-page feature checklist

Condensed from `docs/cms-features-checklist.md` (full traceability there) — player and
Receptor-server capabilities merged into one row per capability, dropping niche/cosmetic
items. CMS/playout scope only.

| Ref | Feature (EN) | Funkció (HU) | Priority | ☐ |
|---|---|---|---|---|
| | **Playback & sync** | **Lejátszás és szinkron** | | |
| 01 | Drift-free, network-synced, server-driven slot loop, configurable per network | Csúszásmentes, hálózatilag szinkron, szerver-vezérelt slothurok, hálózatonként konfigurálható | Must | ☐ |
| 02 | Round-robin rotation across multiple creatives per slot, resolved locally by the player on its own loop clock | Körforgó rotáció több kreatívval egy sloton, a lejátszó saját hurok-óráján helyben feloldva | Must | ☐ |
| 03 | Hardware-decoded H.264/H.265, portrait 4K output, seamless cuts, strict slot-length enforcement | Hardveres H.264/H.265 dekódolás, álló 4K kimenet, zökkenőmentes váltás, szigorú slothossz | Must | ☐ |
| 04 | House/fallback creative fills unsold or creative-less slots — black only as last resort | Saját (house) kreatív tölti ki az eladatlan/kreatív nélküli slotot; fekete csak végső esetben | Must | ☐ |
| 05 | Playlist switches only at a loop boundary, only once every file is downloaded and hash-verified | Adásrend-váltás csak hurokhatáron, csak ha minden fájl letöltve és hash-ellenőrizve | Must | ☐ |
| 06 | Offline resilience: keeps playing the last good loop through reboot/outage; catches up correctly, never inventing missed plays | Offline hibatűrés: kiesés/újraindítás után is a legutóbbi jó hurkot játssza; helyesen zárkózik fel | Must | ☐ |
| | **Content delivery** | **Tartalomletöltés** | | |
| 07 | Content-hash-addressed caching (SHA-256) on both player and server — a file already held is never re-fetched; resumable downloads | Tartalom-hash alapú (SHA-256) gyorsítótár mindkét oldalon — meglévő fájl nincs újra letöltve; folytatható letöltés | Must | ☐ |
| 08 | Stays under 10 GB/device/month with ~20× margin at current cadence — enforced by an automated test | 10 GB/eszköz/hó alatt marad, kb. 20× tartalékkal — automatikus teszt védi | Must | ☐ |
| 09 | Media library: upload validation (codec/resolution/fps/duration), usage tracking | Médiatár: feltöltési validáció (kodek/felbontás/fps/hossz), felhasználás-követés | Should | ☐ |
| | **Proof of play** | **Lejátszási igazolás** | | |
| 10 | Hourly, idempotent play log (device + slot + hour unique) — resubmission overwrites, never double-counts | Óránkénti, idempotens napló (eszköz+slot+óra egyedi) — újraküldés felülír, sosem duplázódik | Must | ☐ |
| 11 | Records the creative that actually aired, including mid-rotation; honest — no rows for unsold/empty slots | A ténylegesen leadott kreatívot rögzíti, rotáció közben is; nincs sor eladatlan/üres slotra | Must | ☐ |
| 12 | Survives crashes/outages, buffered on device; one bad entry never sinks the batch; server-corrected time so a tampered clock can't move evidence | Kiesést túlél, pufferelt; egy hibás tétel nem buktatja a csomagot; szerver-idő, órahamisítás ellen | Must | ☐ |
| 13 | Daily aggregation → permanent monthly billing/97%-guarantee totals; evidence pack exported before any purge | Napi összesítés → állandó havi számlázási/garancia-adat; bizonyítékcsomag export törlés előtt | Must | ☐ |
| 14 | Delivery run-rate alerting against the guarantee; never silently changes an invoice | Teljesítés-előrejelzés a garanciával szemben; sosem módosít csendben számlát | Must | ☐ |
| 15 | Client-facing PDF proof-of-play report, on demand | Ügyfélnek szóló PDF lejátszási-igazolás, igény szerint | Should | ☐ |
| | **Server link, pairing & fleet** | **Szerverkapcsolat, párosítás, flotta** | | |
| 16 | Heartbeat + playlist polling on a server-adjustable schedule; keeps playing through server problems | Szerverről állítható életjel- és adásrend-lekérdezés; szerverhiba alatt is játszik | Must | ☐ |
| 17 | Secure pairing: single-use token → hashed per-device secret; instant revocation | Biztonságos párosítás: egyszeri token → hashelt eszköztitok; azonnali visszavonás | Must | ☐ |
| 18 | Fleet view: online/offline, playlist freshness, clock drift, storage/memory, last error — one screen | Flottanézet: online/offline, adásrend-frissesség, óraeltérés, tárhely/memória, utolsó hiba | Must | ☐ |
| | **Kiosk & resilience** | **Kioszk és hibatűrés** | | |
| 19 | Boots straight into unattended playback after power loss; locked kiosk (no exit, no launcher) | Áramszünet után egyből felügyelet nélküli lejátszásba indul; zárolt kioszk | Must | ☐ |
| 20 | Self-healing watchdogs restart a dead app/service; frozen-screen detection | Önjavító felügyelet újraindítja a leállt appot/szolgáltatást; befagyás-észlelés | Must | ☐ |
| | **Provisioning & updates** | **Üzembe helyezés és frissítés** | | |
| 21 | One-command USB setup, no on-screen typing | Egyparancsos USB-s beállítás, nincs gépelés a képernyőn | Must | ☐ |
| 22 | Silent, staged remote updates (test units → % rollout → everyone), verified on locked units | Csendes, fokozatos távoli frissítés (teszt → részleges → teljes), zárolt egységen igazolva | Must | ☐ |
| 23 | Update integrity: hash + signing key + version checked; a build rejected 3× is dropped automatically | Frissítés-integritás: hash, aláírókulcs, verzió ellenőrzés; 3× elutasított build automatikusan kiesik | Must | ☐ |
| | **Programmatic & ownership** | **Programmatic és tulajdonjog** | | |
| 24 | Programmatic slot already modelled (schema/API) ahead of the Broadsign integration — falls back to house creative, not black | Programmatic slot már modellezve a Broadsign-integráció előtt — házi kreatívra esik vissza, nem feketére | Should | ☐ |
| 25 | Source code, signing key, and update server all ours — no vendor lock-in, no per-screen licence | Forráskód, aláírókulcs, frissítési szerver a miénk — nincs szállítói függés, nincs licenc | Should | ☐ |
| 26 | Documented API contract (`docs/player-api.md`) + automated test coverage on both sides | Dokumentált API-szerződés + automatizált tesztlefedettség mindkét oldalon | Should | ☐ |
