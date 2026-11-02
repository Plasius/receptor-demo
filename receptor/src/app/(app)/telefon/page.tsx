import { prisma } from "@/server/db/client";
import { requireUser } from "@/server/auth/guard";
import { redirect } from "next/navigation";
import { can, getsFleetAlerts } from "@/lib/roles";
import { pushPublicKey } from "@/server/push/send";
import { loadDeviceRows } from "../lejatszok/device-rows";
import { PhoneHome } from "./phone-home";

export const dynamic = "force-dynamic";

/**
 * The phone home screen — where the installed iPhone app opens (app/manifest.ts):
 * how many screens are online, open alerts, then every screen with its
 * remote controls, problems first. Everything else is in the menu.
 */
export default async function TelefonPage() {
  const user = await requireUser();
  // The field staff's installed app opens here too (manifest start_url): no
  // screens or alerts for them, straight to the igazolókép page.
  if (!getsFleetAlerts(user.role)) redirect("/igazolokep");
  const now = new Date();
  const [{ devices }, alerts] = await Promise.all([
    loadDeviceRows(),
    prisma.deviceAlert.findMany({
      where: { closedAt: null },
      orderBy: { openedAt: "desc" },
      include: { device: { select: { assetId: true, location: { select: { name: true } } } } },
    }),
  ]);

  return (
    <PhoneHome
      devices={devices}
      alerts={alerts.map((a) => ({
        id: a.id,
        kind: a.kind,
        since: (a.silentSince ?? a.openedAt).toISOString(),
        assetId: a.device.assetId,
        locationName: a.device.location.name,
        provider: a.provider,
        ip: a.ip,
      }))}
      canEdit={can(user.role, "manageMasterData")}
      pushKey={pushPublicKey()}
      loadedAt={now.toISOString()}
    />
  );
}
