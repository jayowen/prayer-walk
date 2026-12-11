import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import express, {
  Router,
  type IRouter,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { storyReviewLimiter } from "../middlewares/rate-limit";
import { ANONYMOUS_LABEL } from "../lib/stories";
import { APP_NAME, CHURCH_NAME, CHURCH_TIME_ZONE } from "../lib/church";
import { churchConfig } from "@workspace/church-config";

// Staff review page for walker stories, served at /review/stories.
//
// Sign-in is HTTP Basic auth: any user name, and the password in
// STORY_REVIEW_PASSWORD. With that variable unset the page does not exist
// (404), the same fail-closed rule as /api/admin/stats.
//
// Browsers resend Basic credentials automatically, so every form carries a
// token derived from the password (a cross-site page can't know it), and the
// CSP limits form posts to this site.
//
// The page shows story text, the name label the feed would show, campus and
// dates. Never a device id, route, neighborhood, email or phone.

const router: IRouter = Router();

// Plain ASCII without quotes: the realm goes into a WWW-Authenticate header.
const REALM = `${APP_NAME} story review`.replace(/[^\x20-\x7E]|"/g, "");
// Page colors from church.json. Anything that is not a plain hex color falls
// back to a neutral dark theme, so the setting can never break out of the CSS.
const HEX_COLOR = /^#[0-9A-Fa-f]{3,8}$/;
function color(value: string, fallback: string): string {
  return HEX_COLOR.test(value) ? value : fallback;
}
const brand = {
  background: color(churchConfig.brand.background, "#212125"),
  card: color(churchConfig.brand.card, "#2C2C31"),
  text: color(churchConfig.brand.text, "#F9F7F4"),
  muted: color(churchConfig.brand.muted, "#9A9AA0"),
  accent: color(churchConfig.brand.accent, "#3A3A40"),
  accentText: color(churchConfig.brand.accentText, "#F9F7F4"),
};
const STORY_ID_REGEX = /^[A-Za-z0-9-]{1,64}$/;

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function password(): string | undefined {
  return process.env.STORY_REVIEW_PASSWORD || undefined;
}

function formToken(pw: string): string {
  return createHmac("sha256", pw).update("story-review-form").digest("hex");
}

function pageHeaders(res: Response) {
  res.set({
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
  });
}

function requireReviewer(req: Request, res: Response, next: NextFunction) {
  const pw = password();
  if (!pw) {
    res.status(404).json({ message: "Not found" });
    return;
  }
  const header = req.get("authorization") ?? "";
  let given = "";
  if (header.startsWith("Basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    given = decoded.slice(decoded.indexOf(":") + 1);
  }
  if (!timingSafeEqual(sha256(given), sha256(pw))) {
    res.set("WWW-Authenticate", `Basic realm="${REALM}", charset="UTF-8"`);
    res.status(401).send("Sign in to review stories.");
    return;
  }
  next();
}

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const dateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: CHURCH_TIME_ZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

type Row = {
  id: string;
  body: string;
  authorLabel: string | null;
  status: string;
  campusName: string | null;
  reportCount: number;
  reasons: string | null;
  createdAt: Date;
  reviewedAt: Date | null;
};

const REASON_LABELS: Record<string, string> = {
  inappropriate: "Inappropriate",
  private_info: "Shares private information",
  spam: "Spam",
  other: "Other",
};

async function load(where: ReturnType<typeof sql>, order: ReturnType<typeof sql>, limit: number) {
  const result = await db.execute(sql`
    select s.id, s.body, s.author_label as "authorLabel", s.status,
           c.name as "campusName", s.report_count as "reportCount",
           (select string_agg(r.reason || ':' || r.n, ',') from (
              select reason, count(*) as n from story_reports
               where story_id = s.id group by reason) r) as reasons,
           s.created_at as "createdAt", s.reviewed_at as "reviewedAt"
      from stories s
      left join campuses c on c.id = s.campus_id
     where ${where}
     order by ${order}
     limit ${limit}`);
  return (result.rows as Row[]).map((r) => ({
    ...r,
    createdAt: new Date(r.createdAt),
    reviewedAt: r.reviewedAt ? new Date(r.reviewedAt) : null,
  }));
}

function card(r: Row, token: string, actions: Array<"approve" | "decline">): string {
  const reasons = (r.reasons ?? "")
    .split(",")
    .filter(Boolean)
    .map((p) => {
      const [reason, n] = p.split(":");
      return `${esc(REASON_LABELS[reason] ?? reason)} (${esc(n)})`;
    })
    .join(", ");
  const buttons = actions
    .map(
      (a) => `
      <form method="post" action="/review/stories/${esc(r.id)}">
        <input type="hidden" name="token" value="${esc(token)}">
        <input type="hidden" name="action" value="${a}">
        <button class="${a}">${a === "approve" ? "Approve" : r.status === "approved" ? "Take off the feed" : "Decline"}</button>
      </form>`,
    )
    .join("");
  return `
  <article>
    <p class="body">${esc(r.body)}</p>
    <p class="meta">
      Shown as <strong>${esc(r.authorLabel ?? ANONYMOUS_LABEL)}</strong>
      &middot; ${esc(r.campusName ?? "No campus")}
      &middot; shared ${esc(dateFormat.format(r.createdAt))}
      ${r.reviewedAt ? `&middot; reviewed ${esc(dateFormat.format(r.reviewedAt))}` : ""}
    </p>
    ${
      r.reportCount > 0
        ? `<p class="reports">Reported ${esc(r.reportCount)} time${r.reportCount === 1 ? "" : "s"}: ${reasons}</p>`
        : ""
    }
    <div class="actions">${buttons}</div>
  </article>`;
}

function section(title: string, note: string, body: string): string {
  return `<section><h2>${esc(title)}</h2><p class="note">${esc(note)}</p>${body || '<p class="empty">Nothing here.</p>'}</section>`;
}

router.use("/review/stories", storyReviewLimiter, requireReviewer);

router.get("/review/stories", async (req, res) => {
  const token = formToken(password()!);
  try {
    const waiting = await load(
      sql`s.status in ('pending', 'reported')`,
      sql`s.created_at asc`,
      100,
    );
    const live = await load(
      sql`s.status = 'approved'`,
      sql`s.published_at desc`,
      50,
    );
    const declined = await load(
      sql`s.status = 'declined'`,
      sql`s.reviewed_at desc nulls last`,
      20,
    );
    pageHeaders(res);
    res.type("html").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Story review | ${esc(APP_NAME)}</title>
<style>
  body { font: 16px/1.5 -apple-system, system-ui, sans-serif; background: ${brand.background}; color: ${brand.text}; margin: 0; padding: 16px; }
  main { max-width: 720px; margin: 0 auto; }
  h1 { font-size: 24px; margin: 8px 0 4px; }
  h2 { font-size: 18px; margin: 32px 0 0; }
  .note, .meta, .empty { color: ${brand.muted}; font-size: 14px; margin: 4px 0 12px; }
  article { background: ${brand.card}; border-radius: 12px; padding: 16px; margin: 12px 0; }
  .body { white-space: pre-wrap; margin: 0 0 8px; }
  .reports { color: ${brand.accentText}; font-size: 14px; margin: 0 0 8px; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  form { margin: 0; }
  button { font: inherit; border: 0; border-radius: 8px; padding: 8px 16px; cursor: pointer; color: ${brand.text}; }
  button.approve { background: ${brand.accent}; }
  button.decline { background: #3A3A40; }
</style></head>
<body><main>
<h1>${esc(APP_NAME)} stories</h1>
<p class="meta">${esc(CHURCH_NAME)}</p>
<p class="note">Approve what fits the story guidelines. Approved stories show in the app's Stories tab with the name label, campus and month.</p>
${section(
  `Waiting for review (${waiting.length})`,
  "New stories, and approved stories that someone reported. Reported stories are off the feed until you approve them again.",
  waiting.map((r) => card(r, token, ["approve", "decline"])).join(""),
)}
${section(
  "On the feed",
  "The 50 most recent. Reports on a story you approved after a report show here but don't take it down again.",
  live.map((r) => card(r, token, ["decline"])).join(""),
)}
${section(
  "Declined",
  "The 20 most recent. Only the walker who shared it sees it, marked as not shared.",
  declined.map((r) => card(r, token, ["approve"])).join(""),
)}
</main></body></html>`);
  } catch (err) {
    req.log.error({ err }, "storyReview page failed");
    res.status(500).json({ message: "Internal error" });
  }
});

router.post(
  "/review/stories/:id",
  express.urlencoded({ extended: false, limit: "4kb" }),
  async (req, res) => {
    const pw = password()!;
    const id = String(req.params.id);
    const token = String(req.body?.token ?? "");
    const action = String(req.body?.action ?? "");
    if (!timingSafeEqual(sha256(token), sha256(formToken(pw)))) {
      res.status(403).json({ message: "Forbidden" });
      return;
    }
    if (!STORY_ID_REGEX.test(id) || !["approve", "decline"].includes(action)) {
      res.status(400).json({ message: "Bad request" });
      return;
    }
    try {
      if (action === "approve") {
        await db.execute(sql`
          update stories
             set status = 'approved',
                 published_at = coalesce(published_at, now()),
                 reviewed_at = now(),
                 reports_cleared_at = case when report_count > 0 then now() else reports_cleared_at end
           where id = ${id}`);
      } else {
        await db.execute(sql`
          update stories set status = 'declined', reviewed_at = now()
           where id = ${id}`);
      }
      res.redirect(303, "/review/stories");
    } catch (err) {
      req.log.error({ err }, "storyReview action failed");
      res.status(500).json({ message: "Internal error" });
    }
  },
);

export default router;
