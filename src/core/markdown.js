import { decodeHtmlEntities, resolveUrl } from "./html-parser.js";

const SKIP_EXACT_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "svg",
  "template",
  "iframe",
  "canvas",
  "video",
  "audio",
  "object",
  "embed",
  "select",
  "option",
  "button",
]);

const BOILERPLATE_TAGS = new Set(["nav", "footer", "aside", "form", "dialog"]);

const BOILERPLATE_ROLES = new Set([
  "navigation",
  "banner",
  "contentinfo",
  "complementary",
  "search",
  "dialog",
]);

const BOILERPLATE_CLASS_RE =
  /\b(cookie[-_ ]?(banner|consent|notice|popup|modal)|onetrust|cybotcookiebot|gdpr|skip[-_ ]?to[-_ ]?content|skip[-_ ]?link|sr-only|visually-hidden|navbar|site-footer|breadcrumb)\b/i;

const BLOCK_TAGS = new Set([
  "p",
  "div",
  "section",
  "article",
  "main",
  "header",
  "blockquote",
  "figure",
  "figcaption",
  "details",
  "summary",
  "address",
  "dl",
  "dt",
  "dd",
]);

const HEADING_TAGS = { h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6 };

/**
 * Checks whether an opening tag looks like hidden/boilerplate UI chrome.
 * @param {string} tag
 * @param {Record<string, string>} attrs
 * @param {{ inMainOrArticle: boolean }} ctx
 * @returns {boolean}
 */
function isSkippedContainer(tag, attrs, ctx) {
  if (SKIP_EXACT_TAGS.has(tag)) return true;
  if (attrs.hidden !== undefined || attrs["aria-hidden"] === "true") return true;
  if (BOILERPLATE_TAGS.has(tag)) return true;
  if (tag === "header" && !ctx.inMainOrArticle) return true;

  const role = (attrs.role || "").toLowerCase().trim();
  if (role && BOILERPLATE_ROLES.has(role)) return true;

  const classAndId = `${attrs.class || ""} ${attrs.id || ""}`;
  if (classAndId.trim() && BOILERPLATE_CLASS_RE.test(classAndId)) return true;

  const style = (attrs.style || "").toLowerCase();
  if (style.includes("display:none") || style.includes("display: none")) return true;

  return false;
}

/**
 * Extracts clean text length and tag counts to decide main-content scoping.
 * @param {Array<object>} tokens
 * @returns {{ hasMain: boolean, singleArticle: boolean, hasBody: boolean }}
 */
function analyzeLayoutScope(tokens) {
  let hasBody = false;
  let mainTextLen = 0;
  let inMain = 0;
  let articleCount = 0;
  let articleTextLen = 0;
  let inArticle = 0;
  let skipDepth = 0;

  for (const tok of tokens) {
    if (tok.type === "open") {
      if (tok.tag === "body") hasBody = true;
      if (skipDepth > 0) {
        if (!tok.selfClosing) skipDepth += 1;
        continue;
      }
      if (isSkippedContainer(tok.tag, tok.attrs || {}, { inMainOrArticle: inMain > 0 || inArticle > 0 })) {
        if (!tok.selfClosing) skipDepth = 1;
        continue;
      }
      const isMain = tok.tag === "main" || (tok.attrs?.role || "").toLowerCase() === "main";
      if (isMain && !tok.selfClosing) inMain += 1;
      if (tok.tag === "article" && !tok.selfClosing) {
        if (inArticle === 0) articleCount += 1;
        inArticle += 1;
      }
    } else if (tok.type === "close") {
      if (skipDepth > 0) {
        skipDepth -= 1;
        continue;
      }
      if ((tok.tag === "main") && inMain > 0) inMain -= 1;
      if (tok.tag === "article" && inArticle > 0) inArticle -= 1;
    } else if (tok.type === "text" && skipDepth === 0) {
      const textLen = tok.text.trim().length;
      if (inMain > 0) mainTextLen += textLen;
      if (inArticle > 0) articleTextLen += textLen;
    }
  }

  return {
    hasBody,
    hasMain: mainTextLen >= 180,
    singleArticle: mainTextLen < 180 && articleCount === 1 && articleTextLen >= 250,
  };
}

/**
 * Converts HTML tokens into clean LLM-ready Markdown + headings, links, images, and metrics.
 * @param {Array<object>} tokens
 * @param {string} baseUrl
 * @param {{ includeLinks?: boolean, includeImages?: boolean, mainOnly?: boolean, maxLength?: number }} [options]
 */
export function convertTokensToMarkdown(tokens, baseUrl, options = {}) {
  const includeLinks = options.includeLinks !== false;
  const includeImages = options.includeImages !== false;
  const mainOnly = options.mainOnly !== false;
  const maxLength = options.maxLength && options.maxLength > 0 ? options.maxLength : null;

  const baseHost = (() => {
    try {
      return new URL(baseUrl).hostname;
    } catch {
      return "";
    }
  })();

  const scope = mainOnly ? analyzeLayoutScope(tokens) : { hasBody: false, hasMain: false, singleArticle: false };

  const out = [];
  const headings = [];
  const linksMap = new Map();
  const imagesMap = new Map();

  let inBody = !scope.hasBody;
  let inHead = false;
  let mainDepth = 0;
  let articleDepth = 0;
  let skipDepth = 0;
  let preDepth = 0;
  let codeLang = "";
  let preBuffer = "";

  // Inline / block context stacks
  const listStack = [];
  let blockquoteDepth = 0;
  let activeHeading = null;
  let activeLink = null;
  let activeInlineFormat = null;
  let activeTable = null;
  let activeCellBuffer = null;

  const isCapturing = () => {
    if (inHead || !inBody || skipDepth > 0) return false;
    if (!mainOnly) return true;
    if (scope.hasMain) return mainDepth > 0;
    if (scope.singleArticle) return articleDepth > 0;
    return true;
  };

  const pushText = (chunk) => {
    if (!chunk) return;
    if (activeCellBuffer !== null) {
      activeCellBuffer.text += chunk;
      return;
    }
    if (activeHeading) {
      activeHeading.text += chunk;
      return;
    }
    if (activeLink) {
      activeLink.text += chunk;
      return;
    }
    if (activeInlineFormat) {
      activeInlineFormat.text += chunk;
      return;
    }
    out.push(chunk);
  };

  const ensureNewlines = (count) => {
    if (activeCellBuffer !== null || activeHeading || activeLink) return;
    const tail = out.slice(-4).join("");
    const existing = (tail.match(/\n+$/) || [""])[0].length;
    if (existing < count) {
      out.push("\n".repeat(count - existing));
    }
  };

  const renderTable = (table) => {
    const validRows = table.rows.filter((r) => r.some((cell) => cell.length > 0));
    if (validRows.length === 0) return;
    const maxCols = Math.max(...validRows.map((r) => r.length));
    if (maxCols < 2) {
      for (const r of validRows) {
        const line = r.filter(Boolean).join(" ").trim();
        if (line) {
          ensureNewlines(2);
          out.push(line);
        }
      }
      return;
    }

    ensureNewlines(2);
    const normalizeRow = (row) => {
      const cells = [];
      for (let c = 0; c < maxCols; c += 1) {
        cells.push((row[c] || "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim());
      }
      return `| ${cells.join(" | ")} |`;
    };

    out.push(normalizeRow(validRows[0]));
    out.push(`\n| ${Array(maxCols).fill("---").join(" | ")} |`);
    for (let r = 1; r < validRows.length; r += 1) {
      out.push(`\n${normalizeRow(validRows[r])}`);
    }
    ensureNewlines(2);
  };

  for (const tok of tokens) {
    if (tok.type === "open") {
      const tag = tok.tag;
      const attrs = tok.attrs || {};

      if (tag === "head" && !tok.selfClosing) {
        inHead = true;
        continue;
      }
      if (tag === "body") {
        inBody = true;
        continue;
      }

      if (scope.hasBody && !inBody) continue;
      if (inHead) continue;

      if (skipDepth > 0) {
        if (!tok.selfClosing) skipDepth += 1;
        continue;
      }

      // Check scope entry BEFORE skip checks for <main>/<article>
      const isMainTag = tag === "main" || (attrs.role || "").toLowerCase() === "main";
      if (isMainTag && !tok.selfClosing) mainDepth += 1;
      if (tag === "article" && !tok.selfClosing) articleDepth += 1;

      const inMainOrArticle = mainDepth > 0 || articleDepth > 0;
      if (isSkippedContainer(tag, attrs, { inMainOrArticle })) {
        if (!tok.selfClosing) skipDepth = 1;
        continue;
      }

      if (!isCapturing()) continue;

      // Handle <pre> and <code>
      if (tag === "pre" && !tok.selfClosing) {
        preDepth += 1;
        if (preDepth === 1) {
          preBuffer = "";
          codeLang = extractCodeLang(attrs.class);
        }
        continue;
      }
      if (preDepth > 0) {
        if (tag === "code" && !codeLang) {
          codeLang = extractCodeLang(attrs.class);
        }
        if (tag === "br") preBuffer += "\n";
        continue;
      }

      // Headings
      if (HEADING_TAGS[tag] && !tok.selfClosing) {
        ensureNewlines(2);
        activeHeading = { level: HEADING_TAGS[tag], text: "" };
        continue;
      }

      // Tables
      if (tag === "table" && !tok.selfClosing) {
        activeTable = { rows: [] };
        continue;
      }
      if (activeTable) {
        if (tag === "tr" && !tok.selfClosing) {
          activeTable.currentRow = [];
          continue;
        }
        if ((tag === "th" || tag === "td") && !tok.selfClosing) {
          activeCellBuffer = { text: "" };
          continue;
        }
      }

      // Lists
      if ((tag === "ul" || tag === "ol") && !tok.selfClosing) {
        if (listStack.length === 0) ensureNewlines(2);
        else ensureNewlines(1);
        listStack.push({ type: tag, count: 0 });
        continue;
      }
      if (tag === "li" && !tok.selfClosing) {
        ensureNewlines(1);
        const indent = "  ".repeat(Math.max(0, listStack.length - 1));
        const top = listStack[listStack.length - 1];
        if (top) {
          top.count += 1;
          const marker = top.type === "ol" ? `${top.count}. ` : "- ";
          pushText(`${indent}${marker}`);
        } else {
          pushText("- ");
        }
        continue;
      }

      if (tag === "blockquote" && !tok.selfClosing) {
        ensureNewlines(2);
        blockquoteDepth += 1;
        pushText("> ");
        continue;
      }

      if (tag === "br") {
        pushText(activeCellBuffer !== null ? " " : "\n");
        continue;
      }
      if (tag === "hr") {
        ensureNewlines(2);
        pushText("---");
        ensureNewlines(2);
        continue;
      }

      if (tag === "a" && !tok.selfClosing) {
        const resolved = resolveUrl(attrs.href, baseUrl);
        activeLink = { url: resolved, text: "" };
        continue;
      }

      if (tag === "img") {
        const src = resolveUrl(attrs.src || attrs["data-src"] || attrs["data-lazy-src"], baseUrl);
        if (src && !isLikelyTrackingImage(src, attrs)) {
          const alt = (attrs.alt || "").replace(/\s+/g, " ").trim();
          if (!imagesMap.has(src) && imagesMap.size < 100) {
            imagesMap.set(src, { alt, url: src });
          }
          if (includeImages && alt) {
            pushText(`![${alt}](${src})`);
          }
        }
        continue;
      }

      if ((tag === "strong" || tag === "b") && !tok.selfClosing && !activeInlineFormat) {
        activeInlineFormat = { marker: "**", text: "" };
        continue;
      }
      if ((tag === "em" || tag === "i") && !tok.selfClosing && !activeInlineFormat) {
        activeInlineFormat = { marker: "*", text: "" };
        continue;
      }
      if (tag === "code" && !tok.selfClosing && !activeInlineFormat) {
        activeInlineFormat = { marker: "`", text: "" };
        continue;
      }

      if (BLOCK_TAGS.has(tag) && !tok.selfClosing) {
        ensureNewlines(tag === "p" ? 2 : 1);
      }
    } else if (tok.type === "text") {
      if (!isCapturing()) continue;
      const decoded = decodeHtmlEntities(tok.text);

      if (preDepth > 0) {
        preBuffer += decoded;
        continue;
      }

      // Collapse HTML whitespace in normal flow
      const collapsed = decoded.replace(/\s+/g, " ");
      if (!collapsed.trim()) {
        // Preserve a single separating space if previous token didn't end in whitespace
        const last = activeCellBuffer?.text || activeHeading?.text || activeLink?.text || activeInlineFormat?.text || out[out.length - 1] || "";
        if (last && !/[\s(\[{]$/.test(last)) {
          pushText(" ");
        }
        continue;
      }

      pushText(collapsed);
    } else if (tok.type === "close") {
      const tag = tok.tag;
      if (tag === "head") {
        inHead = false;
        continue;
      }
      if (tag === "body") {
        inBody = false;
        continue;
      }

      if (skipDepth > 0) {
        skipDepth -= 1;
        continue;
      }

      if ((tag === "main") && mainDepth > 0) mainDepth -= 1;
      if (tag === "article" && articleDepth > 0) articleDepth -= 1;

      if (preDepth > 0) {
        if (tag === "pre") {
          preDepth -= 1;
          if (preDepth === 0) {
            const cleanedCode = preBuffer.replace(/^\n+|\n+$/g, "");
            if (cleanedCode) {
              ensureNewlines(2);
              out.push(`\`\`\`${codeLang}\n${cleanedCode}\n\`\`\``);
              ensureNewlines(2);
            }
            preBuffer = "";
            codeLang = "";
          }
        }
        continue;
      }

      if (activeCellBuffer !== null && (tag === "th" || tag === "td")) {
        if (activeTable?.currentRow) {
          activeTable.currentRow.push(activeCellBuffer.text.trim());
        }
        activeCellBuffer = null;
        continue;
      }
      if (activeTable && tag === "tr") {
        if (activeTable.currentRow) {
          activeTable.rows.push(activeTable.currentRow);
          activeTable.currentRow = null;
        }
        continue;
      }
      if (activeTable && tag === "table") {
        const finished = activeTable;
        activeTable = null;
        renderTable(finished);
        continue;
      }

      if (activeInlineFormat && (tag === "strong" || tag === "b" || tag === "em" || tag === "i" || tag === "code")) {
        const { marker, text } = activeInlineFormat;
        activeInlineFormat = null;
        const inner = text.trim();
        if (inner) {
          const safeInner = marker === "`" ? inner.replace(/`/g, "'") : inner;
          const leadingSpace = text.startsWith(" ") ? " " : "";
          const trailingSpace = text.endsWith(" ") ? " " : "";
          pushText(`${leadingSpace}${marker}${safeInner}${marker}${trailingSpace}`);
        }
        continue;
      }

      if (activeLink && tag === "a") {
        const { url, text } = activeLink;
        activeLink = null;
        const linkText = text.replace(/\s+/g, " ").trim();
        if (url && linkText) {
          if (!linksMap.has(url) && linksMap.size < 250) {
            let external = false;
            try {
              external = new URL(url).hostname !== baseHost;
            } catch {
              external = false;
            }
            linksMap.set(url, { text: linkText.slice(0, 140), url, external });
          }
          pushText(includeLinks ? `[${linkText}](${url})` : linkText);
        } else if (linkText) {
          pushText(linkText);
        }
        continue;
      }

      if (activeHeading && HEADING_TAGS[tag] === activeHeading.level) {
        const { level, text } = activeHeading;
        activeHeading = null;
        const headingText = text.replace(/\s+/g, " ").trim();
        if (headingText) {
          headings.push({ level, text: headingText });
          out.push(`${"#".repeat(level)} ${headingText}`);
          ensureNewlines(2);
        }
        continue;
      }

      if ((tag === "ul" || tag === "ol") && listStack.length > 0) {
        listStack.pop();
        if (listStack.length === 0) ensureNewlines(2);
        continue;
      }
      if (tag === "blockquote" && blockquoteDepth > 0) {
        blockquoteDepth -= 1;
        ensureNewlines(2);
        continue;
      }

      if (BLOCK_TAGS.has(tag)) {
        ensureNewlines(tag === "p" ? 2 : 1);
      }
    }
  }

  let markdown = normalizeMarkdownOutput(out.join(""));

  let truncated = false;
  if (maxLength && markdown.length > maxLength) {
    markdown = `${markdown.slice(0, maxLength).trimEnd()}\n\n...[truncated]`;
    truncated = true;
  }

  const words = markdown ? markdown.split(/\s+/).filter(Boolean).length : 0;
  const estimatedTokens = markdown ? Math.max(Math.ceil(markdown.length / 4), Math.round(words * 1.3)) : 0;
  const readingTimeMinutes = words > 0 ? Math.max(1, Math.ceil(words / 225)) : 0;
  const excerpt = extractExcerpt(markdown);

  return {
    markdown,
    truncated,
    headings,
    excerpt,
    stats: {
      wordCount: words,
      charCount: markdown.length,
      estimatedTokens,
      readingTimeMinutes,
    },
    links: Array.from(linksMap.values()),
    images: Array.from(imagesMap.values()),
  };
}

/**
 * Extracts code fence language from class names like "language-ts" or "lang-python".
 * @param {string | undefined} cls
 * @returns {string}
 */
function extractCodeLang(cls) {
  if (!cls) return "";
  const match = cls.match(/\b(?:language|lang)-([a-zA-Z0-9_+-]+)\b/i);
  return match ? match[1].toLowerCase() : "";
}

/**
 * Skips 1x1 tracking pixels and common spacer images.
 * @param {string} url
 * @param {Record<string, string>} attrs
 * @returns {boolean}
 */
function isLikelyTrackingImage(url, attrs) {
  if (attrs.width === "1" || attrs.height === "1" || attrs.width === "0" || attrs.height === "0") {
    return true;
  }
  return /(\/pixel\.|spacer\.gif|1x1\.|tr\?id=|facebook\.com\/tr)/i.test(url);
}

/**
 * Cleans markdown spacing outside fenced code blocks while preserving indentation
 * inside code fences and nested markdown lists.
 * @param {string} raw
 * @returns {string}
 */
function normalizeMarkdownOutput(raw) {
  const parts = raw.split(/(```[\s\S]*?```)/g);
  const cleaned = parts.map((part, idx) => {
    if (idx % 2 === 1) return part;
    return part
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+(?![ \t]|[-*] |\d+\. )/g, "\n")
      .replace(/\n{3,}/g, "\n\n");
  });
  return cleaned.join("").trim();
}

/**
 * Extracts first clean prose paragraph as an excerpt.
 * @param {string} markdown
 * @returns {string | null}
 */
function extractExcerpt(markdown) {
  if (!markdown) return null;
  const paragraphs = markdown.split(/\n{2,}/);
  for (const para of paragraphs) {
    const clean = para.trim();
    if (!clean) continue;
    if (clean.startsWith("#") || clean.startsWith("```") || clean.startsWith("|") || clean === "---") {
      continue;
    }
    const plain = clean.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*_`]/g, "").trim();
    if (plain.length >= 25) {
      return plain.length > 240 ? `${plain.slice(0, 237)}...` : plain;
    }
  }
  return null;
}
