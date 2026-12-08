import type { ProjectRole } from "../../generated/prisma/enums.js";
import { ForbiddenError, NotFoundError } from "../../lib/errors.js";
import type { PrismaClient } from "../../lib/prisma.js";

export const ROLE_RANK: Record<ProjectRole, number> = { OWNER: 4, ADMIN: 3, MEMBER: 2, VIEWER: 1 };

export function atLeast(role: ProjectRole, minimum: ProjectRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

/**
 * Returns the caller's role in a project. Non-members get 404, not 403, so project ids
 * cannot be probed; members without enough rights get 403.
 */
export async function requireRole(
  prisma: PrismaClient,
  projectId: string,
  userId: string,
  minimum: ProjectRole,
  notFoundMessage = "Project not found",
): Promise<ProjectRole> {
  const membership = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { role: true },
  });
  if (!membership) {
    throw new NotFoundError(notFoundMessage);
  }
  if (!atLeast(membership.role, minimum)) {
    throw new ForbiddenError(`This action requires the ${minimum.toLowerCase()} role or higher`);
  }
  return membership.role;
}
