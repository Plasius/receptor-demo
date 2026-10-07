import { prisma } from "@/server/db/client";

let counter = 0;
function unique(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now()}-${counter}`;
}

export async function createTestNetwork(slotCount = 6) {
  return prisma.network.create({
    data: { name: unique("Teszt-hálózat"), slotCount, slotDurationSec: 10 },
  });
}

export async function createTestLocation(networkId: string, status = "planned") {
  return prisma.location.create({
    data: { networkId, name: unique("Teszt-helyszín"), status },
  });
}

export async function createTestLandlord() {
  return prisma.landlord.create({ data: { name: unique("Teszt Bérbeadó Kft.") } });
}

export async function createTestFrameworkContract(params: {
  landlordId: string;
  startDate: Date;
  endDate?: Date;
  defaultRentMinor?: number;
}) {
  return prisma.frameworkContract.create({
    data: {
      landlordId: params.landlordId,
      startDate: params.startDate,
      endDate: params.endDate,
      defaultRentMinor: params.defaultRentMinor ?? 100000,
    },
  });
}

/**
 * Puts a site under a framework contract. The rent is the framework's uniform
 * monthly fee — `rentMinor`, when given, sets it there.
 */
export async function assignLocationToFramework(params: {
  locationId: string;
  frameworkContractId: string;
  rentMinor?: number;
}) {
  if (params.rentMinor !== undefined) {
    await prisma.frameworkContract.update({
      where: { id: params.frameworkContractId },
      data: { defaultRentMinor: params.rentMinor },
    });
  }
  return prisma.location.update({
    where: { id: params.locationId },
    data: { frameworkContractId: params.frameworkContractId },
  });
}

export async function createTestUser(role: "admin" | "finance" | "operator" | "viewer" = "admin") {
  return prisma.user.create({
    data: { email: `${unique("teszt")}@example.test`, passwordHash: "x", name: unique("Teszt Felhasználó"), role },
  });
}

export async function createTestDeviceType() {
  return prisma.deviceType.create({ data: { name: unique("Teszt eszköztípus") } });
}

export async function createTestDevice(params: { locationId: string; deviceTypeId: string }) {
  return prisma.device.create({
    data: {
      assetId: unique("TESZT-DEV"),
      locationId: params.locationId,
      deviceTypeId: params.deviceTypeId,
      resolutionWidth: 1920,
      resolutionHeight: 1080,
    },
  });
}

export async function createTestMediaAsset(params: { widthPx?: number; heightPx?: number; durationSec?: number } = {}) {
  const hash = unique("hash");
  return prisma.mediaAsset.create({
    data: {
      filename: `${hash}.mp4`,
      contentHash: hash,
      mimeType: "video/mp4",
      sizeBytes: 1024,
      storagePath: `/storage/media/${hash}.mp4`,
      mediaType: "video",
      durationSec: params.durationSec ?? 10,
      widthPx: params.widthPx ?? 1920,
      heightPx: params.heightPx ?? 1080,
    },
  });
}

export async function createTestClient() {
  return prisma.client.create({ data: { name: unique("Teszt Ügyfél Kft.") } });
}

/**
 * A campaign's booking side (network, screens, slot, price). Campaign =
 * booking: with `campaignId` it fills in that campaign, otherwise it creates
 * a new one.
 */
export async function createTestBooking(params: {
  networkId: string;
  clientId: string;
  slotIndex: number;
  /** Screens the campaign runs on; defaults to every location in the network. */
  locationIds?: string[];
  startDate: Date;
  endDate: Date;
  campaignId?: string;
  status?: string;
  mediaName?: string;
  priceMinor?: number;
}) {
  const locationIds =
    params.locationIds ??
    (await prisma.location.findMany({ where: { networkId: params.networkId }, select: { id: true } })).map((l) => l.id);
  const data = {
    networkId: params.networkId,
    clientId: params.clientId,
    startDate: params.startDate,
    endDate: params.endDate,
    status: params.status ?? "confirmed",
    priceMinor: params.priceMinor ?? 100000,
    screens: { create: locationIds.map((locationId) => ({ locationId, slotIndex: params.slotIndex })) },
  };
  if (params.campaignId) {
    await prisma.campaignScreen.deleteMany({ where: { campaignId: params.campaignId } });
    return prisma.campaign.update({
      where: { id: params.campaignId },
      data: { ...data, ...(params.mediaName ? { title: params.mediaName } : {}) },
    });
  }
  return prisma.campaign.create({
    data: {
      ...data,
      title: params.mediaName ?? unique("Teszt kampány"),
      approvalStatus: "approved",
      firstPublicationDate: params.startDate,
    },
  });
}

export async function createTestCampaign(params: {
  clientId: string;
  /** Defaults to a fresh test network (no screens) — createTestBooking adds the booking side. */
  networkId?: string;
  startDate: Date;
  endDate: Date;
  status?: string;
  approvalStatus?: string;
  createdById?: string | null;
  firstPublicationDate?: Date | null;
}) {
  const networkId = params.networkId ?? (await createTestNetwork()).id;
  return prisma.campaign.create({
    data: {
      title: unique("Teszt kampány"),
      clientId: params.clientId,
      networkId,
      startDate: params.startDate,
      endDate: params.endDate,
      status: params.status ?? "confirmed",
      // Alapból jóváhagyott + közzétett — a meglévő tesztek (számlázás, ütemezés)
      // nem a 4-szem-elv/proof-of-play kapukat vizsgálják; azoknak saját
      // tesztjeik explicit felülírják ezeket a mezőket.
      approvalStatus: params.approvalStatus ?? "approved",
      createdById: params.createdById ?? null,
      firstPublicationDate:
        params.firstPublicationDate === undefined ? params.startDate : params.firstPublicationDate,
    },
  });
}
