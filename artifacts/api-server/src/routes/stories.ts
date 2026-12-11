import { Router, type IRouter } from "express";
import { and, count, desc, eq, gt, inArray, notInArray, sql } from "drizzle-orm";
import { fromError } from "zod-validation-error";
import {
  CreateStoryBody,
  ListStoriesQueryParams,
  ReportStoryBody,
} from "@workspace/api-zod";
import {
  db,
  campusesTable,
  storiesTable,
  storyBlocksTable,
  storyReportsTable,
  usersTable,
  walksTable,
  type Story,
} from "@workspace/db";
import { requireDevice } from "../middlewares/device-auth";
import {
  authReadLimiter,
  publicReadLimiter,
  storyWriteIpLimiter,
  storyWriteLimiter,
} from "../middlewares/rate-limit";
import {
  ANONYMOUS_LABEL,
  MAX_STORIES_PER_DAY,
  MAX_STORY_LENGTH,
  STORY_GUIDELINES_VERSION,
  cleanStoryBody,
  firstNameLabel,
  sharedMonth,
} from "../lib/stories";

// Walker stories (testimonies). Every story waits for staff review
// (routes/story-review.ts) before the feed shows it. The feed never returns a
// user id, walk id, route, neighborhood or date finer than the month.

const router: IRouter = Router();

const MAX_STORY_PAGE = 1000;
const STORY_ID_REGEX = /^[A-Za-z0-9-]{1,64}$/;

function toMyStory(s: Story) {
  return {
    id: s.id,
    body: s.body,
    walkId: s.walkId,
    status: s.status,
    showName: s.authorLabel !== null,
    createdAt: s.createdAt.toISOString(),
  };
}

/** Authors this device blocked, as a subquery for the feed filter. */
function blockedAuthors(deviceId: string) {
  return db
    .select({ id: storyBlocksTable.blockedUserId })
    .from(storyBlocksTable)
    .where(eq(storyBlocksTable.blockerId, deviceId));
}

// ---------------------------------------------------------------------------
// GET /stories: approved stories, newest first. Auth is optional; with a
// device id, authors that device blocked are left out.
// ---------------------------------------------------------------------------
router.get("/stories", publicReadLimiter, async (req, res) => {
  const parsed = ListStoriesQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ message: fromError(parsed.error).toString() });
    return;
  }
  const { page, limit, campusId } = parsed.data;
  if (
    !Number.isInteger(page) ||
    page > MAX_STORY_PAGE ||
    !Number.isInteger(limit)
  ) {
    res.status(400).json({
      message: `page must be a whole number from 1 to ${MAX_STORY_PAGE}`,
    });
    return;
  }
  try {
    const conditions = [eq(storiesTable.status, "approved")];
    if (campusId) conditions.push(eq(storiesTable.campusId, campusId));
    if (req.deviceId) {
      conditions.push(notInArray(storiesTable.userId, blockedAuthors(req.deviceId)));
    }
    const where = and(...conditions);
    const [{ n: total }] = await db
      .select({ n: count() })
      .from(storiesTable)
      .where(where);
    const rows = await db
      .select({
        id: storiesTable.id,
        body: storiesTable.body,
        authorLabel: storiesTable.authorLabel,
        campusName: campusesTable.name,
        createdAt: storiesTable.createdAt,
      })
      .from(storiesTable)
      .leftJoin(campusesTable, eq(storiesTable.campusId, campusesTable.id))
      .where(where)
      .orderBy(desc(storiesTable.publishedAt), desc(storiesTable.id))
      .limit(limit)
      .offset((page - 1) * limit);
    res.json({
      stories: rows.map((r) => ({
        id: r.id,
        body: r.body,
        authorLabel: r.authorLabel ?? ANONYMOUS_LABEL,
        campusName: r.campusName,
        sharedMonth: sharedMonth(r.createdAt),
      })),
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      total,
    });
  } catch (err) {
    req.log.error({ err }, "listStories failed");
    res.status(500).json({ message: "Internal error" });
  }
});

// ---------------------------------------------------------------------------
// POST /stories: share a story. Saved as pending; staff review it.
// ---------------------------------------------------------------------------
class DailyStoryCapError extends Error {}
class BadWalkError extends Error {}

router.post(
  "/stories",
  storyWriteIpLimiter,
  storyWriteLimiter,
  requireDevice,
  async (req, res) => {
    const parsed = CreateStoryBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: fromError(parsed.error).toString() });
      return;
    }
    const { walkId, showName, guidelinesVersion } = parsed.data;
    if (guidelinesVersion !== STORY_GUIDELINES_VERSION) {
      res.status(400).json({
        message: "Please read and accept the current story guidelines.",
      });
      return;
    }
    const body = cleanStoryBody(parsed.data.body);
    if (!body || body.length > MAX_STORY_LENGTH) {
      res.status(400).json({
        message: `A story needs 1 to ${MAX_STORY_LENGTH} characters.`,
      });
      return;
    }
    const userId = req.deviceId!;
    try {
      const story = await db.transaction(async (tx) => {
        // Serialize this device's shares so two at once can't pass the cap.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${"story:" + userId}))`,
        );
        const [{ n }] = await tx
          .select({ n: count() })
          .from(storiesTable)
          .where(
            and(
              eq(storiesTable.userId, userId),
              gt(storiesTable.createdAt, sql`now() - interval '24 hours'`),
            ),
          );
        if (n >= MAX_STORIES_PER_DAY) throw new DailyStoryCapError();

        await tx
          .insert(usersTable)
          .values({ id: userId })
          .onConflictDoNothing();
        const [user] = await tx
          .select({ name: usersTable.name, campusId: usersTable.campusId })
          .from(usersTable)
          .where(eq(usersTable.id, userId));

        let campusId = user?.campusId ?? null;
        if (walkId) {
          const [walk] = await tx
            .select({ campusId: walksTable.campusId })
            .from(walksTable)
            .where(and(eq(walksTable.id, walkId), eq(walksTable.userId, userId)));
          if (!walk) throw new BadWalkError();
          campusId = walk.campusId ?? campusId;
        }

        const [created] = await tx
          .insert(storiesTable)
          .values({
            userId,
            walkId: walkId ?? null,
            campusId,
            body,
            authorLabel: showName ? firstNameLabel(user?.name) : null,
            guidelinesVersion,
          })
          .returning();
        return created;
      });
      res.status(201).json(toMyStory(story));
    } catch (err) {
      if (err instanceof DailyStoryCapError) {
        res.status(429).json({
          message: `You can share up to ${MAX_STORIES_PER_DAY} stories a day. Please try again tomorrow.`,
        });
        return;
      }
      if (err instanceof BadWalkError) {
        res.status(400).json({ message: "Unknown walkId" });
        return;
      }
      req.log.error({ err }, "createStory failed");
      res.status(500).json({ message: "Internal error" });
    }
  },
);

// ---------------------------------------------------------------------------
// GET /stories/mine: the caller's stories in every status, newest first.
// ---------------------------------------------------------------------------
router.get("/stories/mine", authReadLimiter, requireDevice, async (req, res) => {
  try {
    const rows = await db
      .select()
      .from(storiesTable)
      .where(eq(storiesTable.userId, req.deviceId!))
      .orderBy(desc(storiesTable.createdAt))
      .limit(200);
    res.json(rows.map(toMyStory));
  } catch (err) {
    req.log.error({ err }, "listMyStories failed");
    res.status(500).json({ message: "Internal error" });
  }
});

// ---------------------------------------------------------------------------
// DELETE /stories/blocks: unblock everyone this device blocked. Registered
// before /stories/:id so "blocks" is never read as a story id.
// ---------------------------------------------------------------------------
router.delete(
  "/stories/blocks",
  authReadLimiter,
  requireDevice,
  async (req, res) => {
    try {
      await db
        .delete(storyBlocksTable)
        .where(eq(storyBlocksTable.blockerId, req.deviceId!));
      res.status(204).end();
    } catch (err) {
      req.log.error({ err }, "clearStoryBlocks failed");
      res.status(500).json({ message: "Internal error" });
    }
  },
);

// ---------------------------------------------------------------------------
// DELETE /stories/:id: the author deletes their own story.
// ---------------------------------------------------------------------------
router.delete(
  "/stories/:id",
  authReadLimiter,
  requireDevice,
  async (req, res) => {
    const id = String(req.params.id);
    if (!STORY_ID_REGEX.test(id)) {
      res.status(404).json({ message: "Not found" });
      return;
    }
    try {
      const deleted = await db
        .delete(storiesTable)
        .where(
          and(eq(storiesTable.id, id), eq(storiesTable.userId, req.deviceId!)),
        )
        .returning({ id: storiesTable.id });
      if (deleted.length === 0) {
        res.status(404).json({ message: "Not found" });
        return;
      }
      res.status(204).end();
    } catch (err) {
      req.log.error({ err }, "deleteStory failed");
      res.status(500).json({ message: "Internal error" });
    }
  },
);

/** A story other walkers can see right now, or has been reported off the feed. */
async function findVisibleStory(id: string) {
  if (!STORY_ID_REGEX.test(id)) return undefined;
  const [story] = await db
    .select({ id: storiesTable.id, userId: storiesTable.userId })
    .from(storiesTable)
    .where(
      and(
        eq(storiesTable.id, id),
        inArray(storiesTable.status, ["approved", "reported"]),
      ),
    );
  return story;
}

// ---------------------------------------------------------------------------
// POST /stories/:id/report: the first report takes an approved story off the
// feed until staff review it. After staff re-approve a reported story, new
// reports show on the review page but no longer hide it. One report per
// device per story.
// ---------------------------------------------------------------------------
router.post(
  "/stories/:id/report",
  storyWriteIpLimiter,
  storyWriteLimiter,
  requireDevice,
  async (req, res) => {
    const parsed = ReportStoryBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: fromError(parsed.error).toString() });
      return;
    }
    try {
      const story = await findVisibleStory(String(req.params.id));
      if (!story) {
        res.status(404).json({ message: "Not found" });
        return;
      }
      await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(storyReportsTable)
          .values({
            storyId: story.id,
            reporterId: req.deviceId!,
            reason: parsed.data.reason,
          })
          .onConflictDoNothing()
          .returning({ id: storyReportsTable.id });
        if (inserted.length === 0) return; // already reported by this device
        await tx
          .update(storiesTable)
          .set({
            reportCount: sql`${storiesTable.reportCount} + 1`,
            status: sql`case when ${storiesTable.status} = 'approved' and ${storiesTable.reportsClearedAt} is null then 'reported' else ${storiesTable.status} end`,
          })
          .where(eq(storiesTable.id, story.id));
      });
      res.status(204).end();
    } catch (err) {
      req.log.error({ err }, "reportStory failed");
      res.status(500).json({ message: "Internal error" });
    }
  },
);

// ---------------------------------------------------------------------------
// POST /stories/:id/block: hide every story by this story's author from the
// caller. The caller never learns who the author is.
// ---------------------------------------------------------------------------
router.post(
  "/stories/:id/block",
  storyWriteIpLimiter,
  storyWriteLimiter,
  requireDevice,
  async (req, res) => {
    try {
      const story = await findVisibleStory(String(req.params.id));
      if (!story) {
        res.status(404).json({ message: "Not found" });
        return;
      }
      if (story.userId === req.deviceId) {
        res.status(400).json({ message: "You can't block yourself." });
        return;
      }
      await db
        .insert(storyBlocksTable)
        .values({ blockerId: req.deviceId!, blockedUserId: story.userId })
        .onConflictDoNothing();
      res.status(204).end();
    } catch (err) {
      req.log.error({ err }, "blockStoryAuthor failed");
      res.status(500).json({ message: "Internal error" });
    }
  },
);

export default router;
