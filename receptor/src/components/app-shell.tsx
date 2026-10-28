"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Users, Megaphone, Wallet, Receipt, CircleDollarSign, Building2, Landmark, Clapperboard, MonitorPlay, Handshake, Settings, LogOut, ClipboardList, Percent } from "lucide-react";
import type { Role } from "@/lib/roles";
import { logoutAction } from "@/server/auth/actions";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { hu } from "@/lib/hu";
import type { SessionUser } from "@/server/auth/session";
import { can } from "@/lib/roles";
import { cn } from "@/lib/utils";

/**
 * The nav is grouped by what the page is for, not by data model. Üzletmenet
 * is the sales/leasing cycle (a booking's whole lifecycle from site to
 * client); Pénzügy is everything money-shaped once a sale exists; CMS is the
 * physical screen fleet and what plays on it, including Hálózat — despite
 * Foglaltság/Kampányok selling against it, a network's slotCount/
 * slotDurationSec/programmaticSlotIndex is playout configuration, and every
 * other row it touches (Device, MediaAsset, PlayLog) is a CMS concept.
 * Eszközök/Eszköztípusok sit here too — physical screens the signage layer
 * drives, cross-linked from Lejátszók (runtime state) to here
 * (inventory/CAPEX), not the other way round.
 *
 * Határidők has no entry of its own — it lives as a tab on Áttekintés
 * (dashboard/page.tsx), since it is itself a cross-cutting summary rather
 * than a place with its own data to manage.
 *
 * A section with a single item (Áttekintés) renders without a heading; a
 * two-way split would misrepresent it as a category.
 *
 * Pénzügy is now one page: an editable cash-flow table (line item × month,
 * by hand or via a Gemini prompt) that replaced the old FinanceEntry-based
 * tabs (Tételek/Kategóriák/Kintlévőségek/Ismétlődő költségek/Cashflow-
 * előrejelzés/Egyeztetés) as the Dashboard's source of truth. Dokumentumok
 * (supplier-invoice scanning into FinanceEntry) has no nav entry anymore for
 * the same reason — its code is left in place, just unreachable, in case it's
 * wanted again. Számlázás is unrelated to either: it's the real issued-
 * invoice lifecycle (retry/void/record payment), labelled "Számlázz.hu" since
 * that's the actual integration it manages. Kampány kiszámlázás is a read-only
 * lens onto the same booking data, per client+month, to make clear what a
 * campaign's "Havi díj" adds up to before/after it's actually invoiced.
 * Pénzügy itself is labelled "Cashflow" now and carries Feltételezések (the
 * xlsx model's editable inputs) and Változási napló (a CashFlowEntry-scoped
 * audit view — manual edits show exact old→new, Gemini edits show the
 * reason) as tabs, not separate nav entries — both are reference/history
 * views on the one cashflow table, without independent data of their own.
 *
 * Megfelelés used to be one page with three tabs (Audit napló/Adatminőség/
 * Reklámadó); Audit napló and Reklámadó are now nav entries under Rendszer,
 * and Adatminőség was removed once it had no checks left.
 */
const NAV_SECTIONS = [
  {
    label: null,
    items: [{ href: "/dashboard", label: hu.nav.dashboard, icon: LayoutDashboard, permission: null }],
  },
  {
    label: "Üzletmenet",
    items: [
      { href: "/ugyfelek", label: hu.nav.ugyfelek, icon: Users, permission: null },
      // Kampányok also carries Foglaltság (calendar) as a tab; Helyszínek also
      // carries Bérbeadók — folded in as tabs, not separate nav entries.
      { href: "/kampanyok", label: hu.nav.kampanyok, icon: Megaphone, permission: null },
      { href: "/helyszinek", label: hu.nav.helyszinek, icon: Building2, permission: "manageMasterData" },
    ],
  },
  {
    label: "Pénzügy",
    items: [
      // Feltételezések and Változási napló live as tabs on Cashflow now,
      // not separate nav entries — both are reference/history views on the
      // same cashflow table, not places with independent data to manage.
      { href: "/penzugy", label: hu.nav.penzugy, icon: Wallet, permission: null },
      { href: "/szamlazas", label: hu.nav.szamlazas, icon: Receipt, permission: null },
      { href: "/kampany-szamlazas", label: hu.nav.kampanySzamlazas, icon: CircleDollarSign, permission: null },
      { href: "/kifizetesek", label: hu.nav.kifizetesek, icon: Landmark, permission: "manageFinance" },
    ],
  },
  {
    label: "CMS",
    items: [
      { href: "/mediatar", label: hu.nav.mediatar, icon: Clapperboard, permission: "manageMasterData" },
      // Eszközök and Eszköztípusok live as tabs on Lejátszók (runtime state,
      // inventory/CAPEX, and device-type formats are the same screens, just
      // different views); Hálózatok lives as a tab on Helyszínek (a network
      // is the site's playout configuration, and every location the network
      // menu ever needed to reference lives right there already).
      { href: "/lejatszok", label: hu.nav.lejatszok, icon: MonitorPlay, permission: null },
      // Partner networks: partners, their portal logins and permissions, upload monitoring.
      { href: "/partnerek", label: hu.nav.partnerek, icon: Handshake, permission: "manageSettings" },
    ],
  },
  {
    label: "Rendszer",
    items: [
      { href: "/audit-naplo", label: hu.nav.auditNaplo, icon: ClipboardList, permission: "manageSettings" },
      { href: "/reklamado", label: hu.nav.reklamado, icon: Percent, permission: "manageSettings" },
      { href: "/beallitasok", label: hu.nav.beallitasok, icon: Settings, permission: "manageSettings" },
    ],
  },
] as const;

function initials(name: string): string {
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function AppShell({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  const pathname = usePathname();

  const sections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => item.permission === null || can(user.role, item.permission)),
  })).filter((section) => section.items.length > 0);

  return (
    <div className="flex min-h-screen">
      {/* Pinned to the viewport: the name and logout at the bottom never scroll away. */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r bg-background md:flex">
        <div className="flex h-16 items-center border-b px-6">
          <span className="text-lg font-semibold">{hu.app.name}</span>
        </div>
        <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
          {sections.map((section) => (
            <div key={section.label ?? "top"} className="space-y-1">
              {section.label && (
                <p className="px-3 pt-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {section.label}
                </p>
              )}
              {section.items.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                      active
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Icon className="size-4" />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="shrink-0 border-t p-3">
          <div className="flex items-center gap-3 rounded-md px-2 py-2">
            <Avatar className="size-8">
              <AvatarFallback>{initials(user.name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-muted-foreground">{hu.roles[user.role as Role]}</p>
            </div>
            <form action={logoutAction}>
              <Button variant="ghost" size="icon" type="submit" title={hu.nav.logout}>
                <LogOut className="size-4" />
              </Button>
            </form>
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between border-b bg-background px-4 md:hidden">
          <span className="text-lg font-semibold">{hu.app.name}</span>
          <form action={logoutAction}>
            <Button variant="ghost" size="icon" type="submit" title={hu.nav.logout}>
              <LogOut className="size-4" />
            </Button>
          </form>
        </header>
        <main className="min-w-0 flex-1 overflow-auto p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
