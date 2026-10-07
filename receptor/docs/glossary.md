# Glossary & language conventions

## Language conventions

Receptor is a Hungarian-language product with an English codebase. The split is
deliberate and consistent:

| Layer | Language | Where |
|---|---|---|
| Identifiers — models, fields, functions, types, variables | **English** | everywhere |
| API routes, JSON payloads, protocol field names | **English** | `src/app/api/**` |
| Database schema (tables, columns, enum-like string values) | **English** | `prisma/schema.prisma` |
| Code comments and technical docs | **English** in new code | see note below |
| User-visible UI strings | **Hungarian**, centralised | `src/lib/hu.ts` |
| URL paths | **Hungarian** | `/foglaltsag`, `/kampanyok`, `/lejatszok` … |
| Operator-facing docs and shell scripts | **Hungarian** | `DEPLOY.md`, `deploy/*.sh` |

**Note on existing comments.** Code written before this convention has Hungarian
doc-comments. Those are left as they are — a mechanical translation pass would
produce a large, risky diff across verified code for no functional gain. New code
uses English comments. This glossary bridges the two so a reader of either
language can follow both halves.

**Why URLs stay Hungarian.** They are part of the user interface — operators read,
bookmark and share them. Renaming them would be a UI change disguised as a
refactor, and would break existing bookmarks.

---

## Domain glossary (Hungarian → English)

### Sites, landlords, contracts

| Hungarian | English | Notes |
|---|---|---|
| helyszín | site / location | `Location` model. A physical venue hosting screens. |
| bérbeadó | landlord | `Landlord`. Owns the venue; we pay them rent. |
| keretszerződés | framework contract | `FrameworkContract` (KER). Belongs to a *landlord*, not a network. |
| egyedi szerződés | individual (site) agreement | `LocationAgreement` (VALL). One per site. |
| bérleti díj | rent | Accrued monthly per active site, pro-rated for part months. |
| hosszabbítási határidő | extension cut-off date | `FrameworkContract.extensionCutoffDate` |
| pótlólagos helyszín | alternative site | Claim raised against the landlord when a site closes. |
| kifizetési kör | payment run | `LandlordPayment`. One landlord + one month. |

### Advertising, campaigns, inventory

| Hungarian | English | Notes |
|---|---|---|
| hálózat | network | `Network`. A group of sites sharing one loop geometry (slot count and length). |
| foglaltság | slot availability / occupancy | The `/foglaltsag` module. |
| foglalás / kampány | campaign (booking) | `Campaign`. One and the same: one client's spot per loop on a chosen set of screens of one network for a date range. Each screen gets its own slot (`CampaignScreen`). Two spots = two campaigns. Billed monthly in advance, pro rata by days on air. |
| képernyő (foglalásban) | screen | `Location`, labelled by its device code (e.g. `DEMO-01-1`). The unit a booking is sold on. |
| foglaltság (ellenőrzés) | availability | Slots free on a screen for the *whole* requested period. The Foglaltság › Foglaltság tab. |
| ügyfél | client / advertiser | `Client` |
| slot | slot | Same word in both languages. |
| hurok | loop | The full playout cycle: `slotCount × slotDurationSec`. |
| kreatív | creative | The advertisement video or image itself. |
| kreatív-ellenőrzés | creative validation | Resolution / format / codec / fps / duration check. |
| médiatár | media library | `MediaAsset`. The `/mediatar` module. |
| körbeforgás | rotation / round-robin | `BookingMedia`. Several creatives sharing one slot, cycling in turn. |
| lejátszó | player | The Android app, and the `Device` running it. |
| eszköz | device | `Device`. The physical screen. |
| adáslista | broadcast list | The resolved per-slot list for one day. |
| közzététel | publication | First actual play date; drives the invoice performance date. |
| igazoló kép | proof image | Photo sent to the client as manual proof of play. |

### Finance, billing, tax

| Hungarian | English | Notes |
|---|---|---|
| pénzügy | finance | The `/penzugy` module. |
| bevétel / kiadás | income / expense | `FinanceEntry.type` |
| fedezet | margin / contribution | Revenue minus cost. |
| számla | invoice | `Invoice` |
| számlázás | invoicing | The `/szamlazas` module. |
| kintlévőség | receivable | Issued but unpaid invoice. |
| écsökkenés / amortizáció | depreciation / amortisation | Straight-line, from `DeviceCapex`. |
| beruházás | capital expenditure (CAPEX) | `DeviceCapex` |
| ismétlődő költség | recurring cost | `RecurringCostTemplate` |
| áfa | VAT | Default 27%. |
| reklámadó | advertising tax | Hungarian sector tax on publication revenue. |
| társasági adó (TAO) | corporate income tax | |
| szocho | social contribution tax | |
| éves beszámoló | annual report | Statutory filing. |

### Governance

| Hungarian | English | Notes |
|---|---|---|
| határidő | deadline | `Deadline`. Generic engine, always has a named owner. |
| megfelelés | compliance | The `/megfeleles` module. |
| 4-szem elv | four-eyes principle | Approver must differ from creator. |
| jóváhagyás | approval | |
| audit napló | audit log | `AuditLog`. Append-only. |
| adatminőség | data quality | Weekly exception report. |
| törzsadat | master data | The `/torzsadatok` module. |

### Roles

| Hungarian | English |
|---|---|
| adminisztrátor | admin |
| pénzügy | finance |
| operátor | operator |
| megtekintő | viewer |

---

## Abbreviations from the source contracts

These appear in code comments and in `docs/Receptor_FMEA_RTM_1.xlsx`:

| Code | Meaning |
|---|---|
| KER | Keretszerződés — the framework contract with a landlord |
| VALL | Vállalkozási szerződés — the advertiser contract |
| KONYV | Könyvelés — accounting obligations |
| JOGI | Jogi — legal obligations |
| REQ-Mx-yy | Requirement yy in module x of the RTM |
| FM-nn | Failure mode nn in the FMEA |
