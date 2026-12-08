import { z } from "zod";
import { emailSchema } from "../auth/auth.schemas.js";

export const projectKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, "must be 2-10 letters or digits, starting with a letter");

export const createProjectSchema = z.object({
  key: projectKeySchema,
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).default(""),
});

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(2000).optional(),
    archived: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "at least one field is required");

export const listProjectsQuerySchema = z.object({
  archived: z.enum(["true", "false"]).default("false"),
});

/** Roles that can be granted; ownership is never transferred through the members API. */
export const assignableRoleSchema = z.enum(["ADMIN", "MEMBER", "VIEWER"]);

export const addMemberSchema = z.object({
  email: emailSchema,
  role: assignableRoleSchema.default("MEMBER"),
});

export const updateMemberSchema = z.object({ role: assignableRoleSchema });

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type AddMemberInput = z.infer<typeof addMemberSchema>;
