export const ROLES = ["admin", "finance", "operator", "viewer"] as const;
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
};

/** Where a login lands: the partner portal for partner accounts, the CMS dashboard otherwise. */
export function homePathFor(role: string): string {
  return isPartnerRole(role) ? "/portal" : "/dashboard";
}
