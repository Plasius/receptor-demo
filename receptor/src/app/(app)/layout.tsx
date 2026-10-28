import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth/session";
import { AppShell } from "@/components/app-shell";
import { isPartnerRole } from "@/lib/roles";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // Partner logins never see the CMS, not even its shell.
  if (isPartnerRole(user.role)) redirect("/portal");

  // Staging runs a copy of production data on the same server; the bar makes
  // it impossible to mistake one for the other (DEPLOY.md §10).
  const staging = process.env.RECEPTOR_ENV === "staging";
  return (
    <>
      {staging && (
        <div className="sticky top-0 z-[60] bg-amber-400 px-4 py-1 text-center text-xs font-semibold text-black">
          STAGING — tesztkörnyezet, nem az éles rendszer. Számlázás és AI-kinyerés teszt módban.
        </div>
      )}
      <AppShell user={user}>{children}</AppShell>
    </>
  );
}
