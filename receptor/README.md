# Receptor

A Minta Média Kft. vállalatirányítási rendszere: hálózatonkénti slot-alapú foglaltság
(6 slot × 10 mp, hálózatonként állítható), pénzügyi nyilvántartás és dashboard,
dokumentum-alapú AI-kinyerés (Gemini) szerződésekhez, és Számlázz.hu-integrált
számlázás.

## Fejlesztői indítás

```bash
npm install
cp .env.example .env   # majd töltsd ki a titkos kulcsokat
npm run db:migrate
npm run db:seed
npm run dev
```

Nyisd meg: [http://localhost:3000](http://localhost:3000)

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
