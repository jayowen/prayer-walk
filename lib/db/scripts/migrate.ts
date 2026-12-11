// Applies pending SQL migrations from lib/db/drizzle. The container runs it
// on start before the server (see Dockerfile), so a failed migration stops
// the deploy before traffic moves. Create a migration after a schema change with:
//   pnpm --filter @workspace/db run generate
import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");

const pool = new pg.Pool({ connectionString: url });
const dir = path.dirname(fileURLToPath(import.meta.url));

// The database can be briefly unreachable while Railway restarts or moves
// it. Wait up to about two minutes before giving up.
for (let attempt = 1; ; attempt++) {
  try {
    await pool.query("select 1");
    break;
  } catch (err) {
    const code = (err as { code?: string }).code ?? "unknown";
    if (attempt >= 24) throw new Error(`Database unreachable (${code})`);
    console.warn(`Database not ready (${code}), retry ${attempt}/24 in 5 s`);
    await new Promise((r) => setTimeout(r, 5000));
  }
}

// The Docker image runs a bundled copy of this script from another folder,
// so it passes MIGRATIONS_DIR.
await migrate(drizzle(pool), {
  migrationsFolder: process.env.MIGRATIONS_DIR ?? path.join(dir, "../drizzle"),
});
await pool.end();
console.log("Migrations applied");
