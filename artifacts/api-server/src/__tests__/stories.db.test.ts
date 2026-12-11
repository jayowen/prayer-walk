// End-to-end checks of walker stories and the staff review page against a
// real Postgres database. Skipped unless TEST_DATABASE_URL is set (migrated +
// seeded), e.g.
//   TEST_DATABASE_URL=postgres://localhost/prayerwalk_dev pnpm test
import type { Server } from "node:http";
import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DB_URL = process.env.TEST_DATABASE_URL;
const REVIEW_PW = "test-review-password";

describe.skipIf(!DB_URL)("stories with Postgres", () => {
  let server: Server;
  let origin = "";
  let base = "";
  let query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>;
  let closePool: () => Promise<void>;
  const devices: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL;
    process.env.LOG_LEVEL = "silent";
    process.env.STORY_REVIEW_PASSWORD = REVIEW_PW;
    const { default: app } = await import("../app");
    const { pool } = await import("@workspace/db");
    query = (text, params) => pool.query(text, params as unknown[]);
    closePool = () => pool.end();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const addr = server.address();
    origin = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
    base = `${origin}/api`;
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
  const basic = (pw: string) => ({
    Authorization: `Basic ${Buffer.from(`staff:${pw}`).toString("base64")}`,
  });
  const formToken = createHmac("sha256", REVIEW_PW)
    .update("story-review-form")
    .digest("hex");

  async function share(device: string, extra: Record<string, unknown> = {}) {
    const res = await fetch(`${base}/stories`, {
      method: "POST",
      headers: auth(device),
      body: JSON.stringify({
        body: `God met us on Main Street. ${randomUUID()}`,
        showName: false,
        guidelinesVersion: 1,
        ...extra,
      }),
    });
    return { status: res.status, body: (await res.json()) as any };
  }

  async function review(id: string, action: string, token = formToken) {
    return fetch(`${origin}/review/stories/${id}`, {
      method: "POST",
      redirect: "manual",
      headers: {
        ...basic(REVIEW_PW),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ token, action }).toString(),
    });
  }

  async function feedIds(device?: string) {
    const res = await fetch(`${base}/stories?limit=50`, {
      headers: device ? auth(device) : {},
    });
    expect(res.status).toBe(200);
    const page = (await res.json()) as any;
    return page.stories as Array<{ id: string; authorLabel: string; body: string; sharedMonth: string }>;
  }

  it("keeps a new story off the feed until staff approve it", async () => {
    const d = newDevice();
    await fetch(`${base}/users/me`, {
      method: "PATCH",
      headers: auth(d),
      body: JSON.stringify({ name: "Maria Lopez", birthDate: "1990-04-12" }),
    });
    const { status, body } = await share(d, { showName: true });
    expect(status).toBe(201);
    expect(body.status).toBe("pending");
    expect((await feedIds()).map((s) => s.id)).not.toContain(body.id);

    const res = await review(body.id, "approve");
    expect(res.status).toBe(303);
    const story = (await feedIds()).find((s) => s.id === body.id);
    expect(story?.authorLabel).toBe("Maria");
    expect(story?.sharedMonth).toMatch(/^\d{4}-\d{2}$/);
    expect(Object.keys(story!).sort()).toEqual(
      ["authorLabel", "body", "campusName", "id", "sharedMonth"].sort(),
    );

    const mine = (await (await fetch(`${base}/stories/mine`, { headers: auth(d) })).json()) as any[];
    expect(mine.find((s) => s.id === body.id)?.status).toBe("approved");
  });

  it("labels a story 'A walker' when the name is hidden", async () => {
    const d = newDevice();
    const { body } = await share(d);
    await review(body.id, "approve");
    const story = (await feedIds()).find((s) => s.id === body.id);
    expect(story?.authorLabel).toBe("A walker");
  });

  it("rejects old guidelines, empty bodies and someone else's walk", async () => {
    const d = newDevice();
    expect((await share(d, { guidelinesVersion: 0 })).status).toBe(400);
    expect((await share(d, { body: "   \n  " })).status).toBe(400);
    expect((await share(d, { body: "x".repeat(1001) })).status).toBe(400);
    expect((await share(d, { walkId: randomUUID() })).status).toBe(400);
  });

  it("caps stories per device per day", async () => {
    const d = newDevice();
    for (let i = 0; i < 5; i++) expect((await share(d)).status).toBe(201);
    expect((await share(d)).status).toBe(429);
  });

  it("a report hides an approved story until staff re-approve; later reports don't", async () => {
    const author = newDevice();
    const r1 = newDevice();
    const r2 = newDevice();
    const { body } = await share(author);
    await review(body.id, "approve");

    const rep = (d: string) =>
      fetch(`${base}/stories/${body.id}/report`, {
        method: "POST",
        headers: auth(d),
        body: JSON.stringify({ reason: "inappropriate" }),
      });
    expect((await rep(r1)).status).toBe(204);
    expect((await rep(r1)).status).toBe(204); // duplicate is a no-op
    expect((await feedIds()).map((s) => s.id)).not.toContain(body.id);
    let [row] = (await query("select status, report_count from stories where id = $1", [body.id])).rows;
    expect(row).toEqual({ status: "reported", report_count: 1 });

    await review(body.id, "approve");
    expect((await rep(r2)).status).toBe(204);
    [row] = (await query("select status, report_count from stories where id = $1", [body.id])).rows;
    expect(row).toEqual({ status: "approved", report_count: 2 });
    expect((await feedIds()).map((s) => s.id)).toContain(body.id);
  });

  it("can't report or block a story that isn't public", async () => {
    const d = newDevice();
    const other = newDevice();
    const { body } = await share(d);
    const res = await fetch(`${base}/stories/${body.id}/report`, {
      method: "POST",
      headers: auth(other),
      body: JSON.stringify({ reason: "spam" }),
    });
    expect(res.status).toBe(404);
    const blk = await fetch(`${base}/stories/${body.id}/block`, { method: "POST", headers: auth(other) });
    expect(blk.status).toBe(404);
  });

  it("blocking hides every story by that author, for the blocker only", async () => {
    const author = newDevice();
    const viewer = newDevice();
    const a = (await share(author)).body;
    const b = (await share(author)).body;
    await review(a.id, "approve");
    await review(b.id, "approve");
    const res = await fetch(`${base}/stories/${a.id}/block`, { method: "POST", headers: auth(viewer) });
    expect(res.status).toBe(204);
    const seen = (await feedIds(viewer)).map((s) => s.id);
    expect(seen).not.toContain(a.id);
    expect(seen).not.toContain(b.id);
    expect((await feedIds()).map((s) => s.id)).toContain(b.id);

    const self = await fetch(`${base}/stories/${a.id}/block`, { method: "POST", headers: auth(author) });
    expect(self.status).toBe(400);

    await fetch(`${base}/stories/blocks`, { method: "DELETE", headers: auth(viewer) });
    expect((await feedIds(viewer)).map((s) => s.id)).toContain(b.id);
  });

  it("authors can delete their own stories only", async () => {
    const d = newDevice();
    const other = newDevice();
    const { body } = await share(d);
    expect((await fetch(`${base}/stories/${body.id}`, { method: "DELETE", headers: auth(other) })).status).toBe(404);
    expect((await fetch(`${base}/stories/${body.id}`, { method: "DELETE", headers: auth(d) })).status).toBe(204);
    expect((await query("select 1 from stories where id = $1", [body.id])).rows).toHaveLength(0);
  });

  it("deleting the account removes stories, reports and blocks", async () => {
    const d = newDevice();
    const other = newDevice();
    const mine = (await share(d)).body;
    const theirs = (await share(other)).body;
    await review(theirs.id, "approve");
    await fetch(`${base}/stories/${theirs.id}/report`, {
      method: "POST",
      headers: auth(d),
      body: JSON.stringify({ reason: "spam" }),
    });
    await review(theirs.id, "approve");
    await fetch(`${base}/stories/${theirs.id}/block`, { method: "POST", headers: auth(d) });
    expect((await fetch(`${base}/users/me`, { method: "DELETE", headers: auth(d) })).status).toBe(204);
    expect((await query("select 1 from stories where id = $1", [mine.id])).rows).toHaveLength(0);
    expect((await query("select 1 from story_reports where reporter_id = $1", [d])).rows).toHaveLength(0);
    expect((await query("select 1 from story_blocks where blocker_id = $1", [d])).rows).toHaveLength(0);
  });

  it("review page needs the password and a form token", async () => {
    expect((await fetch(`${origin}/review/stories`)).status).toBe(401);
    expect((await fetch(`${origin}/review/stories`, { headers: basic("wrong") })).status).toBe(401);
    const page = await fetch(`${origin}/review/stories`, { headers: basic(REVIEW_PW) });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("form-action 'self'");
    const html = await page.text();
    expect(html).toContain("Waiting for review");

    const d = newDevice();
    const { body } = await share(d, { body: "<script>alert(1)</script> answered prayer" });
    const page2 = await (await fetch(`${origin}/review/stories`, { headers: basic(REVIEW_PW) })).text();
    expect(page2).not.toContain("<script>alert(1)");
    expect(page2).toContain("&lt;script&gt;");

    expect((await review(body.id, "approve", "forged")).status).toBe(403);
    expect((await review(body.id, "delete")).status).toBe(400);
  });
});
