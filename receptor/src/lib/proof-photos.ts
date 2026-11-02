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

/**
 * When a JPEG says it was taken (EXIF DateTimeOriginal, else DateTime), as
 * "YYYY:MM:DD HH:MM:SS" in the camera's local time; null when the file has no
 * such date (not a JPEG, no EXIF, or stripped).
 */
export function exifDateTaken(bytes: Uint8Array): string | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let p = 2;
  while (p + 4 <= bytes.length && bytes[p] === 0xff) {
    const marker = bytes[p + 1];
    const len = (bytes[p + 2] << 8) | bytes[p + 3];
    if (marker === 0xda) return null; // image data starts: no EXIF before it
    const isExif =
      marker === 0xe1 && String.fromCharCode(...bytes.subarray(p + 4, p + 8)) === "Exif" && bytes[p + 8] === 0;
    if (isExif) return readTiffDate(bytes.subarray(p + 10, p + 2 + len));
    p += 2 + len;
  }
  return null;
}

function readTiffDate(t: Uint8Array): string | null {
  if (t.length < 8) return null;
  const le = t[0] === 0x49; // "II" little-endian, "MM" big-endian
  const u16 = (o: number) => (o + 2 > t.length ? 0 : le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1]);
  const u32 = (o: number) =>
    o + 4 > t.length
      ? 0
      : le
        ? (t[o] | (t[o + 1] << 8) | (t[o + 2] << 16) | (t[o + 3] << 24)) >>> 0
        : ((t[o] << 24) | (t[o + 1] << 16) | (t[o + 2] << 8) | t[o + 3]) >>> 0;
  const ascii = (o: number) => {
    const s = String.fromCharCode(...t.subarray(o, o + 19));
    return /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? s : null;
  };
  const entries = (ifd: number) =>
    Array.from({ length: Math.min(u16(ifd), 500) }, (_, i) => ({ tag: u16(ifd + 2 + i * 12), at: ifd + 2 + i * 12 }));

  const ifd0 = u32(4);
  let dateTime: string | null = null;
  let exifIfd = 0;
  for (const e of entries(ifd0)) {
    if (e.tag === 0x0132) dateTime = ascii(u32(e.at + 8));
    if (e.tag === 0x8769) exifIfd = u32(e.at + 8);
  }
  if (exifIfd) {
    for (const e of entries(exifIfd)) if (e.tag === 0x9003) return ascii(u32(e.at + 8)) ?? dateTime;
  }
  return dateTime;
}

/**
 * Whether a picture was just taken (camera) rather than chosen from the
 * library: its EXIF date — or, without one, the file's own time — is within
 * 10 minutes of now. Only a fresh photo keeps the phone's position as evidence.
 */
export function isFreshPhoto(exifDate: string | null, fileLastModified: number, now: number): boolean {
  const LIMIT = 10 * 60 * 1000;
  if (exifDate) {
    const [d, t] = exifDate.split(" ");
    const [y, m, day] = d.split(":").map(Number);
    const [hh, mm, ss] = t.split(":").map(Number);
    const taken = new Date(y, m - 1, day, hh, mm, ss).getTime(); // camera local time = phone local time
    return Math.abs(now - taken) <= LIMIT;
  }
  return Math.abs(now - fileLastModified) <= LIMIT;
}
