import test from "node:test";
import assert from "node:assert/strict";

import { decodeHtmlEntities, tokenizeHtml } from "../src/core/html-parser.js";
import { convertTokensToMarkdown } from "../src/core/markdown.js";
import { extractMetadata } from "../src/core/metadata.js";
import { inspectWebsite } from "../src/core/inspector.js";
import { ApiError, validateTargetUrl, safeFetchPage } from "../src/core/security.js";
import { authenticateRequest, enforceRateLimit, resetRateLimitStore } from "../src/core/guard.js";
import { clearMemoryCache } from "../src/core/cache.js";
import { handleApiRequest } from "../src/core/handlers.js";

test("HTML entity decoding handles named, decimal, hex, and preserves invalid entities", () => {
  assert.equal(decodeHtmlEntities("A &amp; B &mdash; &ldquo;hi&rdquo; &#39;ok&#39; &#x2192;"), "A & B — “hi” 'ok' →");
  assert.equal(decodeHtmlEntities("&#99999999; &notarealentity;"), "&#99999999; &notarealentity;");
});

test("Tokenizer handles <script> raw text containing '<' and closing tag strings safely", () => {
  const html = `<!doctype html><html><head><title>Test &amp; Demo</title><script>if (a < b && c > d) { const s = "<div>"; }</script></head><body><main><h1>Hello</h1><p>Real body text with enough characters to clear main threshold cleanly and reliably.</p></main></body></html>`;
  const tokens = tokenizeHtml(html);
  const meta = extractMetadata(tokens, "https://acme.dev/post");
  assert.equal(meta.title, "Test & Demo");
  const md = convertTokensToMarkdown(tokens, "https://acme.dev/post", { mainOnly: true });
  assert.match(md.markdown, /^# Hello\n\nReal body text/);
  assert.doesNotMatch(md.markdown, /const s =/);
});

test("Markdown converter strips boilerplate, scopes to <main>, keeps <article><header>, code indent & tables", () => {
  const html = `
    <html lang="en">
      <body>
        <header><nav><a href="/home">Home</a><a href="/login">Login</a></nav></header>
        <div class="cookie-banner">Accept cookies now!</div>
        <main>
          <article>
            <header>
              <h1>Building Edge APIs</h1>
              <p>Published today by <strong>Leo</strong></p>
            </header>
            <p>Read the <a href="/docs/guide">guide</a> and check the table:</p>
            <table>
              <tr><th>Plan</th><th>Price</th></tr>
              <tr><td>Basic</td><td>$0</td></tr>
              <tr><td>Pro</td><td>$9</td></tr>
            </table>
            <pre><code class="language-python">def hello():
    return "edge"</code></pre>
            <ul>
              <li>Fast</li>
              <li>Zero proxy
                <ol>
                  <li>Step one</li>
                  <li>Step two</li>
                </ol>
              </li>
            </ul>
            <img src="/hero.png" alt="Architecture diagram" />
            <img src="/pixel.gif" width="1" height="1" alt="tracker" />
          </article>
        </main>
        <footer>Copyright 2026 Acme</footer>
      </body>
    </html>
  `;

  const tokens = tokenizeHtml(html);
  const res = convertTokensToMarkdown(tokens, "https://acme.dev/blog/edge", { mainOnly: true });

  assert.doesNotMatch(res.markdown, /Accept cookies/);
  assert.doesNotMatch(res.markdown, /Copyright 2026/);
  assert.doesNotMatch(res.markdown, /Login/);
  assert.match(res.markdown, /# Building Edge APIs/);
  assert.match(res.markdown, /Published today by \*\*Leo\*\*/);
  assert.match(res.markdown, /\[guide\]\(https:\/\/acme\.dev\/docs\/guide\)/);
  assert.match(res.markdown, /\| Plan \| Price \|\n\| --- \| --- \|\n\| Basic \| \$0 \|\n\| Pro \| \$9 \|/);
  assert.match(res.markdown, /```python\ndef hello\(\):\n    return "edge"\n```/);
  assert.match(res.markdown, /  1\. Step one/);
  assert.match(res.markdown, /!\[Architecture diagram\]\(https:\/\/acme\.dev\/hero\.png\)/);
  assert.doesNotMatch(res.markdown, /pixel\.gif/);
  assert.ok(res.stats.wordCount > 20);
  assert.ok(res.stats.estimatedTokens >= res.stats.wordCount);
  assert.equal(res.headings[0].text, "Building Edge APIs");
});

test("Metadata & Inspector extract JSON-LD @graph, OG, tech stack, emails, socials, and key pages", () => {
  const html = `
    <html lang="en">
      <head>
        <title>Acme Cloud</title>
        <meta name="description" content="Edge tools for devs" />
        <meta name="generator" content="Astro v4.0" />
        <meta property="og:image" content="/og.png" />
        <link rel="canonical" href="https://acme.dev/" />
        <link rel="alternate" type="application/rss+xml" title="Blog RSS" href="/rss.xml" />
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@graph": [
              { "@type": "Organization", "name": "Acme", "sameAs": ["https://x.com/acmedev"] },
              { "@type": "SoftwareApplication", "name": "CleanPage" }
            ]
          }
        </script>
        <script src="https://js.stripe.com/v3/"></script>
      </head>
      <body>
        <main>
          <p>Contact us at <a href="mailto:hello@acme.dev">hello@acme.dev</a> or visit <a href="/pricing">Pricing</a>, <a href="/docs">Docs</a>, and <a href="https://github.com/acme/repo">GitHub</a>.</p>
          <p>Ignore fake@example.com and image@2x.png</p>
        </main>
      </body>
    </html>
  `;

  const tokens = tokenizeHtml(html);
  const metadata = extractMetadata(tokens, "https://acme.dev/");
  assert.equal(metadata.canonical, "https://acme.dev/");
  assert.equal(metadata.openGraph.image, "https://acme.dev/og.png");
  assert.deepEqual(metadata.schemaTypes, ["Organization", "SoftwareApplication"]);
  assert.equal(metadata.feeds[0].url, "https://acme.dev/rss.xml");

  const inspected = inspectWebsite({
    html,
    tokens,
    headers: {
      server: "cloudflare",
      "cf-ray": "abc123",
      "strict-transport-security": "max-age=31536000",
      "x-content-type-options": "nosniff",
    },
    baseUrl: "https://acme.dev/",
    metadata,
  });

  const names = inspected.techStack.technologies.map((t) => t.name);
  assert.ok(names.includes("Cloudflare"));
  assert.ok(names.includes("Astro"));
  assert.ok(names.includes("Stripe"));
  assert.deepEqual(inspected.signals.emails, ["hello@acme.dev"]);
  assert.deepEqual(inspected.signals.socialProfiles.x_twitter, ["https://x.com/acmedev"]);
  assert.deepEqual(inspected.signals.socialProfiles.github, ["https://github.com/acme/repo"]);
  assert.equal(inspected.signals.keyPages.pricing, "https://acme.dev/pricing");
  assert.equal(inspected.signals.keyPages.docs, "https://acme.dev/docs");
  assert.equal(inspected.httpAudit.securityScore, 40);
});

test("SSRF validator blocks loopback, metadata, hex/decimal IPv4, IPv6, and credentials", () => {
  const badUrls = [
    "http://localhost:8787/test",
    "http://127.0.0.1/admin",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.5/",
    "http://192.168.1.1/",
    "http://[::1]/",
    "http://[fe80::1]/",
    "http://2130706433/",
    "http://0x7f000001/",
    "https://user:pass@example.com/",
    "ftp://example.com/file",
  ];

  for (const url of badUrls) {
    assert.throws(() => validateTargetUrl(url), ApiError, `Expected SSRF block for ${url}`);
  }
  assert.equal(validateTargetUrl("https://example.com/docs").hostname, "example.com");
});

test("safeFetchPage blocks redirect SSRF hops, binary content types, and anti-bot challenges", async () => {
  await assert.rejects(
    () =>
      safeFetchPage("https://public.example.com/go", {
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { location: "http://169.254.169.254/latest/meta-data" },
          }),
      }),
    (err) => err instanceof ApiError && err.code === "SSRF_BLOCKED"
  );

  await assert.rejects(
    () =>
      safeFetchPage("https://public.example.com/report.pdf", {
        fetchImpl: async () =>
          new Response("%PDF-1.7", {
            status: 200,
            headers: { "content-type": "application/pdf" },
          }),
      }),
    (err) => err instanceof ApiError && err.code === "UNSUPPORTED_CONTENT_TYPE"
  );

  await assert.rejects(
    () =>
      safeFetchPage("https://protected.example.com/", {
        fetchImpl: async () =>
          new Response("<html><title>Just a moment...</title></html>", {
            status: 403,
            headers: { "content-type": "text/html", "cf-mitigated": "challenge" },
          }),
      }),
    (err) => err instanceof ApiError && err.code === "TARGET_BOT_PROTECTED" && err.status === 422
  );
});

test("Auth guard and rate limiter enforce strict RapidAPI/API-Key auth and per-minute quotas", () => {
  resetRateLimitStore();
  const strictEnv = {
    REQUIRE_AUTH: "true",
    RAPIDAPI_PROXY_SECRET: "rapid-secret-123",
    API_KEYS: "cp_live_abc:PRO,cp_live_ultra:ULTRA",
  };

  assert.throws(
    () => authenticateRequest(new Request("https://api.test/v1/markdown?url=https://example.com"), strictEnv),
    (e) => e instanceof ApiError && e.status === 401
  );

  assert.throws(
    () =>
      authenticateRequest(
        new Request("https://api.test/v1/markdown?url=https://example.com", {
          headers: { "X-RapidAPI-Proxy-Secret": "wrong" },
        }),
        strictEnv
      ),
    (e) => e instanceof ApiError && e.code === "INVALID_RAPIDAPI_SECRET"
  );

  const rapidAuth = authenticateRequest(
    new Request("https://api.test/v1/markdown?url=https://example.com", {
      headers: {
        "X-RapidAPI-Proxy-Secret": "rapid-secret-123",
        "X-RapidAPI-Subscription": "PRO",
        "X-RapidAPI-User": "dev42",
      },
    }),
    strictEnv
  );
  assert.equal(rapidAuth.mode, "rapidapi");
  assert.equal(rapidAuth.plan, "PRO");

  const directAuth = authenticateRequest(
    new Request("https://api.test/v1/markdown", {
      headers: { Authorization: "Bearer cp_live_ultra" },
    }),
    strictEnv
  );
  assert.equal(directAuth.mode, "direct_key");
  assert.equal(directAuth.plan, "ULTRA");

  // Rate limit check
  const demoAuth = { authenticated: false, mode: "public_demo", plan: "DEMO", subject: "ip:1.2.3.4" };
  const demoReq = new Request("https://api.test/v1/markdown");
  const envLimit2 = { DEMO_RATE_LIMIT_PER_MIN: "2" };
  const h1 = enforceRateLimit(demoReq, demoAuth, envLimit2, 1_700_000_000_000);
  assert.equal(h1["X-RateLimit-Remaining"], "1");
  const h2 = enforceRateLimit(demoReq, demoAuth, envLimit2, 1_700_000_005_000);
  assert.equal(h2["X-RateLimit-Remaining"], "0");
  assert.throws(
    () => enforceRateLimit(demoReq, demoAuth, envLimit2, 1_700_000_010_000),
    (e) => e instanceof ApiError && e.status === 429 && e.code === "RATE_LIMIT_EXCEEDED"
  );
});

test("handleApiRequest serves GET/POST endpoints, raw markdown, caching, OpenAPI, and CORS", async () => {
  resetRateLimitStore();
  clearMemoryCache();
  let fetchCalls = 0;
  const mockFetch = async () => {
    fetchCalls += 1;
    return new Response(
      `<!doctype html><html lang="en"><head><title>Mock Page</title><meta name="description" content="Short desc" /></head><body><main><h1>Mock Title</h1><p>This is clean paragraph content with sufficient text to be recognized inside main.</p><p>Second paragraph adds more detail for testing markdown conversion and extraction.</p><p>Third paragraph ensures plenty of words.</p></main></body></html>`,
      { status: 200, headers: { "content-type": "text/html; charset=utf-8", server: "Vercel" } }
    );
  };

  // First GET -> MISS
  const res1 = await handleApiRequest(
    new Request("https://cleanpage.test/v1/extract?url=https://mock.dev/hello"),
    {},
    {},
    { fetchImpl: mockFetch }
  );
  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get("X-Cache"), "MISS");
  assert.equal(res1.headers.get("Access-Control-Allow-Origin"), "*");
  const json1 = await res1.json();
  assert.equal(json1.ok, true);
  assert.equal(json1.data.metadata.title, "Mock Page");
  assert.match(json1.data.content.markdown, /# Mock Title/);
  assert.equal(fetchCalls, 1);

  // Second GET -> HIT without calling upstream fetch again
  const res2 = await handleApiRequest(
    new Request("https://cleanpage.test/v1/extract?url=https://mock.dev/hello"),
    {},
    {},
    { fetchImpl: mockFetch }
  );
  assert.equal(res2.status, 200);
  assert.equal(res2.headers.get("X-Cache"), "HIT");
  const json2 = await res2.json();
  assert.equal(json2.meta.cached, true);
  assert.equal(fetchCalls, 1);

  // POST JSON + format=markdown
  const res3 = await handleApiRequest(
    new Request("https://cleanpage.test/v1/markdown", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://mock.dev/hello", format: "markdown" }),
    }),
    {},
    {},
    { fetchImpl: mockFetch }
  );
  assert.equal(res3.status, 200);
  assert.match(res3.headers.get("Content-Type"), /text\/markdown/);
  const mdText = await res3.text();
  assert.match(mdText, /# Mock Title/);

  // OpenAPI & Health
  const oaRes = await handleApiRequest(new Request("https://cleanpage.test/openapi.json"));
  assert.equal(oaRes.status, 200);
  const oa = await oaRes.json();
  assert.equal(oa.openapi, "3.0.3");
  assert.ok(oa.paths["/v1/markdown"]);
  assert.ok(oa.paths["/v1/inspect"]);
});
