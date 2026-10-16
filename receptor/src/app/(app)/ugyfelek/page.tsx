import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { ClientsSection } from "../kampanyok/clients-section";

export default async function UgyfelekPage() {
  await requireUser();
  const clients = await prisma.client.findMany({ orderBy: { name: "asc" } });
  return (
    <div className="space-y-6">
      <PageHeader
        title={hu.nav.ugyfelek}
        description="Hirdetők és ügynökségek számlázási adatokkal. Ügynökségnél nincs szerződés-lépés, és a kampányához ügynökségi megbízási díj adható meg."
      />
      <ClientsSection clients={clients} />
    </div>
  );
}
