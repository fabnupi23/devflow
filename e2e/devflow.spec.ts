import { type Page, expect, test } from "@playwright/test";

const PASSWORD = "correct-horse-battery-staple";
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function register(page: Page, name: string, email: string) {
  await page.goto("/register");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: `Hello, ${name.split(" ")[0]}` })).toBeVisible();
}

async function createTask(page: Page, title: string, options: { priority?: string } = {}) {
  await page.getByRole("button", { name: "New task" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByLabel("Title").fill(title);
  if (options.priority) await dialog.getByLabel("Priority").selectOption(options.priority);
  await dialog.getByLabel("Assignee").selectOption({ index: 1 });
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("article", { name: new RegExp(title) })).toBeVisible();
}

/** Drags with real pointer events, as a user would (dnd-kit needs intermediate moves). */
async function drag(page: Page, from: string, toColumn: string) {
  const card = page.getByRole("article", { name: new RegExp(from) });
  const target = page.getByTestId(`column-${toColumn}`);
  const a = await card.boundingBox();
  const b = await target.boundingBox();
  if (!a || !b) throw new Error("element not visible");
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + 30, { steps: 20 });
  await page.mouse.up();
}

test("plan, track and report work on a Kanban board", async ({ page }) => {
  // The app runs under the production Content-Security-Policy; any violation fails the test.
  const violations: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /Content.Security.Policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  const id = unique();
  const key = `E${id
    .slice(-6)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "X")}`.slice(0, 8);
  await register(page, "Erin Tester", `erin-${id}@example.com`);

  // Create a project.
  await page.getByRole("link", { name: "Projects" }).click();
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Name").fill("E2E Launch");
  await dialog.getByLabel(/^Key/).fill(key);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "E2E Launch" })).toBeVisible();

  // Add tasks and move one across the board by drag and drop.
  await createTask(page, "Write release notes");
  await createTask(page, "Fix login redirect", { priority: "URGENT" });
  await drag(page, "Fix login redirect", "IN_PROGRESS");
  await expect(
    page.getByTestId("column-IN_PROGRESS").getByRole("article", { name: /Fix login redirect/ }),
  ).toBeVisible();

  // The move is persisted: it survives a full reload (which also restores the session
  // from the httpOnly refresh cookie, since the access token only lives in memory).
  await page.reload();
  await expect(
    page.getByTestId("column-IN_PROGRESS").getByRole("article", { name: /Fix login redirect/ }),
  ).toBeVisible();

  // Open the task, comment and finish it from the drawer.
  await page.getByRole("article", { name: /Fix login redirect/ }).click();
  const drawer = page.getByRole("dialog", { name: /Fix login redirect/ });
  await drawer.getByLabel("Add a comment").fill("Root cause found in the session middleware.");
  await drawer.getByRole("button", { name: "Comment" }).click();
  await expect(drawer.getByText("Root cause found in the session middleware.")).toBeVisible();
  await drawer.getByLabel("Status").selectOption("DONE");
  await drawer.getByRole("button", { name: "Save changes" }).click();
  await expect(drawer.getByText(/moved it from In progress to Done/)).toBeVisible();
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(
    page.getByTestId("column-DONE").getByRole("article", { name: /Fix login redirect/ }),
  ).toBeVisible();

  // The report reflects the work.
  await page.getByRole("link", { name: "Report" }).click();
  await expect(page.getByText("50%")).toBeVisible();
  await expect(page.getByRole("img", { name: /Completed tasks per week/ })).toBeVisible();

  // So does the dashboard.
  await page.getByRole("link", { name: "Dashboard" }).click();
  await expect(page.getByRole("link", { name: /Write release notes/ })).toBeVisible();
  await expect(page.getByText("Completed this week").locator("..")).toContainText("1");

  // Signing out ends the session for good: a reload does not restore it.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(violations).toEqual([]);
});

test("roles: a viewer can read the board but not change it", async ({ page, browser }) => {
  const id = unique();
  const viewerEmail = `vera-${id}@example.com`;

  // The viewer signs up in a separate browser context (separate cookies).
  const viewerContext = await browser.newContext();
  const viewerPage = await viewerContext.newPage();
  await register(viewerPage, "Vera Viewer", viewerEmail);

  await register(page, "Olga Owner", `olga-${id}@example.com`);
  await page.getByRole("link", { name: "Projects" }).click();
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Name").fill("Shared plan");
  await dialog.getByLabel(/^Key/).fill(
    `V${id
      .slice(-5)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "X")}`,
  );
  await dialog.getByRole("button", { name: "Create project" }).click();
  await createTask(page, "Quarterly roadmap");
  const projectUrl = page.url();

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByPlaceholder("teammate@example.com").fill(viewerEmail);
  await page.getByRole("combobox", { name: "Role", exact: true }).selectOption("VIEWER");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("Vera Viewer")).toBeVisible();

  await viewerPage.goto(projectUrl);
  await expect(viewerPage.getByText("Read-only board.")).toBeVisible();
  await expect(viewerPage.getByRole("button", { name: "New task" })).toHaveCount(0);
  await viewerPage.getByRole("article", { name: /Quarterly roadmap/ }).click();
  await expect(viewerPage.getByRole("dialog").getByLabel("Title")).toBeDisabled();
  await viewerContext.close();
});
