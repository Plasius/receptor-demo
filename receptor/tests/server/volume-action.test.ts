import { describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { createTestDevice, createTestDeviceType, createTestLocation, createTestNetwork } from "./fixtures";

vi.mock("@/server/auth/guard", () => ({ requirePermission: async () => ({ id: null, role: "admin" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const { rebootDeviceAction, setBrightnessAction, setVolumeAction } = await import("@/server/signage/actions");

async function registered() {
  const network = await createTestNetwork();
  const location = await createTestLocation(network.id, "active");
  const device = await createTestDevice({ locationId: location.id, deviceTypeId: (await createTestDeviceType()).id });
  return prisma.device.update({ where: { id: device.id }, data: { playerSecretHash: "x".repeat(64) } });
}

describe("setVolumeAction", () => {
  it("queues a command; a newer one replaces the pending one", async () => {
    const d = await registered();
    expect(await setVolumeAction(d.id, 35)).toEqual({ ok: true });
    const first = await prisma.device.findUniqueOrThrow({ where: { id: d.id } });
    await setVolumeAction(d.id, 60);
    const second = await prisma.device.findUniqueOrThrow({ where: { id: d.id } });
    expect(second.volumeRequestPercent).toBe(60);
    expect(second.volumeRequestId).not.toBe(first.volumeRequestId);
  });

  it("refuses values outside 0–100 and unregistered screens", async () => {
    const d = await registered();
    expect((await setVolumeAction(d.id, 101)).ok).toBe(false);
    expect((await setVolumeAction(d.id, -1)).ok).toBe(false);
    await prisma.device.update({ where: { id: d.id }, data: { playerSecretHash: null } });
    expect((await setVolumeAction(d.id, 50)).ok).toBe(false);
  });
});

describe("setBrightnessAction", () => {
  it("queues a command; a newer one replaces the pending one", async () => {
    const d = await registered();
    expect(await setBrightnessAction(d.id, 70)).toEqual({ ok: true });
    const first = await prisma.device.findUniqueOrThrow({ where: { id: d.id } });
    await setBrightnessAction(d.id, 40);
    const second = await prisma.device.findUniqueOrThrow({ where: { id: d.id } });
    expect(second.brightnessRequestPercent).toBe(40);
    expect(second.brightnessRequestId).not.toBe(first.brightnessRequestId);
  });

  it("refuses below 10% (never blacks a screen out), above 100% and unregistered screens", async () => {
    const d = await registered();
    expect((await setBrightnessAction(d.id, 9)).ok).toBe(false);
    expect((await setBrightnessAction(d.id, 0)).ok).toBe(false);
    expect((await setBrightnessAction(d.id, 101)).ok).toBe(false);
    await prisma.device.update({ where: { id: d.id }, data: { playerSecretHash: null } });
    expect((await setBrightnessAction(d.id, 50)).ok).toBe(false);
  });
});

describe("rebootDeviceAction", () => {
  it("queues a reboot (a newer one replaces it) and refuses unregistered screens", async () => {
    const d = await registered();
    expect(await rebootDeviceAction(d.id)).toEqual({ ok: true });
    const first = await prisma.device.findUniqueOrThrow({ where: { id: d.id } });
    await rebootDeviceAction(d.id);
    const second = await prisma.device.findUniqueOrThrow({ where: { id: d.id } });
    expect(second.rebootRequestId).not.toBe(first.rebootRequestId);
    expect(second.playerSecretHash).toBe(first.playerSecretHash);
    await prisma.device.update({ where: { id: d.id }, data: { playerSecretHash: null } });
    expect((await rebootDeviceAction(d.id)).ok).toBe(false);
  });
});
