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

export function can(role: Role, permission: Permission): boolean {
  return PERMISSIONS[role][permission];
}

export const ROLE_LABELS_HU: Record<Role, string> = {
  admin: "Adminisztrátor",
  finance: "Pénzügy",
  operator: "Operátor",
  viewer: "Megtekintő",
};
