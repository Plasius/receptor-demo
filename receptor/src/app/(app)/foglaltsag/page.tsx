import { redirect } from "next/navigation";
import { occupancyHref } from "./occupancy-section";

/** Foglaltság is now a tab of Kampányok; old links (and bookmarks) land there. */
export default async function FoglaltsagRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const one = (k: string) => {
    const v = raw[k];
    return Array.isArray(v) ? v[0] : v;
  };
  redirect(occupancyHref({ network: one("network"), screen: one("screen"), year: one("year"), month: one("month") }));
}
