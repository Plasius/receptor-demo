import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/auth/guard";
import { getSettings } from "@/server/settings/service";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { UsersSection } from "./users-section";
import { CompanySettingsForm } from "./company-settings-form";
import { BackupSection } from "./backup-section";

export default async function BeallitasokPage() {
  await requirePermission("manageSettings");

  const [users, settings] = await Promise.all([
    // Partner portal logins are managed on the Partnerek page.
    prisma.user.findMany({ where: { partnerId: null }, orderBy: { createdAt: "asc" } }),
    getSettings(),
  ]);

  return (
    <div className="space-y-8">
      <PageHeader title={hu.nav.beallitasok} description="Felhasználók, cégadatok és integrációs kulcsok." />
      <CompanySettingsForm settings={settings} />
      <BackupSection />
      <UsersSection
        users={users.map((u) => ({
          id: u.id,
          email: u.email,
          name: u.name,
          role: u.role as "admin" | "finance" | "operator" | "viewer",
          active: u.active,
        }))}
      />
    </div>
  );
}
