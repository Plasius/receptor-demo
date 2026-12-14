export const ROLES = ["admin", "operator", "viewer", "fieldstaff"] as const;
export type Role = (typeof ROLES)[number];

/** Melyik szerepkör mit tehet. `true` = teljes írás/olvasás az adott területen. */
export const PERMISSIONS = {
  admin: {
    manageUsers: true,
    manageSettings: true,
    manageMasterData: true,
    manageBookings: true,
    manageDocuments: true,
    manageCampaigns: true,
    manageProofPhotos: true,
    viewAll: true,
  },
  operator: {
    manageUsers: false,
    manageSettings: false,
    manageMasterData: false,
    manageBookings: true,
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
    manageDocuments: false,
    manageCampaigns: false,
    manageProofPhotos: true,
    viewAll: true,
  },
} as const satisfies Record<Role, Record<string, boolean>>;

export type Permission = keyof (typeof PERMISSIONS)["admin"];

export function can(role: Role, permission: Permission): boolean {
  return PERMISSIONS[role]?.[permission] ?? false;
}

export const ROLE_LABELS_HU: Record<Role, string> = {
  admin: "Adminisztrátor",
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
  return role !== "fieldstaff";
}

/** Where a login lands. Every role starts on the dashboard; kept per role so a role can get its own home. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function homePathFor(_role: string): string {
  return "/dashboard";
}
