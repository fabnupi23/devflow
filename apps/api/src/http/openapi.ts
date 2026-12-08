import { z } from "zod";
import { loginSchema, registerSchema } from "../modules/auth/auth.schemas.js";
import {
  addMemberSchema,
  createProjectSchema,
  updateMemberSchema,
  updateProjectSchema,
} from "../modules/projects/projects.schemas.js";
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  commentSchema,
  createTaskSchema,
  moveTaskSchema,
  updateTaskSchema,
} from "../modules/tasks/tasks.schemas.js";

type JsonSchema = Record<string, unknown>;

const fromZod = (schema: z.ZodType): JsonSchema => {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
  }) as JsonSchema;
  return rest;
};

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: JsonSchema) => ({ "application/json": { schema } });
const body = (name: string) => ({ required: true, content: json(ref(name)) });
const ok = (description: string, schema?: JsonSchema) =>
  schema ? { description, content: json(schema) } : { description };
const error = (description: string) => ({ description, content: json(ref("Error")) });
const listOf = (name: string) => ({ type: "array", items: ref(name) });

const uuid = { type: "string", format: "uuid" };
const nullable = (schema: JsonSchema) => ({ anyOf: [schema, { type: "null" }] });
const dateTime = { type: "string", format: "date-time" };
const pathParam = (name: string) => ({ name, in: "path", required: true, schema: uuid });
const secured = [{ bearerAuth: [] }];
const errors = (...codes: ("400" | "403" | "409")[]) => ({
  ...Object.fromEntries(
    codes.map((code) => [
      code,
      error(
        {
          "400": "Validation error",
          "403": "Your project role does not allow this action",
          "409": "Conflict (duplicate, stale version or archived project)",
        }[code],
      ),
    ]),
  ),
  "401": error("Missing or expired access token"),
  "404": error("Not found, or not visible to you"),
});

const person = { type: "object", properties: { id: uuid, name: { type: "string" } } };
const statusEnum = { enum: [...TASK_STATUSES] };
const priorityEnum = { enum: [...TASK_PRIORITIES] };
const countsBy = (keys: readonly string[]) => ({
  type: "object",
  properties: Object.fromEntries(keys.map((k) => [k, { type: "integer" }])),
});

const sessionResponse = ok("Session started; refresh token set in the `devflow_refresh` cookie", {
  type: "object",
  properties: {
    user: ref("User"),
    accessToken: { type: "string" },
    tokenType: { const: "Bearer" },
    expiresIn: { type: "integer", description: "Seconds" },
  },
});

export function buildOpenApiDocument(version: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "DevFlow API",
      version,
      description:
        "Project and task management: projects with role-based membership, Kanban tasks with " +
        "optimistic concurrency, comments, activity history, reports and a personal dashboard.\n\n" +
        "Authentication: a short-lived Bearer access token plus a rotating refresh token kept in " +
        "an httpOnly, SameSite=Strict cookie scoped to `/api/v1/auth`.",
      license: { name: "MIT", identifier: "MIT" },
    },
    servers: [{ url: "/" }],
    tags: [
      { name: "Auth" },
      { name: "Projects" },
      { name: "Members" },
      { name: "Tasks" },
      { name: "Comments" },
      { name: "Reports" },
      { name: "Health" },
    ],
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
      schemas: {
        Register: fromZod(registerSchema),
        Login: fromZod(loginSchema),
        CreateProject: fromZod(createProjectSchema),
        UpdateProject: fromZod(updateProjectSchema),
        AddMember: fromZod(addMemberSchema),
        UpdateMember: fromZod(updateMemberSchema),
        CreateTask: fromZod(createTaskSchema),
        UpdateTask: fromZod(updateTaskSchema),
        MoveTask: fromZod(moveTaskSchema),
        CreateComment: fromZod(commentSchema),
        User: {
          type: "object",
          properties: {
            id: uuid,
            email: { type: "string", format: "email" },
            name: { type: "string" },
          },
        },
        Project: {
          type: "object",
          properties: {
            id: uuid,
            key: { type: "string", examples: ["WEB"] },
            name: { type: "string" },
            description: { type: "string" },
            archived: { type: "boolean" },
            role: { enum: ["OWNER", "ADMIN", "MEMBER", "VIEWER"] },
            taskCount: { type: "integer" },
            doneCount: { type: "integer" },
            progress: { type: "number", description: "Percentage of tasks done (0–100)" },
            createdAt: dateTime,
          },
        },
        Member: {
          type: "object",
          properties: {
            id: uuid,
            name: { type: "string" },
            email: { type: "string" },
            role: { enum: ["OWNER", "ADMIN", "MEMBER", "VIEWER"] },
            joinedAt: dateTime,
          },
        },
        Task: {
          type: "object",
          properties: {
            id: uuid,
            key: { type: "string", examples: ["WEB-12"] },
            number: { type: "integer" },
            projectId: uuid,
            title: { type: "string" },
            description: { type: "string" },
            status: statusEnum,
            priority: priorityEnum,
            position: { type: "number", description: "Sort order inside the status column" },
            dueDate: nullable({ type: "string", format: "date" }),
            version: {
              type: "integer",
              description: "Send it back on PATCH/move; a stale value returns 409",
            },
            assignee: nullable(person),
            reporter: person,
            commentCount: { type: "integer" },
            createdAt: dateTime,
            updatedAt: dateTime,
            completedAt: nullable(dateTime),
          },
        },
        Comment: {
          type: "object",
          properties: { id: uuid, body: { type: "string" }, author: person, createdAt: dateTime },
        },
        Activity: {
          type: "object",
          properties: {
            id: uuid,
            type: {
              enum: [
                "CREATED",
                "UPDATED",
                "STATUS_CHANGED",
                "ASSIGNED",
                "PRIORITY_CHANGED",
                "COMMENTED",
              ],
            },
            fromValue: nullable({ type: "string" }),
            toValue: nullable({ type: "string" }),
            actor: person,
            createdAt: dateTime,
          },
        },
        ProjectReport: {
          type: "object",
          properties: {
            generatedAt: dateTime,
            totals: countsBy(["total", "done", "open", "overdue", "progress"]),
            byStatus: countsBy(TASK_STATUSES),
            openByPriority: countsBy(TASK_PRIORITIES),
            workload: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  assignee: nullable(person),
                  open: { type: "integer" },
                  done: { type: "integer" },
                },
              },
            },
            throughput: {
              type: "array",
              description: "Tasks completed per ISO week (UTC), oldest first",
              items: {
                type: "object",
                properties: {
                  week: { type: "string", format: "date" },
                  completed: { type: "integer" },
                },
              },
            },
            cycleTime: {
              type: "object",
              properties: {
                windowDays: { type: "integer" },
                samples: { type: "integer" },
                averageHours: nullable({ type: "number" }),
                medianHours: nullable({ type: "number" }),
              },
            },
          },
        },
        Dashboard: {
          type: "object",
          properties: {
            generatedAt: dateTime,
            stats: countsBy(["open", "overdue", "dueSoon", "completedThisWeek"]),
            myTasks: { type: "array", items: { type: "object" } },
            projects: listOf("Project"),
          },
        },
        Error: {
          type: "object",
          properties: {
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "string", examples: ["version_conflict"] },
                message: { type: "string" },
                details: {},
                requestId: { type: "string" },
              },
            },
          },
        },
      },
    },
    paths: {
      "/health": {
        get: {
          tags: ["Health"],
          summary: "Liveness and database connectivity",
          responses: { "200": ok("Healthy"), "503": ok("Database unavailable") },
        },
      },
      "/api/v1/auth/register": {
        post: {
          tags: ["Auth"],
          summary: "Create an account and start a session",
          requestBody: body("Register"),
          responses: {
            "201": sessionResponse,
            "400": error("Validation error"),
            "409": error("Email already registered"),
            "429": error("Too many attempts"),
          },
        },
      },
      "/api/v1/auth/login": {
        post: {
          tags: ["Auth"],
          summary: "Sign in",
          requestBody: body("Login"),
          responses: {
            "200": sessionResponse,
            "401": error("Invalid credentials"),
            "429": error("Too many attempts"),
          },
        },
      },
      "/api/v1/auth/refresh": {
        post: {
          tags: ["Auth"],
          summary: "Rotate the refresh cookie and issue a new access token",
          description:
            "Each refresh token is single-use. Presenting one that was already used revokes " +
            "the whole session family (token theft detection).",
          responses: { "200": sessionResponse, "401": error("Session expired or revoked") },
        },
      },
      "/api/v1/auth/logout": {
        post: {
          tags: ["Auth"],
          summary: "End the session and clear the refresh cookie",
          responses: { "204": ok("Signed out") },
        },
      },
      "/api/v1/auth/me": {
        get: {
          tags: ["Auth"],
          summary: "Current user",
          security: secured,
          responses: { "200": ok("The user", ref("User")), "401": error("Not authenticated") },
        },
      },
      "/api/v1/dashboard": {
        get: {
          tags: ["Reports"],
          summary: "My open tasks, due-date stats and active projects",
          security: secured,
          responses: {
            "200": ok("Dashboard", ref("Dashboard")),
            "401": error("Not authenticated"),
          },
        },
      },
      "/api/v1/projects": {
        get: {
          tags: ["Projects"],
          summary: "Projects I belong to",
          security: secured,
          parameters: [
            {
              name: "archived",
              in: "query",
              schema: { enum: ["true", "false"], default: "false" },
            },
          ],
          responses: { "200": ok("Projects", listOf("Project")), ...errors("400") },
        },
        post: {
          tags: ["Projects"],
          summary: "Create a project (you become its owner)",
          security: secured,
          requestBody: body("CreateProject"),
          responses: { "201": ok("Created", ref("Project")), ...errors("400", "409") },
        },
      },
      "/api/v1/projects/{id}": {
        parameters: [pathParam("id")],
        get: {
          tags: ["Projects"],
          summary: "Project details with members",
          security: secured,
          responses: { "200": ok("Project", ref("Project")), ...errors() },
        },
        patch: {
          tags: ["Projects"],
          summary: "Rename or describe (admin+); archive or restore (owner)",
          security: secured,
          requestBody: body("UpdateProject"),
          responses: { "200": ok("Updated", ref("Project")), ...errors("400", "403") },
        },
        delete: {
          tags: ["Projects"],
          summary: "Delete the project and all its tasks (owner)",
          security: secured,
          responses: { "204": ok("Deleted"), ...errors("403") },
        },
      },
      "/api/v1/projects/{id}/members": {
        parameters: [pathParam("id")],
        post: {
          tags: ["Members"],
          summary: "Add a registered user by email (admin+)",
          security: secured,
          requestBody: body("AddMember"),
          responses: { "201": ok("Added", ref("Member")), ...errors("400", "403", "409") },
        },
      },
      "/api/v1/projects/{id}/members/{userId}": {
        parameters: [pathParam("id"), pathParam("userId")],
        patch: {
          tags: ["Members"],
          summary: "Change a member's role (only for members ranked below you)",
          security: secured,
          requestBody: body("UpdateMember"),
          responses: { "200": ok("Updated", ref("Member")), ...errors("400", "403") },
        },
        delete: {
          tags: ["Members"],
          summary: "Remove a member, or leave the project; their open tasks are unassigned",
          security: secured,
          responses: { "204": ok("Removed"), ...errors("403") },
        },
      },
      "/api/v1/projects/{id}/tasks": {
        parameters: [pathParam("id")],
        get: {
          tags: ["Tasks"],
          summary: "Board tasks, ordered by status then position",
          security: secured,
          parameters: [
            { name: "status", in: "query", schema: statusEnum },
            { name: "priority", in: "query", schema: priorityEnum },
            {
              name: "assignee",
              in: "query",
              description: "A user id, `me` or `none`",
              schema: { type: "string" },
            },
            { name: "q", in: "query", description: "Search in titles", schema: { type: "string" } },
          ],
          responses: { "200": ok("Tasks", listOf("Task")), ...errors("400") },
        },
        post: {
          tags: ["Tasks"],
          summary: "Create a task (member+)",
          security: secured,
          requestBody: body("CreateTask"),
          responses: { "201": ok("Created", ref("Task")), ...errors("400", "403", "409") },
        },
      },
      "/api/v1/projects/{id}/report": {
        parameters: [pathParam("id")],
        get: {
          tags: ["Reports"],
          summary: "Progress, workload, throughput and cycle time",
          security: secured,
          responses: { "200": ok("Report", ref("ProjectReport")), ...errors() },
        },
      },
      "/api/v1/tasks/{taskId}": {
        parameters: [pathParam("taskId")],
        get: {
          tags: ["Tasks"],
          summary: "Task with comments and activity history",
          security: secured,
          responses: {
            "200": ok("Task", {
              allOf: [
                ref("Task"),
                {
                  type: "object",
                  properties: { comments: listOf("Comment"), activity: listOf("Activity") },
                },
              ],
            }),
            ...errors(),
          },
        },
        patch: {
          tags: ["Tasks"],
          summary: "Edit fields; requires the current `version`",
          security: secured,
          requestBody: body("UpdateTask"),
          responses: { "200": ok("Updated", ref("Task")), ...errors("400", "403", "409") },
        },
        delete: {
          tags: ["Tasks"],
          summary: "Delete (admin+, or the member who reported it)",
          security: secured,
          responses: { "204": ok("Deleted"), ...errors("403") },
        },
      },
      "/api/v1/tasks/{taskId}/move": {
        parameters: [pathParam("taskId")],
        post: {
          tags: ["Tasks"],
          summary: "Move a card to a column and index (Kanban drag-and-drop)",
          security: secured,
          requestBody: body("MoveTask"),
          responses: { "200": ok("Moved", ref("Task")), ...errors("400", "403", "409") },
        },
      },
      "/api/v1/tasks/{taskId}/comments": {
        parameters: [pathParam("taskId")],
        post: {
          tags: ["Comments"],
          summary: "Comment on a task (member+)",
          security: secured,
          requestBody: body("CreateComment"),
          responses: { "201": ok("Created", ref("Comment")), ...errors("400", "403", "409") },
        },
      },
      "/api/v1/tasks/{taskId}/comments/{commentId}": {
        parameters: [pathParam("taskId"), pathParam("commentId")],
        delete: {
          tags: ["Comments"],
          summary: "Delete a comment (its author or an admin)",
          security: secured,
          responses: { "204": ok("Deleted"), ...errors("403") },
        },
      },
    },
  };
}
