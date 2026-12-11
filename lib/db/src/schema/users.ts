import { date, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Keyed by the anonymous device id sent as the bearer token.
export const usersTable = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name"),
  campusId: text("campus_id"),
  email: text("email"),
  phoneNumber: text("phone_number"),
  zipCode: text("zip_code"),
  // YYYY-MM-DD, set once the device gives a birth date meeting
  // MINIMUM_PROFILE_AGE (@workspace/profile-policy). Kept so hosting a group
  // walk can check HOST_MINIMUM_AGE as the person gets older. Never returned
  // by the API.
  birthDate: date("birth_date", { mode: "string" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type User = typeof usersTable.$inferSelect;
