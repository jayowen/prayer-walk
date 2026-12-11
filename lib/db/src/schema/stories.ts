import { randomUUID } from "node:crypto";
import {
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { walksTable } from "./walks";

// Testimonies ("stories") walkers share from a prayer walk. Nothing reaches
// the public Stories feed until staff approve it on the review page
// (routes/story-review.ts). A report from any walker takes an approved story
// back off the feed until staff look again, unless staff already re-approved
// it after a report.
//
// What the feed shows: body, authorLabel (a first name, only if the walker
// chose to show it, else "A walker"), campus name and the month it was shared.
// Never the walk's route, neighborhood, date or time, and never a user id.

export const STORY_STATUSES = [
  "pending", // waiting for staff
  "approved", // on the feed
  "declined", // staff said no; only the author sees it
  "reported", // was approved, then reported; off the feed until reviewed
] as const;
export type StoryStatus = (typeof STORY_STATUSES)[number];

export const storiesTable = pgTable(
  "stories",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id),
    walkId: text("walk_id").references(() => walksTable.id, {
      onDelete: "set null",
    }),
    campusId: text("campus_id"),
    body: text("body").notNull(),
    // Snapshot of the first name at the time of sharing, or null for
    // "A walker". Staff approve exactly what the feed will show.
    authorLabel: text("author_label"),
    status: text("status").$type<StoryStatus>().notNull().default("pending"),
    // Posting guidelines version the walker accepted when sharing.
    guidelinesVersion: integer("guidelines_version").notNull(),
    reportCount: integer("report_count").notNull().default(0),
    // Set when staff approve a story that had reports. Later reports still
    // show on the review page but no longer take it off the feed, so one
    // person can't keep hiding a story staff have already cleared.
    reportsClearedAt: timestamp("reports_cleared_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (t) => [
    index("stories_status_published_idx").on(t.status, t.publishedAt),
    index("stories_user_idx").on(t.userId, t.createdAt),
  ],
);

export const storyReportsTable = pgTable(
  "story_reports",
  {
    id: serial("id").primaryKey(),
    storyId: text("story_id")
      .notNull()
      .references(() => storiesTable.id, { onDelete: "cascade" }),
    reporterId: text("reporter_id").notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("story_reports_story_reporter_uq").on(t.storyId, t.reporterId),
  ],
);

// A walker who blocks a story's author stops seeing every story by that
// author. The app never learns who the author is; it blocks by story id and
// the server records the author.
export const storyBlocksTable = pgTable(
  "story_blocks",
  {
    id: serial("id").primaryKey(),
    blockerId: text("blocker_id").notNull(),
    blockedUserId: text("blocked_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("story_blocks_pair_uq").on(t.blockerId, t.blockedUserId),
    index("story_blocks_blocked_idx").on(t.blockedUserId),
  ],
);

export type Story = typeof storiesTable.$inferSelect;
export type StoryReport = typeof storyReportsTable.$inferSelect;
