import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { checkVideoAgainstNetwork } from "@/server/creative-check/check";
import { createTestNetwork } from "./fixtures";

afterAll(async () => {
  await prisma.$disconnect();
});

async function createLocationWithDevices(
  networkId: string,
  devices: { deviceTypeId: string; resolutionWidth: number; resolutionHeight: number; active?: boolean }[],
) {
  const location = await prisma.location.create({
    data: { networkId, name: `Teszt helyszín ${Date.now()}-${Math.random()}` },
  });
  for (const [i, d] of devices.entries()) {
    await prisma.device.create({
      data: {
        assetId: `TEST-${location.id}-${i}`,
        locationId: location.id,
        deviceTypeId: d.deviceTypeId,
        resolutionWidth: d.resolutionWidth,
        resolutionHeight: d.resolutionHeight,
        active: d.active ?? true,
      },
    });
  }
  return location;
}

describe("checkVideoAgainstNetwork", () => {
  it("fails when the network has no active devices", async () => {
    const network = await createTestNetwork();
    const result = await checkVideoAgainstNetwork(network.id, {
      widthPx: 1920,
      heightPx: 1080,
      durationSec: 10,
      formats: ["mp4"],
      codecName: "h264",
      fps: 30,
    });
    expect(result.passed).toBe(false);
    expect(result.issues[0]).toMatch(/nincs rögzítve aktív eszköz/);
  });

  it("passes when resolution, format, and duration all match", async () => {
    const network = await createTestNetwork();
    const deviceType = await prisma.deviceType.create({
      data: { name: `Teszt-Képernyő-${Date.now()}`, allowedFormats: "mp4,mov", maxDurationSec: 30 },
    });
    await createLocationWithDevices(network.id, [
      { deviceTypeId: deviceType.id, resolutionWidth: 1920, resolutionHeight: 1080 },
    ]);

    const result = await checkVideoAgainstNetwork(network.id, {
      widthPx: 1920,
      heightPx: 1080,
      durationSec: 15,
      formats: ["mov", "mp4"],
      codecName: "h264",
      fps: 30,
    });
    expect(result.passed).toBe(true);
    expect(result.issues).toHaveLength(0);
  });

  it("fails on resolution mismatch against any active device", async () => {
    const network = await createTestNetwork();
    const deviceType = await prisma.deviceType.create({
      data: { name: `Teszt-Portrait-${Date.now()}`, allowedFormats: "mp4" },
    });
    await createLocationWithDevices(network.id, [
      { deviceTypeId: deviceType.id, resolutionWidth: 1080, resolutionHeight: 1920 },
    ]);

    const result = await checkVideoAgainstNetwork(network.id, {
      widthPx: 1920,
      heightPx: 1080,
      durationSec: 5,
      formats: ["mp4"],
      codecName: "h264",
      fps: 30,
    });
    expect(result.passed).toBe(false);
    expect(result.issues.some((i) => i.includes("Felbontás-eltérés"))).toBe(true);
  });

  it("fails when the format isn't in the device type's allowed list", async () => {
    const network = await createTestNetwork();
    const deviceType = await prisma.deviceType.create({
      data: { name: `Teszt-WebmOnly-${Date.now()}`, allowedFormats: "webm" },
    });
    await createLocationWithDevices(network.id, [
      { deviceTypeId: deviceType.id, resolutionWidth: 1920, resolutionHeight: 1080 },
    ]);

    const result = await checkVideoAgainstNetwork(network.id, {
      widthPx: 1920,
      heightPx: 1080,
      durationSec: 5,
      formats: ["mov", "mp4"],
      codecName: "h264",
      fps: 30,
    });
    expect(result.passed).toBe(false);
    expect(result.issues.some((i) => i.includes("Formátum-eltérés"))).toBe(true);
  });

  it("fails when duration exceeds the STRICTEST maxDurationSec across present device types", async () => {
    const network = await createTestNetwork();
    const looseType = await prisma.deviceType.create({
      data: { name: `Teszt-Loose-${Date.now()}`, allowedFormats: "mp4", maxDurationSec: 60 },
    });
    const strictType = await prisma.deviceType.create({
      data: { name: `Teszt-Strict-${Date.now()}`, allowedFormats: "mp4", maxDurationSec: 10 },
    });
    await createLocationWithDevices(network.id, [
      { deviceTypeId: looseType.id, resolutionWidth: 1920, resolutionHeight: 1080 },
      { deviceTypeId: strictType.id, resolutionWidth: 1920, resolutionHeight: 1080 },
    ]);

    const result = await checkVideoAgainstNetwork(network.id, {
      widthPx: 1920,
      heightPx: 1080,
      durationSec: 20,
      formats: ["mp4"],
      codecName: "h264",
      fps: 30,
    });
    expect(result.passed).toBe(false);
    expect(result.issues.some((i) => i.includes("Túl hosszú") && i.includes("10 másodperc"))).toBe(true);
  });

  it("ignores inactive devices when checking resolution", async () => {
    const network = await createTestNetwork();
    const deviceType = await prisma.deviceType.create({
      data: { name: `Teszt-Inactive-${Date.now()}`, allowedFormats: "mp4" },
    });
    await createLocationWithDevices(network.id, [
      { deviceTypeId: deviceType.id, resolutionWidth: 1080, resolutionHeight: 1920, active: false },
      { deviceTypeId: deviceType.id, resolutionWidth: 1920, resolutionHeight: 1080, active: true },
    ]);

    const result = await checkVideoAgainstNetwork(network.id, {
      widthPx: 1920,
      heightPx: 1080,
      durationSec: 5,
      formats: ["mp4"],
      codecName: "h264",
      fps: 30,
    });
    expect(result.passed).toBe(true);
    expect(result.deviceCount).toBe(1);
  });

  it("fails when the codec is not H.264 (REQ-M4-06)", async () => {
    const network = await createTestNetwork();
    const deviceType = await prisma.deviceType.create({
      data: { name: `Teszt-Codec-${Date.now()}`, allowedFormats: "mp4" },
    });
    await createLocationWithDevices(network.id, [
      { deviceTypeId: deviceType.id, resolutionWidth: 1920, resolutionHeight: 1080 },
    ]);

    const result = await checkVideoAgainstNetwork(network.id, {
      widthPx: 1920,
      heightPx: 1080,
      durationSec: 5,
      formats: ["mp4"],
      codecName: "hevc",
      fps: 30,
    });
    expect(result.passed).toBe(false);
    expect(result.issues.some((i) => i.includes("Kodek-eltérés"))).toBe(true);
  });

  it("fails when fps is outside the 24-60 range (REQ-M4-06)", async () => {
    const network = await createTestNetwork();
    const deviceType = await prisma.deviceType.create({
      data: { name: `Teszt-Fps-${Date.now()}`, allowedFormats: "mp4" },
    });
    await createLocationWithDevices(network.id, [
      { deviceTypeId: deviceType.id, resolutionWidth: 1920, resolutionHeight: 1080 },
    ]);

    const result = await checkVideoAgainstNetwork(network.id, {
      widthPx: 1920,
      heightPx: 1080,
      durationSec: 5,
      formats: ["mp4"],
      codecName: "h264",
      fps: 15,
    });
    expect(result.passed).toBe(false);
    expect(result.issues.some((i) => i.includes("Képkockasebesség-eltérés"))).toBe(true);
  });
});
