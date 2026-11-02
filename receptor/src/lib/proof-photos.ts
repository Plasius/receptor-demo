/**
 * Igazolókép helpers shared by the phone page and the server: the distance
 * that picks the most likely site, and the file names of the client download.
 */

/** Metres between two points (haversine; plenty for "which site am I at"). */
export function distanceMetres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * One part of a file name, kept as written (accents, spaces, commas) except the
 * characters Windows and macOS refuse in a name, which become "-".
 */
export function fileNamePart(value: string): string {
  return value
    .replace(/[\u0000-\u001F]/g, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
}

/** The download folder: Client_Campaign. */
export function proofFolderName(clientName: string, campaignTitle: string): string {
  return `${fileNamePart(clientName)}_${fileNamePart(campaignTitle)}`;
}

/**
 * Client_Campaign_Address_Date.jpg for each photo (date = the Budapest day it
 * was taken, YYYY-MM-DD). Two photos that would get the same name get " (2)", " (3)"….
 */
export function proofFileNames(
  clientName: string,
  campaignTitle: string,
  photos: { address: string; day: string; ext: string }[],
): string[] {
  const base = proofFolderName(clientName, campaignTitle);
  const used = new Map<string, number>();
  return photos.map((p) => {
    const stem = `${base}_${fileNamePart(p.address)}_${p.day}`;
    const key = `${stem}.${p.ext}`.toLowerCase();
    const n = (used.get(key) ?? 0) + 1;
    used.set(key, n);
    return n === 1 ? `${stem}.${p.ext}` : `${stem} (${n}).${p.ext}`;
  });
}
