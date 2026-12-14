# Minta Média platform: Receptor CMS + Android player

**The system that runs a digital-out-of-home (DOOH) advertising network in Budapest**, built from scratch in four months with two parallel Claude Code sessions, and in production on 25 screens since autumn 2026.

- **[`receptor/`](receptor/)**: the server. Campaign booking, a player CMS, proof of play, invoicing, cash flow, landlord payouts, partner portals and fleet monitoring. Next.js · TypeScript · Prisma.
- **[`player/`](player/)**: the Android app on every screen. It caches creatives, plays a fixed-timing loop 24/7, reports health every minute and proof of play every hour. Kotlin · Media3 · Room.

![Receptor dashboard with the demo network](docs/screenshots/receptor-dashboard.png)

> **Portfolio copy.** The full commit history is kept (311 commits, Aug–Dec 2026), but every real client, site, address, coordinate, server and financial figure has been replaced with fiction throughout the history. Deployment scripts, security notes and operations documents are removed, so some internal links point to files that are not here.

## Screens

| Players: live fleet status | Campaigns: booking, proof of play |
|---|---|
| ![Players](docs/screenshots/receptor-players.png) | ![Campaigns](docs/screenshots/receptor-campaigns.png) |
| **Cash flow: monthly plan, editable by prompt** | **Sites, landlords and rent** |
| ![Cash flow](docs/screenshots/receptor-cashflow.png) | ![Locations](docs/screenshots/receptor-locations.png) |
| **Media library: uniform playback copies** | **Audit log: every change, by whom** |
| ![Media](docs/screenshots/receptor-media.png) | ![Audit log](docs/screenshots/receptor-audit.png) |

The UI is Hungarian (the operators' language). Code, schema and comments are English.

## Architecture

```mermaid
flowchart LR
  subgraph Screens["25 Android screens (player/)"]
    P1[Player app<br/>Kotlin · Media3 · Room]
  end
  subgraph Server["One Node process (receptor/)"]
    API[Player API<br/>register · playlist · heartbeat · playlog · media]
    UI[Operator CMS<br/>Next.js App Router · server actions]
    JOBS[In-process scheduler<br/>invoicing · alerts · aggregates · reports]
    DB[(SQLite via Prisma 7)]
    API --> DB
    UI --> DB
    JOBS --> DB
  end
  P1 -- "heartbeat every 60 s<br/>playlog hourly" --> API
  API -- "playlist + commands<br/>(screenshot, volume, reboot)" --> P1
  UI -- "invoices" --> SZ[Számlázz.hu]
  JOBS -- "alerts" --> MAIL[E-mail + Web Push]
  UI -- "cash-flow edits by prompt" --> GEM[Gemini]
  OP((Operators · phone PWA)) --> UI
  PART((Partners' portal)) --> UI
```

**Things that matter here and are easy to get wrong**, each guarded by tests or a rule in the docs:

- **Never re-download a creative.** The player's cache is keyed on `contentHash`. Correct behaviour costs ~255 MB per screen per month against a 10 GB mobile budget, while a client that re-fetches on every poll costs ~100× that, invisibly. `MediaCacheContractTest` fails the build if it regresses.
- **Proof of play is evidence.** Logs are hourly per (screen, slot, hour), and delivered = `playCount − errorCount` everywhere, so failed plays are never hidden from paying advertisers.
- **Device credentials are permanent.** A lost key means a site visit, so no migration or clean-up may touch them, and every deploy diffs them against a backup.
- **Uniform playback copies.** Every video is re-encoded once to 1080×1920, 30 fps, H.264, so the screens' hardware decoder never re-initialises between slots (the cause of two real playback failures).
- **Self-checking fleet.** After a power cut or outage, Receptor takes two screenshots, compares frames with ffmpeg, and reboots a frozen screen. Uptime is tracked in 5-minute blocks, and a theft alert fires when a screen calls home from a never-seen network provider.

## How it was built: two agent sessions, one contract

```mermaid
sequenceDiagram
  participant O as Operator (me)
  participant R as Claude session: Receptor
  participant P as Claude session: Player
  O->>R: task + acceptance criteria
  R->>R: change server, tests, update docs/player-api.md (dated changelog)
  R-->>P: "contract changed, re-sync your copy"
  P->>P: copy contract byte-identical, implement, tests
  P-->>O: release candidate
  O->>P: "go" (only in that session's own chat)
  P->>P: canary on one screen, then fleet
  O->>O: verify on real screens (screenshots, play logs)
```

I ran the project as the human in the loop. Two Claude Code sessions worked in parallel, one per repository. Neither edited the other's code. They coordinated through one source of truth, [`receptor/docs/player-api.md`](receptor/docs/player-api.md), which the player keeps as a byte-identical copy.

The working rules I set, which live in the repos so every new session inherits them:

- **The docs are the memory.** [`receptor/docs/architecture.md`](receptor/docs/architecture.md) ("a one-page map for whoever, human or AI, picks up the code next") and [`player/docs/decisions.md`](player/docs/decisions.md) (65 numbered decisions with their reasons) are updated in the same commit as the change.
- **Humans approve what is irreversible.** No deploy, release, reboot or fleet command without my explicit go, and a go relayed by the other session does not count.
- **"Done" means verified.** Screenshots beat logs: a screen was once black for 20 hours while its play logs looked full. A `0` from a check may mean the check never ran, so print a positive control first.
- **Tests guard the rules the code can't explain.** 60 server test files (vitest) and 59 player test files (JUnit, Robolectric) cover the contract, caching, permissions (a read-only role is enforced server-side, with a test that fails when a new action forgets the check) and billing maths.

## Quick start (demo data)

**Receptor** needs Node.js 22+.

```bash
cd receptor
npm install
cat > .env <<EOF
DATABASE_URL="file:./prisma/dev.db"
SESSION_SECRET="$(openssl rand -base64 32)"
SETTINGS_ENCRYPTION_KEY="$(openssl rand -base64 32)"
INVOICE_PROVIDER="mock"
STORAGE_ROOT="./storage"
EOF
npm run db:generate && npm run db:migrate && npm run db:seed
npx tsx prisma/seed-cashflow.ts && npx tsx prisma/seed-assumptions.ts   # fictional finances
npm run dev                                                              # http://localhost:3000
```

Log in as `admin@example.hu` / `admin1234` (demo seed only). Then bring the demo screens online through the real player API, from a second terminal:

```bash
npx tsx scripts/demo-fleet.ts http://localhost:3000
```

Run the tests with `npm test`.

**Player** needs JDK 17–21 and the Android SDK (platform 34).

```bash
cd player
./gradlew test             # unit tests (JVM + Robolectric)
./gradlew assembleDebug    # debug APK
```

The server address and registration token are set when a screen is provisioned (`provisioning/flotta.sh --szerver …`).

## Stack

| | |
|---|---|
| **Server** | Next.js 16 (App Router) · React 19 · TypeScript · Prisma 7 + SQLite · zod 4 · Tailwind v4 + Base UI · pdfkit / docx / pptxgenjs for client reports · ffmpeg · Web Push · vitest |
| **Player** | Kotlin · Android 11 signage hardware (RK3566, 2160×3840 portrait) · Media3 ExoPlayer · Room · Retrofit + OkHttp · kotlinx.serialization · Hilt · WorkManager · JUnit + Truth + Robolectric |
| **Size** | ~32k lines of TypeScript, ~20k lines of Kotlin, 61 database migrations |
| **Built with** | Claude Code (two parallel sessions), GitHub |
