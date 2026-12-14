/**
 * Kezdő adatok: felhasználók, két hálózat helyszínekkel és eszköz-darabszámmal,
 * ügyfelek, költségkategóriák, ismétlődő költség-sablonok (és az azokból
 * generált tételek pár hónapra visszamenőleg), foglalások, bevételi tételek,
 * valamint kampány/számla példák a teljes életciklus bemutatására (lezárt és
 * kifizetett; folyamatban, számla-vázlattal ami kiállításra vár; kiállítva
 * de kifizetetlen kintlévőség; és a szerződéskötés korai fázisában lévő,
 * még számlázatlan eset).
 *
 * Szándékosan NEM tartalmaz Document-példát: a modul lényege a valódi
 * fájl-feltöltés + AI-kinyerés, ami mock adatként nem ad hozzá semmit, és
 * fájlt sem akarunk feleslegesen tárolni.
 *
 * Futtatás: npm run db:seed
 */
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../src/generated/prisma/client";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { deflateSync, crc32 } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL ?? "file:./prisma/dev.db",
});
const prisma = new PrismaClient({ adapter });

const DAY = 24 * 60 * 60 * 1000;
function utcDate(y: number, m0: number, d: number): Date {
  return new Date(Date.UTC(y, m0, d));
}
function monthsAgo(base: Date, n: number): Date {
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - n, 1));
}

async function main() {
  const now = new Date();

  // ── Felhasználók ──────────────────────────────────────────────────────
  const admin = await prisma.user.upsert({
    where: { email: "admin@example.hu" },
    update: {},
    create: {
      email: "admin@example.hu",
      name: "Admin",
      passwordHash: await bcrypt.hash("admin1234", 12),
      role: "admin",
    },
  });

  const operatorUser = await prisma.user.upsert({
    where: { email: "operator@example.hu" },
    update: {},
    create: {
      email: "operator@example.hu",
      name: "Operátor Béla",
      passwordHash: await bcrypt.hash("operator1234", 12),
      role: "operator",
    },
  });

  const viewerUser = await prisma.user.upsert({
    where: { email: "megtekinto@example.hu" },
    update: {},
    create: {
      email: "megtekinto@example.hu",
      name: "Megtekintő Éva",
      passwordHash: await bcrypt.hash("megtekinto1234", 12),
      role: "viewer",
    },
  });

  console.log("Felhasználók:", [admin, operatorUser, viewerUser].map((u) => u.email).join(", "));

  // ── Eszköztípusok ─────────────────────────────────────────────────────
  const screenType = await prisma.deviceType.upsert({
    where: { name: "Képernyő" },
    update: {},
    create: {
      name: "Képernyő",
      description: "Fali / álló digitális képernyő",
      allowedFormats: "mp4,mov",
      maxDurationSec: 60,
    },
  });
  const totemType = await prisma.deviceType.upsert({
    where: { name: "Totem" },
    update: {},
    create: {
      name: "Totem",
      description: "Szabadon álló totemoszlop",
      allowedFormats: "mp4",
      maxDurationSec: 30,
    },
  });

  // ── Hálózatok ─────────────────────────────────────────────────────────
  const demobox = await prisma.network.upsert({
    where: { name: "Demobox" },
    update: {},
    create: {
      name: "Demobox",
      description: "A MINTA MÉDIA KFT. elsődleges DOOH hálózata — budapesti aluljárók",
      slotCount: 6,
      slotDurationSec: 10,
      active: true,
    },
  });

  const mallscreen = await prisma.network.upsert({
    where: { name: "Mallscreen" },
    update: {},
    create: {
      name: "Mallscreen",
      description: "Bevásárlóközponti kijelzőhálózat",
      slotCount: 4,
      slotDurationSec: 15,
      active: true,
    },
  });

  // ── Helyszínek + egyedi eszköz-nyilvántartás ─────────────────────────
  async function upsertLocation(
    id: string,
    networkId: string,
    name: string,
    address: string,
    screens: number,
    totems: number,
  ) {
    const location = await prisma.location.upsert({
      where: { id },
      update: {},
      create: { id, networkId, name, city: "Budapest", address, status: "active", openedAt: new Date() },
    });
    const slug = id.replace("seed-", "").replace(/[^a-zA-Z0-9]+/g, "").toUpperCase().slice(0, 6);
    for (let i = 1; i <= screens; i++) {
      const assetId = `${slug}-SCR-${String(i).padStart(2, "0")}`;
      await prisma.device.upsert({
        where: { assetId },
        update: {},
        create: {
          assetId,
          locationId: location.id,
          deviceTypeId: screenType.id,
          // 55" portrait 4K — the physical fleet. Creative validation compares
          // uploads against this, so a wrong value here rejects valid creatives.
          resolutionWidth: 2160,
          resolutionHeight: 3840,
          active: true,
        },
      });
    }
    for (let i = 1; i <= totems; i++) {
      const assetId = `${slug}-TOT-${String(i).padStart(2, "0")}`;
      await prisma.device.upsert({
        where: { assetId },
        update: {},
        create: {
          assetId,
          locationId: location.id,
          deviceTypeId: totemType.id,
          resolutionWidth: 2160,
          resolutionHeight: 3840,
          active: true,
        },
      });
    }
    return location;
  }

  const locAlfa = await upsertLocation(
    "seed-Alfa aluljáró",
    demobox.id,
    "Alfa aluljáró",
    "1055 Budapest, Alfa tér (aluljáró, Bodza út felőli bejárat)",
    1,
    1,
  );
  const locBeta = await upsertLocation(
    "seed-Béta tér",
    demobox.id,
    "Béta tér",
    "1052 Budapest, Béta tér (aluljáró, metró felőli bejárat)",
    1,
    0,
  );
  const locGamma = await upsertLocation(
    "seed-Gamma tér",
    demobox.id,
    "Gamma tér",
    "1053 Budapest, Gamma tér (aluljáró, metró-átszállócsomópont)",
    2,
    0,
  );
  const locKelet = await upsertLocation(
    "seed-Kelet Pláza",
    mallscreen.id,
    "Kelet Pláza",
    "1087 Budapest, Margaréta út 9. (főbejárat)",
    2,
    0,
  );
  const locNyugat = await upsertLocation(
    "seed-NyugatCenter",
    mallscreen.id,
    "Nyugat City Center",
    "1062 Budapest, Bodza út 1-3. (mozi felőli szárny)",
    1,
    1,
  );

  // ── Eszköz-beruházás (CAPEX) példa — REQ-M2-02 ───────────────────────
  const alfaScreen = await prisma.device.findFirstOrThrow({
    where: { locationId: locAlfa.id, deviceTypeId: screenType.id },
  });
  await prisma.deviceCapex.upsert({
    where: { id: "seed-capex-alfa-screen" },
    update: {},
    create: {
      id: "seed-capex-alfa-screen",
      deviceId: alfaScreen.id,
      purchaseMinor: 1_800_000_00,
      installationMinor: 150_000_00,
      cablingMinor: 80_000_00,
      ancillaryMinor: 0,
      usefulLifeMonths: 60,
      purchaseDate: utcDate(2024, 9, 1),
      notes: "Kijelző + tartókonzol + telepítés (2024. szeptember).",
    },
  });

  // ── Bérbeadók + keret- és egyedi szerződések ─────────────────────────
  // Demobox mindhárom helyszíne EGY bérbeadóhoz tartozik ("Demo Box") —
  // ez a hálózat sajátossága, nem a modell megkötése. A Mallscreen két
  // helyszíne viszont KÜLÖNBÖZŐ bérbeadóktól van bérelve, hogy ez a valós
  // eset (egy hálózaton belül több bérbeadó) is látszódjon a törzsadatok
  // között.
  const landlordDemoBox = await prisma.landlord.upsert({
    where: { id: "seed-landlord-demobox" },
    update: {},
    create: {
      id: "seed-landlord-demobox",
      name: "Demo Box Kft.",
      taxId: "13579246-2-41",
      address: "1051 Budapest, Példa utca 1.",
      contactName: "Kiss Béla",
      contactEmail: "bela.kiss@demobox.hu",
      contactPhone: "+36 30 111 2233",
    },
  });
  const landlordArena = await prisma.landlord.upsert({
    where: { id: "seed-landlord-kelet" },
    update: {},
    create: {
      id: "seed-landlord-kelet",
      name: "Kelet Pláza Ingatlan Kft.",
      taxId: "24681357-2-42",
      address: "1087 Budapest, Margaréta út 9.",
      contactName: "Varga Eszter",
      contactEmail: "eszter.varga@keletplaza.hu",
    },
  });
  const landlordNyugat = await prisma.landlord.upsert({
    where: { id: "seed-landlord-nyugatcenter" },
    update: {},
    create: {
      id: "seed-landlord-nyugatcenter",
      name: "Nyugat Ingatlan Zrt.",
      taxId: "97531864-2-44",
      address: "1062 Budapest, Bodza út 1-3.",
      contactName: "Molnár Gábor",
      contactEmail: "gabor.molnar@nyugatcenter.hu",
    },
  });

  // A Demo Box keretszerződés hosszabbítási határideje szándékosan a
  // közeljövőben van, hogy a /hataridok oldal ne üresen induljon —
  // ez adja a "tier 2/3" (heti/napi) eszkalációs példát.
  const fcDemoBox = await prisma.frameworkContract.upsert({
    where: { id: "seed-fc-demobox" },
    update: {},
    create: {
      id: "seed-fc-demobox",
      landlordId: landlordDemoBox.id,
      startDate: utcDate(2024, 8, 1),
      defaultRentMinor: 30_000_00,
      defaultPaymentTermDays: 15,
      notes: "Keretszerződés — budapesti aluljárók (Alfa, Béta tér, Gamma tér).",
    },
  });
  const fcArena = await prisma.frameworkContract.upsert({
    where: { id: "seed-fc-kelet" },
    update: {},
    create: {
      id: "seed-fc-kelet",
      landlordId: landlordArena.id,
      startDate: utcDate(2025, 2, 1),
      defaultRentMinor: 45_000_00,
      defaultPaymentTermDays: 15,
    },
  });
  const fcNyugat = await prisma.frameworkContract.upsert({
    where: { id: "seed-fc-nyugatcenter" },
    update: {},
    create: {
      id: "seed-fc-nyugatcenter",
      landlordId: landlordNyugat.id,
      startDate: utcDate(2025, 5, 1),
      defaultRentMinor: 38_000_00,
      defaultPaymentTermDays: 15,
    },
  });

  // Each site falls under its landlord's framework contract (uniform monthly rent).
  for (const [locationId, frameworkContractId] of [
    [locAlfa.id, fcDemoBox.id],
    [locBeta.id, fcDemoBox.id],
    [locGamma.id, fcDemoBox.id],
    [locKelet.id, fcArena.id],
    [locNyugat.id, fcNyugat.id],
  ]) {
    await prisma.location.update({ where: { id: locationId }, data: { frameworkContractId } });
  }

  console.log("Bérbeadók és keretszerződések létrehozva.");

  console.log("Hálózatok és helyszínek létrehozva.");

  // ── Ügyfelek ──────────────────────────────────────────────────────────
  const clientKavezo = await prisma.client.upsert({
    where: { id: "seed-client-1" },
    update: {},
    create: {
      id: "seed-client-1",
      name: "Minta Kávézó Kft.",
      taxId: "12345678-2-42",
      contactName: "Kovács Anna",
      email: "anna@mintakavezo.hu",
      address: "1061 Budapest, Andrássy út 10.",
    },
  });

  const clientAurora = await prisma.client.upsert({
    where: { id: "seed-client-2" },
    update: {},
    create: {
      id: "seed-client-2",
      name: "Aurora Divatház Kft.",
      taxId: "23456789-2-41",
      contactName: "Nagy Péter",
      email: "peter@auroradivat.hu",
      address: "1075 Budapest, Károly körút 3.",
      billingName: "Aurora Divatház Kft.",
    },
  });

  const clientZoldkert = await prisma.client.upsert({
    where: { id: "seed-client-3" },
    update: {},
    create: {
      id: "seed-client-3",
      name: "Zöld Kert Kertészet Kft.",
      taxId: "34567890-2-13",
      contactName: "Tóth Judit",
      email: "judit@zoldkert.hu",
      address: "2040 Budaörs, Kertész utca 5.",
    },
  });

  const clientPixel = await prisma.client.upsert({
    where: { id: "seed-client-4" },
    update: {},
    create: {
      id: "seed-client-4",
      name: "Pixel Digital Ügynökség Kft.",
      taxId: "45678901-2-44",
      contactName: "Szabó Márk",
      email: "mark@pixeldigital.hu",
      address: "1132 Budapest, Bodza út 22-24.",
    },
  });

  console.log("Ügyfelek létrehozva.");

  // ── Foglalások + hozzájuk tartozó bevétel ────────────────────────────
  // Booking.screens: which screens (locations) play the spot, and in which slot.
  const onScreens = (locations: { id: string }[], slotIndex: number) => ({
    create: locations.map((l) => ({ locationId: l.id, slotIndex })),
  });
  const demoboxScreens = [locAlfa, locBeta, locGamma];
  const mallscreenScreens = [locKelet, locNyugat];

  // 1) Gyors, kézi foglalás szerződés nélkül (a jelenlegi funkció szerint a
  //    bevételt ilyenkor kézzel kell rögzíteni a Pénzügy modulban — ezt itt
  //    szimuláljuk egy hozzá kötött FinanceEntry-vel).
  const quickBookingStart = utcDate(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const quickBookingEnd = utcDate(now.getUTCFullYear(), now.getUTCMonth(), 15);
  const quickBooking = await prisma.campaign.upsert({
    where: { id: "seed-booking-1" },
    update: {},
    create: {
      id: "seed-booking-1",
      networkId: demobox.id,
      screens: onScreens([locAlfa, locBeta], 0),
      startDate: quickBookingStart,
      endDate: quickBookingEnd,
      title: "Minta Kávézó — gyors foglalás",
      clientId: clientKavezo.id,
      priceMinor: 150_000_00,
      status: "ordered",
      createdById: operatorUser.id,
    },
  });
  // 2) Lezárt, kifizetett kampány (múlt hónap) — teljes életciklus-példa.
  const paidPeriodStart = monthsAgo(now, 1);
  const paidPeriodEnd = new Date(Date.UTC(paidPeriodStart.getUTCFullYear(), paidPeriodStart.getUTCMonth() + 1, 1));
  const paidPeriodKey = paidPeriodStart.toISOString().slice(0, 7);
  const paidCampaign = await prisma.campaign.upsert({
    where: { id: "seed-campaign-paid" },
    update: {},
    create: {
      id: "seed-campaign-paid",
      networkId: demobox.id,
      screens: onScreens(demoboxScreens, 2),
      priceMinor: 240_000_00,
      clientId: clientAurora.id,
      title: "Aurora őszi kampány",
      startDate: paidPeriodStart,
      endDate: paidPeriodEnd,
      status: "ordered", // ended → Archivált
      createdById: operatorUser.id,
      proofSentAt: new Date(paidPeriodStart.getTime() + 2 * DAY),
    },
  });
  // 3) Teljesítés alatt álló kampány, ennek a hónapnak a számlája már
  //    ELKÉSZÜLT VÁZLATKÉNT (mintha a havi job lefutott volna), de MÉG NEM
  //    lett kiállítva — ez jelenik meg a Számlázás oldalon "Kiállítás"
  //    gombbal, hogy kézzel kelljen elküldeni.
  const dueStart = utcDate(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const dueEnd = utcDate(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const duePeriodKey = dueStart.toISOString().slice(0, 7);
  const dueCampaign = await prisma.campaign.upsert({
    where: { id: "seed-campaign-due" },
    update: {},
    create: {
      id: "seed-campaign-due",
      networkId: mallscreen.id,
      screens: onScreens(mallscreenScreens, 1),
      priceMinor: 180_000_00,
      clientId: clientPixel.id,
      title: "Pixel Digital — Kelet Pláza promó",
      startDate: dueStart,
      endDate: dueEnd,
      status: "ordered",
      // Szándékosan MÉG NEM jóváhagyott (4-szem elv demó) és nincs rögzített
      // közzétételi dátuma (számla-kiállítási kapu demó) — ez mutatja meg a
      // Kampányok oldalon mindkét Phase 3 vezérlést élesben.
      createdById: operatorUser.id,
    },
  });
  // 4) Kiállított, de KIFIZETETLEN számla — ez jelenik meg a Pénzügy
  //    modul Kintlévőségek nézetében.
  const receivableStart = utcDate(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const receivableEnd = utcDate(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const receivablePeriodKey = receivableStart.toISOString().slice(0, 7);
  const receivableCampaign = await prisma.campaign.upsert({
    where: { id: "seed-campaign-receivable" },
    update: {},
    create: {
      id: "seed-campaign-receivable",
      networkId: demobox.id,
      screens: onScreens(demoboxScreens, 4),
      priceMinor: 95_000_00,
      clientId: clientZoldkert.id,
      title: "Zöld Kert — tavaszi POP-UP",
      startDate: receivableStart,
      endDate: receivableEnd,
      status: "ordered",
      createdById: operatorUser.id,
      proofSentAt: new Date(receivableStart.getTime() + 2 * DAY),
    },
  });
  // 5) Megrendelőre váró kampány, még számlázatlan (a szerződéskötés korai
  //    fázisában) — a Kampányok oldalon látszik a folyamat eleje.
  await prisma.campaign.upsert({
    where: { id: "seed-campaign-pending" },
    update: {},
    create: {
      id: "seed-campaign-pending",
      clientId: clientKavezo.id,
      networkId: demobox.id,
      title: "Minta Kávézó — téli akció (tervezett)",
      startDate: utcDate(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
      endDate: utcDate(now.getUTCFullYear(), now.getUTCMonth() + 2, 1),
      status: "contracted",
      createdById: operatorUser.id,
    },
  });

  // 6) Előzetes (tentative) foglalás a jövőre — bevétel még nincs hozzá,
  //    ez a naptárban sárgán jelenik meg.
  const futureStart = utcDate(now.getUTCFullYear(), now.getUTCMonth() + 1, 5);
  const futureEnd = utcDate(now.getUTCFullYear(), now.getUTCMonth() + 1, 20);
  await prisma.campaign.upsert({
    where: { id: "seed-booking-tentative" },
    update: {},
    create: {
      id: "seed-booking-tentative",
      networkId: demobox.id,
      screens: onScreens([locGamma], 3),
      startDate: futureStart,
      endDate: futureEnd,
      title: "Pixel Digital — tavaszi terv",
      clientId: clientPixel.id,
      priceMinor: 120_000_00,
      status: "contracted",
      createdById: operatorUser.id,
    },
  });


  // ── Signage / CMS layer ───────────────────────────────────────────────
  // Demobox reserves its 6th slot (index 5) for programmatic demand;
  // Mallscreen leaves programmaticSlotIndex null so both configurations are
  // visible from day one. Set explicitly because the upserts above use
  // `update: {}` and would not touch an already-seeded row.
  await prisma.network.update({
    where: { id: demobox.id },
    data: { programmaticSlotIndex: 5 },
  });
  await prisma.network.update({
    where: { id: mallscreen.id },
    data: { programmaticSlotIndex: null },
  });

  // Real, servable media files rather than dangling storagePath rows: the
  // player API must be testable end to end (download + content-hash check)
  // before the Android app exists. Generated as solid-colour PNGs with zlib
  // so seeding needs no ffmpeg and no extra dependency — a solid image
  // compresses to a few KB even at full portrait resolution.
  const MEDIA_DIR = path.join(process.cwd(), "storage", "media");
  mkdirSync(MEDIA_DIR, { recursive: true });

  function pngChunk(type: string, body: Buffer): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const typeAndBody = Buffer.concat([Buffer.from(type, "ascii"), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typeAndBody) >>> 0);
    return Buffer.concat([len, typeAndBody, crc]);
  }

  function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // colour type: truecolour RGB
    // Each scanline is prefixed with filter byte 0, then width RGB triples.
    const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: width }, () => Buffer.from(rgb)))]);
    const raw = Buffer.concat(Array.from({ length: height }, () => row));
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", ihdr),
      pngChunk("IDAT", deflateSync(raw)),
      pngChunk("IEND", Buffer.alloc(0)),
    ]);
  }

  async function upsertMedia(id: string, label: string, rgb: [number, number, number], w: number, h: number) {
    const buffer = solidPng(w, h, rgb);
    const contentHash = createHash("sha256").update(buffer).digest("hex");
    const storagePath = path.join(MEDIA_DIR, `${contentHash}.png`);
    writeFileSync(storagePath, buffer);
    return prisma.mediaAsset.upsert({
      where: { id },
      update: {},
      create: {
        id,
        filename: `${label}.png`,
        contentHash,
        mimeType: "image/png",
        sizeBytes: buffer.length,
        storagePath,
        mediaType: "image",
        durationSec: 10,
        widthPx: w,
        heightPx: h,
        uploadedById: operatorUser.id,
      },
    });
  }

  const mediaPixel = await upsertMedia("seed-media-pixel", "pixel_promo_v1", [220, 60, 60], 1080, 1920);
  const mediaZoldkert = await upsertMedia("seed-media-zoldkert", "zoldkert_popup_v1", [60, 160, 90], 1080, 1920);
  const mediaKavezo = await upsertMedia("seed-media-kavezo", "minta_kavezo_kampany_v1", [70, 90, 200], 1080, 1920);

  // Bind creatives to the bookings that drive today's loop. Explicit updates
  // for the same `update: {}` reason as the networks above.
  await prisma.campaign.update({ where: { id: "seed-campaign-due" }, data: { mediaAssetId: mediaPixel.id } });
  await prisma.campaign.update({ where: { id: "seed-campaign-receivable" }, data: { mediaAssetId: mediaZoldkert.id } });
  await prisma.campaign.update({ where: { id: "seed-booking-1" }, data: { mediaAssetId: mediaKavezo.id } });

  // One screen carries a pending registration token so the player API can be
  // exercised with curl before any Android build exists. The token is printed
  // below; it is single-use and expires in 7 days.
  const seedRegistrationToken = randomBytes(32).toString("base64url");
  const registrationTarget = await prisma.device.findFirst({
    where: { location: { networkId: demobox.id } },
    orderBy: { assetId: "asc" },
  });
  if (registrationTarget) {
    await prisma.device.update({
      where: { id: registrationTarget.id },
      data: {
        registrationToken: seedRegistrationToken,
        registrationTokenExpiresAt: new Date(now.getTime() + 7 * DAY),
        registrationTokenUsedAt: null,
        playerSecretHash: null,
        registeredAt: null,
        // Clear the runtime telemetry too. Leaving it behind would render a
        // self-contradictory row: a screen shown as "not registered" while
        // still reporting uptime, storage and a clock offset.
        lastSeenAt: null,
        lastSeenIp: null,
        playerAppVersion: null,
        lastClockOffsetSec: null,
        lastPlaylistVersion: null,
        lastFreeStorageBytes: null,
        lastFreeMemoryBytes: null,
        lastUptimeSec: null,
        lastScreenOn: null,
        lastNetworkType: null,
        lastPlaybackError: null,
      },
    });
    console.log(`Signage: médiatár + Demobox programmatic slot (index 5) beállítva.`);
    console.log(`Signage: regisztrációs token a(z) ${registrationTarget.assetId} eszközhöz: ${seedRegistrationToken}`);
  }

  console.log("Foglalások és szerződések létrehozva.");
  console.log("Seed kész.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
