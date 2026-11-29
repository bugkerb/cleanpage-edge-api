import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, "..");
const PORT = 18788;
const BASE_URL = `http://127.0.0.1:${PORT}`;

let wranglerProc = null;

async function waitForWorkerReady(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      // Wait for workerd listener
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`wrangler dev failed to become ready within ${timeoutMs}ms`);
}

before(async () => {
  const wranglerBin = resolve(projectRoot, "node_modules/.bin/wrangler");
  wranglerProc = spawn(
    wranglerBin,
    ["dev", "--ip", "127.0.0.1", "--port", String(PORT), "--log-level", "error"],
    {
      cwd: projectRoot,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    }
  );

  let logs = "";
  wranglerProc.stdout.on("data", (d) => {
    logs += d.toString();
  });
  wranglerProc.stderr.on("data", (d) => {
    logs += d.toString();
  });

  try {
    await waitForWorkerReady(BASE_URL);
  } catch (err) {
    wranglerProc.kill("SIGKILL");
    throw new Error(`${err.message}\nWrangler logs:\n${logs}`);
  }
});

after(() => {
  if (wranglerProc && !wranglerProc.killed) {
    wranglerProc.kill("SIGTERM");
  }
});

test("Wrangler workerd serves /health, /openapi.json, and static landing page /", async () => {
  const healthRes = await fetch(`${BASE_URL}/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.runtime, "cloudflare-workers");

  const oaRes = await fetch(`${BASE_URL}/openapi.json`);
  assert.equal(oaRes.status, 200);
  const oa = await oaRes.json();
  assert.equal(oa.openapi, "3.0.3");
  assert.equal(oa.servers[0].url, BASE_URL);

  const htmlRes = await fetch(`${BASE_URL}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.match(html, /CleanPage Edge API/);
  assert.match(html, /Interactive Edge Playground/);
});

test("Live website 1: https://example.com via /v1/extract + edge cache HIT verification", async () => {
  const res1 = await fetch(`${BASE_URL}/v1/extract?url=${encodeURIComponent("https://example.com")}`);
  assert.equal(res1.status, 200);
  const body1 = await res1.json();
  assert.equal(body1.ok, true);
  assert.equal(body1.data.metadata.title, "Example Domain");
  assert.match(body1.data.content.markdown, /documentation examples/i);
  assert.ok(body1.data.content.stats.wordCount >= 15);
  assert.ok(body1.data.techStack);

  // Second request should hit edge cache
  const res2 = await fetch(`${BASE_URL}/v1/extract?url=${encodeURIComponent("https://example.com")}`);
  assert.equal(res2.status, 200);
  assert.equal(res2.headers.get("X-Cache"), "HIT");
  const body2 = await res2.json();
  assert.equal(body2.meta.cached, true);
});

test("Live website 2: https://news.ycombinator.com via /v1/markdown + /v1/metadata", async () => {
  const mdRes = await fetch(
    `${BASE_URL}/v1/markdown?url=${encodeURIComponent("https://news.ycombinator.com")}&format=markdown`
  );
  assert.equal(mdRes.status, 200);
  assert.match(mdRes.headers.get("Content-Type"), /text\/markdown/);
  const md = await mdRes.text();
  assert.match(md, /Hacker News/);
  assert.ok(md.length > 500);

  const metaRes = await fetch(
    `${BASE_URL}/v1/metadata?url=${encodeURIComponent("https://news.ycombinator.com")}`
  );
  assert.equal(metaRes.status, 200);
  const meta = await metaRes.json();
  assert.equal(meta.data.title, "Hacker News");
});

test("Live website 3: https://docs.python.org/3/ via /v1/markdown (headings, links, boilerplate stripped)", async () => {
  const res = await fetch(
    `${BASE_URL}/v1/markdown?url=${encodeURIComponent("https://docs.python.org/3/")}`
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.match(json.data.title || "", /Python/i);
  assert.match(json.data.markdown, /Python/i);
  assert.ok(json.data.headings.length >= 1);
  assert.ok(json.data.links.length >= 5);
});

test("Live website 4: https://stripe.com via /v1/inspect (tech stack + signals + HTTP audit)", async () => {
  const res = await fetch(
    `${BASE_URL}/v1/inspect?url=${encodeURIComponent("https://stripe.com")}`
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.ok(json.data.title);
  assert.ok(json.data.httpAudit.securityHeaders);
  assert.ok(Object.keys(json.data.signals.keyPages).length >= 1 || json.data.techStack.count >= 1);
});

test("Live website 5: https://nextjs.org via /v1/extract (framework + OpenGraph + Markdown)", async () => {
  const res = await fetch(
    `${BASE_URL}/v1/extract?url=${encodeURIComponent("https://nextjs.org")}`
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.match(json.data.metadata.title || "", /Next\.js/i);
  assert.ok(json.data.content.stats.wordCount >= 30);
  const techNames = json.data.techStack.technologies.map((t) => t.name);
  assert.ok(techNames.includes("Next.js") || techNames.includes("Vercel"), `Expected Next.js or Vercel in ${techNames.join(",")}`);
});

test("Workerd enforces SSRF protection & clean 400/403 JSON errors", async () => {
  const ssrfRes = await fetch(
    `${BASE_URL}/v1/extract?url=${encodeURIComponent("http://169.254.169.254/latest/meta-data/")}`
  );
  assert.equal(ssrfRes.status, 403);
  const ssrfJson = await ssrfRes.json();
  assert.equal(ssrfJson.ok, false);
  assert.equal(ssrfJson.error.code, "SSRF_BLOCKED");

  const missingRes = await fetch(`${BASE_URL}/v1/markdown`);
  assert.equal(missingRes.status, 400);
  const missingJson = await missingRes.json();
  assert.equal(missingJson.error.code, "MISSING_URL");
});
