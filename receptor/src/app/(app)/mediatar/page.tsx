import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { listMediaAssets } from "@/server/signage/queries";
import { MediaLibrarySection } from "./media-library-section";

export default async function MediatarPage() {
  await requirePermission("manageMasterData");

  const [assets, networks] = await Promise.all([
    listMediaAssets(),
    prisma.network.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, fallbackMediaAssetId: true },
    }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={hu.nav.mediatar}
        description="Hirdetés-kreatívok, amiket a lejátszók letöltenek. A fájlok helyben tárolódnak, tartalom-hash alapú azonosítóval."
      />
      <MediaLibrarySection
        assets={assets.map((a) => ({
          ...a,
          createdAt: a.createdAt.toISOString().slice(0, 10),
        }))}
        networks={networks}
      />
    </div>
  );
}
