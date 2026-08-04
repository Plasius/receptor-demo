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

export async function createTestClient() {
  return prisma.client.create({ data: { name: unique("Teszt Ügyfél Kft.") } });
}

export async function createTestBooking(params: {
  networkId: string;
  clientId: string;
  slotIndex: number;
  startDate: Date;
  endDate: Date;
  contractId?: string;
  status?: string;
  mediaName?: string;
  priceMinor?: number;
}) {
  return prisma.booking.create({
    data: {
      networkId: params.networkId,
      clientId: params.clientId,
      slotIndex: params.slotIndex,
      startDate: params.startDate,
      endDate: params.endDate,
      contractId: params.contractId,
      status: params.status ?? "confirmed",
      mediaName: params.mediaName ?? "Teszt média",
      priceMinor: params.priceMinor ?? 100000,
    },
  });
}

export async function createTestContract(params: {
  clientId: string;
  networkId: string;
  startDate: Date;
  endDate: Date;
  status?: string;
}) {
  return prisma.contract.create({
    data: {
      title: unique("Teszt szerződés"),
      clientId: params.clientId,
      networkId: params.networkId,
      startDate: params.startDate,
      endDate: params.endDate,
      status: params.status ?? "active",
    },
  });
}
