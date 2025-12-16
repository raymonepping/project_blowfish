// server/blowfish.js
import { runMino } from "./mino.js";

const OFFER_SCHEMA_HINT = `
Return ONLY valid JSON (no markdown, no code fences) in exactly this shape:
{
  "query": "string",
  "site": "string",
  "offers": [
    {
      "title": "string",
      "url": "string",
      "isbn13": "string|null",
      "isbn10": "string|null",
      "price_eur": number|null,
      "shipping_eur": number|null,
      "shipping_status": "known|free|unknown",
      "total_eur": number|null,
      "total_status": "known|computed|unknown",
      "condition": "new|used|unknown",
      "format": "paperback|hardcover|ebook|audiobook|unknown",
      "language": "nl|en|unknown",
      "availability": "in_stock|preorder|unknown",
      "notes": "string|null"
    }
  ]
}
Rules:
- Prefer ISBN-13. If only ISBN-10 exists, set isbn13 null.
- If shipping explicitly says free ("gratis verzending"), set shipping_eur 0 and shipping_status "free".
- If shipping amount is shown, set shipping_status "known".
- If shipping not shown, set shipping_eur null and shipping_status "unknown".
- If explicit total is shown, fill total_eur and total_status "known". Otherwise set total_eur null.
If a field cannot be found, set it to null or "unknown" and put a short explanation in notes.
`;

export const sites = [
  {
    site: "bruna.nl",
    url: "https://www.bruna.nl",
    exec: { browser_profile: "lite", proxy_config: { enabled: false } },
    goal: (q) => `Go to https://www.bruna.nl.
Search for: "${q}".
Open the top 5 results that are books (ignore toys, LEGO, gifts).
For each book, open the product detail page and extract title, url, ISBN-13 (or ISBN-10), price (EUR),
shipping cost if shown or detect free shipping, format, language, availability, condition.
${OFFER_SCHEMA_HINT}
Return site as "bruna.nl".`,
  },
  {
    site: "amazon.nl",
    url: "https://www.amazon.nl",
    exec: { browser_profile: "stealth", proxy_config: { enabled: false } },
    goal: (q) => `Go to https://www.amazon.nl.
Search for: "${q}".
Focus on Dutch paperback new books.
Open the top 5 relevant book listings.
On each product detail page extract title, url, ISBN-13/ISBN-10 (Product details),
price in EUR, shipping (detect "GRATIS bezorging" as free; else extract amount; else unknown),
format, language, availability, condition (prefer new).
${OFFER_SCHEMA_HINT}
Return site as "amazon.nl".`,
  },
  {
    site: "amazon.com",
    url: "https://www.amazon.com",
    exec: { browser_profile: "stealth", proxy_config: { enabled: false } },
    goal: (q) => `Go to https://www.amazon.com.
Search for: "${q}".
Open the top 5 results that best match the title.
Extract title, url, ISBN-13/ISBN-10, price (EUR if shown; else set price_eur null and include shown currency in notes),
shipping if shown (else unknown), format, language, availability, condition.
${OFFER_SCHEMA_HINT}
Return site as "amazon.com".`,
  },
  {
    site: "bol.com",
    url: "https://www.bol.com/nl/nl/",
    exec: { browser_profile: "stealth", proxy_config: { enabled: false } },
    goal: (q) => `Go to https://www.bol.com/nl/nl/.
Search for: "${q}".
Open the top 5 results that are books (exclude non-book items and English titles).
For each book, open the product page and extract title, url, ISBN-13/ISBN-10, price EUR,
shipping/free shipping if stated, format, language, availability, condition.
${OFFER_SCHEMA_HINT}
Return site as "bol.com".`,
  },
  {
    site: "deslegte.com",
    url: "https://www.deslegte.com",
    exec: { browser_profile: "lite", proxy_config: { enabled: false } },
    goal: (q) => `Go to https://www.deslegte.com.
Search for: "${q}".
Open the top 5 results that are books.
On each product page extract title, url, ISBN-13/ISBN-10, price EUR,
shipping/free shipping if shown, condition, format, language, availability.
${OFFER_SCHEMA_HINT}
Return site as "deslegte.com".`,
  },
  {
    site: "dekler.nl",
    url: "https://dekler.nl/winkels/haasbeek-alphen-ad-rijn",
    exec: { browser_profile: "lite", proxy_config: { enabled: false } },
    goal: (q) => `Go to https://dekler.nl/winkels/haasbeek-alphen-ad-rijn.
Try to find a site search or product catalog for: "${q}".
If product pages exist, open up to 5 matching books and extract all fields.
If there is no searchable catalog or product pricing, return offers: [] and explain in notes.
${OFFER_SCHEMA_HINT}
Return site as "dekler.nl".`,
  },
];

function coerceMoney(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;

  // Keep digits, dot, comma, minus
  let s = v.trim().replace(/[^\d.,-]/g, "");

  // "25,-" -> "25"
  s = s.replace(/,-$/, "");

  // If both dot and comma exist: dot is thousands, comma is decimal
  if (s.includes(".") && s.includes(","))
    s = s.replace(/\./g, "").replace(",", ".");
  else if (s.includes(",")) s = s.replace(",", ".");

  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function normalizeIsbn(v) {
  if (!v) return null;
  const s = String(v)
    .replace(/[^0-9Xx]/g, "")
    .toUpperCase();
  if (s.length === 13) return s;
  return null;
}

function toCanonicalOffer(siteName, raw) {
  const title =
    raw?.title ??
    raw?.name ??
    raw?.book_name ??
    raw?.bookName ??
    raw?.book ??
    null;

  const price = coerceMoney(
    raw?.price_eur ?? raw?.price ?? raw?.amount ?? null,
  );

  const shippingRaw = raw?.shipping_eur ?? raw?.shipping ?? null;
  const shipping = coerceMoney(shippingRaw);

  let shipping_status = raw?.shipping_status ?? "unknown";
  if (shippingRaw === 0 || shipping === 0) shipping_status = "free";
  else if (shipping != null) shipping_status = "known";

  return {
    site: siteName,
    title,
    url: raw?.url ?? null,
    isbn13: normalizeIsbn(raw?.isbn13 ?? raw?.isbn ?? null),
    isbn10: raw?.isbn10 ?? null,
    price_eur: price,
    shipping_eur: shipping,
    shipping_status,
    total_eur: coerceMoney(raw?.total_eur ?? raw?.total ?? null),
    total_status: raw?.total_status ?? "unknown",
    condition: raw?.condition ?? "unknown",
    format: raw?.format ?? "unknown",
    language: raw?.language ?? "unknown",
    availability: raw?.availability ?? "unknown",
    notes: raw?.notes ?? null,
  };
}

function extractCanonicalOffers(siteName, json) {
  // Preferred shape
  if (Array.isArray(json?.offers))
    return json.offers.map((x) => toCanonicalOffer(siteName, x));

  // Common alternative (your examples)
  if (Array.isArray(json?.result))
    return json.result.map((x) => toCanonicalOffer(siteName, x));

  // Sometimes a single object is returned
  if (json && typeof json === "object") {
    // If it's like { result: { ... } }
    if (
      json.result &&
      typeof json.result === "object" &&
      !Array.isArray(json.result)
    ) {
      return [toCanonicalOffer(siteName, json.result)];
    }

    // If it's like { book_name, price } or { name, price }
    if (
      "price" in json ||
      "price_eur" in json ||
      "book_name" in json ||
      "name" in json
    ) {
      return [toCanonicalOffer(siteName, json)];
    }
  }

  return [];
}

function createLimiter(maxConcurrent) {
  const n = Number(maxConcurrent);
  if (!Number.isFinite(n) || n < 1)
    throw new Error(`Invalid limiter concurrency: ${maxConcurrent}`);

  let active = 0;
  const queue = [];

  const next = () => {
    if (active >= n) return;
    const item = queue.shift();
    if (!item) return;

    active += 1;
    Promise.resolve()
      .then(item.fn)
      .then(item.resolve, item.reject)
      .finally(() => {
        active -= 1;
        next();
      });
  };

  return (fn) =>
    new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      next();
    });
}

function toTokens(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function titleSimilarity(query, title) {
  const a = new Set(toTokens(query));
  const b = new Set(toTokens(title));
  if (!a.size || !b.size) return 0;

  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = new Set([...a, ...b]).size;
  return union ? inter / union : 0;
}

function computeEffectiveTotal(o) {
  const price = typeof o.price_eur === "number" ? o.price_eur : null;

  if (typeof o.total_eur === "number") {
    return { total: o.total_eur, basis: "listed_total" };
  }

  const shippingKnown =
    o.shipping_status === "known" || o.shipping_status === "free";
  const shipping = typeof o.shipping_eur === "number" ? o.shipping_eur : null;

  if (price != null && shippingKnown && shipping != null) {
    return { total: price + shipping, basis: "price_plus_shipping" };
  }

  if (price != null) {
    return { total: price, basis: "price_only" };
  }

  return { total: Number.POSITIVE_INFINITY, basis: "unknown" };
}

function normalizeOffer(siteName, o) {
  const eff = computeEffectiveTotal(o);
  return {
    site: siteName,
    ...o,
    total_eur_effective: eff.total,
    total_effective_basis: eff.basis,
  };
}

function isPreferred(o) {
  return (
    o.language === "nl" && o.condition === "new" && o.format === "paperback"
  );
}

function pickBestOffer(allOffers, query) {
  const offers = allOffers
    .filter((o) => Number.isFinite(o.total_eur_effective))
    .sort((a, b) => a.total_eur_effective - b.total_eur_effective);

  if (!offers.length) return null;

  const preferred = offers.filter(isPreferred);
  const pool = preferred.length ? preferred : offers;

  // ISBN-first
  const withIsbn = pool.filter((o) => o.isbn13);
  if (withIsbn.length) {
    const byIsbn = new Map();
    for (const o of withIsbn) {
      const k = o.isbn13;
      if (!byIsbn.has(k)) byIsbn.set(k, []);
      byIsbn.get(k).push(o);
    }

    // Choose cheapest within the most promising group
    const groups = [...byIsbn.entries()].map(([isbn13, os]) => {
      os.sort((a, b) => a.total_eur_effective - b.total_eur_effective);
      return { isbn13, best: os[0] };
    });
    groups.sort(
      (a, b) => a.best.total_eur_effective - b.best.total_eur_effective,
    );

    const best = groups[0].best;
    return {
      ...best,
      match_basis: "isbn13",
      shipping_notice:
        best.total_effective_basis === "price_only"
          ? "Shipping not found on page, ranked by item price only."
          : null,
    };
  }

  // Title fallback
  const scored = pool
    .map((o) => ({ o, sim: titleSimilarity(query, o.title) }))
    .sort((a, b) => {
      if (b.sim !== a.sim) return b.sim - a.sim;
      return a.o.total_eur_effective - b.o.total_eur_effective;
    });

  const best = scored[0]?.o ?? pool[0];
  return {
    ...best,
    match_basis: "title",
    shipping_notice:
      best.total_effective_basis === "price_only"
        ? "Shipping not found on page, ranked by item price only."
        : null,
  };
}

function aggressionProfile(level) {
  const n = Number(level);

  if (n <= 0)
    return {
      label: "slow",
      attempts_per_site: 2,
      global_max: 10,
      per_site_max: 2,
    };
  if (n <= 25)
    return {
      label: "steady",
      attempts_per_site: 5,
      global_max: 25,
      per_site_max: 5,
    };
  if (n <= 50)
    return {
      label: "fast",
      attempts_per_site: 10,
      global_max: 50,
      per_site_max: 10,
    };
  if (n <= 75)
    return {
      label: "spicy",
      attempts_per_site: 50,
      global_max: 150,
      per_site_max: 50,
    };
  return {
    label: "aggressive",
    attempts_per_site: 100,
    global_max: 300,
    per_site_max: 100,
  };
}

// Hard caps, always enforced server-side
function clampProfile(p, siteCount) {
  const maxAttempts = Number(
    process.env.BLOWFISH_MAX_ATTEMPTS_PER_SITE ?? "10",
  );
  const maxGlobal = Number(process.env.BLOWFISH_MAX_GLOBAL_CONCURRENCY ?? "50");
  const maxPerSite = Number(
    process.env.BLOWFISH_MAX_PER_SITE_CONCURRENCY ?? "5",
  );
  const maxTotalRuns = Number(
    process.env.BLOWFISH_MAX_TOTAL_RUNS_PER_REQUEST ?? "60",
  );

  const attemptsWanted = Math.max(
    1,
    Math.min(p.attempts_per_site, maxAttempts),
  );
  const globalMax = Math.max(1, Math.min(p.global_max, maxGlobal));
  const perSiteMax = Math.max(1, Math.min(p.per_site_max, maxPerSite));

  // Enforce total budget by limiting sites and attempts.
  const budget = Math.max(1, maxTotalRuns);
  const sites_to_use = Math.max(1, Math.min(siteCount, budget));

  // Ensure sites_to_use * attempts_per_site <= budget
  const attemptsByBudget = Math.max(1, Math.floor(budget / sites_to_use));
  const attemptsFinal = Math.min(attemptsWanted, attemptsByBudget);

  return {
    ...p,
    attempts_per_site: attemptsFinal,
    global_max: globalMax,
    per_site_max: perSiteMax,
    budget_total_runs: budget,
    sites_to_use,
    hard_caps: {
      max_attempts_per_site: maxAttempts,
      max_global_concurrency: maxGlobal,
      max_per_site_concurrency: maxPerSite,
      max_total_runs_per_request: maxTotalRuns,
    },
  };
}

async function runSiteWithAttempts({
  apiKey,
  site,
  query,
  profile,
  globalLimit,
  siteLimit,
  onEvent,
  shared,
}) {
  const attempts = profile.attempts_per_site;

  let found = false;
  let foundOffers = [];
  let foundAttempt = null;

  const controllers = new Map(); // attemptNo -> AbortController

  const emit = (type, data) => {
    if (typeof onEvent === "function")
      onEvent({ type, ts: Date.now(), site: site.site, ...data });
  };

  emit("site_start", { attempts_requested: attempts });

  const runAttempt = async (attemptNo) => {
    if (shared?.stop) return { canceled: true, attempt: attemptNo };

    if (found) return { canceled: true, attempt: attemptNo };

    const ac = new AbortController();
    controllers.set(attemptNo, ac);

    emit("attempt_start", { attempt: attemptNo });

    try {
      const json = await runMino({
        apiKey,
        url: site.url,
        goal: site.goal(query),
        browser_profile: site.exec?.browser_profile ?? "lite",
        proxy_config: site.exec?.proxy_config,
        signal: ac.signal,
        onMinoEvent: (evt) => {
          if (evt?.type === "PROGRESS") {
            emit("attempt_progress", {
              attempt: attemptNo,
              purpose: evt.purpose || "…",
            });
          }
          if (evt?.type === "STREAMING_URL") {
            emit("attempt_streaming_url", {
              attempt: attemptNo,
              streamingUrl: evt.streamingUrl || null,
            });
          }
        },
      });

      // ✅ Debug after we have json
      const DEBUG =
        String(process.env.BLOWFISH_DEBUG || "").toLowerCase() === "true";
      if (DEBUG) {
        const keys =
          json && typeof json === "object"
            ? Object.keys(json).slice(0, 20)
            : [];
        const sample = (() => {
          try {
            return JSON.stringify(json).slice(0, 300);
          } catch {
            return String(json).slice(0, 300);
          }
        })();
        emit("attempt_debug", { attempt: attemptNo, keys, sample });
      }

      const offers = extractCanonicalOffers(site.site, json);
      emit("attempt_done", { attempt: attemptNo, offers_found: offers.length });

      if (!found && offers.length > 0) {
        found = true;
        foundAttempt = attemptNo;
        foundOffers = offers;

        emit("site_found", { attempt: attemptNo, offers_found: offers.length });

        // Abort other in-flight attempts
        for (const [k, c] of controllers.entries()) {
          if (k !== attemptNo) c.abort();
        }
      }

      return { attempt: attemptNo, offers };
    } catch (e) {
      const msg = String(e?.message || e);
      const isAbort =
        e?.name === "AbortError" || msg.toLowerCase().includes("aborted");

      if (isAbort) {
        emit("attempt_canceled", { attempt: attemptNo });
        return { canceled: true, attempt: attemptNo };
      }

      // Fail fast if Mino says we are out of credits
      if (e?.code === "MINO_INSUFFICIENT_CREDITS") {
        if (shared && !shared.stop) {
          shared.stop = true;
          shared.reason = "MINO_INSUFFICIENT_CREDITS";
          emit("fatal", { reason: shared.reason, message: msg });
        }
        emit("attempt_error", { attempt: attemptNo, error: msg, code: e.code });
        return { attempt: attemptNo, error: true };
      }

      emit("attempt_error", {
        attempt: attemptNo,
        error: msg,
        code: e?.code || null,
      });
      return { attempt: attemptNo, error: true };
    }
  };

  const tasks = Array.from({ length: attempts }).map((_, i) => {
    const attemptNo = i + 1;
    return siteLimit(() => globalLimit(() => runAttempt(attemptNo)));
  });

  await Promise.allSettled(tasks);

  const normalized = (foundOffers || []).map((o) =>
    normalizeOffer(site.site, o),
  );
  emit("site_done", {
    attempt_winner: foundAttempt,
    offers_returned: normalized.length,
  });

  return {
    offers: normalized,
    meta: {
      attempts_requested: attempts,
      attempt_winner: foundAttempt,
      offers_returned: normalized.length,
    },
  };
}

export async function bestOffer({ apiKey, query, aggression, onEvent }) {
  const profile = clampProfile(aggressionProfile(aggression), sites.length);

  const emit = (type, data) => {
    if (typeof onEvent === "function")
      onEvent({ type, ts: Date.now(), ...data });
  };

  emit("profile", profile);

  const shared = { stop: false, reason: null };

  const globalLimit = createLimiter(profile.global_max);
  const siteLimiters = new Map();
  const limitForSite = (siteName) => {
    if (!siteLimiters.has(siteName))
      siteLimiters.set(siteName, createLimiter(profile.per_site_max));
    return siteLimiters.get(siteName);
  };

  const sitesToRun = sites.slice(0, profile.sites_to_use);
  const sitesSkipped = sites.slice(profile.sites_to_use).map((s) => s.site);

  for (const s of sitesSkipped) {
    emit("site_skipped", { site: s, reason: "budget_total_runs" });
  }

  const results = await Promise.allSettled(
    sitesToRun.map((s) =>
      runSiteWithAttempts({
        apiKey,
        site: s,
        query,
        profile,
        globalLimit,
        siteLimit: limitForSite(s.site),
        onEvent,
      }),
    ),
  );

  const allOffers = [];
  const errors = [];

  for (let i = 0; i < results.length; i += 1) {
    const siteName = sitesToRun[i].site;
    const r = results[i];
    if (r.status === "fulfilled") {
      allOffers.push(...r.value.offers);
    } else {
      const err = String(r.reason?.message || r.reason);
      errors.push({ site: siteName, error: err });
      emit("site_error", { site: siteName, error: err });
    }
  }

  const best = pickBestOffer(allOffers, query);

  const output = {
    query,
    profile,
    best_offer: best,
    meta: {
      sites_requested: sitesToRun.map((s) => s.site),
      sites_skipped: sitesSkipped.length ? sitesSkipped : null,
      offers_collected: allOffers.length,
      errors: errors.length ? errors : null,
    },
  };

  emit("all_done", output);
  return output;
}
