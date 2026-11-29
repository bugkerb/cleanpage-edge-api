# Launch Copy Pack — CleanPage Edge API

> **Target Channels:** X (Twitter), Reddit (`r/SideProject`, `r/webdev`)
> **Goal:** Drive immediate Basic ($0) signups on RapidAPI & Direct Playground to convert Pro ($9/mo) & Ultra ($29/mo) subscribers.

---

## 1. X (Twitter) Launch Thread (5 Posts)

### Post 1 (Hook)
Built a zero-proxy Edge API that turns any public URL into clean LLM-ready Markdown + JSON-LD + Tech Stack + Contact Signals in ~150ms.

No headless Chromium. No $50/mo scraper bills. Runs on Cloudflare Workers Free Tier.

Live sandbox + OpenAPI 3.0 spec: https://cleanpage-landing.pages.dev

Here's what it returns in 1 call 🧵👇

### Post 2 (The Problem)
Feeding raw HTML to an LLM burns 80% of your context window on `<nav>`, cookie banners, inline SVGs, and `<footer>` noise.

And if you're building lead enrichment or n8n workflows, you usually need 3 separate tools just to get:
1) Clean Markdown
2) Schema.org / OpenGraph
3) Tech stack + emails/socials

### Post 3 (The Solution — 4 Endpoints)
So I packed 4 clean endpoints into one fast Edge Worker:
- `GET /v1/markdown` -> Noise-free Markdown + token estimate
- `GET /v1/metadata` -> OG, Twitter Cards, RSS, JSON-LD
- `GET /v1/inspect` -> Tech stack (Next.js/Shopify/Stripe/etc.) + public emails/socials + security headers
- `GET /v1/extract` -> All of the above in 1 call

### Post 4 (Real Engineering Details — No Hype)
Zero-dependency linear HTML tokenizer (`<10ms` CPU safe for CF Workers):
- Blocks private IPs across redirect hops (SSRF safe)
- Honestly flags anti-bot gates (`422 TARGET_BOT_PROTECTED`) & empty JS SPA shells instead of returning garbage
- 5-minute edge caching via Cache API (`X-Cache: HIT`)

### Post 5 (CTA + Pricing)
Open-source core + hosted API on RapidAPI:
- Basic: $0/mo (300 reqs)
- Pro: $9/mo (15k reqs)
- Ultra: $29/mo (100k reqs)

Try the live playground with zero signup: https://cleanpage-landing.pages.dev
RapidAPI ($0 / $9 / $29): https://rapidapi.com/jiratthapol/api/cleanpage-web-to-markdown-metadata-tech-stack
GitHub: https://github.com/bugkerb/cleanpage-edge-api

---

## 2. Reddit `r/SideProject` Post

**Title:** `I built a zero-proxy Edge API (Cloudflare Workers) that converts any URL into clean LLM Markdown, JSON-LD, and Tech-Stack signals — looking for feedback`

**Body:**
Hey r/SideProject!

While building AI agents and n8n automations, I got tired of either burning LLM tokens on raw HTML soup or paying $30–$80/mo for heavy headless-browser scrapers when 80% of blogs, docs, SaaS sites, and Shopify stores already serve great server-rendered HTML + JSON-LD.

So I built **CleanPage Edge API** — a zero-dependency, zero-proxy edge microservice running on Cloudflare Workers.

**What it does in 4 endpoints:**
- `/v1/markdown`: Strips `<nav>`, `<footer>`, `<aside>`, scripts, and cookie-consent modals; converts tables & fenced code blocks cleanly; resolves relative URLs; and estimates LLM token count. Supports `?format=markdown` for raw `text/markdown`.
- `/v1/metadata`: Extracts normalized OpenGraph, Twitter Cards, canonicals, RSS/Atom feeds, and parsed Schema.org `application/ld+json`.
- `/v1/inspect`: Fingerprints tech stacks (Next.js, Astro, WordPress, Shopify, Stripe, GA4, Cloudflare, Vercel, etc.), discovers public `mailto:`/visible emails, social profiles, `/pricing`/`/docs`/`/careers` links, and HTTP security headers.
- `/v1/extract`: All 3 combined in a single edge request.

**What makes it honest / non-bloated:**
- Zero runtime npm dependencies — linear-time streaming HTML tokenizer so it stays well inside Cloudflare's 10ms free-tier CPU budget.
- SSRF hardened (blocks private/loopback/metadata IPs on initial URL AND every redirect hop).
- Doesn't pretend to bypass Cloudflare Turnstile/CAPTCHAs — detects anti-bot challenges (`422`) and empty JS-only SPA roots (`js_rendered_shell_detected` warning) cleanly.

**Live Playground & Code:**
- Live Demo: https://cleanpage-landing.pages.dev
- RapidAPI Hub ($0 Basic / $9 Pro / $29 Ultra): https://rapidapi.com/jiratthapol/api/cleanpage-web-to-markdown-metadata-tech-stack
- GitHub + OpenAPI 3.0 Spec: https://github.com/bugkerb/cleanpage-edge-api
- Hosted tiers start free ($0 Basic / $9 Pro / $29 Ultra) on RapidAPI.

Would love feedback from anyone building RAG pipelines, AI tool calls, or lead enrichment workflows — what output fields or formats are still missing?

---

## 3. Reddit `r/webdev` Post (Showoff / Technical Focus)

**Title:** `Showoff: Built a zero-dependency HTML-to-Markdown + Tech-Stack Inspector API inside Cloudflare Workers' 10ms CPU limit`

**Body:**
Sharing a micro-SaaS / OSS edge tool I just shipped: **CleanPage Edge API**.

**Technical constraints & tradeoffs I ran into:**
1. **The 10ms Worker CPU limit:** Heavy JS DOM parsers like jsdom/linkedom easily spike CPU on 500KB+ HTML pages. I wrote a linear single-pass HTML tokenizer with raw-text scanning (`<script>`, `<style>`, `<textarea>`) and zero-regex-backtracking attribute parsing, keeping processing around a few milliseconds on real pages.
2. **Redirect SSRF traps:** Checking the initial URL for `127.0.0.1` or `169.254.169.254` isn't enough — `fetch` with `redirect: "follow"` can redirect into internal networks. Switched to `redirect: "manual"` and re-validated every `Location` hop.
3. **Code blocks & nested lists:** Preserving indentation inside `<pre><code>` while collapsing whitespace everywhere else required splitting markdown cleanup around fenced blocks.
4. **Edge caching without KV costs:** Uses `caches.default` with normalized cache keys (ignoring auth headers) so repeated fetches return in ~15ms (`X-Cache: HIT`).

Live playground + full source + unit/live tests are here:
- Live Sandbox: https://cleanpage-landing.pages.dev
- Hosted API on RapidAPI: https://rapidapi.com/jiratthapol/api/cleanpage-web-to-markdown-metadata-tech-stack
- Repo: https://github.com/bugkerb/cleanpage-edge-api

Curious how other devs handle HTML boilerplate stripping without pulling in Readability + a full DOM implementation!
