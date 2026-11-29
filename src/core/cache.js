/**
 * Edge response cache adapter:
 * Uses Cloudflare `caches.default` in Workers and a bounded in-memory TTL store in Node.js/tests.
 */

const MEMORY_CACHE = new Map();
const MAX_MEMORY_ITEMS = 200;

/**
 * Builds a deterministic, auth-stripped cache key Request for GET API requests.
 * @param {URL} reqUrl
 * @param {string} responseFormat
 * @returns {string}
 */
export function buildCacheKeyUrl(reqUrl, responseFormat = "json") {
  const sorted = new URLSearchParams();
  const keys = Array.from(reqUrl.searchParams.keys())
    .filter((k) => k !== "refresh")
    .sort();
  for (const key of keys) {
    sorted.set(key, reqUrl.searchParams.get(key) || "");
  }
  sorted.set("_fmt", responseFormat);
  return `https://cache.cleanpage.edge${reqUrl.pathname}?${sorted.toString()}`;
}

/**
 * Reads a cached Response if present and not expired.
 * @param {string} cacheKeyUrl
 * @returns {Promise<Response | null>}
 */
export async function readCachedResponse(cacheKeyUrl) {
  if (typeof caches !== "undefined" && caches.default) {
    try {
      const hit = await caches.default.match(new Request(cacheKeyUrl));
      if (hit) return hit;
    } catch {
      // Fall through gracefully
    }
  }

  const mem = MEMORY_CACHE.get(cacheKeyUrl);
  if (mem) {
    if (Date.now() < mem.expiresAt) {
      return new Response(mem.body, {
        status: mem.status,
        headers: new Headers(mem.headers),
      });
    }
    MEMORY_CACHE.delete(cacheKeyUrl);
  }
  return null;
}

/**
 * Stores a successful Response in edge cache / memory fallback.
 * @param {string} cacheKeyUrl
 * @param {Response} response
 * @param {number} ttlSeconds
 * @param {{ waitUntil?: (p: Promise<unknown>) => void }} [ctx]
 */
export async function writeCachedResponse(cacheKeyUrl, response, ttlSeconds = 300, ctx = {}) {
  const clonedForBody = response.clone();
  const bodyText = await clonedForBody.text();
  const headersObj = {};
  response.headers.forEach((v, k) => {
    headersObj[k] = v;
  });
  headersObj["Cache-Control"] = `public, max-age=${ttlSeconds}`;

  if (typeof caches !== "undefined" && caches.default) {
    const cacheResp = new Response(bodyText, {
      status: response.status,
      headers: headersObj,
    });
    const putPromise = caches.default.put(new Request(cacheKeyUrl), cacheResp).catch(() => {});
    if (typeof ctx?.waitUntil === "function") {
      ctx.waitUntil(putPromise);
    } else {
      await putPromise;
    }
  }

  if (MEMORY_CACHE.size >= MAX_MEMORY_ITEMS) {
    const oldest = MEMORY_CACHE.keys().next().value;
    if (oldest) MEMORY_CACHE.delete(oldest);
  }
  MEMORY_CACHE.set(cacheKeyUrl, {
    body: bodyText,
    status: response.status,
    headers: headersObj,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });
}

/**
 * Clears in-memory fallback cache (for isolated tests).
 */
export function clearMemoryCache() {
  MEMORY_CACHE.clear();
}
