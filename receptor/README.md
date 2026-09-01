# Receptor

A Minta Média Kft. vállalatirányítási rendszere: hálózatonkénti slot-alapú foglaltság
(6 slot × 10 mp, hálózatonként állítható), pénzügyi nyilvántartás és dashboard,
dokumentum-alapú AI-kinyerés (Gemini) szerződésekhez, és Számlázz.hu-integrált
számlázás.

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

A repó tartalmazza a `prisma/dev.db` fájlt a teljes példaadat-készlettel
(két hálózat, öt helyszín, ügyfelek, foglalások, számla-életciklus) — a
fenti `db:migrate`/`db:seed` lépések ez esetben csak ellenőrzik/frissítik
(a seed idempotens), nem kötelezőek egy friss klónnál, de nem is árt lefuttatni.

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
| Dashboard | `/dashboard` |
| Foglaltság (slot-naptár) | `/foglaltsag` |
| Pénzügy | `/penzugy` |
| Dokumentumok (AI-kinyerés) | `/dokumentumok` |
| Számlázás | `/szamlazas` |
| Törzsadatok | `/torzsadatok` |
| Beállítások | `/beallitasok` |

## Élesítés

Lásd: [DEPLOY.md](./DEPLOY.md) — systemd, Caddy, biztonsági mentés, Docker nélküli
otthoni szerveres telepítéshez.

## Kód-konvenciók

A kód, az API-k, az adatbázis-séma és az új kódkommentek **angolul** vannak, a
felhasználói felület **magyarul** (`src/lib/hu.ts`). A magyar↔angol
szakszó-megfeleltetést és a konvenció részleteit lásd:
[`docs/glossary.md`](docs/glossary.md).

Az Android lejátszó és a Receptor közti interfész-szerződés:
[`docs/player-api.md`](docs/player-api.md).
