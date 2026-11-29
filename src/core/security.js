/**
 * SSRF protection, bounded streaming fetch, redirect validation,
 * and anti-bot challenge detection for CleanPage Edge API.
 */

const PRIVATE_HOSTNAME_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".arpa",
];

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "169.254.169.254",
  "100.100.100.200",
]);

const ALLOWED_CONTENT_TYPES = [
  "text/html",
  "application/xhtml+xml",
  "text/plain",
  "text/markdown",
  "application/xml",
  "text/xml",
  "application/json",
];

const DEFAULT_USER_AGENT =
  "CleanPageEdge/1.0 (+https://github.com/bugkerb/cleanpage-edge-api)";

export class ApiError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Checks whether an IPv4 dotted quad falls inside private/reserved ranges.
 * @param {number[]} octets
 * @returns {boolean}
 */
function isPrivateIpv4Octets(octets) {
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && octets[2] === 0) return true;
  if (a === 192 && b === 0 && octets[2] === 2) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

/**
 * Checks if a hostname is a private/reserved IPv4 or IPv6 literal.
 * @param {string} host
 * @returns {boolean}
 */
export function isPrivateOrReservedHost(host) {
  const clean = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!clean) return true;
  if (BLOCKED_HOSTNAMES.has(clean)) return true;
  if (PRIVATE_HOSTNAME_SUFFIXES.some((suffix) => clean.endsWith(suffix))) {
    return true;
  }

  // Standard dotted IPv4
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) {
    const octets = clean.split(".").map((n) => Number.parseInt(n, 10));
    if (octets.some((n) => Number.isNaN(n) || n > 255)) return true;
    return isPrivateIpv4Octets(octets);
  }

  // Integer or hex IPv4 literals (e.g., 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(clean)) {
    const num = Number(clean);
    if (Number.isFinite(num) && num >= 0 && num <= 0xffffffff) {
      const octets = [
        (num >>> 24) & 255,
        (num >>> 16) & 255,
        (num >>> 8) & 255,
        num & 255,
      ];
      return isPrivateIpv4Octets(octets);
    }
  }

  // IPv6 literals
  if (clean.includes(":")) {
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fe80:") || clean.startsWith("fc") || clean.startsWith("fd")) {
      return true;
    }
    const mappedV4 = clean.match(/::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (mappedV4) {
      return isPrivateOrReservedHost(mappedV4[1]);
    }
    const mappedHex = clean.match(/::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = Number.parseInt(mappedHex[1], 16);
      const lo = Number.parseInt(mappedHex[2], 16);
      return isPrivateIpv4Octets([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255]);
    }
  }

  return false;
}

/**
 * Validates and normalizes a user-supplied target URL against SSRF rules.
 * @param {string} rawUrl
 * @returns {URL}
 */
export function validateTargetUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    throw new ApiError(400, "MISSING_URL", "Query parameter 'url' is required.");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new ApiError(400, "MISSING_URL", "Query parameter 'url' cannot be empty.");
  }
  if (trimmed.length > 2048) {
    throw new ApiError(400, "URL_TOO_LONG", "Target URL exceeds 2048 characters.");
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiError(400, "INVALID_URL", "Target URL must be a valid http(s) URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ApiError(
      400,
      "UNSUPPORTED_PROTOCOL",
      "Only http:// and https:// protocols are supported."
    );
  }
  if (parsed.username || parsed.password) {
    throw new ApiError(
      400,
      "CREDENTIALS_NOT_ALLOWED",
      "URLs with embedded credentials are not allowed."
    );
  }
  if (isPrivateOrReservedHost(parsed.hostname)) {
    throw new ApiError(
      403,
      "SSRF_BLOCKED",
      "Private, loopback, link-local, or internal hostnames are blocked."
    );
  }

  return parsed;
}

/**
 * Checks whether response headers/HTML indicate an anti-bot challenge page.
 * @param {number} status
 * @param {Headers} headers
 * @param {string} htmlSample
 * @returns {string | null}
 */
export function detectBotChallenge(status, headers, htmlSample) {
  const cfMitigated = headers.get("cf-mitigated");
  if (cfMitigated && cfMitigated.toLowerCase().includes("challenge")) {
    return "cloudflare_challenge";
  }
  if (status === 403 || status === 429 || status === 503) {
    const sample = htmlSample.slice(0, 8192).toLowerCase();
    if (
      sample.includes("just a moment...") &&
      (sample.includes("cf-browser-verification") ||
        sample.includes("challenge-platform") ||
        sample.includes("cloudflare"))
    ) {
      return "cloudflare_challenge";
    }
    if (sample.includes("g-recaptcha") || sample.includes("hcaptcha") || sample.includes("cf-turnstile")) {
      return "captcha_gate";
    }
    if (sample.includes("perimeterx") || sample.includes("_pxhd") || sample.includes("datadome")) {
      return "bot_protection";
    }
  }
  return null;
}

/**
 * Reads a Response body up to maxBytes to prevent memory exhaustion on large payloads.
 * @param {Response} response
 * @param {number} maxBytes
 * @returns {Promise<{ text: string, bytesRead: number, truncated: boolean }>}
 */
async function readBoundedText(response, maxBytes) {
  if (!response.body) {
    const text = await response.text();
    const byteLen = new TextEncoder().encode(text).byteLength;
    return {
      text: byteLen > maxBytes ? text.slice(0, maxBytes) : text,
      bytesRead: Math.min(byteLen, maxBytes),
      truncated: byteLen > maxBytes,
    };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let bytesRead = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      if (bytesRead + value.byteLength > maxBytes) {
        const remaining = maxBytes - bytesRead;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          bytesRead += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      bytesRead += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(bytesRead);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return {
    text: new TextDecoder("utf-8", { fatal: false }).decode(combined),
    bytesRead,
    truncated,
  };
}

/**
 * Fetches an external URL safely with manual SSRF-checked redirects, timeout, and size cap.
 * @param {string} rawUrl
 * @param {{ timeoutMs?: number, maxBytes?: number, maxRedirects?: number, fetchImpl?: typeof fetch }} [options]
 */
export async function safeFetchPage(rawUrl, options = {}) {
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024; // 2 MB cap
  const maxRedirects = options.maxRedirects ?? 5;
  const fetchImpl = options.fetchImpl ?? fetch;

  let currentUrl = validateTargetUrl(rawUrl);
  const redirectChain = [currentUrl.toString()];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("TIMEOUT"), timeoutMs);
  const startedAt = Date.now();

  try {
    let response;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      try {
        response = await fetchImpl(currentUrl.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "User-Agent": DEFAULT_USER_AGENT,
            Accept:
              "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5",
            "Accept-Language": "en-US,en;q=0.9",
          },
        });
      } catch (err) {
        if (controller.signal.aborted) {
          throw new ApiError(504, "UPSTREAM_TIMEOUT", `Target URL timed out after ${timeoutMs}ms.`, {
            url: currentUrl.toString(),
          });
        }
        throw new ApiError(502, "UPSTREAM_FETCH_ERROR", `Failed to reach target URL: ${err?.message || "network error"}`, {
          url: currentUrl.toString(),
        });
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) break;
        if (hop === maxRedirects) {
          throw new ApiError(502, "TOO_MANY_REDIRECTS", `Target exceeded ${maxRedirects} redirects.`);
        }
        const nextUrl = new URL(location, currentUrl);
        currentUrl = validateTargetUrl(nextUrl.toString());
        redirectChain.push(currentUrl.toString());
        continue;
      }
      break;
    }

    const contentType = (response.headers.get("content-type") || "text/html").toLowerCase();
    const mimeType = contentType.split(";")[0].trim();

    if (mimeType && !ALLOWED_CONTENT_TYPES.some((allowed) => mimeType === allowed || mimeType.endsWith("+xml"))) {
      throw new ApiError(
        415,
        "UNSUPPORTED_CONTENT_TYPE",
        `Unsupported target Content-Type '${mimeType}'. Expected HTML, XML, JSON, or plain text.`,
        { contentType: mimeType, status: response.status }
      );
    }

    const { text, bytesRead, truncated } = await readBoundedText(response, maxBytes);
    const challenge = detectBotChallenge(response.status, response.headers, text);
    if (challenge) {
      throw new ApiError(
        422,
        "TARGET_BOT_PROTECTED",
        `Target site returned an automated anti-bot challenge (${challenge}) with HTTP ${response.status}.`,
        { upstreamStatus: response.status, challenge, finalUrl: currentUrl.toString() }
      );
    }

    if (response.status >= 400) {
      throw new ApiError(
        502,
        "UPSTREAM_HTTP_ERROR",
        `Target URL responded with HTTP ${response.status}.`,
        { upstreamStatus: response.status, finalUrl: currentUrl.toString() }
      );
    }

    const headersObj = {};
    response.headers.forEach((value, key) => {
      headersObj[key.toLowerCase()] = value;
    });

    return {
      requestedUrl: redirectChain[0],
      finalUrl: currentUrl.toString(),
      redirectCount: redirectChain.length - 1,
      status: response.status,
      mimeType: mimeType || "text/html",
      headers: headersObj,
      rawHeaders: response.headers,
      body: text,
      bytesRead,
      truncated,
      fetchDurationMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}
