import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { prisma } from "@/server/db/client";
import { monthRange } from "@/lib/dates";
import { generateProofOfPlayReport, ProofOfPlayNotAvailableError } from "@/server/signage/pop-report";
import {
  createTestNetwork,
  createTestLocation,
  createTestDeviceType,
  createTestDevice,
  createTestClient,
  createTestCampaign,
} from "./fixtures";

afterAll(async () => {
  await prisma.$disconnect();
});

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const { start: periodStart } = monthRange(2026, 8); // September 2026
const PERIOD = "2026-09";

/** A campaign with a persisted aggregate for September, delivering `playCount` of `expected`. */
async function reportableCampaign(playCount: number, expected = 43_200) {
  const network = await createTestNetwork();
  const location = await createTestLocation(network.id, "active");
  const deviceType = await createTestDeviceType();
  await createTestDevice({ locationId: location.id, deviceTypeId: deviceType.id });
  const client = await createTestClient();
  const campaign = await createTestCampaign({
    clientId: client.id,
    startDate: d("2026-09-01"),
    endDate: d("2026-10-01"),
  });
  await prisma.campaignPlayAggregate.create({
    data: {
      campaignId: campaign.id,
      periodStart,
      networkId: network.id,
      expectedPlayCount: expected,
      playCount,
      playedMs: playCount * 10_000,
      deliveryRatio: expected > 0 ? playCount / expected : 0,
      deviceCount: 1,
    },
  });
  return { campaign, network, client };
}

/** Extracts text from a generated PDF, so assertions are about what a reader actually sees. */
function pdfText(buffer: Buffer): string {
  const dir = mkdtempSync(path.join(tmpdir(), "receptor-pop-"));
  const file = path.join(dir, "report.pdf");
  writeFileSync(file, buffer);
  return execFileSync("pdftotext", [file, "-"], { encoding: "utf-8" });
}

describe("generateProofOfPlayReport", () => {
  it("produces a valid PDF containing the campaign, client and figures", async () => {
    const { campaign, client } = await reportableCampaign(43_200);
    const report = await generateProofOfPlayReport(campaign.id, PERIOD);

    expect(report.buffer.subarray(0, 5).toString()).toBe("%PDF-");
    expect(report.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);

    const text = pdfText(report.buffer);
    expect(text).toContain(campaign.title);
    expect(text).toContain(client.name);
    expect(text).toContain(PERIOD);
    // hu-HU groups thousands with a non-breaking space; compare whitespace-insensitively.
    expect(text.replace(/\s/g, "")).toContain("43200");
  });

  it("renders Hungarian correctly — the reason a font is embedded rather than using Helvetica", async () => {
    const { campaign } = await reportableCampaign(43_200);
    const text = pdfText((await generateProofOfPlayReport(campaign.id, PERIOD)).buffer);

    // o-double-acute and u-double-acute are absent from WinAnsi/CP1252; with a
    // standard PDF font these come out as mojibake.
    expect(text).toContain("Időszak");
    expect(text).toContain("Lejátszási igazolás");
    expect(text).toContain("Hálózatonkénti teljesítés");
    expect(text).not.toMatch(/Id[^őo]szak/);
  });

  it("states plainly when the guarantee is met", async () => {
    const { campaign } = await reportableCampaign(43_200);
    const text = pdfText((await generateProofOfPlayReport(campaign.id, PERIOD)).buffer);
    expect(text).toMatch(/eléri a szerződéses/);
    expect(text).not.toMatch(/NEM éri el/);
  });

  it("states plainly when the guarantee is missed — the client must not have to infer it", async () => {
    const { campaign } = await reportableCampaign(41_000); // ~94.9%
    const text = pdfText((await generateProofOfPlayReport(campaign.id, PERIOD)).buffer);
    expect(text).toMatch(/NEM éri el a szerződéses/);
  });

  it("is deterministic: the content hash depends on the figures, not on when it was rendered", async () => {
    const { campaign } = await reportableCampaign(43_200);
    const first = await generateProofOfPlayReport(campaign.id, PERIOD);
    await new Promise((r) => setTimeout(r, 10));
    const second = await generateProofOfPlayReport(campaign.id, PERIOD);
    expect(second.contentHash).toBe(first.contentHash);
  });

  it("changes the hash when the underlying figures change", async () => {
    const { campaign } = await reportableCampaign(43_200);
    const before = await generateProofOfPlayReport(campaign.id, PERIOD);

    await prisma.campaignPlayAggregate.updateMany({
      where: { campaignId: campaign.id, periodStart },
      data: { playCount: 40_000 },
    });
    const after = await generateProofOfPlayReport(campaign.id, PERIOD);
    expect(after.contentHash).not.toBe(before.contentHash);
  });

  it("sums across networks when a campaign runs on more than one", async () => {
    const { campaign } = await reportableCampaign(20_000);
    const second = await createTestNetwork();
    await prisma.campaignPlayAggregate.create({
      data: {
        campaignId: campaign.id,
        periodStart,
        networkId: second.id,
        expectedPlayCount: 43_200,
        playCount: 43_200,
        playedMs: 432_000_000,
        deliveryRatio: 1,
        deviceCount: 1,
      },
    });

    const text = pdfText((await generateProofOfPlayReport(campaign.id, PERIOD)).buffer);
    expect(text).toContain("Összesen");
    // 63 200 delivered of 86 400 expected => 73.1%, below the guarantee.
    expect(text).toMatch(/NEM éri el/);
  });

  it("refuses a period with no aggregate rather than emitting an empty report", async () => {
    const { campaign } = await reportableCampaign(43_200);
    await expect(generateProofOfPlayReport(campaign.id, "2026-01")).rejects.toBeInstanceOf(
      ProofOfPlayNotAvailableError,
    );
  });

  it("rejects an unknown campaign and a malformed period", async () => {
    await expect(generateProofOfPlayReport("nope", PERIOD)).rejects.toBeInstanceOf(ProofOfPlayNotAvailableError);
    const { campaign } = await reportableCampaign(1);
    await expect(generateProofOfPlayReport(campaign.id, "not-a-period")).rejects.toBeInstanceOf(
      ProofOfPlayNotAvailableError,
    );
  });
});

describe("filename encoding", () => {
  it("provides an ASCII fallback alongside the UTF-8 name, since HTTP headers are latin-1", async () => {
    const { campaign } = await reportableCampaign(43_200);
    const report = await generateProofOfPlayReport(campaign.id, PERIOD);

    // The real name may carry Hungarian accents; the fallback must not, or the
    // browser shows mojibake in the download dialog.
    expect(report.asciiFilename).toMatch(/^[\x20-\x7E]+$/);
    expect(report.asciiFilename).toMatch(/\.pdf$/);
    expect(report.filename).toMatch(/\.pdf$/);
  });

  it("strips accents rather than dropping the characters entirely", async () => {
    const network = await createTestNetwork();
    const client = await prisma.client.create({ data: { name: "Zöld Kert Kertészet Kft." } });
    const campaign = await createTestCampaign({
      clientId: client.id,
      startDate: d("2026-09-01"),
      endDate: d("2026-10-01"),
    });
    await prisma.campaignPlayAggregate.create({
      data: {
        campaignId: campaign.id,
        periodStart,
        networkId: network.id,
        expectedPlayCount: 100,
        playCount: 100,
        playedMs: 1000,
        deliveryRatio: 1,
        deviceCount: 1,
      },
    });

    const report = await generateProofOfPlayReport(campaign.id, PERIOD);
    expect(report.asciiFilename).toContain("Zold-Kert-Kerteszet");
    expect(report.filename).toContain("Zöld-Kert-Kertészet");
  });
});
