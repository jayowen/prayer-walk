import { pgTable, text } from "drizzle-orm/pg-core";

// The sentinel campus id "unassigned" is a real row so covered_cells can
// always reference a campus without nullable-unique headaches.
export const UNASSIGNED_CAMPUS_ID = "unassigned";

export const campusesTable = pgTable("campuses", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
});

export type Campus = typeof campusesTable.$inferSelect;
