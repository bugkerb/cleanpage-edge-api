import { ApiError, safeFetchPage } from "./security.js";
import { tokenizeHtml } from "./html-parser.js";
import { extractMetadata } from "./metadata.js";
import { convertTokensToMarkdown } from "./markdown.js";
import { inspectWebsite } from "./inspector.js";
import { authenticateRequest, enforceRateLimit } from "./guard.js";
import { buildCacheKeyUrl, readCachedResponse, writeCachedResponse } from "./cache.js";
import { buildOpenApiSpec } from "../docs/openapi.js";

const API_VERSION = "1.0.0";
const CACHE_TTL_SECONDS = 300;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-API-Key, X-RapidAPI-Key, X-RapidAPI-Host, X-RapidAPI-Proxy-Secret",
  "Access-Control-Expose-Headers":
    "X-Request-Id, X-Cache, X-Auth-Mode, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-Title, X-Word-Count, X-Estimated-Tokens, X-Final-Url",
  "Access-Control-Max-Age": "86400",
};

/**
 * Generates a compact request ID using Web Crypto when available.
 * @returns {string}
 */
function createRequestId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().slice(0, 12);
  }
  return Math.random().toString(36).slice(2, 14);
}

/**
 * Parses boolean flags cleanly from query strings or JSON body values.
 * @param {unknown} val
 * @param {boolean} fallback
 * @returns {boolean}
 */
function parseBoolean(val, fallback) {
  if (val === undefined || val === null || val === "") return fallback;
  if (typeof val === "boolean") return val;
  const lower = String(val).toLowerCase().trim();
  if (lower === "true" || lower === "1" || lower === "yes") return true;
  if (lower === "false" || lower === "0" || lower === "no") return false;
  return fallback;
}

/**
 * Builds a JSON Response with standard CORS and extra headers.
 * @param {unknown} payload
 * @param {number} status
 * @param {Record<string, string>} [extraHeaders]
 * @returns {Response}
 */
function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

/**
 * Parses GET query parameters or POST JSON body into normalized options.
 * @param {Request} request
 * @param {URL} reqUrl
 */
async function extractRequestParams(request, reqUrl) {
  let bodyObj = {};
  if (request.method === "POST") {
    const contentType = (request.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("application/json")) {
      throw new ApiError(400, "INVALID_CONTENT_TYPE", "POST requests require Content-Type: application/json.");
    }
    try {
      bodyObj = (await request.json()) || {};
    } catch {
      throw new ApiError(400, "INVALID_JSON", "Malformed JSON request body.");
    }
  }

  const getParam = (key) => {
    const q = reqUrl.searchParams.get(key);
    return q !== null ? q : bodyObj[key];
  };

  const url = getParam("url");
  const mainOnly = parseBoolean(getParam("mainOnly"), true);
  const includeLinks = parseBoolean(getParam("includeLinks"), true);
  const includeImages = parseBoolean(getParam("includeImages"), true);
  const refresh = parseBoolean(getParam("refresh"), false);
  const rawFormat = String(getParam("format") || "json").toLowerCase().trim();
  const format = rawFormat === "markdown" || rawFormat === "md" ? "markdown" : "json";

  const rawMaxLength = getParam("maxLength");
  let maxLength = null;
  if (rawMaxLength !== undefined && rawMaxLength !== null && rawMaxLength !== "") {
    const parsed = Number.parseInt(String(rawMaxLength), 10);
    if (Number.isNaN(parsed) || parsed < 100 || parsed > 500000) {
      throw new ApiError(400, "INVALID_PARAM", "'maxLength' must be an integer between 100 and 500000.");
    }
    maxLength = parsed;
  }

  return { url, mainOnly, includeLinks, includeImages, refresh, format, maxLength };
}

/**
 * Processes non-HTML text/markdown/json responses gracefully.
 * @param {object} page
 * @param {number | null} maxLength
 */
function handlePlainTextDocument(page, maxLength) {
  let content = page.body;
  if (page.mimeType === "application/json") {
    try {
      const formatted = JSON.stringify(JSON.parse(page.body), null, 2);
      content = `\`\`\`json\n${formatted}\n\`\`\``;
    } catch {
      content = `\`\`\`json\n${page.body}\n\`\`\``;
    }
  }
  let truncated = false;
  if (maxLength && content.length > maxLength) {
    content = `${content.slice(0, maxLength).trimEnd()}\n\n...[truncated]`;
    truncated = true;
  }
  const words = content ? content.split(/\s+/).filter(Boolean).length : 0;
  return {
    markdown: content,
    truncated,
    headings: [],
    excerpt: content.slice(0, 240) || null,
    stats: {
      wordCount: words,
      charCount: content.length,
      estimatedTokens: Math.max(Math.ceil(content.length / 4), Math.round(words * 1.3)),
      readingTimeMinutes: words > 0 ? Math.max(1, Math.ceil(words / 225)) : 0,
    },
    links: [],
    images: [],
  };
}

/**
 * Analyzes fetched page for the requested route ('markdown' | 'metadata' | 'inspect' | 'extract').
 * @param {string} mode
 * @param {object} page
 * @param {object} params
 */
function analyzeFetchedPage(mode, page, params) {
  const procStart = Date.now();
  const warnings = [];
  if (page.truncated) {
    warnings.push("upstream_body_truncated_at_byte_limit");
  }

  const isHtmlLike =
    page.mimeType.includes("html") || page.mimeType.includes("xml") || /<\s*(html|head|body|p|div|article)\b/i.test(page.body.slice(0, 2000));

  if (!isHtmlLike) {
    const plain = handlePlainTextDocument(page, params.maxLength);
    return {
      warnings,
      processingDurationMs: Date.now() - procStart,
      markdownResult: plain,
      metadata: {
        title: null,
        description: null,
        canonical: page.finalUrl,
        language: null,
        author: null,
        keywords: [],
        robots: null,
        themeColor: null,
        favicon: null,
        icons: [],
        openGraph: { title: null, description: null, type: null, url: null, image: null, siteName: null, locale: null, raw: {} },
        twitter: { card: null, title: null, description: null, image: null, site: null, creator: null, raw: {} },
        schemaTypes: [],
        jsonLd: [],
        feeds: [],
        hreflang: [],
        hydration: { hasNextData: false, nextData: null },
        noscriptText: "",
      },
      inspection: inspectWebsite({ html: page.body, tokens: [], headers: page.headers, baseUrl: page.finalUrl, metadata: {} }),
    };
  }

  const tokens = tokenizeHtml(page.body);
  const metadata = extractMetadata(tokens, page.finalUrl);

  const needsMarkdown = mode === "markdown" || mode === "extract";
  const needsInspect = mode === "inspect" || mode === "extract";

  const markdownResult = needsMarkdown
    ? convertTokensToMarkdown(tokens, page.finalUrl, {
        includeLinks: params.includeLinks,
        includeImages: params.includeImages,
        mainOnly: params.mainOnly,
        maxLength: params.maxLength,
      })
    : null;

  if (markdownResult && markdownResult.stats.wordCount < 35) {
    const htmlLower = page.body.toLowerCase();
    if (
      htmlLower.includes('id="root"') ||
      htmlLower.includes('id="app"') ||
      htmlLower.includes('id="__next"') ||
      metadata.noscriptText.toLowerCase().includes("enable javascript")
    ) {
      warnings.push("js_rendered_shell_detected");
    }
  }

  const inspection = needsInspect
    ? inspectWebsite({
        html: page.body,
        tokens,
        headers: page.headers,
        baseUrl: page.finalUrl,
        metadata,
      })
    : null;

  return {
    warnings,
    processingDurationMs: Date.now() - procStart,
    markdownResult,
    metadata,
    inspection,
  };
}

/**
 * Formats the final endpoint payload according to the route.
 */
function buildEndpointPayload(mode, page, analysis, requestId, rateHeaders) {
  const { metadata, markdownResult, inspection, warnings, processingDurationMs } = analysis;
  const metaBlock = {
    requestId,
    cached: false,
    upstreamStatus: page.status,
    redirectCount: page.redirectCount,
    bytesRead: page.bytesRead,
    fetchDurationMs: page.fetchDurationMs,
    processingDurationMs,
    timestamp: new Date().toISOString(),
  };

  if (mode === "markdown") {
    return {
      ok: true,
      data: {
        url: page.requestedUrl,
        finalUrl: page.finalUrl,
        title: metadata.title,
        description: metadata.description,
        canonical: metadata.canonical,
        language: metadata.language,
        excerpt: markdownResult.excerpt,
        markdown: markdownResult.markdown,
        truncated: markdownResult.truncated,
        stats: markdownResult.stats,
        headings: markdownResult.headings,
        links: markdownResult.links,
        images: markdownResult.images,
      },
      warnings,
      meta: metaBlock,
    };
  }

  if (mode === "metadata") {
    const { noscriptText: _drop, ...cleanMetadata } = metadata;
    return {
      ok: true,
      data: {
        url: page.requestedUrl,
        finalUrl: page.finalUrl,
        ...cleanMetadata,
      },
      warnings,
      meta: metaBlock,
    };
  }

  if (mode === "inspect") {
    return {
      ok: true,
      data: {
        url: page.requestedUrl,
        finalUrl: page.finalUrl,
        title: metadata.title,
        description: metadata.description,
        favicon: metadata.favicon,
        schemaTypes: metadata.schemaTypes,
        ...inspection,
      },
      warnings,
      meta: metaBlock,
    };
  }

  // unified /v1/extract
  const { noscriptText: _drop, ...cleanMetadata } = metadata;
  return {
    ok: true,
    data: {
      url: page.requestedUrl,
      finalUrl: page.finalUrl,
      metadata: cleanMetadata,
      content: {
        excerpt: markdownResult.excerpt,
        markdown: markdownResult.markdown,
        truncated: markdownResult.truncated,
        stats: markdownResult.stats,
        headings: markdownResult.headings,
        links: markdownResult.links,
        images: markdownResult.images,
      },
      ...inspection,
    },
    warnings,
    meta: { ...metaBlock, rateLimitPlan: rateHeaders["X-Auth-Mode"] },
  };
}

/**
 * Main platform-agnostic Web Standard API request handler.
 * Returns null for static UI routes (e.g. '/') when handled by Worker Assets / Pages.
 * @param {Request} request
 * @param {Record<string, any>} [env]
 * @param {object} [ctx]
 * @param {{ fetchImpl?: typeof fetch, runtime?: string, serveRootJson?: boolean }} [runtimeOpts]
 * @returns {Promise<Response | null>}
 */
export async function handleApiRequest(request, env = {}, ctx = {}, runtimeOpts = {}) {
  const requestId = createRequestId();
  const reqUrl = new URL(request.url);
  const path = reqUrl.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (path === "/health" && request.method === "GET") {
    return jsonResponse(
      {
        ok: true,
        service: "cleanpage-edge-api",
        version: API_VERSION,
        runtime: runtimeOpts.runtime || "cloudflare-workers",
        timestamp: new Date().toISOString(),
      },
      200,
      { "X-Request-Id": requestId }
    );
  }

  if (path === "/openapi.json" && request.method === "GET") {
    return jsonResponse(buildOpenApiSpec(reqUrl.origin), 200, {
      "X-Request-Id": requestId,
      "Cache-Control": "public, max-age=3600",
    });
  }

  if (path === "/v1" || path === "/api" || (path === "/" && runtimeOpts.serveRootJson)) {
    return jsonResponse(
      {
        ok: true,
        name: "CleanPage Edge API",
        version: API_VERSION,
        docs: `${reqUrl.origin}/openapi.json`,
        endpoints: [
          "GET|POST /v1/markdown?url=...",
          "GET|POST /v1/metadata?url=...",
          "GET|POST /v1/inspect?url=...",
          "GET|POST /v1/extract?url=...",
          "GET /health",
          "GET /openapi.json",
        ],
      },
      200,
      { "X-Request-Id": requestId }
    );
  }

  const routeMap = {
    "/v1/markdown": "markdown",
    "/v1/metadata": "metadata",
    "/v1/inspect": "inspect",
    "/v1/extract": "extract",
  };

  const mode = routeMap[path];
  if (!mode) {
    return null;
  }

  if (request.method !== "GET" && request.method !== "POST") {
    return jsonResponse(
      {
        ok: false,
        error: {
          code: "METHOD_NOT_ALLOWED",
          message: `Method ${request.method} is not allowed on ${path}. Use GET or POST.`,
        },
        meta: { requestId, timestamp: new Date().toISOString() },
      },
      405,
      { Allow: "GET, POST, OPTIONS", "X-Request-Id": requestId }
    );
  }

  let rateHeaders = {};
  try {
    const auth = authenticateRequest(request, env);
    rateHeaders = enforceRateLimit(request, auth, env);

    const params = await extractRequestParams(request, reqUrl);
    if (!params.url) {
      throw new ApiError(400, "MISSING_URL", "Query parameter 'url' (or JSON body.url) is required.");
    }

    const canUseCache =
      request.method === "GET" &&
      !params.refresh &&
      !(request.headers.get("cache-control") || "").toLowerCase().includes("no-cache");

    const cacheKeyUrl = buildCacheKeyUrl(reqUrl, params.format);

    if (canUseCache) {
      const cached = await readCachedResponse(cacheKeyUrl);
      if (cached) {
        const headers = new Headers(cached.headers);
        Object.entries(CORS_HEADERS).forEach(([k, v]) => headers.set(k, v));
        Object.entries(rateHeaders).forEach(([k, v]) => headers.set(k, v));
        headers.set("X-Cache", "HIT");
        headers.set("X-Request-Id", requestId);

        if (params.format === "json") {
          try {
            const parsed = await cached.json();
            if (parsed?.meta) {
              parsed.meta.cached = true;
              parsed.meta.requestId = requestId;
            }
            return new Response(JSON.stringify(parsed, null, 2), { status: cached.status, headers });
          } catch {
            // Fall back to cached stream
          }
        }
        return new Response(cached.body, { status: cached.status, headers });
      }
    }

    const page = await safeFetchPage(params.url, {
      timeoutMs: Number.parseInt(env.FETCH_TIMEOUT_MS || "8000", 10) || 8000,
      fetchImpl: runtimeOpts.fetchImpl,
    });

    const analysis = analyzeFetchedPage(mode, page, params);

    let response;
    if (mode === "markdown" && params.format === "markdown") {
      const titleHeader = (analysis.metadata.title || "").replace(/[\r\n]+/g, " ").slice(0, 180);
      response = new Response(analysis.markdownResult.markdown, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          ...CORS_HEADERS,
          ...rateHeaders,
          "X-Cache": "MISS",
          "X-Request-Id": requestId,
          "X-Final-Url": page.finalUrl,
          "X-Title": titleHeader,
          "X-Word-Count": String(analysis.markdownResult.stats.wordCount),
          "X-Estimated-Tokens": String(analysis.markdownResult.stats.estimatedTokens),
          "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}`,
        },
      });
    } else {
      const payload = buildEndpointPayload(mode, page, analysis, requestId, rateHeaders);
      response = jsonResponse(payload, 200, {
        ...rateHeaders,
        "X-Cache": "MISS",
        "X-Request-Id": requestId,
        "Cache-Control": request.method === "GET" ? `public, max-age=${CACHE_TTL_SECONDS}` : "no-store",
      });
    }

    if (request.method === "GET") {
      await writeCachedResponse(cacheKeyUrl, response, CACHE_TTL_SECONDS, ctx);
    }

    return response;
  } catch (err) {
    if (err instanceof ApiError) {
      const extraHeaders = {
        ...rateHeaders,
        ...(err.details?.headers || {}),
        "X-Request-Id": requestId,
      };
      const cleanDetails = { ...err.details };
      delete cleanDetails.headers;

      return jsonResponse(
        {
          ok: false,
          error: {
            code: err.code,
            message: err.message,
            ...(Object.keys(cleanDetails).length > 0 ? { details: cleanDetails } : {}),
          },
          meta: {
            requestId,
            timestamp: new Date().toISOString(),
          },
        },
        err.status,
        extraHeaders
      );
    }

    return jsonResponse(
      {
        ok: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Unexpected edge processing error.",
        },
        meta: {
          requestId,
          timestamp: new Date().toISOString(),
        },
      },
      500,
      { ...rateHeaders, "X-Request-Id": requestId }
    );
  }
}
