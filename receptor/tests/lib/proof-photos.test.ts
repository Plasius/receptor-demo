import { describe, expect, it } from "vitest";
import { distanceMetres, fileNamePart, proofFileNames, proofFolderName } from "@/lib/proof-photos";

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
