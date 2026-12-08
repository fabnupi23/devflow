// Captures the README screenshots from a running stack seeded with `npm run db:seed`.
// Usage: DEMO_PASSWORD=... BASE_URL=http://localhost:4173 node scripts/capture-screenshots.mjs
import { chromium } from "@playwright/test";

const baseURL = process.env.BASE_URL ?? "http://localhost:4173";
const password = process.env.DEMO_PASSWORD;
if (!password) throw new Error("Set DEMO_PASSWORD to the password used by the seed script.");
const out = (name) => `docs/screenshots/${name}.png`;

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--lang=en-US"],
});
const page = await browser.newPage({
  baseURL,
  locale: "en-US",
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});

await page.goto("/login");
await page.getByRole("heading", { name: "Sign in" }).waitFor();
await page.screenshot({ path: out("login") });
await page.getByLabel("Email").fill("ada@devflow.demo");
await page.getByLabel("Password").fill(password);
await page.getByRole("button", { name: "Sign in" }).click();
await page.getByRole("heading", { name: /Hello/ }).waitFor();
await page.screenshot({ path: out("dashboard") });

await page.getByRole("link", { name: "Projects" }).click();
await page.getByText("Website Relaunch").first().waitFor();
await page.screenshot({ path: out("projects") });

await page.getByText("Website Relaunch").first().click();
await page.getByTestId("column-TODO").waitFor();
await page.screenshot({ path: out("board") });

await page.getByRole("article", { name: /Checkout redesign/ }).click();
const drawer = page.getByRole("dialog", { name: /Checkout redesign/ });
await drawer
  .getByLabel("Add a comment")
  .fill("Payment form is ready for review. Please check the error states.");
await drawer.getByRole("button", { name: "Comment" }).click();
await drawer.getByRole("heading", { name: "Comments (1)" }).waitFor();
await page.screenshot({ path: out("task") });
await drawer.getByRole("button", { name: "Close" }).click();

await page.getByRole("link", { name: "Report" }).click();
await page.getByRole("img", { name: /Completed tasks per week/ }).waitFor();
await page.screenshot({ path: out("report"), fullPage: true });

await page.getByRole("link", { name: "Settings" }).click();
await page.getByRole("heading", { name: /Members/ }).waitFor();
await page.screenshot({ path: out("settings"), fullPage: true });

await browser.close();
console.log("Screenshots written to docs/screenshots/");
