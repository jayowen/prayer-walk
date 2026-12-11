import type { Request } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";

// All limiters use express-rate-limit's default in-memory store, so counts are
// per server instance. The per-device daily walk and public-cell caps that
// matter most for abuse live in Postgres instead (lib/caps.ts). Under Autoscale with several instances the effective
// limit is roughly limit x instances. That is acceptable for this app; move to
// a shared store (Redis/Postgres) if tighter enforcement is ever needed.

function ipKey(req: Request): string {
  // ipKeyGenerator collapses IPv6 addresses to their /56 prefix so a single
  // client can't rotate through its allocation to dodge the limit.
  return ipKeyGenerator(req.ip ?? "unknown");
}

/**
 * Keys on the device id when the request carries one, otherwise on the IP.
 * Many church members share one NAT/proxy IP (campus Wi-Fi), so per-user
 * limits must not be per-IP. Device ids are self-chosen, so anything keyed
 * this way must sit behind an IP-keyed ceiling (globalLimiter, and
 * walkSubmitIpLimiter for writes). Requires deviceAuth to have run first; it
 * is mounted on the /api router ahead of every route.
 */
function deviceOrIpKey(req: Request): string {
  return req.deviceId ? `d:${req.deviceId}` : `ip:${ipKey(req)}`;
}

/**
 * Per-IP ceiling across all endpoints. Individual routes apply tighter
 * per-device limiters on top. Sized for a few hundred members on one campus
 * Wi-Fi opening the app at the same time.
 */
export const globalLimiter = rateLimit({
  windowMs: 60_000, // 1 minute
  limit: 300,
  keyGenerator: ipKey,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many requests, please slow down." },
});

/**
 * Public read endpoints (community feed, coverage, campaigns): no auth
 * required, so a device id proves nothing here. Keyed on IP only; a scraper
 * minting a new device id per request would otherwise get a fresh bucket each
 * time. 120/min leaves room for many members on one campus Wi-Fi, since each
 * app launch makes only a few of these reads.
 */
export const publicReadLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  keyGenerator: ipKey,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many requests, please slow down." },
});

/**
 * Walk submission: each POST triggers DB writes and coverage aggregation.
 * Real users submit at most a handful of walks per day; a tight per-device
 * cap stops coverage-inflation abuse.
 */
export const walkSubmitLimiter = rateLimit({
  windowMs: 15 * 60_000, // 15 minutes
  limit: 20,
  keyGenerator: deviceOrIpKey,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    message: "Walk submission rate limit reached. Please try again later.",
  },
});

/**
 * Per-IP ceiling on walk submissions so a client can't bypass
 * walkSubmitLimiter by minting new device ids. Generous enough for a group
 * walk ending on shared Wi-Fi where everyone's outbox flushes at once.
 */
export const walkSubmitIpLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 300,
  keyGenerator: ipKey,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: {
    message: "Walk submission rate limit reached. Please try again later.",
  },
});

/**
 * Authenticated read/write endpoints (stats, profile, walk list).
 */
export const authReadLimiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  keyGenerator: deviceOrIpKey,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many requests, please slow down." },
});

/**
 * Staff stats (GET /admin/stats). One server calls this a few times a minute
 * at most; the low per-IP limit slows anyone guessing the admin key.
 */
export const adminLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  keyGenerator: ipKey,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many requests, please slow down." },
});

/**
 * Story shares, reports and blocks. A walker shares a story now and then; the
 * daily cap in routes/stories.ts is the real limit on shares.
 */
export const storyWriteLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 30,
  keyGenerator: deviceOrIpKey,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many requests, please slow down." },
});

/** Per-IP ceiling on story writes, so new device ids don't get fresh buckets. */
export const storyWriteIpLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 200,
  keyGenerator: ipKey,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many requests, please slow down." },
});

/**
 * Staff story review page. Enough for a moderator clicking through a queue;
 * low enough to slow anyone guessing the password.
 */
export const storyReviewLimiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  keyGenerator: ipKey,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many requests, please slow down." },
});
