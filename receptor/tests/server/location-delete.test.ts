import { describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { createTestBooking, createTestClient, createTestLocation, createTestNetwork } from "./fixtures";

vi.mock("@/server/auth/guard", () => ({
  requirePermission: async () => ({ id: null, role: "admin" }),
}));
vi.mock("@/lib/revalidate-masterdata", () => ({ revalidateMasterData: () => {} }));

const { deleteLocationAction } = await import("@/server/masterdata/actions");

async function locationOnCampaign(status: string) {
  const network = await createTestNetwork();
  const location = await createTestLocation(network.id, "closed");
  const other = await createTestLocation(network.id, "active");
  const campaign = await createTestBooking({
    networkId: network.id,
    clientId: (await createTestClient()).id,
    slotIndex: 0,
    locationIds: [location.id, other.id],
    startDate: new Date("2026-09-01"),
    endDate: new Date("2099-11-01"),
    status,
  });
  return { location, other, campaign };
}

describe("deleteLocationAction", () => {
  it("drops a closed location from a cancelled campaign's screens and deletes it", async () => {
    const { location, other, campaign } = await locationOnCampaign("cancelled");
    expect(await deleteLocationAction(location.id)).toEqual({ ok: true });
    expect(await prisma.location.findUnique({ where: { id: location.id } })).toBeNull();
    const screens = await prisma.campaignScreen.findMany({ where: { campaignId: campaign.id } });
    expect(screens.map((s) => s.locationId)).toEqual([other.id]);
  });

  it("lets an ended (archived) campaign go too", async () => {
    const network = await createTestNetwork();
    const location = await createTestLocation(network.id, "closed");
    await createTestBooking({
      networkId: network.id,
      clientId: (await createTestClient()).id,
      slotIndex: 0,
      locationIds: [location.id],
      startDate: new Date("2026-01-01"),
      endDate: new Date("2026-02-01"),
    });
    expect(await deleteLocationAction(location.id)).toEqual({ ok: true });
  });

  it("refuses while a running campaign still plays there", async () => {
    const { location } = await locationOnCampaign("ordered");
    const result = await deleteLocationAction(location.id);
    expect(result.ok).toBe(false);
    expect((result as { error: string }).error).toMatch(/futó kampány/);
    expect(await prisma.location.findUnique({ where: { id: location.id } })).not.toBeNull();
  });
});
