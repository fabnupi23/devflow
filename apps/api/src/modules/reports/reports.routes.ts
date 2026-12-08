import { Router } from "express";
import { currentUser } from "../../http/middleware/authenticate.js";
import type { ReportService } from "./reports.service.js";

/** Routes under /api/v1/dashboard. */
export function dashboardRouter(reports: ReportService): Router {
  const router = Router();
  router.get("/", async (req, res) => {
    res.json(await reports.dashboard(currentUser(req).id));
  });
  return router;
}
