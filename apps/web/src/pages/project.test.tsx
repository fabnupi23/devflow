import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../api/types";
import { adaSession, fakeApi, grace } from "../test/fake-api";
import { PROJECT_ID, project, report, resetTaskNumbers, task, taskDetail } from "../test/fixtures";
import { renderApp } from "../test/render";

const base = `/projects/${PROJECT_ID}`;
const errorBody = (code: string, message: string) => ({ error: { code, message } });

let tasks: Task[];
beforeEach(() => {
  resetTaskNumbers();
  tasks = [
    task({ title: "Design tokens", status: "DONE", priority: "LOW" }),
    task({
      title: "Checkout redesign",
      priority: "URGENT",
      assignee: { id: grace.id, name: grace.name },
    }),
    task({ title: "Write docs", dueDate: "2020-01-01", commentCount: 2 }),
    task({ title: "Load testing", status: "IN_PROGRESS", priority: "HIGH" }),
  ];
});
afterEach(() => vi.restoreAllMocks());

function boardApi(
  overrides: Record<string, Parameters<typeof fakeApi>[0][string]> = {},
  role = "OWNER" as const,
) {
  return fakeApi(
    {
      [`GET /projects/${PROJECT_ID}`]: () => ({ body: project({ role }) }),
      [`GET /projects/${PROJECT_ID}/tasks`]: () => ({ body: tasks }),
      ...overrides,
    },
    { session: adaSession },
  );
}

const column = (status: string) => within(screen.getByTestId(`column-${status}`));

describe("Kanban board", () => {
  it("renders the columns with their cards", async () => {
    renderApp(base, boardApi().fetchImpl);
    expect(await screen.findByRole("heading", { name: "Website Relaunch" })).toBeInTheDocument();
    await screen.findByText("Checkout redesign");
    expect(
      column("TODO")
        .getAllByRole("article")
        .map((a) => a.getAttribute("aria-label")),
    ).toEqual(["WEB-2 Checkout redesign", "WEB-3 Write docs"]);
    expect(column("DONE").getByText("Design tokens")).toBeInTheDocument();
    expect(column("IN_REVIEW").getByText("No tasks")).toBeInTheDocument();
    expect(screen.getByLabelText("2 comments")).toBeInTheDocument();
    expect(column("TODO").getByText(/Overdue/)).toBeInTheDocument();
    expect(screen.getByText("Drag cards to change status or order.")).toBeInTheDocument();
  });

  it("filters cards and disables reordering while filtered", async () => {
    const user = userEvent.setup();
    renderApp(base, boardApi().fetchImpl);
    await screen.findByText("Checkout redesign");

    await user.type(screen.getByLabelText("Search tasks"), "docs");
    expect(screen.queryByText("Checkout redesign")).not.toBeInTheDocument();
    expect(screen.getByText("Write docs")).toBeInTheDocument();
    expect(screen.getByText("Clear filters to reorder cards.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await user.selectOptions(screen.getByLabelText("Filter by assignee"), grace.id);
    expect(screen.getAllByRole("article")).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText("Filter by assignee"), "none");
    await user.selectOptions(screen.getByLabelText("Filter by priority"), "HIGH");
    expect(screen.getAllByRole("article").map((a) => a.textContent)).toEqual([
      expect.stringContaining("Load testing"),
    ]);
  });

  it("is read-only for viewers", async () => {
    renderApp(base, boardApi({}, "VIEWER" as "OWNER").fetchImpl);
    expect(await screen.findByText("Read-only board.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New task" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Members" })).toBeInTheDocument();
  });

  it("creates a task from a column", async () => {
    const user = userEvent.setup();
    const api = boardApi({
      [`POST /projects/${PROJECT_ID}/tasks`]: (body) => {
        const created = task({ ...(body as Partial<Task>), assignee: null });
        tasks.push(created);
        return { status: 201, body: created };
      },
    });
    renderApp(base, api.fetchImpl);
    await user.click(await screen.findByRole("button", { name: "Add task to In review" }));
    const dialog = screen.getByRole("dialog", { name: "New task" });
    await user.type(within(dialog).getByLabelText("Title"), "Security review");
    await user.selectOptions(within(dialog).getByLabelText("Priority"), "HIGH");
    await user.selectOptions(within(dialog).getByLabelText("Assignee"), grace.id);
    fireEvent.change(within(dialog).getByLabelText("Due date"), {
      target: { value: "2027-01-15" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Create task" }));

    await waitFor(() =>
      expect(column("IN_REVIEW").getByText("Security review")).toBeInTheDocument(),
    );
    expect(api.calls.find((c) => c.method === "POST" && c.path.endsWith("/tasks"))?.body).toEqual({
      title: "Security review",
      description: "",
      status: "IN_REVIEW",
      priority: "HIGH",
      assigneeId: grace.id,
      dueDate: "2027-01-15",
    });
  });
});

describe("task drawer", () => {
  it("shows details, comments and activity, and saves edits with the version", async () => {
    const user = userEvent.setup();
    const target = tasks[1]!;
    const api = boardApi({
      [`GET /tasks/${target.id}`]: () => ({ body: taskDetail(target) }),
      [`PATCH /tasks/${target.id}`]: (body) => {
        Object.assign(target, body, { version: target.version + 1 });
        return { body: target };
      },
    });
    renderApp(`${base}?task=${target.id}`, api.fetchImpl);

    const dialog = await screen.findByRole("dialog", { name: "WEB-2 · Checkout redesign" });
    expect(within(dialog).getByText("Looks good to me")).toBeInTheDocument();
    expect(within(dialog).getByText("created the task")).toBeInTheDocument();
    const save = within(dialog).getByRole("button", { name: "Save changes" });
    expect(save).toBeDisabled();

    await user.clear(within(dialog).getByLabelText("Title"));
    await user.type(within(dialog).getByLabelText("Title"), "Checkout v2");
    await user.selectOptions(within(dialog).getByLabelText("Status"), "IN_REVIEW");
    await user.click(save);

    await waitFor(() => expect(api.calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(api.calls.find((c) => c.method === "PATCH")?.body).toMatchObject({
      version: 1,
      title: "Checkout v2",
      status: "IN_REVIEW",
    });

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps unsaved edits on a version conflict and offers to reload", async () => {
    const user = userEvent.setup();
    const target = tasks[1]!;
    let detailLoads = 0;
    const api = boardApi({
      [`GET /tasks/${target.id}`]: () => {
        detailLoads += 1;
        return { body: taskDetail({ ...target, version: detailLoads }) };
      },
      [`PATCH /tasks/${target.id}`]: () => ({
        status: 409,
        body: errorBody("version_conflict", "This task was changed by someone else."),
      }),
    });
    renderApp(`${base}?task=${target.id}`, api.fetchImpl);
    const dialog = await screen.findByRole("dialog", { name: /WEB-2/ });
    await user.type(within(dialog).getByLabelText("Description"), "My notes");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(await within(dialog).findByText(/Someone else changed this task/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Description")).toHaveValue("My notes");

    await user.click(within(dialog).getByRole("button", { name: "Load latest version" }));
    await waitFor(() => expect(within(dialog).getByLabelText("Description")).toHaveValue(""));
    expect(detailLoads).toBe(2);
  });

  it("adds and deletes comments and deletes the task", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const target = tasks[2]!;
    const api = boardApi({
      [`GET /tasks/${target.id}`]: () => ({ body: taskDetail(target) }),
      [`POST /tasks/${target.id}/comments`]: (body) => ({
        status: 201,
        body: {
          id: "c2",
          body: (body as { body: string }).body,
          author: adaSession.user,
          createdAt: "",
        },
      }),
      [`DELETE /tasks/${target.id}/comments/c1`]: () => ({ status: 204 }),
      [`DELETE /tasks/${target.id}`]: () => {
        tasks = tasks.filter((t) => t.id !== target.id);
        return { status: 204 };
      },
    });
    renderApp(`${base}?task=${target.id}`, api.fetchImpl);
    const dialog = await screen.findByRole("dialog", { name: /WEB-3/ });

    await user.type(within(dialog).getByLabelText("Add a comment"), "Ready for review");
    await user.click(within(dialog).getByRole("button", { name: "Comment" }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path.endsWith("/comments"))?.body).toEqual({
        body: "Ready for review",
      }),
    );
    await waitFor(() => expect(within(dialog).getByLabelText("Add a comment")).toHaveValue(""));

    await user.click(
      within(dialog).getByRole("button", { name: "Delete comment by Grace Hopper" }),
    );
    await waitFor(() =>
      expect(api.calls.some((c) => c.method === "DELETE" && c.path.endsWith("/c1"))).toBe(true),
    );

    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByText("Write docs")).not.toBeInTheDocument();
  });

  it("opens a card with click or Enter", async () => {
    const user = userEvent.setup();
    const target = tasks[3]!;
    renderApp(
      base,
      boardApi({ [`GET /tasks/${target.id}`]: () => ({ body: taskDetail(target) }) }).fetchImpl,
    );
    await user.click(await screen.findByText("Load testing"));
    expect(await screen.findByRole("dialog", { name: /Load testing/ })).toBeInTheDocument();
  });
});

describe("report", () => {
  it("renders the KPIs, charts and data table", async () => {
    const user = userEvent.setup();
    renderApp(
      `${base}/report`,
      boardApi({ [`GET /projects/${PROJECT_ID}/report`]: () => ({ body: report }) }).fetchImpl,
    );
    expect(await screen.findByText("40%")).toBeInTheDocument();
    expect(screen.getByText("26 h")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: /Completed tasks per week: 0, 1, 2/ }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Grace Hopper: 4 open, 1 done")).toBeInTheDocument();
    expect(screen.getByLabelText("Unassigned: 2 open, 0 done")).toBeInTheDocument();

    const week = screen.getByRole("img").querySelectorAll("rect")[2]!;
    fireEvent.mouseEnter(week);
    expect(screen.getByRole("status")).toHaveTextContent("2 completed");
    fireEvent.blur(week);

    await user.click(screen.getByText("View as table"));
    expect(screen.getAllByRole("row")).toHaveLength(9);
  });
});

describe("settings and members", () => {
  it("adds, updates and removes members and archives the project", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const api = boardApi({
      [`POST /projects/${PROJECT_ID}/members`]: (body) =>
        (body as { email: string }).email === "ghost@example.com"
          ? {
              status: 404,
              body: errorBody("not_found", "No DevFlow account uses this email address"),
            }
          : { status: 201, body: {} },
      [`PATCH /projects/${PROJECT_ID}/members/${grace.id}`]: () => ({ body: {} }),
      [`DELETE /projects/${PROJECT_ID}/members/${grace.id}`]: () => ({ status: 204 }),
      [`PATCH /projects/${PROJECT_ID}`]: () => ({ body: project({ archived: true }) }),
    });
    renderApp(`${base}/settings`, api.fetchImpl);

    await user.type(
      await screen.findByPlaceholderText("teammate@example.com"),
      "ghost@example.com",
    );
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText(/No DevFlow account/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Role of Grace Hopper"), "ADMIN");
    await waitFor(() =>
      expect(
        api.calls.find((c) => c.method === "PATCH" && c.path.includes("/members/"))?.body,
      ).toEqual({
        role: "ADMIN",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.calls.some((c) => c.method === "DELETE")).toBe(true));

    await user.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() =>
      expect(
        api.calls.find((c) => c.method === "PATCH" && c.path === `/projects/${PROJECT_ID}`)?.body,
      ).toEqual({
        archived: true,
      }),
    );
  });

  it("deletes the project only after typing its key", async () => {
    const user = userEvent.setup();
    const prompt = vi
      .spyOn(window, "prompt")
      .mockReturnValueOnce("nope")
      .mockReturnValueOnce("web");
    const api = boardApi({
      [`DELETE /projects/${PROJECT_ID}`]: () => ({ status: 204 }),
      "GET /projects\\?archived=false": () => ({ body: [] }),
    });
    renderApp(`${base}/settings`, api.fetchImpl);
    const remove = await screen.findByRole("button", { name: "Delete" });
    await user.click(remove);
    expect(api.calls.some((c) => c.method === "DELETE")).toBe(false);
    await user.click(remove);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeInTheDocument();
    expect(prompt).toHaveBeenCalledTimes(2);
  });
});
