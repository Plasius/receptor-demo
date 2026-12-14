import { prisma } from "@/server/db/client";
import type { Role } from "@/lib/roles";
import { requirePermission } from "@/server/auth/guard";
import { getSettings } from "@/server/settings/service";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { UsersSection } from "./users-section";
import { CompanySettingsForm } from "./company-settings-form";
import { BackupSection } from "./backup-section";
import { TwoFactorSection } from "./two-factor-section";
import { twoFactorEnforced } from "@/server/auth/two-factor";
import { can } from "@/lib/roles";

export default async function BeallitasokPage() {
  // Viewers (read-only) see the page too; 2FA set-up and the full backup stay admin-only.
  const actor = await requirePermission("viewAll");
  const isAdmin = can(actor.role, "manageSettings");

  const [me, users, settings] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: actor.id },
      include: {
        passkeys: { orderBy: { createdAt: "asc" } },
        trustedDevices: { where: { expiresAt: { gt: new Date() } }, orderBy: { lastUsedAt: "desc" } },
        _count: { select: { recoveryCodes: { where: { usedAt: null } } } },
      },
    }),
    // Partner portal logins are managed on the Partnerek page.
    prisma.user.findMany({ where: { partnerId: null }, orderBy: { createdAt: "asc" } }),
    getSettings(),
  ]);

  return (
    <div className="space-y-8">
      <PageHeader title={hu.nav.beallitasok} description="Felhasználók, cégadatok és integrációs kulcsok." />
      {isAdmin && (
        <TwoFactorSection
          enforced={twoFactorEnforced()}
          totpEnabled={me.totpEnabledAt !== null}
          recoveryCodesLeft={me._count.recoveryCodes}
          passkeys={me.passkeys.map((p) => ({
            id: p.id,
            name: p.name,
            createdAt: p.createdAt.toISOString(),
            lastUsedAt: p.lastUsedAt?.toISOString() ?? null,
          }))}
          trustedDevices={me.trustedDevices.map((t) => ({
            id: t.id,
            label: t.label,
            lastUsedAt: t.lastUsedAt.toISOString(),
            expiresAt: t.expiresAt.toISOString(),
          }))}
        />
      )}
      <CompanySettingsForm settings={settings} />
      {isAdmin && <BackupSection />}
      <UsersSection
        users={users.map((u) => ({
          id: u.id,
          email: u.email,
          name: u.name,
          role: u.role as Role,
          active: u.active,
        }))}
      />
    </div>
  );
}
