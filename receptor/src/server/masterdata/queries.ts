import "server-only";
import { prisma } from "@/server/db/client";

export type NetworkSummary = {
  id: string;
  name: string;
  description: string | null;
  slotCount: number;
  slotDurationSec: number;
  active: boolean;
  locationCount: number;
  deviceTotals: { deviceTypeName: string; quantity: number }[];
};

/** Hálózatonkénti összesítő: hány helyszín, típusonként hány AKTÍV eszköz összesen. */
export async function getNetworkSummaries(): Promise<NetworkSummary[]> {
  const networks = await prisma.network.findMany({
    orderBy: { name: "asc" },
    include: {
      locations: {
        include: {
          devices: { where: { active: true }, include: { deviceType: true } },
        },
      },
    },
  });

  return networks.map((network) => {
    const totals = new Map<string, number>();
    for (const location of network.locations) {
      for (const device of location.devices) {
        totals.set(device.deviceType.name, (totals.get(device.deviceType.name) ?? 0) + 1);
      }
    }
    return {
      id: network.id,
      name: network.name,
      description: network.description,
      slotCount: network.slotCount,
      slotDurationSec: network.slotDurationSec,
      active: network.active,
      locationCount: network.locations.length,
      deviceTotals: [...totals.entries()].map(([deviceTypeName, quantity]) => ({
        deviceTypeName,
        quantity,
      })),
    };
  });
}
