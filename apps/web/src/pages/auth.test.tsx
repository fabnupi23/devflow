import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ada, adaSession, fakeApi } from "../test/fake-api";
import { dashboard } from "../test/fixtures";
import { renderApp } from "../test/render";

describe("authentication flow", () => {
  it("redirects anonymous visitors to the login page", async () => {
    const { fetchImpl } = fakeApi({});
    renderApp("/projects", fetchImpl);
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("restores a session from the refresh cookie", async () => {
    const { fetchImpl } = fakeApi(
      { "GET /dashboard": () => ({ body: dashboard() }) },
      { session: adaSession },
    );
    renderApp("/", fetchImpl);
    expect(await screen.findByRole("heading", { name: "Hello, Ada" })).toBeInTheDocument();
  });

  it("signs in, shows the dashboard and signs out", async () => {
    const user = userEvent.setup();
    const { fetchImpl, calls } = fakeApi({
      "POST /auth/login": (body) =>
        (body as { password: string }).password === "correct-horse-battery"
          ? { body: adaSession }
          : {
              status: 401,
              body: { error: { code: "unauthorized", message: "Invalid email or password" } },
            },
      "GET /dashboard": () => ({ body: dashboard() }),
    });
    renderApp("/login", fetchImpl);

    await user.type(await screen.findByLabelText("Email"), ada.email);
    await user.type(screen.getByLabelText("Password"), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect email or password.");

    await user.clear(screen.getByLabelText("Password"));
    await user.type(screen.getByLabelText("Password"), "correct-horse-battery");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Hello, Ada" })).toBeInTheDocument();

    // Dashboard calls carry the in-memory bearer token.
    const dashboardCall = calls.find((c) => c.path === "/dashboard");
    expect(dashboardCall?.authorization).toBe("Bearer token-1");

    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/auth/logout")).toBe(true);
  });

  it("registers a new account and reports validation errors", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const { fetchImpl } = fakeApi({
      "POST /auth/register": () => {
        attempts += 1;
        return attempts === 1
          ? {
              status: 409,
              body: {
                error: { code: "conflict", message: "An account with this email already exists" },
              },
            }
          : { status: 201, body: adaSession };
      },
      "GET /dashboard": () => ({ body: dashboard({ myTasks: [], projects: [] }) }),
    });
    renderApp("/register", fetchImpl);

    await user.type(await screen.findByLabelText("Name"), "Ada Lovelace");
    await user.type(screen.getByLabelText("Email"), ada.email);
    await user.type(screen.getByLabelText(/^Password/), "correct-horse-battery");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");

    await user.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(screen.getByText(/Nothing assigned to you/)).toBeInTheDocument());
    expect(screen.getByText(/Create your first project/)).toBeInTheDocument();
  });
});

describe("dashboard", () => {
  it("shows personal stats, overdue tasks and project progress", async () => {
    const { fetchImpl } = fakeApi(
      { "GET /dashboard": () => ({ body: dashboard() }) },
      { session: adaSession },
    );
    renderApp("/", fetchImpl);
    expect(await screen.findByText("Fix checkout bug")).toBeInTheDocument();
    expect(screen.getByText("Overdue").previousSibling).toHaveTextContent("1");
    expect(document.querySelector(".task-row .due")).toHaveClass("overdue");
    expect(screen.getByRole("progressbar", { name: "Website Relaunch progress" })).toHaveAttribute(
      "aria-valuenow",
      "40",
    );
    expect(screen.getByRole("link", { name: /Fix checkout bug/ })).toHaveAttribute(
      "href",
      expect.stringContaining("?task=task-x"),
    );
  });

  it("offers a retry when loading fails", async () => {
    let fail = true;
    const { fetchImpl } = fakeApi(
      {
        "GET /dashboard": () =>
          fail
            ? {
                status: 500,
                body: { error: { code: "internal_error", message: "Internal server error" } },
              }
            : { body: dashboard() },
      },
      { session: adaSession },
    );
    const user = userEvent.setup();
    renderApp("/", fetchImpl);
    expect(await screen.findByRole("alert")).toHaveTextContent("Internal server error");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Fix checkout bug")).toBeInTheDocument();
  });
});
