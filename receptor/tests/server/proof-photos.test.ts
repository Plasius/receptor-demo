import { describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/client";
import { createTestBooking, createTestClient, createTestLocation, createTestNetwork } from "./fixtures";

vi.mock("@/server/auth/guard", () => ({ requirePermission: async () => ({ id: null, role: "fieldstaff" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const { uploadProofPhotoAction, deleteProofPhotoAction, setProofPhotosNotNeededAction } = await import(
  "@/server/proof-photos/actions"
);
const { listProofCampaigns } = await import("@/server/proof-photos/queries");

const jpeg = (tag: string) =>
  new File([Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`${tag} ${Math.random()}`)])], "p.jpg", {
    type: "image/jpeg",
  });

async function setup() {
  const network = await createTestNetwork();
  const location = await createTestLocation(network.id, "active");
  await prisma.location.update({ where: { id: location.id }, data: { latitude: 47.4873, longitude: 19.07004, address: "1078 Budapest, Pipacs utca 25" } });
  const client = await createTestClient();
  const campaign = await createTestBooking({
    networkId: network.id,
    clientId: client.id,
    slotIndex: 0,
    startDate: new Date("2026-11-02"),
    endDate: new Date("2026-11-30"),
  });
  return { campaign, location };
}

function form(campaignId: string, locationId: string, file: File, pos?: [number, number]) {
  const fd = new FormData();
  fd.set("campaignId", campaignId);
  fd.set("locationId", locationId);
  fd.set("photo", file);
  if (pos) {
    fd.set("lat", String(pos[0]));
    fd.set("lng", String(pos[1]));
    fd.set("accuracy", "12");
  }
  return fd;
}

describe("igazolókép upload", () => {
  it("keeps one photo per site per campaign, with the distance; a retake replaces it", async () => {
    const { campaign, location } = await setup();
    expect(await uploadProofPhotoAction(form(campaign.id, location.id, jpeg("a"), [47.4873, 19.0918]))).toEqual({ ok: true });
    expect(await uploadProofPhotoAction(form(campaign.id, location.id, jpeg("b")))).toEqual({ ok: true });
    const rows = await prisma.campaignProofPhoto.findMany({ where: { campaignId: campaign.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].distanceM).toBeNull(); // the retake came without a position

    const listed = (await listProofCampaigns(new Date("2026-11-02T10:00:00Z"))).find((c) => c.id === campaign.id);
    expect(listed?.sites[0].photo?.id).toBe(rows[0].id);

    expect(await deleteProofPhotoAction(rows[0].id)).toEqual({ ok: true });
    expect(await prisma.campaignProofPhoto.count({ where: { campaignId: campaign.id } })).toBe(0);
  });

  it("stores the distance to the site when the phone gives its position", async () => {
    const { campaign, location } = await setup();
    await uploadProofPhotoAction(form(campaign.id, location.id, jpeg("c"), [47.4996238, 19.0575847]));
    const row = await prisma.campaignProofPhoto.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(row.distanceM).toBeGreaterThan(450);
    expect(row.distanceM).toBeLessThan(550);
  });

  it("keeps no position for a picture chosen from the phone, and marks it as uploaded", async () => {
    const { campaign, location } = await setup();
    const fd = form(campaign.id, location.id, jpeg("lib"), [47.4873, 19.0918]);
    fd.set("source", "upload");
    expect(await uploadProofPhotoAction(fd)).toEqual({ ok: true });
    const row = await prisma.campaignProofPhoto.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(row.source).toBe("upload");
    expect([row.latitude, row.longitude, row.distanceM]).toEqual([null, null, null]);
  });

  it("leaves a campaign ticked „Nem kell igazolókép” off the phone page", async () => {
    const { campaign } = await setup();
    const listed = async () =>
      (await listProofCampaigns(new Date("2026-11-02T10:00:00Z"))).some((c) => c.id === campaign.id);
    expect(await listed()).toBe(true);
    expect(await setProofPhotosNotNeededAction(campaign.id, true)).toEqual({ ok: true });
    expect(await listed()).toBe(false);
    await setProofPhotosNotNeededAction(campaign.id, false);
    expect(await listed()).toBe(true);
  });

  it("refuses a site the campaign does not run on, and a file that is not a photo", async () => {
    const { campaign, location } = await setup();
    const other = await createTestLocation(campaign.networkId, "active");
    expect((await uploadProofPhotoAction(form(campaign.id, other.id, jpeg("d")))).ok).toBe(false);
    const pdf = new File([Buffer.from("%PDF-1.4")], "x.jpg", { type: "image/jpeg" });
    expect((await uploadProofPhotoAction(form(campaign.id, location.id, pdf))).ok).toBe(false);
  });
});

describe("igazolókép on Google Drive", () => {
  it("copies under Client_Campaign/…, drops the VPS copy after a week, then reads it back from Drive", async () => {
    const { mkdtemp, writeFile, chmod, readFile } = await import("node:fs/promises");
    const { existsSync } = await import("node:fs");
    const path = await import("node:path");
    const os = await import("node:os");
    // A stand-in rclone: "copyto src remote:path" copies into a folder, "cat" prints it back.
    const dir = await mkdtemp(path.join(os.tmpdir(), "fake-rclone-"));
    const bin = path.join(dir, "rclone");
    await writeFile(
      bin,
      `#!/bin/sh\nshift 2\nroot="${dir}/drive"\ncase "$1" in\n copyto) mkdir -p "$root/$(dirname "\${3#*:}")"; cp "$2" "$root/\${3#*:}";;\n cat) cat "$root/\${2#*:}";;\n deletefile) rm -f "$root/\${2#*:}";;\nesac\n`,
    );
    await chmod(bin, 0o755);
    process.env.RCLONE_PATH = bin;
    process.env.PROOF_PHOTO_DRIVE = "drive:";
    const { syncProofPhotosToDrive, readProofPhoto } = await import("@/server/proof-photos/drive");

    const { campaign, location } = await setup();
    await uploadProofPhotoAction(form(campaign.id, location.id, jpeg("drive")));
    const t0 = new Date();
    await syncProofPhotosToDrive(t0);
    let row = await prisma.campaignProofPhoto.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(row.drivePath).toMatch(/_1078 Budapest, Pipacs utca 25_\d{4}-\d{2}-\d{2}\.jpg$/);
    expect(row.drivePath!.split("/")).toHaveLength(2);
    const original = await readFile(row.storagePath);

    await syncProofPhotosToDrive(new Date(t0.getTime() + 8 * 24 * 3600 * 1000));
    row = await prisma.campaignProofPhoto.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(row.localRemovedAt).not.toBeNull();
    expect(existsSync(row.storagePath)).toBe(false);
    expect((await readProofPhoto(row)).equals(original)).toBe(true);

    delete process.env.PROOF_PHOTO_DRIVE;
    delete process.env.RCLONE_PATH;
  });
});

describe("igazoló deck", () => {
  it("names the period like the sample", async () => {
    const { proofPeriod } = await import("@/server/proof-photos/pptx");
    expect(proofPeriod(new Date("2026-11-01"), new Date("2026-11-14"))).toBe("2026. november 1. – november 14.");
    expect(proofPeriod(new Date("2026-12-20"), new Date("2027-01-05"))).toBe("2026. december 20. – 2027. január 5.");
  });

  it("is a PowerPoint with a cover and one page per two sites", async () => {
    const { unzipSync, strFromU8 } = await import("fflate");
    const { buildProofDeck } = await import("@/server/proof-photos/pptx");
    const { campaign, location } = await setup();
    const second = await createTestLocation(campaign.networkId, "active");
    const third = await createTestLocation(campaign.networkId, "active");
    for (const l of [second, third]) await prisma.campaignScreen.create({ data: { campaignId: campaign.id, locationId: l.id, slotIndex: 0 } });
    await uploadProofPhotoAction(form(campaign.id, location.id, jpeg("deck")));

    const deck = await buildProofDeck(campaign.id);
    expect(deck?.filename).toMatch(/^Igazolo_.+_2026_november\.pptx$/);
    const files = unzipSync(new Uint8Array(deck!.buffer));
    const slides = Object.keys(files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
    expect(slides).toHaveLength(3); // cover + ceil(3 / 2)
    const cover = strFromU8(files["ppt/slides/slide1.xml"]);
    expect(cover).toContain("KAMPÁNYIGAZOLÓ RIPORT");
    expect(cover).toContain("1078 Budapest, Pipacs utca 25");
    expect(strFromU8(files["ppt/slides/slide3.xml"])).toContain("Még nincs igazolókép");
  });
});

describe("pre-built igazolókép exports", () => {
  it("builds once, serves the kept copy, and rebuilds when a photo changes", async () => {
    const { mkdtemp } = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const { unzipSync } = await import("fflate");
    const before = process.env.STORAGE_ROOT;
    process.env.STORAGE_ROOT = await mkdtemp(path.join(os.tmpdir(), "proof-exports-"));
    try {
      const { exportStatus, exportFile, prebuildCampaignExports } = await import("@/server/proof-photos/exports");
      const { campaign, location } = await setup();
      expect(await exportStatus(campaign.id, "zip")).toEqual({ state: "error", error: "Ehhez a kampányhoz még nincs igazolókép." });

      await uploadProofPhotoAction(form(campaign.id, location.id, jpeg("first")));
      await prebuildCampaignExports(campaign.id); // every site has its photo: both are built
      expect(await exportStatus(campaign.id, "zip")).toEqual({ state: "ready" });
      expect(await exportStatus(campaign.id, "pptx")).toEqual({ state: "ready" });
      const first = await exportFile(campaign.id, "zip");
      if ("error" in first) throw new Error(first.error);
      expect(Object.keys(unzipSync(new Uint8Array(first.buffer)))).toHaveLength(1);

      // A retake makes the kept copy stale; the status starts a rebuild.
      await uploadProofPhotoAction(form(campaign.id, location.id, jpeg("second")));
      expect((await exportStatus(campaign.id, "zip")).state).toBe("building");
      const second = await exportFile(campaign.id, "zip");
      if ("error" in second) throw new Error(second.error);
      expect(Buffer.compare(first.buffer, second.buffer)).not.toBe(0);
      expect(await exportStatus(campaign.id, "zip")).toEqual({ state: "ready" });
    } finally {
      if (before === undefined) delete process.env.STORAGE_ROOT;
      else process.env.STORAGE_ROOT = before;
    }
  });
});
