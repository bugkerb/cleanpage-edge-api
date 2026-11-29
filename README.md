# CleanPage Edge API

> **Zero-proxy Cloudflare Edge API for AI Agents, RAG Pipelines & Web Intelligence**
> Turn any public URL into clean LLM-ready Markdown, OpenGraph/Schema.org JSON-LD metadata, tech-stack fingerprints, and public contact/social signals in milliseconds.
>
> **Live Sandbox & Docs:** https://cleanpage-landing.pages.dev
> **RapidAPI Hub ($0 / $9 / $29):** https://rapidapi.com/jiratthapol/api/cleanpage-web-to-markdown-metadata-tech-stack
> **Cloudflare Edge Worker:** https://cleanpage-edge-api.jiratthapol.workers.dev

[![Zero Dependencies](https://img.shields.io/badge/runtime%20deps-0-34d399)](#architecture)
[![Cloudflare Workers](https://img.shields.io/badge/edge-Cloudflare%20Workers-f38020)](#deploy-to-cloudflare-workers--pages)
[![OpenAPI 3.0.3](https://img.shields.io/badge/OpenAPI-3.0.3-60a5fa)](./public/openapi.json)

---

## Endpoints

| Method & Path | Purpose | Key Output |
| --- | --- | --- |
| `GET \| POST /v1/markdown` | URL -> Clean LLM Markdown | Markdown, headings, excerpt, `wordCount`, `estimatedTokens`, links, images (supports `?format=markdown`) |
| `GET \| POST /v1/metadata` | SEO & Structured Data | Title, description, canonical, favicon, OpenGraph, Twitter Cards, RSS/Atom feeds, parsed `jsonLd` |
| `GET \| POST /v1/inspect` | Site Intelligence | Tech stack w/ evidence, public emails/phones, social profiles, key pages (`/pricing`, `/docs`, `/careers`), HTTP security score |
| `GET \| POST /v1/extract` | All-in-One | Combined Markdown + Metadata + Tech Stack + Signals in 1 round-trip |
| `GET /health` | Health Check | Runtime & version status |
| `GET /openapi.json` | OpenAPI 3.0.3 Spec | Import directly into RapidAPI, Postman, Swagger, or GPT Actions |

---

## Quick Examples

### cURL
```bash
# Clean Markdown JSON
curl -s "https://YOUR-DOMAIN/v1/markdown?url=https://example.com" \
  -H "X-API-Key: YOUR_API_KEY"

# Raw text/markdown for LLM piping
curl -s "https://YOUR-DOMAIN/v1/markdown?url=https://example.com&format=markdown"

# Full Site Intelligence (Markdown + Metadata + Tech Stack + Signals)
curl -s "https://YOUR-DOMAIN/v1/extract?url=https://stripe.com"
```

### JavaScript / TypeScript
```js
const res = await fetch(
  "https://YOUR-DOMAIN/v1/extract?url=" + encodeURIComponent("https://example.com"),
  { headers: { "X-API-Key": process.env.CLEANPAGE_API_KEY } }
);
const { ok, data, warnings } = await res.json();
console.log(data.content.stats.estimatedTokens, data.techStack.technologies);
```

### Python
```python
import requests

resp = requests.get(
    "https://YOUR-DOMAIN/v1/inspect",
    params={"url": "https://example.com"},
    headers={"X-API-Key": "YOUR_API_KEY"},
    timeout=10,
)
print(resp.json()["data"]["techStack"])
```

---

## Plug Into n8n & AI Agents in 60 Seconds

- **n8n 1-Click Import:** Import [`examples/n8n-workflow.json`](./examples/n8n-workflow.json) into n8n and paste your `X-RapidAPI-Key` (get a free Basic key on [RapidAPI Hub](https://rapidapi.com/jiratthapol/api/cleanpage-web-to-markdown-metadata-tech-stack)).
- **OpenAI / Agent Tool Calling:** Run [`examples/openai-tool.mjs`](./examples/openai-tool.mjs):
  ```bash
  RAPIDAPI_KEY=your_key node examples/openai-tool.mjs https://nextjs.org
  ```

---

## Architecture & Security

- **Zero Runtime Dependencies:** Single-pass linear HTML tokenizer + Markdown serializer + declarative tech-stack catalog (`src/core/`), built to stay within Cloudflare Workers' 10ms CPU free-tier budget.
- **SSRF Hardened (`src/core/security.js`):** Blocks private/loopback/link-local IPv4 & IPv6 literals (including hex/integer obfuscated IPs) on both the initial URL and every manual redirect hop (`maxRedirects = 5`), enforces a 2MB response stream cap, and checks `Content-Type`.
- **Anti-Bot & SPA Honesty:** Explicitly flags Cloudflare/Turnstile/CAPTCHA gates (`422 TARGET_BOT_PROTECTED`) and empty client-side SPA shells (`warnings: ["js_rendered_shell_detected"]`).
- **Dual Auth Guard (`src/core/guard.js`):**
  - RapidAPI Gateway verification (`X-RapidAPI-Proxy-Secret` with constant-time compare + plan-aware rate limits)
  - Direct API Keys (`X-API-Key` or `Authorization: Bearer <key>`) for LemonSqueezy / Polar.sh / Gumroad direct billing
  - Configurable Public Sandbox mode (`ALLOW_PUBLIC_DEMO="true"`, IP-rate-limited at 15 req/min)
- **Edge Caching (`src/core/cache.js`):** Uses Cloudflare `caches.default` (5-min TTL, bypass via `?refresh=true`) with automatic in-memory fallback for Node/local testing.

---

## Local Development & Testing

```bash
npm install

# Run unit tests + live website integration tests (includes local Wrangler workerd tests)
npm test

# Run local Cloudflare Worker + static landing page
npm run dev
```

---

## Deploy to Cloudflare Workers + Pages (Free Tier — 100k req/day)

```bash
# 1. Authenticate Wrangler once in browser
npx wrangler login

# 2. Deploy Worker API + Static Landing Page (public/) together
npm run deploy

# 3. (Optional) Deploy standalone static landing page to Cloudflare Pages
npm run deploy:pages

# 4. Lock down production auth behind RapidAPI / Direct API keys
npx wrangler secret put RAPIDAPI_PROXY_SECRET
npx wrangler secret put API_KEYS
# Then set REQUIRE_AUTH = "true" in wrangler.toml and re-run `npm run deploy`
```

---

## Project Structure

```text
├── src/
│   ├── worker.js           # Cloudflare Worker entrypoint (API + ASSETS)
│   ├── core/
│   │   ├── security.js     # SSRF protection, bounded fetch, bot detection
│   │   ├── html-parser.js  # Linear HTML tokenizer & entity decoder
│   │   ├── metadata.js     # SEO, OpenGraph, Twitter, JSON-LD extractor
│   │   ├── markdown.js     # Clean Markdown & token estimator
│   │   ├── inspector.js    # Tech-stack & contact/social signal inspector
│   │   ├── guard.js        # RapidAPI / API Key guard & rate limiter
│   │   ├── cache.js        # Cloudflare Cache API + memory fallback
│   │   └── handlers.js     # Shared router & error envelope
│   └── docs/openapi.js     # OpenAPI 3.0.3 spec generator
├── public/                 # Static landing page + interactive playground + openapi.json
├── api/index.js            # Optional Vercel Serverless adapter
├── rapidapi/               # RapidAPI Hub listing copy & OpenAPI spec
├── marketing/              # X, r/SideProject, r/webdev launch posts
└── tests/                  # Automated unit + live integration test suite
```
