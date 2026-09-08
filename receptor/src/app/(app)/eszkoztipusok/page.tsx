import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { DeviceTypesSection } from "./device-types-section";

export default async function EszkoztipusokPage() {
  await requirePermission("manageMasterData");
  const deviceTypes = await prisma.deviceType.findMany({ orderBy: { name: "asc" } });

  return (
    <div>
      <PageHeader title={hu.nav.eszkoztipusok} description="Engedélyezett kreatív-formátumok és max. hossz típusonként." />
      <DeviceTypesSection deviceTypes={deviceTypes} />
    </div>
  );
}
