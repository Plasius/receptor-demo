import { NextResponse } from "next/server";
import { zipSync } from "fflate";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { readProofPhoto } from "@/server/proof-photos/drive";
import { writeAuditLog } from "@/server/audit/log";
import { budapestDay } from "@/lib/budapest-time";
import { proofFileNames, proofFolderName } from "@/lib/proof-photos";

/**
 * GET /api/campaigns/[id]/proof-photos — every igazolókép of a campaign as one
 * ZIP with a single folder Client_Campaign/, each photo named
 * Client_Campaign_Address_Date.jpg, ready to send to the client.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requirePermission("viewAll");
  } catch {
    return NextResponse.json({ error: "Nincs jogosultság." }, { status: 403 });
  }
  const { id } = await params;
  const campaign = await prisma.campaign.findFirst({
    where: { id, partnerId: null },
    include: { client: true, screens: { select: { locationId: true } }, proofPhotos: { include: { location: true } } },
  });
  if (!campaign) return NextResponse.json({ error: "Nincs ilyen kampány." }, { status: 404 });
  // Only the sites the campaign runs on now (a site taken off the campaign keeps its row, not its place here).
  const onAir = new Set(campaign.screens.map((s) => s.locationId));
  const current = campaign.proofPhotos.filter((p) => onAir.has(p.locationId));
  if (current.length === 0) {
    return NextResponse.json({ error: "Ehhez a kampányhoz még nincs igazolókép." }, { status: 404 });
  }

  const address = (l: { address: string | null; name: string }) => l.address ?? l.name;
  const photos = [...current].sort((a, b) => address(a.location).localeCompare(address(b.location), "hu"));
  const folder = proofFolderName(campaign.client.name, campaign.title);
  const names = proofFileNames(
    campaign.client.name,
    campaign.title,
    photos.map((p) => ({
      address: address(p.location),
      day: budapestDay(p.takenAt).toISOString().slice(0, 10),
      ext: p.mime === "image/png" ? "png" : "jpg",
    })),
  );
  const files: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const [i, p] of photos.entries()) {
    files[`${folder}/${names[i]}`] = [new Uint8Array(await readProofPhoto(p)), { level: 0 }];
  }
  const zip = zipSync(files);

  await writeAuditLog({ userId: user.id, action: "create", entityType: "Export", entityId: `igazolokepek-${campaign.id}` });
  return new NextResponse(new Uint8Array(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="igazolokepek.zip"; filename*=UTF-8''${encodeURIComponent(folder)}.zip`,
      "Cache-Control": "private, no-store",
    },
  });
}
