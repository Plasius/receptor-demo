import { describe, expect, it } from "vitest";
import { can, PERMISSIONS, ROLES, type Permission } from "@/lib/roles";

const ALL_PERMISSIONS = Object.keys(PERMISSIONS.admin) as Permission[];

describe("RBAC permission matrix", () => {
  it("admin has every permission", () => {
    for (const perm of ALL_PERMISSIONS) {
      expect(can("admin", perm)).toBe(true);
    }
  });

  it("viewer has no write permission, only viewAll", () => {
    for (const perm of ALL_PERMISSIONS) {
      if (perm === "viewAll") {
        expect(can("viewer", perm)).toBe(true);
      } else {
        expect(can("viewer", perm)).toBe(false);
      }
    }
  });

  it("finance can manage finance and invoices but not bookings, users, settings, master data, or documents", () => {
    expect(can("finance", "manageFinance")).toBe(true);
    expect(can("finance", "manageInvoices")).toBe(true);
    expect(can("finance", "manageBookings")).toBe(false);
    expect(can("finance", "manageUsers")).toBe(false);
    expect(can("finance", "manageSettings")).toBe(false);
    expect(can("finance", "manageMasterData")).toBe(false);
    expect(can("finance", "manageDocuments")).toBe(false);
  });

  it("operator can manage bookings and documents but not finance or invoices", () => {
    expect(can("operator", "manageBookings")).toBe(true);
    expect(can("operator", "manageDocuments")).toBe(true);
    expect(can("operator", "manageFinance")).toBe(false);
    expect(can("operator", "manageInvoices")).toBe(false);
    expect(can("operator", "manageUsers")).toBe(false);
    expect(can("operator", "manageSettings")).toBe(false);
    expect(can("operator", "manageMasterData")).toBe(false);
  });

  it("field staff member reads everything and may only take igazolóképek — never device maintenance", () => {
    for (const perm of ALL_PERMISSIONS) {
      expect(can("fieldstaff", perm)).toBe(perm === "viewAll" || perm === "manageProofPhotos");
    }
    expect(can("operator", "manageProofPhotos")).toBe(true);
    expect(can("viewer", "manageProofPhotos")).toBe(false);
  });

  it("every role is defined for every permission (no accidental gaps in the matrix)", () => {
    for (const role of ROLES) {
      for (const perm of ALL_PERMISSIONS) {
        expect(typeof can(role, perm)).toBe("boolean");
      }
    }
  });

  it("only admin can manage users and settings", () => {
    for (const role of ROLES) {
      if (role === "admin") continue;
      expect(can(role, "manageUsers")).toBe(false);
      expect(can(role, "manageSettings")).toBe(false);
    }
  });
});
