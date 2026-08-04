/**
 * Kezdő adatok: admin felhasználó, egy Demobox hálózat 6 slottal, néhány
 * helyszín eszköz-darabszámokkal, ügyfél és költségkategóriák.
 *
 * Futtatás: npm run db:seed
 */
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../src/generated/prisma/client";
import bcrypt from "bcryptjs";

const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL ?? "file:./prisma/dev.db",
});
const prisma = new PrismaClient({ adapter });

async function main() {
  const passwordHash = await bcrypt.hash("admin1234", 12);

  const admin = await prisma.user.upsert({
    where: { email: "admin@example.hu" },
    update: {},
    create: {
      email: "admin@example.hu",
      name: "Admin",
      passwordHash,
      role: "admin",
    },
  });

  const financeUser = await prisma.user.upsert({
    where: { email: "penzugy@example.hu" },
    update: {},
    create: {
      email: "penzugy@example.hu",
      name: "Pénzügyes Kata",
      passwordHash: await bcrypt.hash("penzugy1234", 12),
      role: "finance",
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

  console.log("Felhasználók:", admin.email, financeUser.email, operatorUser.email);

  const screenType = await prisma.deviceType.upsert({
    where: { name: "Képernyő" },
    update: {},
    create: { name: "Képernyő", description: "Fali / álló digitális képernyő" },
  });
  const totemType = await prisma.deviceType.upsert({
    where: { name: "Totem" },
    update: {},
    create: { name: "Totem", description: "Szabadon álló totemoszlop" },
  });

  const network = await prisma.network.upsert({
    where: { name: "Demobox" },
    update: {},
    create: {
      name: "Demobox",
      description: "A MINTA MÉDIA KFT. elsődleges DOOH hálózata",
      slotCount: 6,
      slotDurationSec: 10,
      active: true,
    },
  });

  const locations = await Promise.all(
    [
      { name: "Alfa aluljáró", city: "Budapest", address: "Alfa tér", screens: 4, totems: 2 },
      { name: "Béta tér", city: "Budapest", address: "Béta tér", screens: 3, totems: 1 },
      { name: "Gamma tér", city: "Budapest", address: "Gamma tér", screens: 2, totems: 0 },
    ].map(async (loc) => {
      const location = await prisma.location.upsert({
        where: { id: `seed-${loc.name}` },
        update: {},
        create: {
          id: `seed-${loc.name}`,
          networkId: network.id,
          name: loc.name,
          city: loc.city,
          address: loc.address,
          active: true,
        },
      });

      await prisma.locationDeviceCount.upsert({
        where: { locationId_deviceTypeId: { locationId: location.id, deviceTypeId: screenType.id } },
        update: { quantity: loc.screens },
        create: { locationId: location.id, deviceTypeId: screenType.id, quantity: loc.screens },
      });
      if (loc.totems > 0) {
        await prisma.locationDeviceCount.upsert({
          where: { locationId_deviceTypeId: { locationId: location.id, deviceTypeId: totemType.id } },
          update: { quantity: loc.totems },
          create: { locationId: location.id, deviceTypeId: totemType.id, quantity: loc.totems },
        });
      }
      return location;
    }),
  );
  console.log("Helyszínek:", locations.map((l) => l.name).join(", "));

  const client1 = await prisma.client.upsert({
    where: { id: "seed-client-1" },
    update: {},
    create: {
      id: "seed-client-1",
      name: "Minta Kávézó Kft.",
      taxId: "12345678-2-42",
      contactName: "Kovács Anna",
      email: "anna@mintakavezo.hu",
    },
  });

  const categories = ["Helyszín-bérleti díj", "Áram", "Karbantartás", "Marketing", "Üzemeltetés"];
  for (const name of categories) {
    await prisma.costCategory.upsert({ where: { name }, update: {}, create: { name } });
  }

  // Egy minta-foglalás, hogy a naptár ne legyen üres induláskor.
  const today = new Date();
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 15));
  await prisma.booking.upsert({
    where: { id: "seed-booking-1" },
    update: {},
    create: {
      id: "seed-booking-1",
      networkId: network.id,
      slotIndex: 0,
      startDate: start,
      endDate: end,
      mediaName: "minta_kavezo_kampany_v1.mp4",
      clientId: client1.id,
      priceMinor: 15_000_00,
      status: "confirmed",
      createdById: operatorUser.id,
    },
  });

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
