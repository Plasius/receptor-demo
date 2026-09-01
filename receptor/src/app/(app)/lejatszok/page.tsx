import { requireUser } from "@/server/auth/guard";
import { can } from "@/lib/roles";
import { PageHeader } from "@/components/page-header";
import { hu } from "@/lib/hu";
import { listPlayers } from "@/server/signage/queries";
import { PlayersSection } from "./players-section";

export default async function LejatszokPage() {
  const user = await requireUser();
  const canEdit = can(user.role, "manageMasterData");

  const players = await listPlayers();

  return (
    <div className="space-y-6">
      <PageHeader
        title={hu.nav.lejatszok}
        description="Az Android lejátszók futásidejű állapota: online/offline, futó lista, önbevallott egészség-telemetria és regisztráció. Az eszköz-törzsadat és a beruházás a Törzsadatok → Eszközök fülön van."
      />
      <PlayersSection
        players={players.map((p) => ({
          ...p,
          lastSeenAt: p.lastSeenAt ? p.lastSeenAt.toISOString() : null,
          registrationTokenExpiresAt: p.registrationTokenExpiresAt
            ? p.registrationTokenExpiresAt.toISOString()
            : null,
        }))}
        canEdit={canEdit}
        canSimulate={process.env.NODE_ENV !== "production"}
      />
    </div>
  );
}
