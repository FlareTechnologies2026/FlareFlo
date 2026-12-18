export const ROLES = ['owner', 'admin', 'member'] as const;
export type Role = (typeof ROLES)[number];

/** Roles you can give someone. There is one owner: the person who made the workspace. */
export const INVITE_ROLES = ['admin', 'member'] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

const RANK: Record<Role, number> = { member: 0, admin: 1, owner: 2 };

export const hasRole = (role: Role, minimum: Role) => RANK[role] >= RANK[minimum];
