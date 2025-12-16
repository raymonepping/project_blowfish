// server/vault.js
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

function expandHome(p) {
  if (!p) return p;
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

function readTokenFromFile(tokenFile) {
  const f = expandHome(tokenFile);
  if (!f) return null;
  try {
    const t = fs.readFileSync(f, "utf8").trim();
    return t || null;
  } catch {
    return null;
  }
}

function fp(value) {
  return crypto
    .createHash("sha256")
    .update(String(value))
    .digest("hex")
    .slice(0, 10);
}

export async function resolveBlowfishSecrets({ logger } = {}) {
  const source = String(
    process.env.BLOWFISH_SECRET_SOURCE || "env",
  ).toLowerCase();

  if (source !== "vault") {
    const minoApiKey = process.env.MINO_API_KEY || null;

    if (minoApiKey) {
      logger?.info("Using .env secrets", {
        source: "env",
        mino_key_fp: fp(minoApiKey),
      });
    } else {
      logger?.warn("Using .env secrets but MINO_API_KEY is missing", {
        source: "env",
      });
    }

    return { source: "env", minoApiKey };
  }

  const addr = String(process.env.VAULT_ADDR || "").trim();
  if (!addr) throw new Error("Vault mode enabled but VAULT_ADDR is not set");

  const token =
    (process.env.VAULT_TOKEN || "").trim() ||
    readTokenFromFile(process.env.VAULT_TOKEN_FILE || "~/.vault-token");

  if (!token)
    throw new Error(
      "Vault mode enabled but no VAULT_TOKEN and VAULT_TOKEN_FILE could not be read",
    );

  const mount = process.env.BLOWFISH_VAULT_KV_MOUNT || "kv";
  const kvPath = process.env.BLOWFISH_VAULT_KV_PATH || "blowfish";
  const keyName = process.env.BLOWFISH_VAULT_KV_KEY || "mino_api_key";

  logger?.info("Using Vault KV for secrets", {
    source: "vault",
    addr,
    mount,
    kvPath,
    key: keyName,
  });

  const url = `${addr.replace(/\/$/, "")}/v1/${mount}/data/${kvPath}`;

  const res = await fetch(url, {
    method: "GET",
    headers: { "X-Vault-Token": token },
  });

  const text = await res.text().catch(() => "");
  if (!res.ok) throw new Error(`Vault HTTP ${res.status}: ${text}`);

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Vault response was not JSON. Head: ${text.slice(0, 200)}`);
  }

  const data = json?.data?.data;
  const minoApiKey = data?.[keyName] || null;

  if (!minoApiKey) {
    throw new Error(
      `Vault secret missing key "${keyName}" at ${mount}/data/${kvPath}`,
    );
  }

  logger?.info("Vault secrets loaded", {
    source: "vault",
    mino_key_fp: fp(minoApiKey),
  });

  return { source: "vault", minoApiKey };
}
