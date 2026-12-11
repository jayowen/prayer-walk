// PATCH /users/me minimum-age checks against a real Postgres database.
// Skipped unless TEST_DATABASE_URL is set (migrated + seeded), e.g.
//   TEST_DATABASE_URL=postgres://localhost/prayerwalk_dev pnpm test
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MINIMUM_PROFILE_AGE } from "@workspace/profile-policy";

const DB_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB_URL)("PATCH /users/me minimum age", () => {
  let server: Server;
  let base = "";
  let query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>;
  let closePool: () => Promise<void>;
  const devices: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL;
    process.env.LOG_LEVEL = "silent";
    const { default: app } = await import("../app");
    const { pool } = await import("@workspace/db");
    query = (text, params) => pool.query(text, params as unknown[]);
    closePool = () => pool.end();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/api`;
  });

  afterAll(async () => {
    for (const d of devices) {
      await fetch(`${base}/users/me`, { method: "DELETE", headers: auth(d) });
    }
    await new Promise((r) => server?.close(r));
    await closePool?.();
  });

  function newDevice() {
    const id = `test-${randomUUID()}`;
    devices.push(id);
    return id;
  }
  const auth = (d: string) => ({
    Authorization: `Bearer ${d}`,
    "Content-Type": "application/json",
  });
  const patch = (d: string, body: unknown) =>
    fetch(`${base}/users/me`, {
      method: "PATCH",
      headers: auth(d),
      body: JSON.stringify(body),
    });
  const adultBirthDate = `${new Date().getFullYear() - 30}-01-15`;
  const childBirthDate = `${new Date().getFullYear() - (MINIMUM_PROFILE_AGE - 3)}-01-15`;

  it("needs a birth date to add contact details", async () => {
    const d = newDevice();
    const res = await patch(d, { name: "Test Walker", email: "t@example.com" });
    expect(res.status).toBe(400);
    const { rows } = await query("select 1 from users where id = $1", [d]);
    expect(rows).toHaveLength(0);
  });

  it("refuses a birth date under the minimum age and stores nothing", async () => {
    const d = newDevice();
    const res = await patch(d, { name: "Kid", birthDate: childBirthDate });
    expect(res.status).toBe(403);
    const { rows } = await query("select 1 from users where id = $1", [d]);
    expect(rows).toHaveLength(0);
  });

  it("rejects an impossible birth date", async () => {
    const res = await patch(newDevice(), { name: "X", birthDate: "2001-02-30" });
    expect(res.status).toBe(400);
  });

  it("saves the profile without ever returning the birth date", async () => {
    const d = newDevice();
    const res = await patch(d, { name: "Test Walker", birthDate: adultBirthDate });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ageConfirmed: boolean; canHostWalks: boolean };
    expect(body.ageConfirmed).toBe(true);
    expect(body.canHostWalks).toBe(true);
    expect(JSON.stringify(body)).not.toContain(adultBirthDate);

    // Later edits don't ask again.
    const again = await patch(d, { email: "t@example.com" });
    expect(again.status).toBe(200);

    const me = (await (await fetch(`${base}/users/me`, { headers: auth(d) })).json()) as { ageConfirmed: boolean };
    expect(me.ageConfirmed).toBe(true);
    const { rows } = await query(
      "select birth_date::text as b from users where id = $1",
      [d],
    );
    expect(rows[0].b).toBe(adultBirthDate);
  });

  it("lets 13-17 year olds sign up but not host, and keeps the first date", async () => {
    const d = newDevice();
    const teen = `${new Date().getFullYear() - 15}-01-15`;
    const res = await patch(d, { name: "Teen Walker", birthDate: teen });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ageConfirmed: boolean; canHostWalks: boolean };
    expect(body).toMatchObject({ ageConfirmed: true, canHostWalks: false });

    const retry = await patch(d, { birthDate: adultBirthDate });
    expect(((await retry.json()) as { canHostWalks: boolean }).canHostWalks).toBe(false);
  });

  it("allows campus-only and clearing updates without a birth date", async () => {
    const d = newDevice();
    expect((await patch(d, { campusId: "" })).status).toBe(200);
    expect((await patch(d, { name: "", email: null })).status).toBe(200);
    const me = (await (await fetch(`${base}/users/me`, { headers: auth(d) })).json()) as { ageConfirmed: boolean };
    expect(me.ageConfirmed).toBe(false);
  });
});
