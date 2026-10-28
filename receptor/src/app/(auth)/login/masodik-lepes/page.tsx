import { redirect } from "next/navigation";
import { prisma } from "@/server/db/client";
import { getPendingUserId } from "@/server/auth/two-factor";
import { hu } from "@/lib/hu";
import { SecondStepForm } from "./second-step-form";

export const dynamic = "force-dynamic";

/** Second login step: only reachable for 5 minutes after a correct password. */
export default async function SecondStepPage() {
  const userId = await getPendingUserId();
  if (!userId) redirect("/login");
  const [user, passkeys] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { totpEnabledAt: true } }),
    prisma.passkeyCredential.count({ where: { userId } }),
  ]);

  return (
    <div className="flex flex-1 items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-1 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">{hu.app.name}</h1>
          <p className="text-sm text-muted-foreground">Második lépés</p>
        </div>
        <SecondStepForm hasPasskey={passkeys > 0} hasTotp={Boolean(user.totpEnabledAt)} />
      </div>
    </div>
  );
}
