import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

/** Applies the migrations to the e2e database (the API itself never migrates on start). */
export default function globalSetup(): void {
  const databaseUrl = process.env.E2E_DATABASE_URL ?? process.env.TEST_DATABASE_URL ?? "";
  const prismaCli = createRequire(import.meta.url).resolve("prisma/build/index.js");
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: "apps/api",
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "pipe",
  });
}
