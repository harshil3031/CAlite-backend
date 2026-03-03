export const ROLES = {
    SUPER_ADMIN: 'super_admin',
    ADMIN: 'admin',
    STAFF: 'staff',
    CLIENT: 'client',
} as const;

export type Role = typeof ROLES[keyof typeof ROLES];
