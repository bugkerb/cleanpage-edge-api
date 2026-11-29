# CleanPage Edge API — RapidAPI Hub Listing Copy & Pricing Blueprint

## 1. Hub Metadata
- **API Name:** `CleanPage — Web to Markdown, Metadata & Tech Stack`
- **Category:** `Data` (Secondary tags: `AI`, `Web Scraping`, `SEO`, `Developer Tools`)
- **Short Description (<= 160 chars):**
  `Turn any public URL into clean LLM-ready Markdown, Schema.org JSON-LD, OpenGraph, tech stack & contact signals in one edge API call. Zero-proxy fast.`
- **Base URL:** `https://<your-worker>.workers.dev` *(update after `npx wrangler deploy`)*
- **OpenAPI Import File:** `rapidapi/openapi-rapidapi.json`

---

## 2. RapidAPI Long Description (Markdown)

### Why CleanPage Edge API?
Most web scraping APIs charge $30–$100/mo just to boot headless Chromium and return bloated HTML. **CleanPage Edge API** runs natively on Cloudflare's global edge network using a zero-dependency streaming HTML engine—giving AI agents, RAG pipelines, n8n/Make workflows, and enrichment scripts **clean structured data in <200ms**.

### 4 Core Endpoints
1. **`GET / POST /v1/markdown`** — Converts any public webpage into clean, noise-stripped Markdown (`<main>` / `<article>` focused, removes cookie banners, scripts, nav/footer boilerplate), converts tables & code fences, resolves relative links, and calculates word count + **estimated LLM tokens**. Supports `?format=markdown` for raw `text/markdown` output.
2. **`GET /v1/metadata`** — Extracts normalized Title, Description, Canonical URL, Language, Favicon, OpenGraph, Twitter/X Cards, RSS/Atom feeds, hreflang, and parsed **Schema.org JSON-LD** blocks.
3. **`GET /v1/inspect`** — Fingerprints website **Tech Stack** (Next.js, Astro, React, Vue, Shopify, WordPress, Webflow, Cloudflare, Vercel, Stripe, GA4, PostHog, etc.), discovers **public contact emails & social profiles**, key pages (`/pricing`, `/docs`, `/careers`), and audits HTTP security headers.
4. **`GET / POST /v1/extract`** — Unified all-in-one endpoint combining Markdown + Metadata + Tech Stack + Contact Signals in a single round-trip.

### Built for Production
- **SSRF Hardened:** Blocks private/loopback/link-local IPs across every redirect hop.
- **Honest Anti-Bot Detection:** Detects Cloudflare/CAPTCHA gates (`422 TARGET_BOT_PROTECTED`) and empty JS-rendered SPA shells (`js_rendered_shell_detected` warning) instead of returning silent garbage.
- **5-Minute Edge Caching:** Repeated URL lookups return cached responses in ~15ms (`X-Cache: HIT`). Bypass anytime with `?refresh=true`.

---

## 3. RapidAPI Pricing Tiers (Revenue Target: >= $450/mo)

| Plan | Monthly Price | Monthly Quota | Rate Limit | Target Buyer |
| --- | --- | --- | --- | --- |
| **Basic** | **$0 / mo** | 300 requests/mo (Hard Limit) | 30 req/min | Indie devs, AI hackathon testing, n8n evaluation |
| **Pro** | **$9 / mo** | 15,000 requests/mo ($0.0006/req) | 120 req/min | Solo AI SaaS builders, Make/n8n automations, SEO bots |
| **Ultra** | **$29 / mo** | 100,000 requests/mo ($0.00029/req) | 600 req/min | Production RAG agents, lead-enrichment tools, agencies |

### Revenue Math to >= $15/day ($450/mo)
- **Mix A:** `25 Pro ($225)` + `8 Ultra ($232)` = **$457/mo (~฿15,500+/mo)**
- **Mix B (Hybrid Direct + RapidAPI):** `15 Pro on RapidAPI ($135)` + `6 Ultra ($174)` + `10 Direct Keys via LemonSqueezy/Polar.sh at $15/mo ($150)` = **$459/mo** with lower marketplace fee!

---

## 4. RapidAPI Gateway Security Checklist
1. Deploy Worker: `npx wrangler deploy`
2. In RapidAPI Provider Dashboard -> **Security** -> copy your **Proxy Secret** (`X-RapidAPI-Proxy-Secret`).
3. Lock Worker so nobody can bypass RapidAPI billing:
   ```bash
   npx wrangler secret put RAPIDAPI_PROXY_SECRET
   # paste RapidAPI Proxy Secret
   ```
4. Update `wrangler.toml` `REQUIRE_AUTH = "true"` (and optionally keep `API_KEYS` secret for Direct LemonSqueezy/Gumroad customers), then re-run `npx wrangler deploy`.

---

## 5. Zero-Fee Direct API Key Option (LemonSqueezy / Polar.sh / Gumroad)
1. Create a Digital Subscription product (`$9/mo Pro` or `$19/mo Direct Unlimited 50k/mo`) on **Polar.sh** or **LemonSqueezy** or **Gumroad**.
2. Generate deterministic customer API keys (`cp_live_<random>`) and add to Worker secret `API_KEYS="cp_live_xxx:PRO,cp_live_yyy:ULTRA"` (or upgrade to free Cloudflare KV later when >50 direct subscribers).
3. Customers call your Worker URL directly with header `X-API-Key: cp_live_xxx` — **0% RapidAPI 20% cut**.
