import { ROLES, type Role } from "../api/types";

export const RANK: Record<Role, number> = { OWNER: 4, ADMIN: 3, MEMBER: 2, VIEWER: 1 };
export type Grantable = Exclude<Role, "OWNER">;

/** Roles `actor` may grant: strictly below their own (the API enforces the same rule). */
export const grantableRoles = (actor: Role): Grantable[] =>
  ROLES.filter((r): r is Grantable => r !== "OWNER" && RANK[r] < RANK[actor]);
