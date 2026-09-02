import { describe, expect, it } from "vitest";
import { describeDeleteBlockers } from "@/lib/delete-guard";

describe("describeDeleteBlockers", () => {
  it("returns null when nothing references the record", () => {
    expect(describeDeleteBlockers("hálózat", [{ label: "helyszín", count: 0 }])).toBeNull();
  });

  it("returns null for an empty blocker list", () => {
    expect(describeDeleteBlockers("hálózat", [])).toBeNull();
  });

  it("names the blocker and its count", () => {
    const message = describeDeleteBlockers("hálózat", [{ label: "helyszín", count: 3 }]);
    expect(message).toContain("3 helyszín");
    expect(message).toContain("hálózat");
  });

  it("lists every blocker, so clearing one does not just reveal the next", () => {
    const message = describeDeleteBlockers("hálózat", [
      { label: "helyszín", count: 2 },
      { label: "foglalás", count: 0 },
      { label: "lejátszási napló", count: 51 },
    ]);
    expect(message).toContain("2 helyszín");
    expect(message).toContain("51 lejátszási napló");
    // The zero-count blocker must not appear as "0 foglalás".
    expect(message).not.toContain("foglalás");
  });
});
