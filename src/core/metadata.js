import { decodeHtmlEntities, resolveUrl } from "./html-parser.js";

/**
 * Extracts structured SEO, OpenGraph, Twitter Card, JSON-LD, feeds,
 * and SPA hydration metadata from HTML tokens.
 * @param {Array<object>} tokens
 * @param {string} baseUrl
 */
export function extractMetadata(tokens, baseUrl) {
  let titleTagText = "";
  let inTitle = false;
  let inHead = false;
  let inScriptType = null;
  let inScriptId = null;
  let scriptBuffer = "";
  let inNoscript = false;
  let noscriptBuffer = "";
  let firstH1 = "";
  let inH1 = false;
  let h1Buffer = "";

  let language = null;
  let canonical = null;
  let favicon = null;
  let appleIcon = null;
  let description = null;
  let author = null;
  let keywords = null;
  let robots = null;
  let themeColor = null;

  const openGraph = {};
  const twitter = {};
  const metaRaw = {};
  const jsonLd = [];
  const schemaTypes = new Set();
  const feeds = [];
  const hreflang = [];
  const icons = [];
  let nextData = null;
  let hasNextData = false;

  const baseOrigin = (() => {
    try {
      return new URL(baseUrl).origin;
    } catch {
      return null;
    }
  })();

  for (const tok of tokens) {
    if (tok.type === "open") {
      const tag = tok.tag;
      const attrs = tok.attrs || {};

      if (tag === "html" && attrs.lang && !language) {
        language = attrs.lang.trim();
      } else if (tag === "head") {
        inHead = true;
      } else if (tag === "title" && (inHead || !titleTagText)) {
        inTitle = true;
      } else if (tag === "h1" && !firstH1) {
        inH1 = true;
        h1Buffer = "";
      } else if (tag === "noscript") {
        inNoscript = true;
      } else if (tag === "meta") {
        const name = (attrs.name || "").toLowerCase().trim();
        const property = (attrs.property || "").toLowerCase().trim();
        const httpEquiv = (attrs["http-equiv"] || "").toLowerCase().trim();
        const content = (attrs.content || "").trim();

        if (!content) continue;

        if (name === "description" && !description) description = content;
        else if (name === "author" && !author) author = content;
        else if (name === "keywords" && !keywords) keywords = content;
        else if (name === "robots" && !robots) robots = content;
        else if (name === "theme-color" && !themeColor) themeColor = content;
        else if (httpEquiv === "content-language" && !language) language = content;

        if (property.startsWith("og:")) {
          const key = property.slice(3);
          openGraph[key] = key === "image" || key === "url" ? resolveUrl(content, baseUrl) || content : content;
        } else if (name.startsWith("twitter:") || property.startsWith("twitter:")) {
          const key = (name || property).slice(8);
          twitter[key] = key === "image" ? resolveUrl(content, baseUrl) || content : content;
        } else if (name) {
          metaRaw[name] = content;
        }
      } else if (tag === "link") {
        const rel = (attrs.rel || "").toLowerCase().trim();
        const relTokens = rel.split(/\s+/);
        const href = resolveUrl(attrs.href, baseUrl);
        if (!href) continue;

        if (relTokens.includes("canonical") && !canonical) {
          canonical = href;
        }
        if (relTokens.includes("icon") || rel === "shortcut icon") {
          icons.push({ rel, href, sizes: attrs.sizes || null, type: attrs.type || null });
          if (!favicon) favicon = href;
        } else if (relTokens.includes("apple-touch-icon")) {
          icons.push({ rel, href, sizes: attrs.sizes || null, type: attrs.type || null });
          if (!appleIcon) appleIcon = href;
        }
        if (relTokens.includes("alternate")) {
          const type = (attrs.type || "").toLowerCase();
          if (
            type.includes("rss+xml") ||
            type.includes("atom+xml") ||
            type.includes("feed+json")
          ) {
            feeds.push({
              title: attrs.title || null,
              type,
              url: href,
            });
          } else if (attrs.hreflang) {
            hreflang.push({
              lang: attrs.hreflang.trim(),
              url: href,
            });
          }
        }
      } else if (tag === "script") {
        inScriptType = (attrs.type || "").toLowerCase().trim();
        inScriptId = (attrs.id || "").trim();
        scriptBuffer = "";
      }
    } else if (tok.type === "text") {
      if (inTitle) titleTagText += tok.text;
      if (inH1) h1Buffer += tok.text;
      if (inNoscript) noscriptBuffer += ` ${tok.text}`;
      if (inScriptType === "application/ld+json" || inScriptId === "__NEXT_DATA__") {
        scriptBuffer += tok.text;
      }
    } else if (tok.type === "close") {
      const tag = tok.tag;
      if (tag === "head") inHead = false;
      if (tag === "title") inTitle = false;
      if (tag === "h1" && inH1) {
        inH1 = false;
        const cleaned = decodeHtmlEntities(h1Buffer).replace(/\s+/g, " ").trim();
        if (cleaned) firstH1 = cleaned;
      }
      if (tag === "noscript") inNoscript = false;
      if (tag === "script") {
        if (inScriptType === "application/ld+json" && scriptBuffer.trim()) {
          try {
            const parsed = JSON.parse(scriptBuffer.trim());
            const items = Array.isArray(parsed) ? parsed : [parsed];
            for (const item of items) {
              if (!item || typeof item !== "object") continue;
              jsonLd.push(item);
              collectSchemaTypes(item, schemaTypes);
            }
          } catch {
            // Ignore malformed JSON-LD blocks on third-party sites
          }
        } else if (inScriptId === "__NEXT_DATA__" && scriptBuffer.trim()) {
          hasNextData = true;
          try {
            const parsed = JSON.parse(scriptBuffer.trim());
            nextData = {
              page: parsed.page || null,
              buildId: parsed.buildId || null,
              hasPageProps: Boolean(parsed.props?.pageProps),
              pagePropKeys: parsed.props?.pageProps
                ? Object.keys(parsed.props.pageProps).slice(0, 20)
                : [],
            };
          } catch {
            // Ignore malformed __NEXT_DATA__
          }
        }
        inScriptType = null;
        inScriptId = null;
        scriptBuffer = "";
      }
    }
  }

  const normalizedTitle =
    decodeHtmlEntities(titleTagText).replace(/\s+/g, " ").trim() ||
    openGraph.title ||
    twitter.title ||
    firstH1 ||
    null;

  const normalizedDesc =
    description || openGraph.description || twitter.description || null;

  const normalizedFavicon =
    favicon || appleIcon || (baseOrigin ? `${baseOrigin}/favicon.ico` : null);

  return {
    title: normalizedTitle,
    description: normalizedDesc,
    canonical: canonical || openGraph.url || baseUrl,
    language: language || openGraph.locale || null,
    author: author || metaRaw["article:author"] || null,
    keywords: keywords
      ? keywords
          .split(",")
          .map((k) => k.trim())
          .filter(Boolean)
      : [],
    robots,
    themeColor,
    favicon: normalizedFavicon,
    icons: icons.slice(0, 10),
    openGraph: {
      title: openGraph.title || null,
      description: openGraph.description || null,
      type: openGraph.type || null,
      url: openGraph.url || null,
      image: openGraph.image || null,
      siteName: openGraph.site_name || null,
      locale: openGraph.locale || null,
      raw: openGraph,
    },
    twitter: {
      card: twitter.card || null,
      title: twitter.title || null,
      description: twitter.description || null,
      image: twitter.image || null,
      site: twitter.site || null,
      creator: twitter.creator || null,
      raw: twitter,
    },
    schemaTypes: Array.from(schemaTypes),
    jsonLd,
    feeds: feeds.slice(0, 10),
    hreflang: hreflang.slice(0, 25),
    hydration: {
      hasNextData,
      nextData,
    },
    noscriptText: decodeHtmlEntities(noscriptBuffer).replace(/\s+/g, " ").trim(),
  };
}

/**
 * Recursively collects @type values from a JSON-LD object or @graph.
 * @param {unknown} node
 * @param {Set<string>} out
 */
function collectSchemaTypes(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectSchemaTypes(item, out);
    return;
  }
  const typeVal = node["@type"];
  if (typeof typeVal === "string" && typeVal.trim()) {
    out.add(typeVal.trim());
  } else if (Array.isArray(typeVal)) {
    for (const t of typeVal) {
      if (typeof t === "string" && t.trim()) out.add(t.trim());
    }
  }
  if (Array.isArray(node["@graph"])) {
    collectSchemaTypes(node["@graph"], out);
  }
}
