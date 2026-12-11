import { and, count, eq, gt, sql } from "drizzle-orm";
import { db, walkCellsTable, walksTable } from "@workspace/db";

// Per-device daily caps kept in Postgres, so they hold across restarts and
// instances (the express-rate-limit stores are in memory). Both use a
// rolling 24 hours of walks.created_at, the server's own clock, so a client
// can't dodge them with startedAt. POST /walks takes a per-device advisory
// lock before reading them, so concurrent saves can't race past a cap.

/** Walks one device may save per rolling 24 hours (429 after that). */
export const MAX_WALKS_PER_DAY = 30;

/**
 * Cells one device may add to the public coverage map per rolling 24 hours.
 * A real walker adds roughly 9 cells per mile, so 300 is a 30+ mile day. Past
 * the cap a walk still saves with all of its personal cells; it just stops
 * adding to the public map until the window rolls.
 */
export const MAX_PUBLIC_CELLS_PER_DAY = 300;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// created_at is `timestamp` (no time zone) defaulting to now(), so compare it
// with localtimestamp in the same session time zone.
const last24h = sql`localtimestamp - interval '24 hours'`;

export async function walksSavedToday(tx: Tx, userId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(walksTable)
    .where(
      and(eq(walksTable.userId, userId), gt(walksTable.createdAt, last24h)),
    );
  return row?.n ?? 0;
}

export async function publicCellsUsedToday(
  tx: Tx,
  userId: string,
): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(walkCellsTable)
    .innerJoin(walksTable, eq(walksTable.id, walkCellsTable.walkId))
    .where(
      and(
        eq(walkCellsTable.userId, userId),
        eq(walkCellsTable.isPublic, true),
        gt(walksTable.createdAt, last24h),
      ),
    );
  return row?.n ?? 0;
}
