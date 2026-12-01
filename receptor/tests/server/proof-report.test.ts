import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { campaignProofData, splitAddress } from "@/server/signage/proof-report-data";
import { buildProofDocx } from "@/server/signage/proof-report-docx";
import { buildProofPdf } from "@/server/signage/proof-report-pdf";
import { createTestBooking, createTestClient, createTestDevice, createTestDeviceType, createTestLocation, createTestNetwork } from "./fixtures";

const H = 3_600_000;

describe("client proof of play", () => {
  it("splits a Budapest address into street and district", () => {
    expect(splitAddress("1011 Budapest, Alma utca 1.")).toEqual({ street: "Alma utca 1.", district: "1011" });
    expect(splitAddress("Dió tér")).toEqual({ street: "Dió tér", district: null });
    expect(splitAddress("1076 Budapest, Rozmaring utca 1 (Szegfű út 38)").street).toBe("Rozmaring utca 1.");
    expect(splitAddress("1122 Budapest, Zsálya tere 4b").street).toBe("Zsálya tere 4b.");
    expect(splitAddress("1114 Budapest, Uborka Körtér (aluljáró)").street).toBe("Uborka Körtér (aluljáró)");
    expect(splitAddress("1027 Budapest, Dió utca 64.").street).toBe("Dió utca 64.");
  });

  it("covers the campaign's Budapest days, counts only good plays and lists stolen screens apart", async () => {
    const network = await createTestNetwork(); // 6 × 10 s → 60 plays / hour / slot
    const type = await createTestDeviceType();
    const a = await createTestLocation(network.id, "active");
    const b = await createTestLocation(network.id, "active");
    await prisma.location.update({ where: { id: a.id }, data: { address: "1011 Budapest, Alma utca 1." } });
    const da = await createTestDevice({ locationId: a.id, deviceTypeId: type.id });
    const db = await createTestDevice({ locationId: b.id, deviceTypeId: type.id });
    await prisma.device.update({ where: { id: db.id }, data: { theftReportedAt: new Date() } });
    const client = await createTestClient();
    // Two Budapest days: 1–2 Jan 2030 (winter, UTC+1).
    const c = await createTestBooking({ networkId: network.id, clientId: client.id, slotIndex: 0, startDate: new Date("2030-01-01"), endDate: new Date("2030-01-03") });
    const first = new Date("2029-12-31T23:00:00Z");
    await prisma.playLog.createMany({
      data: [
        { deviceId: da.id, campaignId: c.id, networkId: network.id, slotIndex: 0, hourStart: first, playCount: 60, errorCount: 2, playedMs: 600000 },
        { deviceId: da.id, campaignId: c.id, networkId: network.id, slotIndex: 0, hourStart: new Date(first.getTime() + 47 * H), playCount: 60, errorCount: 0, playedMs: 600000 },
        // outside the window (after the last Budapest day)
        { deviceId: da.id, campaignId: c.id, networkId: network.id, slotIndex: 0, hourStart: new Date(first.getTime() + 48 * H), playCount: 60, errorCount: 0, playedMs: 600000 },
        { deviceId: db.id, campaignId: c.id, networkId: network.id, slotIndex: 0, hourStart: first, playCount: 60, errorCount: 0, playedMs: 600000 },
      ],
    });

    const d = await campaignProofData(c.id, new Date("2030-01-10T12:00:00Z"));
    // the stolen screen comes last: its plays, no minimum
    expect(d.sites.map((s) => s.assetId)).toEqual([da.assetId, db.assetId]);
    expect(d.sites[1]).toMatchObject({ stolen: true, expected: 0, delivered: 60 });
    expect(d.sites[0]).toMatchObject({ offCampaign: false, noMinimum: false });
    expect(d.expected).toBe(2880);
    expect(d.delivered).toBe(178);
    expect(d.days).toBe(2);
    expect(d.minPerDay).toBe(1440);
    expect(d.sites[0]).toMatchObject({ address: "Alma utca 1.", district: "1011", expected: 2880, delivered: 118, failed: 2 });
    expect(d.running).toBe(false);

    const files = unzipSync(new Uint8Array(await buildProofDocx(d)));
    const xml = strFromU8(files["word/document.xml"]);
    expect(xml).toContain("Helyszínenkénti lejátszások");
    expect(xml).toContain("Alma utca 1.");
    expect(xml).not.toContain("(1011)");
    expect(xml).toContain("2 880");
    expect(xml).toContain("–");
    expect(Object.keys(files).some((f) => f.startsWith("word/media/"))).toBe(true);

    // while it runs: whole commitment, to-date figures and the pace
    const mid = await campaignProofData(c.id, new Date("2030-01-01T23:30:00Z"));
    expect(mid).toMatchObject({ running: true, campaignDays: 2, expected: 1440, totalExpected: 2880, delivered: 118 });
    expect(mid.elapsedShare).toBe(0.5);
    const midXml = strFromU8(unzipSync(new Uint8Array(await buildProofDocx(mid)))["word/document.xml"]);
    expect(midXml).toContain("Teljes vállalt minimum");
    expect(midXml).toContain("Eddig vállalt");
    expect(midXml).toContain("Eltelt idő: 1 / 2 nap (50,0%)");
    expect(midXml).toContain("Elmaradás");
    expect((await buildProofPdf(mid)).subarray(0, 5).toString()).toBe("%PDF-");
    expect(xml).not.toContain("A kampány állása");

    // a stolen screen with no plays in the window is left out
    await prisma.playLog.deleteMany({ where: { deviceId: db.id } });
    expect((await campaignProofData(c.id, new Date("2030-01-10T12:00:00Z"))).sites.map((s) => s.assetId)).toEqual([da.assetId]);

    const pdf = await buildProofPdf(d);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(10_000); // logo + fonts embedded
  });

  it("shows a screen that played the campaign but is no longer on it without a minimum", async () => {
    const network = await createTestNetwork();
    const type = await createTestDeviceType();
    const on = await createTestLocation(network.id, "active");
    const off = await createTestLocation(network.id, "active");
    const dOn = await createTestDevice({ locationId: on.id, deviceTypeId: type.id });
    const dOff = await createTestDevice({ locationId: off.id, deviceTypeId: type.id });
    const client = await createTestClient();
    const c = await createTestBooking({ networkId: network.id, clientId: client.id, slotIndex: 0, startDate: new Date("2030-02-01"), endDate: new Date("2030-02-02") });
    await prisma.campaignScreen.deleteMany({ where: { campaignId: c.id } });
    await prisma.campaignScreen.create({ data: { campaignId: c.id, locationId: on.id, slotIndex: 0 } });
    const first = new Date("2030-01-31T23:00:00Z");
    await prisma.playLog.createMany({
      data: [
        { deviceId: dOn.id, campaignId: c.id, networkId: network.id, slotIndex: 0, hourStart: first, playCount: 60, errorCount: 0, playedMs: 600000 },
        { deviceId: dOff.id, campaignId: c.id, networkId: network.id, slotIndex: 0, hourStart: first, playCount: 41, errorCount: 0, playedMs: 410000 },
      ],
    });
    const d = await campaignProofData(c.id, new Date("2030-02-10T12:00:00Z"));
    expect(d.sites.map((s) => s.assetId)).toEqual([dOn.assetId, dOff.assetId]);
    expect(d.sites[1]).toMatchObject({ offCampaign: true, noMinimum: true, expected: 0, delivered: 41 });
    expect(d.expected).toBe(1440);
    expect(d.delivered).toBe(101);
  });
});
