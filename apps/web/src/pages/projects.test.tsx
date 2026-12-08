import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { adaSession, fakeApi } from "../test/fake-api";
import { PROJECT_ID, dashboard, project } from "../test/fixtures";
import { renderApp } from "../test/render";

describe("projects page", () => {
  it("lists projects, toggles archived ones and creates a project", async () => {
    const user = userEvent.setup();
    const summary = dashboard().projects[0]!;
    const api = fakeApi(
      {
        "GET /projects\\?archived=false": () => ({ body: [summary] }),
        "GET /projects\\?archived=true": () => ({
          body: [summary, { ...summary, id: "old", key: "OLD", name: "Legacy", archived: true }],
        }),
        "POST /projects": (body) =>
          (body as { key: string }).key === "WEB"
            ? {
                status: 409,
                body: {
                  error: { code: "conflict", message: "A project with key WEB already exists" },
                },
              }
            : { status: 201, body: { ...summary, id: PROJECT_ID } },
        [`GET /projects/${PROJECT_ID}`]: () => ({ body: project() }),
        [`GET /projects/${PROJECT_ID}/tasks`]: () => ({ body: [] }),
      },
      { session: adaSession },
    );
    renderApp("/projects", api.fetchImpl);
    expect(await screen.findByText("Website Relaunch")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Show archived"));
    expect(await screen.findByText("Legacy")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "New project" }));
    const dialog = screen.getByRole("dialog", { name: "New project" });
    await user.type(within(dialog).getByLabelText("Name"), "Mobile");
    await user.type(within(dialog).getByLabelText(/^Key/), "web");
    expect(within(dialog).getByLabelText(/^Key/)).toHaveValue("WEB");
    await user.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("already exists");

    await user.clear(within(dialog).getByLabelText(/^Key/));
    await user.type(within(dialog).getByLabelText(/^Key/), "MOB");
    await user.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect(await screen.findByText("Drag cards to change status or order.")).toBeInTheDocument();
  });

  it("shows an empty state and a not-found page", async () => {
    const api = fakeApi(
      { "GET /projects\\?archived=false": () => ({ body: [] }) },
      { session: adaSession },
    );
    const { unmount } = renderApp("/projects", api.fetchImpl);
    expect(await screen.findByText(/No projects yet/)).toBeInTheDocument();
    unmount();
    renderApp("/does-not-exist", api.fetchImpl);
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });

  it("shows an error for projects you cannot see", async () => {
    const api = fakeApi({}, { session: adaSession });
    renderApp(`/projects/${PROJECT_ID}`, api.fetchImpl);
    expect(await screen.findByRole("alert")).toHaveTextContent(/No fake/);
  });
});
