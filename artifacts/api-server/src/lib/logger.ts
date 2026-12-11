import pino from "pino";

const isProduction = process.env.NODE_ENV === "production";

/**
 * Drizzle wraps database errors in DrizzleQueryError, whose message includes
 * every bound parameter (route JSON, reflections, emails, device ids). Log
 * only the error type, the Postgres code/constraint and, for non-database
 * errors, the top of the stack. Used by both the app logger and pino-http,
 * which otherwise installs its own error serializer.
 */
export function serializeError(err: unknown) {
  const e = err as {
    name?: string;
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
    stack?: string;
  } | null;
  if (!e || typeof e !== "object") return { type: typeof err };
  // Stack frames only: the first stack line repeats the message, which for
  // database errors carries the query parameters.
  const frames = (e.stack ?? "")
    .split("\n")
    .filter((line) => line.trimStart().startsWith("at "))
    .slice(0, 6)
    .join("\n");
  return {
    type: e.name,
    code: e.code ?? e.cause?.code,
    constraint: e.constraint ?? e.cause?.constraint,
    frames,
  };
}

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "res.headers['set-cookie']",
    // Prevent device IDs from leaking into logs if ever attached to a log record.
    "deviceId",
    "req.deviceId",
  ],
  serializers: { err: serializeError },
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }),
});
