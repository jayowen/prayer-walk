// Seed: the church's campuses from lib/church-config/church.json, plus (with
// --demo, never in production) random community coverage around
// map.defaultCenter so a local map has something to show.
// Run: pnpm --filter @workspace/api-server exec tsx scripts/seed.ts [--demo]
// (the Docker image runs the bundled dist/seed.mjs on every start, with
// NODE_ENV=production, so it must stay idempotent).
//
// Campaigns: no campaign is seeded. The campaigns table and
// GET /api/campaigns/active stay; the app hides the campaign card when no row
// is active. To run one, insert a row by hand (see the server notes in the
// README for an example).
import { sql } from "drizzle-orm";
import { churchConfig } from "@workspace/church-config";
import { db, pool, campusesTable, coveredCellsTable, UNASSIGNED_CAMPUS_ID } from "@workspace/db";

// Same grid as the app and the walk route (shared package).
import { latLngToH3 } from "@workspace/hexgrid";

// The "unassigned" sentinel is always present: covered cells from walkers
// without a campus point at it. GET /api/campuses hides it.
const CAMPUSES = [
  ...churchConfig.campuses
    .filter((c) => c.id !== UNASSIGNED_CAMPUS_ID)
    .map((c) => ({ id: c.id, name: c.name })),
  { id: UNASSIGNED_CAMPUS_ID, name: "Unassigned" },
];

async function main() {
  const isProduction = process.env.NODE_ENV === "production";
  const hasDemoFlag = process.argv.includes("--demo");

  if (isProduction && hasDemoFlag) {
    console.error(
      "ERROR: --demo flag is not allowed when NODE_ENV=production.\n" +
        "Demo coverage data (randomised walk clusters) must never be written to the production database.\n" +
        "Re-run without --demo to seed only campuses.",
    );
    process.exit(1);
  }

  if (isProduction) {
    console.log(
      "Running in PRODUCTION mode — only campuses will be seeded. " +
        "Demo coverage data is skipped.",
    );
  }

  // 1. Campuses — always safe in any environment. A campus renamed in
  //    church.json is renamed here on the next start. A campus removed from
  //    church.json is NOT deleted (users, walks and cells may point at it);
  //    remove it from the database by hand if it has no data.
  await db
    .insert(campusesTable)
    .values(CAMPUSES)
    .onConflictDoUpdate({
      target: campusesTable.id,
      set: { name: sql`excluded.name` },
    });

  // 2. Demo community coverage — DEVELOPMENT / DEMO ONLY, and only with
  //    --demo. Randomised walk clusters around map.defaultCenter make the
  //    community map look alive for demos and local development, but they
  //    must never be written to the production DB.
  if (isProduction || !hasDemoFlag) {
    console.log(
      `Seeded ${CAMPUSES.length} campuses. Demo coverage skipped` +
        (isProduction ? " (production mode)." : " (pass --demo to add it)."),
    );
    await pool.end();
    return;
  }

  // Cluster offsets in degrees from the configured map center (a few km).
  const { latitude: centerLat, longitude: centerLng } = churchConfig.map.defaultCenter;
  const clusters: Array<[number, number, number]> = [
    [0, 0, 60],
    [-0.012, 0.01, 40],
    [0.01, -0.008, 45],
    [-0.02, -0.025, 35],
    [0.015, 0.03, 30],
    [-0.035, 0.005, 30],
  ];
  const counts = new Map<string, number>();
  for (const [dLat, dLng, steps] of clusters) {
    const clat = centerLat + dLat;
    const clng = centerLng + dLng;
    for (let w = 0; w < 4; w++) {
      let lat = clat + (Math.random() - 0.5) * 0.004;
      let lng = clng + (Math.random() - 0.5) * 0.004;
      let heading = Math.random() * Math.PI * 2;
      for (let i = 0; i < steps; i++) {
        heading += (Math.random() - 0.5) * 0.9;
        lat += Math.cos(heading) * 0.0008;
        lng += Math.sin(heading) * 0.0009;
        const cell = latLngToH3(lat, lng);
        counts.set(cell, (counts.get(cell) ?? 0) + 1);
      }
    }
  }
  const rows = Array.from(counts.entries()).map(([h3Index, walkCount]) => ({
    h3Index,
    campusId: UNASSIGNED_CAMPUS_ID,
    walkCount,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    await db.insert(coveredCellsTable).values(rows.slice(i, i + 500)).onConflictDoNothing();
  }

  console.log(`Seeded ${CAMPUSES.length} campuses, ${rows.length} covered cells (demo).`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
