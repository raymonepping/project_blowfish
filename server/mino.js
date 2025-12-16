function stripJsonFences(text) {
  if (typeof text !== "string") return text;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) return fenced[1].trim();
  return text.trim();
}

function parseMaybeJson(value) {
  if (value == null) return null;

  // If Mino already returns an object, keep it
  if (typeof value === "object") return value;

  // If it is a string, try to parse JSON (after removing fences)
  if (typeof value === "string") {
    const cleaned = stripJsonFences(value);
    try {
      return JSON.parse(cleaned);
    } catch (e) {
      throw new Error(
        `Could not parse JSON from string payload. Head: ${cleaned.slice(0, 200)}`,
      );
    }
  }

  // Anything else, wrap it
  return { value };
}

async function* sseEvents(readableStream) {
  const reader = readableStream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    let idx;
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);

      const dataLines = raw
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice("data:".length).trim())
        .filter(Boolean);

      if (!dataLines.length) continue;

      const dataStr = dataLines.join("\n");
      try {
        yield JSON.parse(dataStr);
      } catch {
        // ignore non-JSON data lines
      }
    }
  }
}

export async function runMino({
  apiKey,
  url,
  goal,
  browser_profile = "lite", // "lite" | "stealth"
  proxy_config = undefined, // { enabled: true, country_code: "NL" }
  timeoutMs = 180000,
  onMinoEvent,
  signal,
}) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);

  const abortListener = () => controller.abort();
  if (signal) signal.addEventListener("abort", abortListener, { once: true });

  try {
    const res = await fetch("https://mino.ai/v1/automation/run-sse", {
      method: "POST",
      headers: {
        "X-API-Key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        url,
        goal,
        browser_profile,
        proxy_config,
      }),
      signal: controller.signal,
    });

    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      const msg = `Mino HTTP ${res.status}: ${text}`;

      // Try to parse structured error
      try {
        const j = JSON.parse(text);
        const m = String(j?.error?.message || "");

        if (res.status === 403 && /insufficient credits/i.test(m)) {
          const err = new Error(msg);
          err.code = "MINO_INSUFFICIENT_CREDITS";
          throw err;
        }

        if (res.status === 429) {
          const err = new Error(msg);
          err.code = "MINO_RATE_LIMIT";
          throw err;
        }
      } catch {
        // ignore JSON parse issues, keep msg
      }

      throw new Error(msg);
    }

    for await (const evt of sseEvents(res.body)) {
      if (typeof onMinoEvent === "function") onMinoEvent(evt);

      if (evt.type === "COMPLETE") {
        const raw = evt?.resultJson?.result ?? evt?.resultJson ?? evt?.result;
        return parseMaybeJson(raw);
      }
    }

    throw new Error("Stream ended without COMPLETE");
  } finally {
    clearTimeout(t);
    if (signal) signal.removeEventListener("abort", abortListener);
  }
}
