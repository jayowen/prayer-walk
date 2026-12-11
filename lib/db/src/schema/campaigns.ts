import {
  boolean,
  doublePrecision,
  jsonb,
  pgTable,
  text,
} from "drizzle-orm/pg-core";

export const campaignsTable = pgTable("campaigns", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  campusId: text("campus_id"), // null = org-wide campaign
  zoneH3Cells: jsonb("zone_h3_cells").$type<string[]>().notNull(),
  goalPct: doublePrecision("goal_pct").notNull().default(100),
  active: boolean("active").notNull().default(true),
});

export type Campaign = typeof campaignsTable.$inferSelect;
