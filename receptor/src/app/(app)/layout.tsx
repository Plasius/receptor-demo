import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth/session";
import { AppShell } from "@/components/app-shell";
import { isPartnerRole, isReadOnlyRole } from "@/lib/roles";
import { ReadOnlyProvider } from "@/components/read-only";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // Partner logins never see the CMS, not even its shell.
  if (isPartnerRole(user.role)) redirect("/portal");

  // Staging runs a copy of production data on the same server; the bar makes
  // it impossible to mistake one for the other (DEPLOY.md §10).
  const staging = process.env.RECEPTOR_ENV === "staging";
  // Viewers and field staff see every page but change nothing (field staff: except
  // the igazolókép page, which lifts this for itself).
  const readOnly = isReadOnlyRole(user.role);
  return (
    <>
      {staging && (
        <div className="bg-amber-400 px-4 py-1 text-center text-xs font-semibold text-black">
          STAGING — tesztkörnyezet, nem az éles rendszer. Számlázás és AI-kinyerés teszt módban.
        </div>
      )}
      {readOnly && (
        <div className="bg-sky-600 px-4 py-1 text-center text-xs font-semibold text-white">
          {user.role === "fieldstaff"
            ? "Csak megtekintés — igazolóképet tölthetsz fel, mást nem tudsz módosítani."
            : "Csak megtekintés — mindent láthatsz, de semmit nem tudsz módosítani."}
        </div>
      )}
      <ReadOnlyProvider readOnly={readOnly}>
        <AppShell user={user}>{children}</AppShell>
      </ReadOnlyProvider>
    </>
  );
}
