import { Router, type IRouter } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { HealthCheckResponse } from "@workspace/api-zod";

const router: IRouter = Router();

// Railway's deploy health check. Fails (503) when the database is unreachable
// so a broken deploy never takes traffic.
router.get("/healthz", async (req, res) => {
  try {
    await Promise.race([
      db.execute(sql`select 1`),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("db timeout")), 3000),
      ),
    ]);
    res.json(HealthCheckResponse.parse({ status: "ok" }));
  } catch (err) {
    req.log.warn({ err }, "health check failed");
    res
      .status(503)
      .json({ status: "unavailable", message: "Database unavailable" });
  }
});

export default router;
