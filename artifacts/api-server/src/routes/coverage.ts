import { Router, type IRouter } from "express";
import { count, eq, sql } from "drizzle-orm";
import { fromError } from "zod-validation-error";
import {
  GetCoverageQueryParams,
  GetCoverageStatsQueryParams,
} from "@workspace/api-zod";
import {
  db,
  coveredCellsTable,
  walkCellsTable,
  walksTable,
} from "@workspace/db";
import { publicReadLimiter } from "../middlewares/rate-limit";
import { cached, setPublicCache } from "../lib/cache";
import { checkPublicCampusId, parseBooleanQuery } from "../lib/validation";

const router: IRouter = Router();

router.get("/coverage", publicReadLimiter, async (req, res) => {
  const parsed = GetCoverageQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ message: fromError(parsed.error).toString() });
    return;
  }
  // The generated schema's zod.coerce.boolean() maps "false" to true.
  const personal = parseBooleanQuery(req.query.personal);
  try {
    if (personal) {
      // Personal cells are per device: never cache, never share.
      res.set("Cache-Control", "private, no-store");
      if (!req.deviceId) {
        res.json([]);
        return;
      }
      const rows = await db
        .select({
          h3Index: walkCellsTable.h3Index,
          walkCount: sql<number>`count(*)::int`,
        })
        .from(walkCellsTable)
        .where(eq(walkCellsTable.userId, req.deviceId))
        .groupBy(walkCellsTable.h3Index);
      res.json(rows);
      return;
    }
    // The app's community layer omits campusId: it is one citywide map, and
    // most covered cells carry the 'unassigned' campus. The filter stays for
    // other callers. An empty campusId is unfiltered too, so it shares the
    // unfiltered "coverage:" cache entry.
    const checked = await checkPublicCampusId(parsed.data.campusId);
    if ("error" in checked) {
      res.status(400).json({ message: checked.error });
      return;
    }
    const { campusId } = checked;
    const rows = await cached(`coverage:${campusId ?? ""}`, async () => {
      const base = db
        .select({
          h3Index: coveredCellsTable.h3Index,
          walkCount: sql<number>`sum(${coveredCellsTable.walkCount})::int`,
        })
        .from(coveredCellsTable)
        .groupBy(coveredCellsTable.h3Index);
      return campusId
        ? await base.where(eq(coveredCellsTable.campusId, campusId))
        : await base;
    });
    setPublicCache(res);
    res.json(rows);
  } catch (err) {
    req.log.error({ err }, "getCoverage failed");
    res.status(500).json({ message: "Internal error" });
  }
});

router.get("/coverage/stats", publicReadLimiter, async (req, res) => {
  const parsed = GetCoverageStatsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ message: fromError(parsed.error).toString() });
    return;
  }
  try {
    const checked = await checkPublicCampusId(parsed.data.campusId);
    if ("error" in checked) {
      res.status(400).json({ message: checked.error });
      return;
    }
    const { campusId } = checked;
    const stats = await cached(`coverage-stats:${campusId ?? ""}`, () =>
      loadCoverageStats(campusId),
    );
    setPublicCache(res);
    res.json(stats);
  } catch (err) {
    req.log.error({ err }, "getCoverageStats failed");
    res.status(500).json({ message: "Internal error" });
  }
});

async function loadCoverageStats(campusId: string | undefined) {
  const cellsQ = db
    .select({
      totalCells: sql<number>`count(distinct ${coveredCellsTable.h3Index})::int`,
    })
    .from(coveredCellsTable);
  const [cells] = campusId
    ? await cellsQ.where(eq(coveredCellsTable.campusId, campusId))
    : await cellsQ;
  const walksQ = db
    .select({
      totalWalks: count(),
      totalMiles: sql<number>`coalesce(sum(${walksTable.distanceMiles}), 0)::float`,
      totalWalkers: sql<number>`count(distinct ${walksTable.userId})::int`,
    })
    .from(walksTable);
  const [walks] = campusId
    ? await walksQ.where(eq(walksTable.campusId, campusId))
    : await walksQ;
  return {
    totalCells: cells.totalCells,
    totalWalks: walks.totalWalks,
    totalMiles: Math.round(walks.totalMiles * 100) / 100,
    totalWalkers: walks.totalWalkers,
  };
}

export default router;
