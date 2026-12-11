import { defineConfig } from "drizzle-kit";

// Paths are relative to lib/db (pnpm --filter runs scripts there).
// drizzle-kit 0.31 prefixes "./" to an absolute `out` when it reads the
// snapshot journal, so absolute paths break `generate`.
export default defineConfig({
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
});
