export const ROLES = ["admin", "finance", "operator", "viewer", "fieldstaff"] as const;
export type Role = (typeof ROLES)[number];

/** Melyik szerepkör mit tehet. `true` = teljes írás/olvasás az adott területen. */
export const PERMISSIONS = {
  admin: {
    manageUsers: true,
    manageSettings: true,
    manageMasterData: true,
    manageBookings: true,
    manageFinance: true,
    manageInvoices: true,
    manageDocuments: true,
    manageCampaigns: true,
    manageProofPhotos: true,
    viewAll: true,
  },
  finance: {
    manageUsers: false,
    manageSettings: false,
    manageMasterData: false,
    manageBookings: false,
    manageFinance: true,
    manageInvoices: true,
    manageDocuments: false,
    manageCampaigns: false,
    manageProofPhotos: false,
    viewAll: true,
  },
  operator: {
    manageUsers: false,
    manageSettings: false,
    manageMasterData: false,
    manageBookings: true,
    manageFinance: false,
    manageInvoices: false,
    manageDocuments: true,
    manageCampaigns: true,
    manageProofPhotos: true,
    viewAll: true,
  },
  viewer: {
    manageUsers: false,
    manageSettings: false,
    manageMasterData: false,
    manageBookings: false,
    manageFinance: false,
    manageInvoices: false,
    manageDocuments: false,
    manageCampaigns: false,
    manageProofPhotos: false,
    viewAll: true,
  },
  /**
   * The field staff (2026-11-02): the whole CMS read-only, plus taking the
   * igazolókép at the start of a campaign. Their phone opens on /igazolokep,
   * never on the screens page, and they get no fleet push alerts. More rights
   * may be added here later — never device maintenance (manageMasterData).
   */
  fieldstaff: {
    manageUsers: false,
    manageSettings: false,
    manageMasterData: false,
    manageBookings: false,
    manageFinance: false,
    manageInvoices: false,
    manageDocuments: false,
    manageCampaigns: false,
    manageProofPhotos: true,
    viewAll: true,
  },
} as const satisfies Record<Role, Record<string, boolean>>;

export type Permission = keyof (typeof PERMISSIONS)["admin"];

/**
 * Partner portal logins (/portal). They hold no CMS permission at all: the
 * CMS guard refuses them outright, and the portal checks their own access
 * (src/server/partner/access.ts).
 */
export const PARTNER_ROLES = ["partner_central", "partner_store"] as const;
export type PartnerRole = (typeof PARTNER_ROLES)[number];
export type AnyRole = Role | PartnerRole;

export function isPartnerRole(role: string): role is PartnerRole {
  return (PARTNER_ROLES as readonly string[]).includes(role);
}

export const PARTNER_ROLE_LABELS_HU: Record<PartnerRole, string> = {
  partner_central: "Központ",
  partner_store: "Üzlet",
};

export function can(role: AnyRole, permission: Permission): boolean {
  return isPartnerRole(role) ? false : PERMISSIONS[role][permission];
}

export const ROLE_LABELS_HU: Record<Role, string> = {
  admin: "Adminisztrátor",
  finance: "Pénzügy",
  operator: "Operátor",
  viewer: "Csak olvasás (megtekintő)",
  fieldstaff: "Terepi munkatárs (olvasás + igazolókép)",
};

/** Roles whose CMS is read-only apart from what their own pages allow (the banner and greyed-out controls). */
export function isReadOnlyRole(role: string): boolean {
  return role === "viewer" || role === "fieldstaff";
}

/**
 * Whether a login gets the fleet's push alerts and the screens-first phone
 * home. The field staff don't: their phone app opens on the igazolókép page.
 */
export function getsFleetAlerts(role: string): boolean {
  return role !== "fieldstaff" && !isPartnerRole(role);
}

/** Where a login lands: the partner portal for partner accounts, the CMS dashboard otherwise. */
export function homePathFor(role: string): string {
  return isPartnerRole(role) ? "/portal" : "/dashboard";
}
