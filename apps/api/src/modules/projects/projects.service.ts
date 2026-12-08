import type { ProjectRole } from "../../generated/prisma/enums.js";
import { ConflictError, ForbiddenError, NotFoundError } from "../../lib/errors.js";
import { type PrismaClient, isUniqueViolation } from "../../lib/prisma.js";
import { ROLE_RANK, requireRole } from "./access.js";
import type { AddMemberInput, CreateProjectInput, UpdateProjectInput } from "./projects.schemas.js";

const MEMBER_SELECT = {
  role: true,
  joinedAt: true,
  user: { select: { id: true, name: true, email: true } },
} as const;

export interface ProjectSummary {
  id: string;
  key: string;
  name: string;
  description: string;
  archived: boolean;
  role: ProjectRole;
  taskCount: number;
  doneCount: number;
  progress: number;
  createdAt: Date;
}

export function progressPercent(done: number, total: number): number {
  return total === 0 ? 0 : Math.round((done / total) * 1000) / 10;
}

export class ProjectService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(userId: string, includeArchived: boolean): Promise<ProjectSummary[]> {
    const memberships = await this.prisma.projectMember.findMany({
      where: { userId, ...(includeArchived ? {} : { project: { archivedAt: null } }) },
      select: { role: true, project: true },
      orderBy: { project: { name: "asc" } },
    });
    const ids = memberships.map((m) => m.project.id);
    const counts = await this.prisma.task.groupBy({
      by: ["projectId", "status"],
      where: { projectId: { in: ids } },
      _count: { _all: true },
    });
    return memberships.map(({ role, project }) => {
      const rows = counts.filter((c) => c.projectId === project.id);
      const taskCount = rows.reduce((sum, row) => sum + row._count._all, 0);
      const doneCount = rows.find((row) => row.status === "DONE")?._count._all ?? 0;
      return {
        id: project.id,
        key: project.key,
        name: project.name,
        description: project.description,
        archived: project.archivedAt !== null,
        role,
        taskCount,
        doneCount,
        progress: progressPercent(doneCount, taskCount),
        createdAt: project.createdAt,
      };
    });
  }

  async create(userId: string, input: CreateProjectInput) {
    try {
      const project = await this.prisma.project.create({
        data: { ...input, members: { create: { userId, role: "OWNER" } } },
      });
      return { ...this.present(project), role: "OWNER" as const };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError(`A project with key ${input.key} already exists`);
      }
      throw error;
    }
  }

  async get(projectId: string, userId: string) {
    const role = await requireRole(this.prisma, projectId, userId, "VIEWER");
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      include: { members: { select: MEMBER_SELECT, orderBy: { joinedAt: "asc" } } },
    });
    return {
      ...this.present(project),
      role,
      members: project.members.map((m) => ({ ...m.user, role: m.role, joinedAt: m.joinedAt })),
    };
  }

  async update(projectId: string, userId: string, input: UpdateProjectInput) {
    const role = await requireRole(this.prisma, projectId, userId, "ADMIN");
    if (input.archived !== undefined && role !== "OWNER") {
      throw new ForbiddenError("Only the project owner can archive or restore it");
    }
    const { archived, ...fields } = input;
    const project = await this.prisma.project.update({
      where: { id: projectId },
      data: {
        ...fields,
        ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }),
      },
    });
    return { ...this.present(project), role };
  }

  async remove(projectId: string, userId: string): Promise<void> {
    await requireRole(this.prisma, projectId, userId, "OWNER");
    await this.prisma.project.delete({ where: { id: projectId } });
  }

  // ------------------------------------------------------------------- members
  async addMember(projectId: string, actorId: string, input: AddMemberInput) {
    const actorRole = await requireRole(this.prisma, projectId, actorId, "ADMIN");
    this.assertCanGrant(actorRole, input.role);
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundError("No DevFlow account uses this email address");
    }
    try {
      const member = await this.prisma.projectMember.create({
        data: { projectId, userId: user.id, role: input.role },
        select: MEMBER_SELECT,
      });
      return { ...member.user, role: member.role, joinedAt: member.joinedAt };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError("This user is already a member of the project");
      }
      throw error;
    }
  }

  async updateMember(projectId: string, actorId: string, userId: string, role: ProjectRole) {
    const actorRole = await requireRole(this.prisma, projectId, actorId, "ADMIN");
    const target = await this.findMember(projectId, userId);
    this.assertCanManage(actorRole, target.role);
    this.assertCanGrant(actorRole, role);
    const member = await this.prisma.projectMember.update({
      where: { projectId_userId: { projectId, userId } },
      data: { role },
      select: MEMBER_SELECT,
    });
    return { ...member.user, role: member.role, joinedAt: member.joinedAt };
  }

  /** Removes a member (admins) or lets a member leave. Their open tasks become unassigned. */
  async removeMember(projectId: string, actorId: string, userId: string): Promise<void> {
    const actorRole = await requireRole(this.prisma, projectId, actorId, "VIEWER");
    const target = await this.findMember(projectId, userId);
    if (target.role === "OWNER") {
      throw new ForbiddenError("The project owner cannot leave or be removed");
    }
    if (actorId !== userId) {
      this.assertCanManage(actorRole, target.role);
    }
    await this.prisma.$transaction([
      this.prisma.task.updateMany({
        where: { projectId, assigneeId: userId, status: { not: "DONE" } },
        data: { assigneeId: null, version: { increment: 1 } },
      }),
      this.prisma.projectMember.delete({ where: { projectId_userId: { projectId, userId } } }),
    ]);
  }

  private async findMember(projectId: string, userId: string) {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { role: true },
    });
    if (!member) {
      throw new NotFoundError("Member not found");
    }
    return member;
  }

  /** Members can only be managed by someone with a strictly higher role. */
  private assertCanManage(actorRole: ProjectRole, targetRole: ProjectRole): void {
    if (ROLE_RANK[actorRole] <= ROLE_RANK[targetRole]) {
      throw new ForbiddenError("You cannot manage a member with an equal or higher role");
    }
  }

  /** Admins can grant member and viewer; only the owner can grant admin. */
  private assertCanGrant(actorRole: ProjectRole, role: ProjectRole): void {
    if (ROLE_RANK[role] >= ROLE_RANK[actorRole]) {
      throw new ForbiddenError(`You cannot grant the ${role.toLowerCase()} role`);
    }
  }

  private present(project: {
    id: string;
    key: string;
    name: string;
    description: string;
    archivedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: project.id,
      key: project.key,
      name: project.name,
      description: project.description,
      archived: project.archivedAt !== null,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    };
  }
}
