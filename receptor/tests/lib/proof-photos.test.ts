import { describe, expect, it } from "vitest";
import {
  distanceMetres,
  exifDateTaken,
  fileNamePart,
  isFreshPhoto,
  proofFileNames,
  proofFolderName,
} from "@/lib/proof-photos";

describe("igazolókép file names", () => {
  it("is Client_Campaign_Address_Date, accents and commas kept", () => {
    expect(proofFolderName("Südmarkt Magyarország", "Karácsony 2026")).toBe("Südmarkt Magyarország_Karácsony 2026");
    expect(
      proofFileNames("Südmarkt", "Karácsony", [{ address: "1078 Budapest, Pipacs utca 25", day: "2026-11-03", ext: "jpg" }]),
    ).toEqual(["Südmarkt_Karácsony_1078 Budapest, Pipacs utca 25_2026-11-03.jpg"]);
  });

  it("replaces characters a file name cannot hold and numbers clashes", () => {
    expect(fileNamePart(' A/B: "C"?  ')).toBe("A-B- -C--");
    const names = proofFileNames("K", "C", [
      { address: "Dió utca 1", day: "2026-11-03", ext: "jpg" },
      { address: "Dió utca 1", day: "2026-11-03", ext: "jpg" },
    ]);
    expect(names).toEqual(["K_C_Fő utca 1_2026-11-03.jpg", "K_C_Fő utca 1_2026-11-03 (2).jpg"]);
  });
});

describe("distance to a site", () => {
  it("is about 500 m between Pipacs utca 25 and Rozmaring utca 1", () => {
    const d = distanceMetres({ lat: 47.4873, lng: 19.07004 }, { lat: 47.4996238, lng: 19.0575847 });
    expect(d).toBeGreaterThan(450);
    expect(d).toBeLessThan(550);
  });
});

/** A minimal JPEG carrying only an EXIF DateTimeOriginal (little-endian TIFF). */
function jpegWithExifDate(date: string): Uint8Array {
  const tiff = new Uint8Array(8 + 2 + 12 + 4 + 2 + 12 + 4 + 20);
  const v = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49, 0x2a, 0x00]);
  v.setUint32(4, 8, true);
  // IFD0: one entry, ExifIFD pointer → 26
  v.setUint16(8, 1, true);
  v.setUint16(10, 0x8769, true);
  v.setUint16(12, 4, true);
  v.setUint32(14, 1, true);
  v.setUint32(18, 26, true);
  // ExifIFD at 26: DateTimeOriginal, ASCII, 20 bytes at 44
  v.setUint16(26, 1, true);
  v.setUint16(28, 0x9003, true);
  v.setUint16(30, 2, true);
  v.setUint32(32, 20, true);
  v.setUint32(36, 44, true);
  tiff.set(new TextEncoder().encode(`${date}\0`), 44);
  const app1 = new Uint8Array(4 + 6 + tiff.length);
  app1.set([0xff, 0xe1, ((app1.length - 2) >> 8) & 0xff, (app1.length - 2) & 0xff]);
  app1.set(new TextEncoder().encode("Exif\0\0"), 4);
  app1.set(tiff, 10);
  return new Uint8Array([0xff, 0xd8, ...app1, 0xff, 0xda, 0, 2]);
}

describe("camera photo or older picture", () => {
  it("reads the EXIF date a picture was taken", () => {
    expect(exifDateTaken(jpegWithExifDate("2026:11:02 14:05:09"))).toBe("2026:11:02 14:05:09");
    expect(exifDateTaken(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBeNull();
    expect(exifDateTaken(new Uint8Array([0x89, 0x50]))).toBeNull();
  });

  it("counts a picture as just taken only within 10 minutes", () => {
    const now = new Date(2026, 10, 2, 14, 10, 0).getTime();
    expect(isFreshPhoto("2026:11:02 14:05:09", 0, now)).toBe(true);
    expect(isFreshPhoto("2026:10:20 09:00:00", now, now)).toBe(false); // old photo, even if the file is new
    expect(isFreshPhoto(null, now - 60_000, now)).toBe(true);
    expect(isFreshPhoto(null, now - 3600_000, now)).toBe(false);
  });
});
