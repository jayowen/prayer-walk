import { Router, type IRouter } from "express";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { fromError } from "zod-validation-error";
import {
  CreateWalkBody,
  GetWalkStatsQueryParams,
  ListCommunityWalksQueryParams,
  ListMyWalksQueryParams,
} from "@workspace/api-zod";
import {
  db,
  campusesTable,
  coveredCellsTable,
  usersTable,
  walkCellsTable,
  walksTable,
  UNASSIGNED_CAMPUS_ID,
  type Walk,
} from "@workspace/db";
import { requireDevice } from "../middlewares/device-auth";
import {
  authReadLimiter,
  publicReadLimiter,
  walkSubmitIpLimiter,
  walkSubmitLimiter,
} from "../middlewares/rate-limit";
import { cached, feedCache, setPublicCache } from "../lib/cache";
import { campusExists, checkWalkBounds } from "../lib/validation";
import {
  distanceExceedsRoute,
  parseRoute,
  publicCells,
  routeCells,
} from "../lib/route";
import {
  MAX_PUBLIC_CELLS_PER_DAY,
  MAX_WALKS_PER_DAY,
  publicCellsUsedToday,
  walksSavedToday,
} from "../lib/caps";
import { coarsenWalkTimes } from "../lib/community";

const router: IRouter = Router();

function toWalkJson(w: Walk, cellCount: number) {
  return {
    id: w.id,
    clientWalkId: w.clientWalkId,
    distanceMiles: w.distanceMiles,
    partySize: w.partySize,
    campusId: w.campusId,
    neighborhood: w.neighborhood,
    reflection: w.reflection,
    cellCount,
    startedAt: w.startedAt.toISOString(),
    endedAt: w.endedAt.toISOString(),
  };
}

async function cellCountFor(walkId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(walkCellsTable)
    .where(eq(walkCellsTable.walkId, walkId));
  return row?.n ?? 0;
}

// ---------------------------------------------------------------------------
// POST /walks — idempotent on (userId, clientWalkId)
//
// Cells come from routeJson, computed here with the app's own grid. The
// client's h3Cells field is accepted for compatibility and ignored.
// ---------------------------------------------------------------------------
class DailyWalkCapError extends Error {}

router.post(
  "/walks",
  walkSubmitIpLimiter,
  walkSubmitLimiter,
  requireDevice,
  async (req, res) => {
    const parsed = CreateWalkBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: fromError(parsed.error).toString() });
      return;
    }
    const input = parsed.data;
    const userId = req.deviceId!;
    try {
      // Idempotency pre-check: an offline retry must return the existing walk.
      const [existing] = await db
        .select()
        .from(walksTable)
        .where(
          and(
            eq(walksTable.userId, userId),
            eq(walksTable.clientWalkId, input.clientWalkId),
          ),
        );
      if (existing) {
        res
          .status(201)
          .json(toWalkJson(existing, await cellCountFor(existing.id)));
        return;
      }

      // Every check below runs after the idempotency check so a retry of a
      // walk that was already stored still gets its 201.
      const route = parseRoute(input.routeJson);
      if ("error" in route) {
        res.status(400).json({ message: route.error });
        return;
      }
      if (distanceExceedsRoute(input.distanceMiles, route.points)) {
        res
          .status(400)
          .json({ message: "distanceMiles is far longer than the route" });
        return;
      }
      const cells = routeCells(route.points);
      const bounds = checkWalkBounds({ ...input, cellCount: cells.length });
      if ("error" in bounds) {
        res.status(400).json({ message: bounds.error });
        return;
      }
      // Treat "" like null; any other campus id must be a real campus.
      if (input.campusId && !(await campusExists(input.campusId))) {
        res.status(400).json({ message: "Unknown campusId" });
        return;
      }
      const publicCandidates = publicCells(route.points);

      const result = await db.transaction(async (tx) => {
        // One save at a time per device, so the daily caps can't be raced.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${"walk:" + userId}))`,
        );
        if ((await walksSavedToday(tx, userId)) >= MAX_WALKS_PER_DAY) {
          throw new DailyWalkCapError();
        }
        // The profile row is created here, on the first saved walk, not on
        // GET /users/me.
        await tx
          .insert(usersTable)
          .values({ id: userId })
          .onConflictDoNothing();
        const [user] = await tx
          .select({ campusId: usersTable.campusId })
          .from(usersTable)
          .where(eq(usersTable.id, userId));
        const campusId = input.campusId || user?.campusId || null;
        const coverageCampus = campusId ?? UNASSIGNED_CAMPUS_ID;

        const remaining = Math.max(
          0,
          MAX_PUBLIC_CELLS_PER_DAY - (await publicCellsUsedToday(tx, userId)),
        );
        const toPublish = new Set(publicCandidates.slice(0, remaining));

        const [created] = await tx
          .insert(walksTable)
          .values({
            userId,
            clientWalkId: input.clientWalkId,
            campusId,
            routeJson: input.routeJson,
            distanceMiles: input.distanceMiles,
            partySize: input.partySize ?? 1,
            neighborhood: input.neighborhood ?? null,
            reflection: input.reflection ?? null,
            startedAt: bounds.startedAt,
            endedAt: bounds.endedAt,
          })
          .returning();
        if (cells.length > 0) {
          await tx.insert(walkCellsTable).values(
            cells.map((h3Index) => ({
              walkId: created.id,
              userId,
              h3Index,
              isPublic: toPublish.has(h3Index),
            })),
          );
        }
        if (toPublish.size > 0) {
          await tx
            .insert(coveredCellsTable)
            .values(
              Array.from(toPublish, (h3Index) => ({
                h3Index,
                campusId: coverageCampus,
                walkCount: 1,
              })),
            )
            .onConflictDoUpdate({
              target: [coveredCellsTable.h3Index, coveredCellsTable.campusId],
              set: { walkCount: sql`${coveredCellsTable.walkCount} + 1` },
            });
        }
        return created;
      });

      // The community cache is NOT cleared here: it refreshes on a fixed
      // interval (lib/cache.ts) so one save can't be diffed out of the map.
      res.status(201).json(toWalkJson(result, cells.length));
    } catch (err: unknown) {
      if (err instanceof DailyWalkCapError) {
        // 429 keeps the walk in the app's outbox for a later retry.
        res.status(429).json({
          message: `Daily limit of ${MAX_WALKS_PER_DAY} walks reached. It will upload later.`,
        });
        return;
      }
      // Unique violation = concurrent duplicate save; return the existing walk.
      // drizzle-orm 0.45 puts the Postgres error on err.cause.
      const e = err as { code?: string; cause?: { code?: string } } | null;
      const code = e?.code ?? e?.cause?.code ?? null;
      if (code === "23505") {
        const [dupe] = await db
          .select()
          .from(walksTable)
          .where(
            and(
              eq(walksTable.userId, userId),
              eq(walksTable.clientWalkId, input.clientWalkId),
            ),
          );
        if (dupe) {
          res.status(201).json(toWalkJson(dupe, await cellCountFor(dupe.id)));
          return;
        }
      }
      req.log.error({ err }, "createWalk failed");
      res.status(500).json({ message: "Internal error" });
    }
  },
);

// ---------------------------------------------------------------------------
// GET /walks — own walks, newest first
// ---------------------------------------------------------------------------
router.get("/walks", authReadLimiter, requireDevice, async (req, res) => {
  const parsed = ListMyWalksQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ message: fromError(parsed.error).toString() });
    return;
  }
  const { page, limit } = parsed.data;
  if (!Number.isInteger(page) || !Number.isInteger(limit)) {
    res.status(400).json({ message: "page and limit must be whole numbers" });
    return;
  }
  if (page > 10_000) {
    res.status(400).json({ message: "page is too large" });
    return;
  }
  try {
    const userId = req.deviceId!;
    const [{ n: total }] = await db
      .select({ n: count() })
      .from(walksTable)
      .where(eq(walksTable.userId, userId));
    const cellCountSq = sql<number>`(select count(*)::int from walk_cells wc where wc.walk_id = walks.id)`;
    const rows = await db
      .select({ walk: walksTable, cellCount: cellCountSq })
      .from(walksTable)
      .where(eq(walksTable.userId, userId))
      .orderBy(desc(walksTable.startedAt))
      .limit(limit)
      .offset((page - 1) * limit);
    res.json({
      walks: rows.map((r) => toWalkJson(r.walk, r.cellCount)),
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      total,
    });
  } catch (err) {
    req.log.error({ err }, "listMyWalks failed");
    res.status(500).json({ message: "Internal error" });
  }
});

// ---------------------------------------------------------------------------
// GET /walks/stats — aggregates + calendar-day streak in the caller's tz
// ---------------------------------------------------------------------------
router.get("/walks/stats", authReadLimiter, requireDevice, async (req, res) => {
  const parsed = GetWalkStatsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ message: fromError(parsed.error).toString() });
    return;
  }
  const tzOffsetMinutes = parsed.data.tzOffsetMinutes;
  try {
    const userId = req.deviceId!;
    const [agg] = await db
      .select({
        totalWalks: count(),
        totalMiles: sql<number>`coalesce(sum(${walksTable.distanceMiles}), 0)::float`,
        totalMinutes: sql<number>`coalesce(sum(extract(epoch from (${walksTable.endedAt} - ${walksTable.startedAt})) / 60), 0)::int`,
      })
      .from(walksTable)
      .where(eq(walksTable.userId, userId));
    const [cellAgg] = await db
      .select({
        totalCells: sql<number>`count(distinct ${walkCellsTable.h3Index})::int`,
      })
      .from(walkCellsTable)
      .where(eq(walkCellsTable.userId, userId));

    // Streak: consecutive local calendar days ending today or yesterday.
    const dayRows = await db
      .select({ startedAt: walksTable.startedAt })
      .from(walksTable)
      .where(eq(walksTable.userId, userId));
    const toLocalDay = (d: Date) =>
      Math.floor((d.getTime() + tzOffsetMinutes * 60_000) / 86_400_000);
    const days = new Set(dayRows.map((r) => toLocalDay(r.startedAt)));
    const today = toLocalDay(new Date());
    let currentStreak = 0;
    let anchor: number | null = null;
    if (days.has(today)) anchor = today;
    else if (days.has(today - 1)) anchor = today - 1;
    if (anchor != null) {
      let d = anchor;
      while (days.has(d)) {
        currentStreak++;
        d--;
      }
    }

    res.json({
      totalWalks: agg.totalWalks,
      totalMiles: Math.round(agg.totalMiles * 100) / 100,
      totalMinutes: agg.totalMinutes,
      totalCells: cellAgg.totalCells,
      currentStreak,
    });
  } catch (err) {
    req.log.error({ err }, "getWalkStats failed");
    res.status(500).json({ message: "Internal error" });
  }
});

const MAX_COMMUNITY_PAGE = 10_000;
// ---------------------------------------------------------------------------
// GET /walks/community — anonymous feed; routes, reflections and cell counts
// are never selected. Served from the same fixed-interval snapshot as the
// coverage map.
// ---------------------------------------------------------------------------
router.get("/walks/community", publicReadLimiter, async (req, res) => {
  const parsed = ListCommunityWalksQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ message: fromError(parsed.error).toString() });
    return;
  }
  const { page, limit } = parsed.data;
  // zod.coerce.number() accepts "1e400" (Infinity) and fractions; Postgres
  // then rejects the OFFSET with a 500.
  if (
    !Number.isInteger(page) ||
    page > MAX_COMMUNITY_PAGE ||
    !Number.isInteger(limit)
  ) {
    res.status(400).json({
      message: `page must be a whole number from 1 to ${MAX_COMMUNITY_PAGE}`,
    });
    return;
  }
  try {
    const total = await cached("walks:community:total", async () => {
      const [{ n }] = await db.select({ n: count() }).from(walksTable);
      return n;
    });
    const walks = await feedCache.get(`feed:${page}:${limit}`, async () => {
      const rows = await db
        .select({
          id: walksTable.id,
          distanceMiles: walksTable.distanceMiles,
          partySize: walksTable.partySize,
          campusId: walksTable.campusId,
          campusName: campusesTable.name,
          startedAt: walksTable.startedAt,
          endedAt: walksTable.endedAt,
        })
        .from(walksTable)
        .leftJoin(campusesTable, eq(walksTable.campusId, campusesTable.id))
        .orderBy(desc(walksTable.startedAt), desc(walksTable.id))
        .limit(limit)
        .offset((page - 1) * limit);
      return rows.map((r) => ({
        ...r,
        ...coarsenWalkTimes(r.startedAt, r.endedAt),
      }));
    });
    setPublicCache(res);
    res.json({
      walks,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      total,
    });
  } catch (err) {
    req.log.error({ err }, "listCommunityWalks failed");
    res.status(500).json({ message: "Internal error" });
  }
});

// ---------------------------------------------------------------------------
// GET /walks/:id — own walk detail only
// ---------------------------------------------------------------------------
router.get("/walks/:id", authReadLimiter, requireDevice, async (req, res) => {
  try {
    const [walk] = await db
      .select()
      .from(walksTable)
      .where(
        and(
          eq(walksTable.id, String(req.params.id)),
          eq(walksTable.userId, req.deviceId!),
        ),
      );
    if (!walk) {
      res.status(404).json({ message: "Walk not found" });
      return;
    }
    const cells = await db
      .select({ h3Index: walkCellsTable.h3Index })
      .from(walkCellsTable)
      .where(eq(walkCellsTable.walkId, walk.id));
    res.json({
      ...toWalkJson(walk, cells.length),
      routeJson: walk.routeJson,
      h3Cells: cells.map((c) => c.h3Index),
    });
  } catch (err) {
    req.log.error({ err }, "getWalk failed");
    res.status(500).json({ message: "Internal error" });
  }
});

export default router;
