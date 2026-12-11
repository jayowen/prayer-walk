import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
// An idle client error (for example the database restarting) is emitted on
// the pool. Without a listener Node treats it as unhandled and exits.
pool.on("error", (err: Error & { code?: string }) => {
  console.warn(`[db] idle client error ${err.code ?? err.name}`);
});
export const db = drizzle(pool, { schema });

export * from "./schema";
