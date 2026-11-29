import { resolveUrl } from "./html-parser.js";

/**
 * Declarative tech-stack signature catalog.
 * Each matcher evaluates headers, HTML snippet, meta generator, and script/link URLs.
 */
const TECH_SIGNATURES = [
  // CDN & Hosting
  {
    name: "Cloudflare",
    category: "cdn_hosting",
    match: ({ headers, html }) => {
      const ev = [];
      if (headers["cf-ray"]) ev.push("header:cf-ray");
      if ((headers.server || "").toLowerCase().includes("cloudflare")) ev.push("header:server=cloudflare");
      if (html.includes("challenges.cloudflare.com") || html.includes("cloudflareinsights.com")) {
        ev.push("script:cloudflare");
      }
      return ev;
    },
  },
  {
    name: "Vercel",
    category: "cdn_hosting",
    match: ({ headers }) => {
      const ev = [];
      if (headers["x-vercel-id"]) ev.push("header:x-vercel-id");
      if ((headers.server || "").toLowerCase() === "vercel") ev.push("header:server=Vercel");
      return ev;
    },
  },
  {
    name: "Netlify",
    category: "cdn_hosting",
    match: ({ headers }) => {
      const ev = [];
      if (headers["x-nf-request-id"]) ev.push("header:x-nf-request-id");
      if ((headers.server || "").toLowerCase().includes("netlify")) ev.push("header:server=Netlify");
      return ev;
    },
  },
  {
    name: "GitHub Pages",
    category: "cdn_hosting",
    match: ({ headers }) => {
      const ev = [];
      if (headers["x-github-request-id"]) ev.push("header:x-github-request-id");
      if ((headers.server || "").toLowerCase() === "github.com") ev.push("header:server=GitHub.com");
      return ev;
    },
  },
  {
    name: "AWS CloudFront",
    category: "cdn_hosting",
    match: ({ headers }) => {
      const ev = [];
      if (headers["x-amz-cf-id"] || headers["x-amz-cf-pop"]) ev.push("header:x-amz-cf");
      if ((headers.via || "").toLowerCase().includes("cloudfront")) ev.push("header:via=CloudFront");
      return ev;
    },
  },
  {
    name: "Fastly",
    category: "cdn_hosting",
    match: ({ headers }) => {
      const ev = [];
      if (headers["x-fastly-request-id"]) ev.push("header:x-fastly-request-id");
      if ((headers["x-served-by"] || "").toLowerCase().includes("cache-")) ev.push("header:x-served-by");
      return ev;
    },
  },
  {
    name: "Nginx",
    category: "cdn_hosting",
    match: ({ headers }) =>
      (headers.server || "").toLowerCase().includes("nginx") ? ["header:server=nginx"] : [],
  },

  // Frameworks & Frontend
  {
    name: "Next.js",
    category: "frameworks",
    match: ({ headers, html, assetUrls }) => {
      const ev = [];
      if (headers["x-nextjs-cache"] || (headers["x-powered-by"] || "").includes("Next.js")) {
        ev.push("header:nextjs");
      }
      if (html.includes('id="__NEXT_DATA__"') || html.includes("/_next/static/")) {
        ev.push("html:__NEXT_DATA__/_next");
      }
      if (assetUrls.some((u) => u.includes("/_next/"))) ev.push("asset:/_next/");
      return ev;
    },
  },
  {
    name: "Nuxt",
    category: "frameworks",
    match: ({ html, assetUrls }) => {
      const ev = [];
      if (html.includes("__NUXT__") || html.includes("/_nuxt/")) ev.push("html:__NUXT__");
      if (assetUrls.some((u) => u.includes("/_nuxt/"))) ev.push("asset:/_nuxt/");
      return ev;
    },
  },
  {
    name: "Astro",
    category: "frameworks",
    match: ({ generator, html }) => {
      const ev = [];
      if (generator.includes("astro")) ev.push("meta:generator=Astro");
      if (html.includes("astro-island") || html.includes("/_astro/")) ev.push("html:astro-island");
      return ev;
    },
  },
  {
    name: "SvelteKit",
    category: "frameworks",
    match: ({ html }) =>
      html.includes("__sveltekit") || html.includes("/_app/immutable/") ? ["html:__sveltekit"] : [],
  },
  {
    name: "React",
    category: "frameworks",
    match: ({ html, assetUrls }) => {
      const ev = [];
      if (html.includes("data-reactroot") || html.includes("__REACT_DEVTOOLS_GLOBAL_HOOK__")) {
        ev.push("html:react-root");
      }
      if (assetUrls.some((u) => /react(?:\.production|\.dom|-dom)/i.test(u))) {
        ev.push("asset:react");
      }
      return ev;
    },
  },
  {
    name: "Vue.js",
    category: "frameworks",
    match: ({ html, assetUrls }) => {
      const ev = [];
      if (/\bdata-v-[0-9a-f]{6,}/i.test(html)) ev.push("html:data-v-*");
      if (assetUrls.some((u) => /\bvue(?:\.global|\.runtime)?(?:\.prod)?\.js/i.test(u))) {
        ev.push("asset:vue");
      }
      return ev;
    },
  },
  {
    name: "htmx",
    category: "frameworks",
    match: ({ html, assetUrls }) => {
      const ev = [];
      if (assetUrls.some((u) => u.includes("htmx"))) ev.push("asset:htmx");
      if (/\bhx-(get|post|swap|target)=/i.test(html)) ev.push("html:hx-*");
      return ev;
    },
  },
  {
    name: "Alpine.js",
    category: "frameworks",
    match: ({ html, assetUrls }) => {
      const ev = [];
      if (assetUrls.some((u) => u.includes("alpinejs"))) ev.push("asset:alpinejs");
      if (/\bx-data=["']/i.test(html) && /\bx-(show|if|on:|bind:)/i.test(html)) ev.push("html:x-data");
      return ev;
    },
  },
  {
    name: "Tailwind CSS",
    category: "frameworks",
    match: ({ html }) => {
      const matches = html.match(/\b(bg-slate-|text-zinc-|flex-col|sm:flex|md:grid-cols-|rounded-xl)\b/g);
      return matches && matches.length >= 3 ? ["html:tailwind-utilities"] : [];
    },
  },

  // CMS & Ecommerce
  {
    name: "WordPress",
    category: "cms_ecommerce",
    match: ({ generator, html, assetUrls }) => {
      const ev = [];
      if (generator.includes("wordpress")) ev.push("meta:generator=WordPress");
      if (html.includes("/wp-content/") || assetUrls.some((u) => u.includes("/wp-content/"))) {
        ev.push("asset:/wp-content/");
      }
      if (html.includes("/wp-includes/")) ev.push("html:/wp-includes/");
      return ev;
    },
  },
  {
    name: "Shopify",
    category: "cms_ecommerce",
    match: ({ headers, html, assetUrls }) => {
      const ev = [];
      if (headers["x-shopify-stage"] || headers["x-shopid"]) ev.push("header:x-shopify");
      if (html.includes("cdn.shopify.com") || assetUrls.some((u) => u.includes("cdn.shopify.com"))) {
        ev.push("asset:cdn.shopify.com");
      }
      if (html.includes("Shopify.theme")) ev.push("html:Shopify.theme");
      return ev;
    },
  },
  {
    name: "Webflow",
    category: "cms_ecommerce",
    match: ({ generator, html, assetUrls }) => {
      const ev = [];
      if (generator.includes("webflow")) ev.push("meta:generator=Webflow");
      if (html.includes("data-wf-domain") || assetUrls.some((u) => u.includes("website-files.com"))) {
        ev.push("html:data-wf-domain");
      }
      return ev;
    },
  },
  {
    name: "Framer",
    category: "cms_ecommerce",
    match: ({ generator, html, assetUrls }) => {
      const ev = [];
      if (generator.includes("framer")) ev.push("meta:generator=Framer");
      if (html.includes("framerusercontent.com") || assetUrls.some((u) => u.includes("framerusercontent.com"))) {
        ev.push("asset:framerusercontent");
      }
      return ev;
    },
  },
  {
    name: "Ghost",
    category: "cms_ecommerce",
    match: ({ generator, html }) => {
      const ev = [];
      if (generator.includes("ghost")) ev.push("meta:generator=Ghost");
      if (html.includes("ghost-sdk") || html.includes("/content/images/")) ev.push("html:ghost");
      return ev;
    },
  },
  {
    name: "Substack",
    category: "cms_ecommerce",
    match: ({ html, assetUrls }) =>
      html.includes("substackcdn.com") || assetUrls.some((u) => u.includes("substackcdn.com"))
        ? ["asset:substackcdn.com"]
        : [],
  },

  // Analytics & Observability
  {
    name: "Google Analytics / GTM",
    category: "analytics",
    match: ({ html, assetUrls }) => {
      const ev = [];
      if (assetUrls.some((u) => u.includes("googletagmanager.com") || u.includes("google-analytics.com"))) {
        ev.push("asset:googletagmanager");
      }
      if (/\bG-[A-Z0-9]{6,}\b|\bGTM-[A-Z0-9]{4,}\b/.test(html)) ev.push("html:G-/GTM-id");
      return ev;
    },
  },
  {
    name: "Plausible Analytics",
    category: "analytics",
    match: ({ assetUrls }) =>
      assetUrls.some((u) => u.includes("plausible.io")) ? ["asset:plausible.io"] : [],
  },
  {
    name: "PostHog",
    category: "analytics",
    match: ({ html, assetUrls }) =>
      html.includes("posthog") || assetUrls.some((u) => u.includes("posthog.com"))
        ? ["script:posthog"]
        : [],
  },
  {
    name: "Segment",
    category: "analytics",
    match: ({ assetUrls }) =>
      assetUrls.some((u) => u.includes("cdn.segment.com")) ? ["asset:cdn.segment.com"] : [],
  },
  {
    name: "Sentry",
    category: "analytics",
    match: ({ html, assetUrls }) =>
      assetUrls.some((u) => u.includes("sentry-cdn.com") || u.includes("browser.sentry-cdn.com")) ||
      html.includes("Sentry.init")
        ? ["script:sentry"]
        : [],
  },

  // Payments & Support
  {
    name: "Stripe",
    category: "payments",
    match: ({ assetUrls, html }) =>
      assetUrls.some((u) => u.includes("js.stripe.com")) || html.includes("checkout.stripe.com")
        ? ["asset:js.stripe.com"]
        : [],
  },
  {
    name: "Lemon Squeezy",
    category: "payments",
    match: ({ html, assetUrls }) =>
      html.includes("lemonsqueezy.com") || assetUrls.some((u) => u.includes("lemonsqueezy.com"))
        ? ["link:lemonsqueezy.com"]
        : [],
  },
  {
    name: "Paddle",
    category: "payments",
    match: ({ assetUrls }) =>
      assetUrls.some((u) => u.includes("cdn.paddle.com")) ? ["asset:cdn.paddle.com"] : [],
  },
  {
    name: "Intercom",
    category: "support_crm",
    match: ({ html, assetUrls }) =>
      assetUrls.some((u) => u.includes("widget.intercom.io")) || html.includes("Intercom(")
        ? ["script:intercom"]
        : [],
  },
  {
    name: "Crisp",
    category: "support_crm",
    match: ({ assetUrls, html }) =>
      assetUrls.some((u) => u.includes("client.crisp.chat")) || html.includes("CRISP_WEBSITE_ID")
        ? ["script:crisp.chat"]
        : [],
  },
  {
    name: "HubSpot",
    category: "support_crm",
    match: ({ assetUrls }) =>
      assetUrls.some((u) => u.includes("js.hs-scripts.com") || u.includes("hsforms.net"))
        ? ["asset:hubspot"]
        : [],
  },
];

const SOCIAL_PATTERNS = [
  { key: "x_twitter", re: /^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/([a-zA-Z0-9_]{1,30})\/?$/i },
  { key: "github", re: /^https?:\/\/(?:www\.)?github\.com\/([a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)?)\/?$/i },
  { key: "linkedin", re: /^https?:\/\/(?:[a-z]+\.)?linkedin\.com\/(?:company|in)\/([a-zA-Z0-9_%-]+)\/?/i },
  { key: "youtube", re: /^https?:\/\/(?:www\.)?(?:youtube\.com\/(?:@|c\/|channel\/|user\/)|youtu\.be\/)([^\s/?#]+)/i },
  { key: "discord", re: /^https?:\/\/(?:www\.)?(?:discord\.gg|discord\.com\/invite)\/([a-zA-Z0-9-]+)\/?/i },
  { key: "instagram", re: /^https?:\/\/(?:www\.)?instagram\.com\/([a-zA-Z0-9_.]+)\/?$/i },
  { key: "tiktok", re: /^https?:\/\/(?:www\.)?tiktok\.com\/@([a-zA-Z0-9_.]+)\/?/i },
  { key: "facebook", re: /^https?:\/\/(?:www\.)?facebook\.com\/([a-zA-Z0-9_.]+)\/?$/i },
  { key: "telegram", re: /^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\/([a-zA-Z0-9_]+)\/?$/i },
  { key: "bluesky", re: /^https?:\/\/(?:www\.)?bsky\.app\/profile\/([a-zA-Z0-9_.-]+)\/?$/i },
];

const KEY_PAGE_HINTS = [
  { key: "pricing", re: /\/(?:pricing|plans|billing)\b/i },
  { key: "docs", re: /\/(?:docs|documentation|api-reference|developers)\b/i },
  { key: "blog", re: /\/(?:blog|articles|news|changelog)\b/i },
  { key: "careers", re: /\/(?:careers|jobs|hiring)\b/i },
  { key: "contact", re: /\/(?:contact|support|help)\b/i },
  { key: "about", re: /\/(?:about|company|team)\b/i },
  { key: "privacy", re: /\/(?:privacy|privacy-policy)\b/i },
  { key: "terms", re: /\/(?:terms|tos|terms-of-service)\b/i },
];

const EMAIL_RE = /\b[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}\b/g;
const IGNORED_EMAIL_SUFFIXES = [".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".woff", ".css", ".js"];

/**
 * Recursively collects schema.org sameAs URLs from JSON-LD objects and @graph arrays.
 * @param {unknown} node
 * @param {string[]} out
 */
function collectSameAsUrls(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectSameAsUrls(item, out);
    return;
  }
  if (typeof node.sameAs === "string") {
    out.push(node.sameAs);
  } else if (Array.isArray(node.sameAs)) {
    for (const s of node.sameAs) {
      if (typeof s === "string") out.push(s);
    }
  }
  if (Array.isArray(node["@graph"])) {
    collectSameAsUrls(node["@graph"], out);
  }
}

/**
 * Checks whether a candidate email string looks like a real public contact email.
 * @param {string} email
 * @returns {boolean}
 */
function isValidContactEmail(email) {
  const lower = email.toLowerCase();
  if (lower.endsWith("@example.com") || lower.endsWith("@example.org") || lower.endsWith("@test.com")) {
    return false;
  }
  if (IGNORED_EMAIL_SUFFIXES.some((ext) => lower.endsWith(ext))) return false;
  if (lower.includes("wixpress.com") || lower.includes("sentry.io") || lower.includes("noreply@")) {
    return false;
  }
  return true;
}

/**
 * Evaluates security and caching headers into a structured HTTP audit report.
 * @param {Record<string, string>} headers
 * @returns {object}
 */
function buildHttpAudit(headers) {
  const checks = {
    strictTransportSecurity: Boolean(headers["strict-transport-security"]),
    contentSecurityPolicy: Boolean(headers["content-security-policy"]),
    xFrameOptions: Boolean(headers["x-frame-options"]),
    xContentTypeOptions: (headers["x-content-type-options"] || "").toLowerCase() === "nosniff",
    referrerPolicy: Boolean(headers["referrer-policy"]),
  };
  const passed = Object.values(checks).filter(Boolean).length;
  const securityScore = Math.round((passed / Object.keys(checks).length) * 100);

  return {
    server: headers.server || null,
    poweredBy: headers["x-powered-by"] || null,
    cacheControl: headers["cache-control"] || null,
    contentEncoding: headers["content-encoding"] || null,
    securityHeaders: checks,
    securityScore,
  };
}

/**
 * Inspects HTML, tokens, metadata, and HTTP headers for tech stack,
 * public contact/social signals, key pages, and security header posture.
 * @param {{ html: string, tokens: Array<object>, headers: Record<string, string>, baseUrl: string, metadata: object }} params
 */
export function inspectWebsite({ html, tokens, headers, baseUrl, metadata }) {
  const assetUrls = [];
  const anchors = [];
  const emails = new Set();
  const phones = new Set();
  let generator = "";

  const baseHost = (() => {
    try {
      return new URL(baseUrl).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();

  for (const tok of tokens) {
    if (tok.type !== "open") continue;
    const attrs = tok.attrs || {};

    if (tok.tag === "meta" && (attrs.name || "").toLowerCase() === "generator" && attrs.content) {
      generator += ` ${attrs.content.toLowerCase()}`;
    } else if (tok.tag === "script" && attrs.src) {
      const resolved = resolveUrl(attrs.src, baseUrl);
      if (resolved) assetUrls.push(resolved);
    } else if (tok.tag === "link" && attrs.href) {
      const resolved = resolveUrl(attrs.href, baseUrl);
      if (resolved) assetUrls.push(resolved);
    } else if (tok.tag === "a" && attrs.href) {
      const href = attrs.href.trim();
      if (href.toLowerCase().startsWith("mailto:")) {
        const email = href.slice(7).split("?")[0].trim();
        if (email && isValidContactEmail(email)) emails.add(email.toLowerCase());
      } else if (href.toLowerCase().startsWith("tel:")) {
        const phone = href.slice(4).split("?")[0].trim();
        if (phone && phone.length >= 6 && phone.length <= 24) phones.add(phone);
      } else {
        const resolved = resolveUrl(href, baseUrl);
        if (resolved) anchors.push(resolved);
      }
    }
  }

  // Also scan raw HTML (capped to 400KB) for visible public emails
  const emailSample = html.slice(0, 400_000);
  const rawEmailMatches = emailSample.match(EMAIL_RE) || [];
  for (const candidate of rawEmailMatches) {
    if (emails.size >= 25) break;
    if (isValidContactEmail(candidate)) {
      emails.add(candidate.toLowerCase());
    }
  }

  // Include JSON-LD sameAs URLs (top-level or inside @graph) as social candidates
  collectSameAsUrls(metadata?.jsonLd, anchors);

  const socialProfiles = {};
  const keyPages = {};

  for (const urlStr of anchors) {
    for (const pattern of SOCIAL_PATTERNS) {
      if (pattern.re.test(urlStr)) {
        if (!socialProfiles[pattern.key]) socialProfiles[pattern.key] = [];
        if (!socialProfiles[pattern.key].includes(urlStr) && socialProfiles[pattern.key].length < 5) {
          socialProfiles[pattern.key].push(urlStr);
        }
      }
    }

    try {
      const u = new URL(urlStr);
      const host = u.hostname.replace(/^www\./, "");
      if (baseHost && (host === baseHost || host.endsWith(`.${baseHost}`))) {
        for (const hint of KEY_PAGE_HINTS) {
          if (!keyPages[hint.key] && hint.re.test(u.pathname)) {
            keyPages[hint.key] = urlStr;
          }
        }
      }
    } catch {
      // Ignore invalid anchor URL
    }
  }

  const techContext = {
    headers,
    html: html.slice(0, 500_000),
    generator,
    assetUrls,
  };

  const detectedTech = [];
  const categories = {};

  for (const sig of TECH_SIGNATURES) {
    const evidence = sig.match(techContext);
    if (evidence && evidence.length > 0) {
      const confidence = evidence.length >= 2 || evidence[0].startsWith("header:") ? "high" : "medium";
      detectedTech.push({
        name: sig.name,
        category: sig.category,
        confidence,
        evidence,
      });
      if (!categories[sig.category]) categories[sig.category] = [];
      categories[sig.category].push(sig.name);
    }
  }

  return {
    techStack: {
      count: detectedTech.length,
      technologies: detectedTech,
      categories,
    },
    signals: {
      emails: Array.from(emails),
      phones: Array.from(phones),
      socialProfiles,
      keyPages,
    },
    httpAudit: buildHttpAudit(headers),
  };
}
