import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { ClientsSection } from "./clients-section";

export default async function UgyfelekPage() {
  await requirePermission("manageMasterData");
  const clients = await prisma.client.findMany({ orderBy: { name: "asc" } });

  return (
    <div>
      <PageHeader title={hu.nav.ugyfelek} description="Hirdető ügyfelek törzsadatai." />
      <ClientsSection clients={clients} />
    </div>
  );
}
