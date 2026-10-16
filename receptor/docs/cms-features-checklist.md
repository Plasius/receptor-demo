# Receptor CMS — combined feature checklist

Player-side features (Android app) plus Receptor's own CMS/signage-layer features —
**CMS/playout only**, business-management features (billing, contracts, sites, finance)
are out of scope here and remain tracked in `docs/Receptor_FMEA_RTM_1.xlsx`.

Priority: **Must · Kötelező** protects billing evidence, the 10 GB/month bandwidth cap, or
running with nobody on site. **Should · Ajánlott** is a strong advantage.

| Ref | Feature (EN) | Funkció (HU) | Priority | ☐ |
|---|---|---|---|---|
| | **Playback (player)** | **Lejátszás (lejátszó)** | | |
| PL-01 | Looping slot schedule from the server: fixed slot count and length (e.g. 6 × 10 s), 24/7 | Ismétlődő, slotos adásrend a szerverről: fix slotszám és -hossz (pl. 6 × 10 mp), 0–24 | Must | ☐ |
| PL-02 | Drift-free timing: every slot boundary is calculated from the loop start, so timing never slips | Csúszásmentes időzítés: minden slothatár a hurok kezdetéből számolódik, nem csúszik el | Must | ☐ |
| PL-03 | Network-wide sync: every screen in a network shows the same slot at the same second (content per slot can differ by screen, since bookings are per screen) | Hálózati szinkron: a hálózat minden képernyője ugyanabban a másodpercben ugyanazt a slotot mutatja (a slot tartalma képernyőnként eltérhet, mert a foglalás képernyőnkénti) | Must | ☐ |
| PL-04 | Round-robin rotation of several creatives in one slot, advancing each loop, identical on every screen | Körforgó kreatívok egy sloton belül, hurkonként váltva, minden képernyőn azonos sorrendben | Must | ☐ |
| PL-05 | Video and still images, hardware-decoded H.264 and H.265 (HEVC) | Videó és állókép, hardveres H.264 és H.265 (HEVC) dekódolás | Must | ☐ |
| PL-06 | Portrait 4K (2160 × 3840) output, rotation locked | Álló 4K (2160 × 3840) kimenet, zárolt elforgatással | Must | ☐ |
| PL-07 | Seamless cuts: next video pre-loaded, no black flash between slots | Zökkenőmentes váltás: a következő videó előtöltve, slotok között nincs fekete villanás | Should | ☐ |
| PL-08 | Strict slot length: an over-long creative is cut at slot end; a short one holds its last frame | Szigorú slothossz: a túl hosszú kreatív a slot végén vág, a rövid az utolsó képkockán áll | Must | ☐ |
| PL-09 | ~~House creative fills unsold slots~~ — dropped 2026-10-16: unsold slots are left out of the loop (it gets shorter); a placeholder is booked as a campaign | ~~Saját kreatív tölti ki az eladatlan slotot~~ — kivezetve: az eladatlan slot kimarad a hurokból; helyettesítőt kampányként foglalunk | — | — |
| PL-10 | Playlist changes applied only at a loop boundary, once every file is downloaded and verified | Adásrend-váltás csak hurokhatáron, ha minden fájl letöltve és ellenőrizve | Must | ☐ |
| PL-11 | Offline playback: keeps playing the last loop with no network, also after reboot | Offline lejátszás: hálózat nélkül is a legutóbbi hurkot játssza, újraindítás után is | Must | ☐ |
| PL-12 | Catch-up after a freeze: jumps to the correct slot; missed plays never replayed or invented | Felzárkózás fagyás után: a helyes slotra ugrik, kimaradt lejátszást nem pótol és nem talál ki | Should | ☐ |
| PL-13 | External display routing with hot-plug (monitor unplugged and reconnected) | Külső kijelzőre irányítás menet közbeni csatlakoztatással | Should | ☐ |
| | **Playout resolution (Receptor server)** | **Lejátszás-feloldás (Receptor szerver)** | | |
| CY-01 | Per-network configurable loop (slot count, slot length) — not a hardcoded 6×10s assumption; a second network with a different loop structure needs no code change | Hálózatonként konfigurálható hurok (slotszám, slothossz) — nem fix 6×10 mp feltételezés; új hálózat kódmódosítás nélkül felvehető | Must | ☐ |
| CY-02 | Playlist response shape deliberately mirrors Broadsign Air's `generate` endpoint, so the player runs one internal model and only swaps the source per slot | Az adásrend-válasz szándékosan a Broadsign Air generate végpontjának alakját tükrözi | Should | ☐ |
| CY-03 | Round-robin rotation membership and hold-length sent to the player for local, per-loop resolution; the playlist-version hash changes only when membership changes, never when the rotation cursor advances | Körforgó rotáció tagsága és tartási hossza a lejátszóhoz küldve, helyi feloldásra; a verzió-hash csak tagságváltáskor módosul | Must | ☐ |
| CY-04 | ~~Per-network house (fallback) creative~~ — dropped 2026-10-16 (see PL-09) | ~~Hálózatonkénti tartalék kreatív~~ — kivezetve (lásd PL-09) | — | — |
| CY-05 | Content served with `Range` support, `ETag` = content hash, long immutable cache — resumable downloads and correct re-download avoidance are a server contract, not just a client habit | Range-támogatással, ETag = tartalom-hash, hosszú, változtathatatlan cache-eléssel kiszolgált tartalom | Must | ☐ |
| | **Content delivery & bandwidth (player)** | **Tartalomletöltés és sávszélesség (lejátszó)** | | |
| BW-01 | Content cache by SHA-256 hash: a file already on the device is never downloaded again | SHA-256 alapú gyorsítótár: az eszközön lévő fájlt soha nem tölti le újra | Must | ☐ |
| BW-02 | Within budget: ~450 MB per screen per month in normal use, against a 10 GB cap | Kereten belül: normál működésben kb. 450 MB képernyőnként havonta, 10 GB-os korlát mellett | Must | ☐ |
| BW-03 | Budget enforced by an automated test (simulated month must stay under budget) | Automatikus teszt védi a keretet (szimulált hónapnak a kereten belül kell maradnia) | Should | ☐ |
| BW-04 | Integrity check: every download hash-verified before use; corrupt files discarded | Sértetlenség-ellenőrzés: minden letöltés hash-ellenőrzött, a sérült fájl törlődik | Must | ☐ |
| BW-05 | Resumable downloads (HTTP Range) after a dropped connection | Folytatható letöltés (HTTP Range) megszakadt kapcsolat után | Must | ☐ |
| BW-06 | Wi-Fi friendly: one download at a time, spread per device so screens don't pull at once | Wi-Fi-kímélő: egyszerre egy letöltés, eszközönként eltolva | Should | ☐ |
| BW-07 | Monthly transfer counters per device (bytes, requests, cache hits), kept across restarts | Havi forgalomszámláló eszközönként (bájt, kérés, találat), újraindítás után is megmarad | Should | ☐ |
| BW-08 | Automatic clean-up of unscheduled creatives; no slow full re-check at boot | Automatikus takarítás a nem ütemezett kreatívokból; indításkor nincs lassú teljes ellenőrzés | Should | ☐ |
| | **Media library (Receptor server)** | **Médiatár (Receptor szerver)** | | |
| CM-01 | Content-hash-addressed local storage (SHA-256); a file is stored once regardless of how many bookings reference it | Tartalom-hash alapú (SHA-256) helyi tárolás; egy fájl egyszer tárolódik, függetlenül attól, hány foglalás hivatkozik rá | Must | ☐ |
| CM-02 | Automatic technical probing on upload (codec, resolution, fps, duration) before a file can be bound to a slot | Automatikus technikai vizsgálat feltöltéskor (kodek, felbontás, fps, hossz), mielőtt egy fájl slothoz köthető | Must | ☐ |
| CM-03 | Media library admin view showing where each asset is actually used (which bookings/campaigns) | Médiatár admin nézet, amely megmutatja, hol van ténylegesen használva az adott fájl | Should | ☐ |
| | **Proof of play (player)** | **Lejátszási igazolás (lejátszó)** | | |
| PP-01 | Hourly play log per slot: play count, airtime, errors, booking and creative ID | Óránkénti lejátszási napló slotonként: lejátszásszám, adásidő, hibák, foglalás- és kreatívazonosító | Must | ☐ |
| PP-02 | Records the creative that actually aired, including rotating slots | A ténylegesen leadott kreatívot rögzíti, körforgó slotoknál is | Must | ☐ |
| PP-03 | Survives outages and crashes: logs buffered on device, uploaded when back online | Kiesést és összeomlást is túlél: a napló pufferelődik, visszatéréskor feltöltődik | Must | ☐ |
| PP-04 | Never double-counts: idempotent uploads, totals restated not added | Nincs dupla számolás: idempotens feltöltés, az összesítés felülíródik | Must | ☐ |
| PP-05 | Honest evidence: no play rows for unsold, programmatic or creative-less slots | Hiteles bizonyíték: eladatlan, programmatic vagy kreatív nélküli slotra nincs sor | Must | ☐ |
| PP-06 | Tamper-resistant hours: server-corrected time; changing device clock can't move plays | Manipulálhatatlan órák: szerverhez igazított idő, az eszköz órája nem mozdítja el | Must | ☐ |
| PP-07 | One bad entry doesn't sink the batch: it is isolated, the rest accepted | Egy hibás tétel nem buktatja a csomagot: kiválasztódik, a többi elfogadásra kerül | Should | ☐ |
| PP-08 | Local log capped (60 days) so failing uploads can't fill storage | Korlátozott helyi napló (60 nap), nem töltheti meg a tárhelyet | Should | ☐ |
| | **Proof-of-play evidence (Receptor server)** | **Lejátszási igazolás (Receptor szerver)** | | |
| CP-01 | Hourly play-log ingestion with a database-level idempotency constraint (device, slot, hour) — a resubmitted batch overwrites, never double-counts | Óránkénti lejátszási napló-fogadás adatbázis-szintű idempotencia-megszorítással | Must | ☐ |
| CP-02 | Per-entry rejection (bad hour, out-of-range slot, future timestamp) that never sinks the rest of the batch | Tételenkénti elutasítás, amely sosem buktatja a csomag többi részét | Must | ☐ |
| CP-03 | Daily aggregation job rolls raw hourly logs into permanent per-campaign, per-network monthly totals — the actual billing/97%-guarantee evidence | Napi összesítő job a nyers óránkénti naplókat állandó, kampányonkénti/hálózatonkénti havi összesítővé alakítja | Must | ☐ |
| CP-04 | One-click, content-hashed evidence pack export before any raw data is purged, so a dispute can never be met with "we deleted it" | Egykattintásos, tartalom-hash-elt bizonyítékcsomag export a nyers adat törlése előtt | Must | ☐ |
| CP-05 | Purge safety invariant: raw logs older than the retention window are only deleted for a month that already has both a monthly aggregate and an exported evidence pack | Törlés-biztonsági szabály: a régi nyers naplók csak akkor törlődnek, ha megvan hozzá az összesítő és az exportált bizonyítékcsomag is | Must | ☐ |
| CP-06 | Client-facing proof-of-play PDF report, generated on demand per campaign per month | Ügyfélnek szóló lejátszási-igazolás PDF jelentés, kampányonként/havonta igényelhető | Should | ☐ |
| | **Server link & monitoring (player)** | **Szerverkapcsolat és felügyelet (lejátszó)** | | |
| MO-01 | Heartbeat every 60 s: online, version, playlist, uptime, last error, clock offset | 60 mp-es életjel: online állapot, verzió, adásrend, üzemidő, utolsó hiba, óraeltérés | Must | ☐ |
| MO-02 | Playlist check every 5 min (server-adjustable); immediate fetch on signalled change | Adásrend-ellenőrzés 5 percenként (szerverről állítható); változáskor azonnali lekérés | Must | ☐ |
| MO-03 | Secure pairing: one-time token exchanged for per-device secret, stored encrypted | Biztonságos párosítás: egyszeri token eszközönkénti titokra cserélve, titkosítva tárolva | Must | ☐ |
| MO-04 | Keeps playing through server problems (revoked credentials, refusals, outages) | Szerverhiba alatt is játszik (visszavont hitelesítés, elutasítás, kiesés) | Must | ☐ |
| MO-05 | Polite retries: exponential back-off with random spread, capped | Kíméletes újrapróbálás: exponenciális várakozás véletlen szórással, korláttal | Should | ☐ |
| MO-06 | Hidden on-screen diagnostics in Hungarian (tap gesture) | Rejtett, magyar nyelvű diagnosztika a képernyőn (koppintással) | Should | ☐ |
| MO-07 | On-device rotating log files for incident analysis | Az eszközön forgó naplófájlok hibaelemzéshez | Should | ☐ |
| | **Device fleet & pairing (Receptor server)** | **Eszközflotta és párosítás (Receptor szerver)** | | |
| CD-01 | Single-use, expiring registration token issued per device from the admin UI, exchanged for a long-lived per-device secret | Egyszer használható, lejáró regisztrációs token eszközönként az admin felületről, hosszú élettartamú eszköztitokra cserélve | Must | ☐ |
| CD-02 | Device secret stored as SHA-256 hash, never plaintext; revocation is instant and needs no device-side action beyond re-registering | Az eszköztitok SHA-256 hash-ként tárolva, sosem nyílt szövegként; a visszavonás azonnali | Must | ☐ |
| CD-03 | Fleet view: online/offline/unregistered status derived from last-seen age, current vs. expected playlist version, clock drift, free storage/memory, last error — one screen, no separate health page | Flottanézet: online/offline/regisztrálatlan állapot, adásrend-frissesség, óraeltérés, szabad tárhely/memória, utolsó hiba — egy képernyőn | Must | ☐ |
| CD-04 | Reported hardware/resolution mismatch raises a data-quality exception rather than silently accepting or hard-rejecting registration | Az eltérő jelentett felbontás adatminőségi kivételt jelez, nem hallgatólagosan elfogadja vagy utasítja el a regisztrációt | Should | ☐ |
| | **Delivery monitoring (Receptor server)** | **Teljesítés-felügyelet (Receptor szerver)** | | |
| DM-01 | Daily run-rate projection per booking against the 97% delivery guarantee, raising a deadline with a named owner when a shortfall is projected | Napi teljesítés-előrejelzés a 97%-os garanciával szemben, felelőssel ellátott határidőt nyit alulteljesítés esetén | Must | ☐ |
| DM-02 | Delivery figures never silently alter an invoice — surfaced next to billing, the booking-driven invoice amount is untouched | A teljesítési adatok sosem módosítanak csendben egy számlát | Must | ☐ |
| | **Programmatic slot — Broadsign Air (Receptor server)** | **Programmatic slot — Broadsign Air (Receptor szerver)** | | |
| BS-01 | Programmatic slot modelled in schema/API (network-configurable index) even before the Broadsign integration is built, (an unfilled programmatic slot shows black; there is no house creative) | A programmatic slot már a séma/API szintjén modellezve van a Broadsign-integráció előtt is | Should | ☐ |
| BS-02 | Programmatic plays reported to Receptor's playlog for reconciliation only — Broadsign's own `confirm_playback` remains the authoritative proof-of-play for that slot | A programmatic lejátszások csak egyeztetés céljából kerülnek a Receptor naplójába | Should | ☐ |
| | **Kiosk & resilience (player)** | **Kioszk és hibatűrés (lejátszó)** | | |
| KR-01 | Boots straight into playback after a power cut, nobody present (before device unlock) | Áramszünet után egyből lejátszásba indul, felügyelet nélkül (feloldás előtt is) | Must | ☐ |
| KR-02 | Locked kiosk: can't exit the app; status bar and vendor home screen suppressed | Zárolt kioszk: nem lehet kilépni; állapotsor és gyári kezdőképernyő letiltva | Must | ☐ |
| KR-03 | Screen always on, portrait locked, automatic network time | Mindig bekapcsolt képernyő, zárolt álló mód, automatikus hálózati idő | Must | ☐ |
| KR-04 | Self-healing: layered watchdogs restart a dead app or service | Önjavító: többszintű felügyelet újraindítja a leállt alkalmazást vagy szolgáltatást | Must | ☐ |
| KR-05 | Frozen-screen detection even when the app looks healthy | Befagyott kép észlelése akkor is, ha az alkalmazás egészségesnek tűnik | Should | ☐ |
| KR-06 | Memory monitoring for long-running operation | Memóriafigyelés hosszú távú működéshez | Should | ☐ |
| KR-07 | Optional scheduled restart / weekly reboot, staggered (off by default) | Opcionális ütemezett újraindítás / heti reboot, eltolva (alapból kikapcsolva) | Should | ☐ |
| KR-08 | Reversible kiosk: unit returns to a normal device without factory reset | Visszafordítható kioszk: gyári visszaállítás nélkül normál eszközzé tehető | Should | ☐ |
| | **Provisioning & updates (player)** | **Üzembe helyezés és frissítés (lejátszó)** | | |
| PU-01 | One-command setup from a laptop over USB: server, token, Wi-Fi; no typing on screen | Egyparancsos beállítás laptopról USB-n: szerver, token, Wi-Fi; nincs gépelés a képernyőn | Must | ☐ |
| PU-02 | Wi-Fi from a file, so passwords stay out of shell history | Wi-Fi fájlból, hogy a jelszó ne kerüljön a parancselőzményekbe | Should | ☐ |
| PU-03 | Silent remote updates with nobody at the screen (verified on a locked unit) | Csendes távoli frissítés felügyelet nélkül (zárolt egységen igazolva) | Must | ☐ |
| PU-04 | Staged rollout: named test units → percentage of fleet → everyone | Fokozatos kiadás: tesztegységek → a flotta egy része → mindenki | Must | ☐ |
| PU-05 | Night install window (03:00–05:00, staggered), hotfix override | Éjszakai telepítési ablak (03:00–05:00, eltolva), sürgős javításnál felülbírálható | Should | ☐ |
| PU-06 | Update safety: hash, signing key, package, version checked; build refused 3× is dropped | Frissítésbiztonság: hash, aláírókulcs, csomag, verzió ellenőrzés; 3× elutasított build kimarad | Must | ☐ |
| PU-07 | Updates hosted on our own server; no third-party store or cloud account | Frissítések a saját szerveren; nincs külső áruház vagy felhőfiók | Should | ☐ |
| PU-08 | No Google services required: runs on plain Android 11+ (AOSP) hardware | Nem kell Google-szolgáltatás: sima Android 11+ (AOSP) hardveren fut | Should | ☐ |
| | **Ownership & engineering (both)** | **Tulajdonjog és minőség (mindkettő)** | | |
| EQ-01 | Source code and signing key owned by us: no vendor lock-in, no per-screen licence | Forráskód és aláírókulcs a miénk: nincs szállítói függés, nincs képernyőnkénti licenc | Should | ☐ |
| EQ-02 | Documented API contract between player and Receptor (`docs/player-api.md`), plus a written decision log | Dokumentált API-szerződés a lejátszó és a Receptor között, írásos döntési naplóval | Should | ☐ |
| EQ-03 | Automated test suite: timing, bandwidth, evidence, updates (player) and Vitest coverage for playlist resolution, rotation, idempotency, retention (Receptor server) | Automatizált tesztkészlet: időzítés, sávszélesség, bizonyíték, frissítés (lejátszó), valamint adásrend-feloldás, rotáció, idempotencia, megőrzés (Receptor szerver) | Should | ☐ |
| EQ-04 | Hungarian operator scripts and guides for setup, release, decommissioning | Magyar operátori scriptek és útmutatók beállításhoz, kiadáshoz, kivezetéshez | Should | ☐ |
