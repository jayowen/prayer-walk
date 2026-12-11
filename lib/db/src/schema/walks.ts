import { randomUUID } from "node:crypto";
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const walksTable = pgTable(
  "walks",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.id),
    clientWalkId: text("client_walk_id").notNull(),
    campusId: text("campus_id"),
    routeJson: text("route_json").notNull(),
    distanceMiles: doublePrecision("distance_miles").notNull(),
    partySize: integer("party_size").notNull().default(1),
    neighborhood: text("neighborhood"),
    reflection: text("reflection"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // Idempotency: retrying an offline save must never duplicate a walk.
    uniqueIndex("walks_user_client_walk_id_uq").on(t.userId, t.clientWalkId),
    index("walks_user_started_idx").on(t.userId, t.startedAt),
    // Community feed orders all walks by started_at.
    index("walks_started_idx").on(t.startedAt),
    // Campus-filtered coverage stats.
    index("walks_campus_idx").on(t.campusId),
  ],
);

export const walkCellsTable = pgTable(
  "walk_cells",
  {
    id: serial("id").primaryKey(),
    walkId: text("walk_id")
      .notNull()
      .references(() => walksTable.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    h3Index: text("h3_index").notNull(),
    // True when this cell was also added to covered_cells. The server
    // withholds the route's first/last 200 m and cells over the per-device daily cap from the public map;
    // those stay personal only. Account deletion subtracts only public rows.
    isPublic: boolean("is_public").notNull().default(true),
  },
  (t) => [
    index("walk_cells_walk_idx").on(t.walkId),
    index("walk_cells_user_idx").on(t.userId, t.h3Index),
  ],
);

export const coveredCellsTable = pgTable(
  "covered_cells",
  {
    id: serial("id").primaryKey(),
    h3Index: text("h3_index").notNull(),
    campusId: text("campus_id").notNull().default("unassigned"),
    walkCount: integer("walk_count").notNull().default(1),
  },
  (t) => [
    uniqueIndex("covered_cells_h3_campus_uq").on(t.h3Index, t.campusId),
    // Campus-filtered coverage map and stats.
    index("covered_cells_campus_idx").on(t.campusId),
  ],
);

export type Walk = typeof walksTable.$inferSelect;
export type WalkCell = typeof walkCellsTable.$inferSelect;
export type CoveredCell = typeof coveredCellsTable.$inferSelect;
