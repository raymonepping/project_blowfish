// server/index.js
// import dotenv from "dotenv";
// dotenv.config({ override: true });

import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { logger } from "./logger.js";
import { resolveBlowfishSecrets } from "./vault.js";
import { bestOffer } from "./blowfish.js";

import { replayDemoSse } from "./demo.js";

// Resolve secrets once at startup (env by default, or Vault if switched)
const secrets = await resolveBlowfishSecrets({ logger });

logger.debug("ENV caps", {
  PORT: process.env.PORT,
  BLOWFISH_DEBUG: process.env.BLOWFISH_DEBUG,
  BLOWFISH_MAX_ATTEMPTS_PER_SITE: process.env.BLOWFISH_MAX_ATTEMPTS_PER_SITE,
  BLOWFISH_MAX_GLOBAL_CONCURRENCY: process.env.BLOWFISH_MAX_GLOBAL_CONCURRENCY,
  BLOWFISH_MAX_PER_SITE_CONCURRENCY:
    process.env.BLOWFISH_MAX_PER_SITE_CONCURRENCY,
  BLOWFISH_MAX_TOTAL_RUNS_PER_REQUEST:
    process.env.BLOWFISH_MAX_TOTAL_RUNS_PER_REQUEST,
  BLOWFISH_SECRET_SOURCE: process.env.BLOWFISH_SECRET_SOURCE,
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "..", "public")));

app.get("/api/meta", (req, res) => {
  res.json({
    secret_source: process.env.BLOWFISH_SECRET_SOURCE || "env",
  });
});

app.post("/api/best-offer", async (req, res) => {
  try {
    const apiKey = secrets?.minoApiKey;
    if (!apiKey) {
      return res.status(500).json({
        error: "MINO_API_KEY is not set (env or vault)",
      });
    }

    const query = String(req.body?.query || "").trim();
    const aggression = Number(req.body?.aggression ?? 0);
    if (!query) return res.status(400).json({ error: "Missing query" });

    const out = await bestOffer({ apiKey, query, aggression });
    return res.json(out);
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
});

// SSE stream endpoint
app.get("/api/best-offer/stream", async (req, res) => {
  const apiKey = secrets?.minoApiKey;
  if (!apiKey) {
    res.status(500).end("MINO_API_KEY is not set (env or vault)");
    return;
  }

  const query = String(req.query.query || "").trim();
  const aggression = Number(req.query.aggression ?? 0);

  if (!query) {
    res.status(400).end("Missing query");
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const send = (event, data) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  const DEMO =
    String(req.query.demo || "").toLowerCase() === "true" ||
    String(process.env.BLOWFISH_DEMO || "").toLowerCase() === "true";

  if (DEMO) {
    logger.info("Running demo replay (no Mino credits used)", { query });
    await replayDemoSse({ send, query });
    clearInterval(ping);
    res.end();
    return;
  }


  const ping = setInterval(() => {
    res.write(`: ping ${Date.now()}\n\n`);
  }, 15000);

  req.on("close", () => clearInterval(ping));

  try {
    await bestOffer({
      apiKey,
      query,
      aggression,
      onEvent: (evt) => {
        send(evt.type, evt);

        if (evt.type === "attempt_error") {
          logger.warn("Attempt error", {
            site: evt.site,
            attempt: evt.attempt,
            code: evt.code || null,
            error: evt.error,
          });
        }

        if (evt.type === "fatal") {
          logger.error("Fatal", { reason: evt.reason, message: evt.message });
        }

        if (evt.type === "all_done") {
          logger.info("All done", {
            offers_collected: evt?.meta?.offers_collected ?? 0,
            best_site: evt?.best_offer?.site ?? null,
          });
        }
      },
    });
  } catch (e) {
    send("error", { message: String(e.message || e) });
  } finally {
    clearInterval(ping);
    res.end();
  }
});

const port = Number(process.env.PORT ?? 3010);
app.listen(port, () => {
  logger.info("Project Blowfish 🐡 running", {
    url: `http://localhost:${port}`,
  });
});
