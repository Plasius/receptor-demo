# Receptor

A Minta Média Kft. DOOH-rendszere: kampányok és képernyőnkénti slot-foglaltság
(6 slot × 10 mp, hálózatonként állítható), lejátszó-CMS az Android képernyőknek
(lejátszási lista, médiatár, távoli parancsok, lejátszási igazolás), pénzügy és
cash flow, Számlázz.hu-integrált számlázás, bérbeadói kifizetések.

**Először olvasd:** [docs/architecture.md](docs/architecture.md) — hol mi van, a
könnyen elrontható szabályok és a döntések naplója.

## Fejlesztői indítás

Előfeltétel: **Node.js 22 LTS** (a natív modulok, pl. `better-sqlite3`,
ezt igénylik — régebbi Node-dal `npm ci`/`npm install` figyelmeztetést ad,
és a build is elbukhat).

```bash
npm install
cp .env.example .env   # majd töltsd ki a titkos kulcsokat
npm run db:generate    # Prisma kliens legenerálása (kötelező az első indítás előtt)
npm run db:migrate
npm run db:seed
npm run dev
```

Nyisd meg: [http://localhost:3000](http://localhost:3000)

A példaadatokat a seed tölti be (két hálózat, öt kitalált helyszín, ügyfelek,
foglalások, számla-életciklus). Kitalált cash flow és feltételezések:
`npx tsx prisma/seed-cashflow.ts` és `npx tsx prisma/seed-assumptions.ts`.
Élő flotta a demóhoz (regisztráció, heartbeat, lejátszási napló a valódi
player API-n): `npx tsx scripts/demo-fleet.ts http://localhost:3000`.

### Belépés (seed-ből, fejlesztői jelszavak — ne használd élesben)

| Szerepkör | E-mail | Jelszó |
|---|---|---|
| Admin | `admin@example.hu` | `admin1234` |
| Pénzügy | `penzugy@example.hu` | `penzugy1234` |
| Operátor | `operator@example.hu` | `operator1234` |
| Megtekintő | `megtekinto@example.hu` | `megtekinto1234` |

## Tesztek

```bash
npm test
```

A tesztek egy elkülönített `prisma/test.db` SQLite adatbázison futnak (a
`tests/global-setup.ts` migrálja frissre minden futtatás előtt), a fejlesztői
adatbázist nem érintik.

## Build

```bash
npm run build
npm run start
```

## Modulok

| Terület | Útvonal |
|---|---|
| Áttekintés | `/dashboard` |
| Ügyfelek | `/ugyfelek` |
| Kampányok (+ Foglaltság fül, szabad helyek ellenőrzése) | `/kampanyok` |
| Helyszínek | `/helyszinek` |
| Cash flow / Pénzügy | `/penzugy` |
| Számlázz.hu | `/szamlazas` |
| Kampány kiszámlázás | `/kampany-szamlazas` |
| Bérbeadói kifizetések | `/kifizetesek` |
| Médiatár | `/mediatar` |
| Lejátszók (lista + térkép) | `/lejatszok` |
| Audit napló · Reklámadó · Beállítások | `/audit-naplo` · `/reklamado` · `/beallitasok` |

## Élesítés

Lásd: [DEPLOY.md](./DEPLOY.md) — systemd, Caddy, biztonsági mentés, frissítés a
`deploy/update.sh` szkripttel, staging-terv.

## Kód-konvenciók

A kód, az API-k, az adatbázis-séma és az új kódkommentek **angolul** vannak, a
felhasználói felület **magyarul** (`src/lib/hu.ts`). A magyar↔angol
szakszó-megfeleltetést és a konvenció részleteit lásd:
[`docs/glossary.md`](docs/glossary.md).

Az Android lejátszó és a Receptor közti interfész-szerződés:
[`docs/player-api.md`](docs/player-api.md).
