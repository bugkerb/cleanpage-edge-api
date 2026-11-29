import { handleApiRequest } from "../src/core/handlers.js";

/**
 * Reads raw request body from a Node IncomingMessage.
 * @param {import('http').IncomingMessage} req
 * @returns {Promise<Buffer>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * Vercel Serverless adapter reusing the exact shared edge core.
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 */
export default async function handler(req, res) {
  const proto = req.headers["x-forwarded-proto"] || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost";
  const fullUrl = `${proto}://${host}${req.url || "/"}`;

  const headers = new Headers();
  for (const [key, val] of Object.entries(req.headers)) {
    if (Array.isArray(val)) headers.set(key, val.join(", "));
    else if (typeof val === "string") headers.set(key, val);
  }

  const hasBody = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
  const bodyBuffer = hasBody ? await readBody(req) : undefined;

  const webReq = new Request(fullUrl, {
    method: req.method || "GET",
    headers,
    body: bodyBuffer && bodyBuffer.length > 0 ? bodyBuffer : undefined,
  });

  const webRes = await handleApiRequest(webReq, process.env, {}, {
    runtime: "vercel-serverless-preview",
    serveRootJson: false,
  });

  if (!webRes) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        ok: false,
        error: { code: "NOT_FOUND", message: "Route not found. See /openapi.json." },
      })
    );
    return;
  }

  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  const text = await webRes.text();
  res.end(text);
}
