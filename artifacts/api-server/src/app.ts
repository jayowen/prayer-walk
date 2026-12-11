import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import path from "node:path";
import fs from "node:fs";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import storyReviewRouter from "./routes/story-review";
import { logger, serializeError } from "./lib/logger";
import { globalLimiter } from "./middlewares/rate-limit";

const app: Express = express();
const isProduction = process.env.NODE_ENV === "production";

app.disable("x-powered-by");

// The API is served behind Railway's edge proxy. Trusting exactly one hop
// makes req.ip the address that proxy saw, which is what the IP-keyed rate
// limiters need. This assumes the proxy appends the client IP as the last
// X-Forwarded-For entry. If another hop is added (for example a CDN in front
// of Railway), every client would share one IP (one global bucket); too high
// a value would let clients spoof X-Forwarded-For to dodge limits. Verify
// against a deployed request's X-Forwarded-For before changing.
app.set("trust proxy", 1);

// Basic security headers (helmet is not a dependency; these are the ones that
// matter for a JSON API). Responses default to no-store; the public community
// routes override this with a short public max-age.
app.use((req, res, next) => {
  // The privacy/support site sets its own headers below.
  if (req.path.startsWith("/privacy")) return next();
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Cache-Control": "no-store",
  });
  if (isProduction) {
    res.set("Strict-Transport-Security", "max-age=31536000");
  }
  next();
});

// ---------------------------------------------------------------------------
// CORS — restrict to the known deployment origin(s) and localhost in dev.
// ALLOWED_ORIGINS is a comma-separated list of allowed origins set via env.
// ---------------------------------------------------------------------------
function splitList(value: string | undefined): string[] {
  return value
    ? value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}
const configuredOrigins = splitList(process.env.ALLOWED_ORIGINS);
// The app's own published domain(s). The Expo web build is served from the
// same domain and browsers still send Origin on same-origin POST/PATCH.
// PUBLIC_DOMAIN is the bare production host (no protocol), the same value
// the mobile build gets as EXPO_PUBLIC_DOMAIN.
const ownOrigins = splitList(process.env.PUBLIC_DOMAIN).map((d) =>
  d.startsWith("http") ? d : `https://${d}`,
);
const allowedOrigins = new Set<string>([
  ...configuredOrigins,
  ...ownOrigins,
  ...(isProduction
    ? []
    : [
        // Local development / testing only.
        "http://localhost:3000",
        "http://localhost:8081",
        "http://localhost:19006",
      ]),
]);

app.use(
  cors({
    origin(origin, callback) {
      // Native mobile apps and curl send no Origin header — allow them.
      if (!origin) return callback(null, true);
      // A disallowed origin gets a normal response with no CORS headers, so
      // the browser blocks it. Throwing here would turn it into a 500.
      callback(null, allowedOrigins.has(origin));
    },
  }),
);

app.use(
  pinoHttp({
    logger,
    serializers: {
      err: serializeError,
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

// Global per-IP rate limiter. Individual routes apply per-device limiters on
// top (after deviceAuth, which runs at the top of the /api router).
app.use(globalLimiter);

// Largest legitimate body is POST /walks. The app caps routeJson at
// 1,000,000 chars (MAX_ROUTE_JSON_BYTES) and 5000 points; real routes are
// ~7.5% quote characters, each escaped to \" in the body, so a full-size
// route is ~1.08 MB. Add 5000 cell ids (~90 KB) and a 5000-char reflection
// (up to ~20 KB as UTF-8): worst case ~1.19 MB, measured. 1.5 MB leaves
// headroom; Express's default is 100 KB.
app.use(express.json({ limit: "1.5mb" }));

app.use("/api", router);

// Staff story review page (HTML, Basic auth). See routes/story-review.ts.
app.use(storyReviewRouter);

// ---------------------------------------------------------------------------
// Privacy policy and support pages (artifacts/privacy-policy, a Vite SPA).
// App Store Connect links to /privacy/ and /privacy/support/.
// ---------------------------------------------------------------------------
const privacyDir =
  process.env.PRIVACY_SITE_DIR ??
  path.resolve(__dirname, "../../privacy-policy/dist/public");
if (fs.existsSync(path.join(privacyDir, "index.html"))) {
  const privacyHeaders = (res: { setHeader(k: string, v: string): unknown }) =>
    Object.entries({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; base-uri 'self'; form-action 'none'; frame-ancestors 'none'",
      ...(isProduction
        ? { "Strict-Transport-Security": "max-age=31536000" }
        : {}),
    }).forEach(([k, v]) => res.setHeader(k, v));
  app.use(
    "/privacy",
    express.static(privacyDir, {
      index: "index.html",
      maxAge: "1h",
      setHeaders: (res) => privacyHeaders(res),
    }),
  );
  // Client-side routes such as /privacy/support/ fall back to the SPA shell.
  app.get(/^\/privacy(\/.*)?$/, (_req, res) => {
    privacyHeaders(res);
    res.set("Cache-Control", "public, max-age=300");
    res.sendFile(path.join(privacyDir, "index.html"));
  });
  app.get("/", (_req, res) => res.redirect(302, "/privacy/"));
} else {
  logger.warn({ privacyDir }, "Privacy site not built; /privacy/ disabled");
}

// Anything unmatched gets a JSON 404 instead of Express's HTML page.
app.use((_req: Request, res: Response) => {
  res.status(404).json({ message: "Not found" });
});

// Final JSON error handler. Body-parser errors (malformed JSON, too large)
// and anything thrown from a route land here. Stacks are never sent.

app.use(
  (
    err: {
      status?: number;
      statusCode?: number;
      expose?: boolean;
      message?: string;
    },
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const raw = Number(err?.status ?? err?.statusCode ?? 500);
    const status = raw >= 400 && raw < 600 ? raw : 500;
    if (status >= 500) req.log.error({ err }, "Unhandled error");
    // 4xx from http-errors (body-parser) are safe to show; 5xx messages may
    // carry internals, so production gets a generic message.
    const message =
      status < 500 && err?.expose !== false && err?.message
        ? err.message
        : isProduction
          ? "Internal error"
          : (err?.message ?? "Internal error");
    // Same shape as every route's error body.
    res.status(status).json({ message });
  },
);

export default app;
