// server/logger.js
import winston from "winston";

const LOG_PRETTY =
  String(process.env.LOG_PRETTY || "").toLowerCase() === "true";

const LOG_LEVEL =
  process.env.LOG_LEVEL ||
  (process.env.NODE_ENV === "production" ? "info" : "debug");

const APP_NAME =
  process.env.CONTAINER_NAME || process.env.APP_NAME || "project-blowfish";

// Best-effort redaction for common secret formats
function redact(value) {
  if (value == null) return value;

  if (typeof value === "string") {
    return (
      value
        // Mino style keys
        .replace(/sk-mino-[A-Za-z0-9_-]+/g, "sk-mino-REDACTED")
        // Generic "key=..." patterns in log strings
        .replace(/(api[_-]?key|token|secret)\s*[:=]\s*[^,\s]+/gi, "$1=REDACTED")
    );
  }

  if (Array.isArray(value)) return value.map(redact);

  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/api[_-]?key|token|secret|password/i.test(k)) out[k] = "REDACTED";
      else out[k] = redact(v);
    }
    return out;
  }

  return value;
}

const baseFormat = winston.format.combine(
  winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
  winston.format.errors({ stack: true }),
  winston.format.printf((info) => {
    const { timestamp, level, message, ...meta } = info;

    const safeMeta = redact(meta);
    const metaStr =
      safeMeta && Object.keys(safeMeta).length
        ? LOG_PRETTY
          ? `\n${JSON.stringify(safeMeta, null, 2)}`
          : ` ${JSON.stringify(safeMeta)}`
        : "";

    return `${timestamp} [${level.toUpperCase()}] [${APP_NAME}] ${message}${metaStr}`;
  }),
);

export const logger = winston.createLogger({
  level: LOG_LEVEL,
  transports: [new winston.transports.Console({ format: baseFormat })],
  exitOnError: false,
});

// Graceful shutdown
function handleShutdown(signal) {
  logger.info("Shutting down gracefully", { signal });
  process.exit(0);
}
process.on("SIGTERM", () => handleShutdown("SIGTERM"));
process.on("SIGINT", () => handleShutdown("SIGINT"));
