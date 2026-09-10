import { requirePermission } from "@/server/auth/guard";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { listAuditLog } from "@/server/compliance/queries";
import { AuditLogSection } from "./audit-log-section";

export default async function AuditNaploPage() {
  await requirePermission("manageSettings");

  const auditLog = await listAuditLog();

  return (
    <div>
      <PageHeader title={hu.nav.auditNaplo} description="Ki mit módosított és mikor — a napló egyetlen szerepkör számára sem szerkeszthető vagy törölhető." />
      <div className="mt-4">
        <AuditLogSection rows={auditLog} />
      </div>
    </div>
  );
}
