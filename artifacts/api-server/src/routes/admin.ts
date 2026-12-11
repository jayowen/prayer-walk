import { createHash, timingSafeEqual } from "node:crypto";
import {
  Router,
  type IRouter,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { adminLimiter } from "../middlewares/rate-limit";
import { CHURCH_TIME_ZONE } from "../lib/church";

// Staff stats (GET /api/admin/stats) for an optional staff dashboard the
// church builds itself, for example a page on its own website. Call it only
// server to server, with the ADMIN_API_KEY shared secret in the X-Admin-Key
// header; never put the key in a browser or the app. With ADMIN_API_KEY unset
// the route is a 404. Aggregates only: every query here returns counts and
// sums, never a route, reflection, neighborhood, device id, name, email or
// phone. Keep it that way. Weeks start on Monday in the church's time zone.

const router: IRouter = Router();

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/** Fails closed: with no ADMIN_API_KEY set, the route does not exist. */
export function requireAdminKey(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const key = process.env.ADMIN_API_KEY;
  if (!key) {
    res.status(404).json({ message: "Not found" });
    return;
  }
  const given = req.get("x-admin-key") ?? "";
  // Hashing gives equal lengths, which timingSafeEqual requires.
  if (!timingSafeEqual(sha256(given), sha256(key))) {
    res.status(401).json({ message: "Unauthorized" });
    return;
  }
  next();
}

type Row = Record<string, unknown>;

async function rows<T extends Row>(query: ReturnType<typeof sql>): Promise<T[]> {
  const result = await db.execute(query);
  return result.rows as T[];
}

router.get("/admin/stats", adminLimiter, requireAdminKey, async (req, res) => {
  try {
    const [totals] = await rows<Row>(sql`
      select
        count(*)::int as "totalWalks",
        count(distinct user_id)::int as "totalWalkers",
        coalesce(sum(distance_miles), 0)::float as "totalMiles",
        coalesce(sum(extract(epoch from ended_at - started_at)) / 3600, 0)::float as "totalHours",
        coalesce(sum(party_size), 0)::int as "totalPeople",
        count(*) filter (where started_at >= now() - interval '7 days')::int as "walksLast7Days",
        count(*) filter (where started_at >= now() - interval '30 days')::int as "walksLast30Days",
        count(distinct user_id) filter (where started_at >= now() - interval '7 days')::int as "walkersLast7Days",
        count(distinct user_id) filter (where started_at >= now() - interval '30 days')::int as "walkersLast30Days",
        to_char(min(started_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "firstWalkAt",
        to_char(max(started_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "lastWalkAt"
      from walks
    `);
    const [repeat] = await rows<Row>(sql`
      select count(*)::int as "repeatWalkers" from (
        select user_id from walks group by user_id having count(*) >= 2
      ) t
    `);
    const [cells] = await rows<Row>(sql`
      select count(distinct h3_index)::int as "publicCells" from covered_cells
    `);
    const byCampus = await rows<Row>(sql`
      select
        coalesce(c.name, 'No campus chosen') as "campus",
        count(*)::int as "walks",
        count(distinct w.user_id)::int as "walkers",
        coalesce(sum(w.distance_miles), 0)::float as "miles"
      from walks w
      left join campuses c on c.id = w.campus_id
      group by 1
      order by 2 desc, 1
    `);
    const byWeek = await rows<Row>(sql`
      select
        to_char(date_trunc('week', w.started_at at time zone ${CHURCH_TIME_ZONE}), 'YYYY-MM-DD') as "weekOf",
        count(*)::int as "walks",
        count(distinct w.user_id)::int as "walkers",
        coalesce(sum(w.distance_miles), 0)::float as "miles"
      from walks w
      where w.started_at >= now() - interval '12 weeks'
      group by 1
      order by 1 desc
    `);
    const [stories] = await rows<Row>(sql`
      select
        count(*) filter (where status in ('pending', 'reported'))::int as "storiesWaiting",
        count(*) filter (where status = 'approved')::int as "storiesPublished"
      from stories
    `);
    res.json({ ...totals, ...repeat, ...cells, ...stories, byCampus, byWeek });
  } catch (err) {
    req.log.error({ err }, "adminStats failed");
    res.status(500).json({ message: "Internal error" });
  }
});

export default router;
