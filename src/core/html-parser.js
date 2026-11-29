/**
 * Fast, linear-time HTML tokenizer, attribute parser, and entity decoder.
 * Designed for zero-dependency edge execution with raw-text tag safety
 * (<script>, <style>, <textarea>, <title>) and zero regex backtracking.
 */

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  euro: "€",
  pound: "£",
  yen: "¥",
  times: "×",
  divide: "÷",
  rarr: "→",
  larr: "←",
  uarr: "↑",
  darr: "↓",
  laquo: "«",
  raquo: "»",
  deg: "°",
  plusmn: "±",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
};

export const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title"]);
const RAW_CLOSE_REGEX = {
  script: /<\/script\b[^>]*>/gi,
  style: /<\/style\b[^>]*>/gi,
  textarea: /<\/textarea\b[^>]*>/gi,
  title: /<\/title\b[^>]*>/gi,
};

/**
 * Decodes named and numeric HTML entities in a string.
 * @param {string} text
 * @returns {string}
 */
export function decodeHtmlEntities(text) {
  if (!text || !text.includes("&")) return text || "";
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,15});/g, (match, entity) => {
    if (entity[0] === "#") {
      const isHex = entity[1] === "x" || entity[1] === "X";
      const code = Number.parseInt(isHex ? entity.slice(2) : entity.slice(1), isHex ? 16 : 10);
      if (Number.isNaN(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        return match;
      }
      return String.fromCodePoint(code);
    }
    const lower = entity.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)
      ? NAMED_ENTITIES[lower]
      : match;
  });
}

/**
 * Parses tag attributes from the inside of an opening tag.
 * @param {string} raw
 * @returns {Record<string, string>}
 */
export function parseAttributes(raw) {
  const attrs = {};
  if (!raw) return attrs;
  const len = raw.length;
  let i = 0;

  while (i < len) {
    while (i < len && /\s/.test(raw[i])) i += 1;
    if (i >= len || raw[i] === "/") break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(raw[i])) i += 1;
    const name = raw.slice(nameStart, i).toLowerCase();
    if (!name) {
      i += 1;
      continue;
    }

    while (i < len && /\s/.test(raw[i])) i += 1;
    if (i < len && raw[i] === "=") {
      i += 1;
      while (i < len && /\s/.test(raw[i])) i += 1;
      let val = "";
      if (i < len && (raw[i] === '"' || raw[i] === "'")) {
        const quote = raw[i];
        i += 1;
        const valStart = i;
        while (i < len && raw[i] !== quote) i += 1;
        val = raw.slice(valStart, i);
        if (i < len && raw[i] === quote) i += 1;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(raw[i])) i += 1;
        val = raw.slice(valStart, i);
      }
      attrs[name] = decodeHtmlEntities(val);
    } else {
      attrs[name] = "";
    }
  }

  return attrs;
}

/**
 * Resolves a possibly-relative URL against baseUrl; blocks javascript:/vbscript:.
 * @param {string | undefined} rawUrl
 * @param {string} baseUrl
 * @returns {string | null}
 */
export function resolveUrl(rawUrl, baseUrl) {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("data:")
  ) {
    return null;
  }
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return null;
  }
}

/**
 * Tokenizes an HTML string in linear time with raw-text script/style protection.
 * @param {string} html
 * @returns {Array<{ type: 'open'|'close'|'text', tag?: string, attrs?: Record<string,string>, selfClosing?: boolean, text?: string }>}
 */
export function tokenizeHtml(html) {
  const tokens = [];
  if (!html) return tokens;

  const len = html.length;
  let i = 0;

  while (i < len) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      if (i < len) {
        tokens.push({ type: "text", text: html.slice(i) });
      }
      break;
    }

    if (lt > i) {
      tokens.push({ type: "text", text: html.slice(i, lt) });
    }

    // HTML comment
    if (html.startsWith("<!--", lt)) {
      const endComment = html.indexOf("-->", lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // Doctype or processing directive
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      const gt = html.indexOf(">", lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    // Closing tag
    if (html[lt + 1] === "/") {
      const gt = html.indexOf(">", lt + 2);
      if (gt === -1) {
        tokens.push({ type: "text", text: html.slice(lt) });
        break;
      }
      const tag = html.slice(lt + 2, gt).trim().split(/\s+/)[0].toLowerCase();
      if (tag) {
        tokens.push({ type: "close", tag });
      }
      i = gt + 1;
      continue;
    }

    // Opening tag (respect quoted attributes when finding '>')
    let cursor = lt + 1;
    let inQuote = null;
    let gt = -1;
    while (cursor < len) {
      const ch = html[cursor];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === ">") {
        gt = cursor;
        break;
      }
      cursor += 1;
    }

    if (gt === -1) {
      tokens.push({ type: "text", text: html.slice(lt) });
      break;
    }

    const inside = html.slice(lt + 1, gt);
    const spaceMatch = inside.match(/^([a-zA-Z][a-zA-Z0-9:-]*)/);
    if (!spaceMatch) {
      // Not a valid tag (e.g., stray "< 5")
      tokens.push({ type: "text", text: "<" });
      i = lt + 1;
      continue;
    }

    const tag = spaceMatch[1].toLowerCase();
    const rest = inside.slice(spaceMatch[0].length);
    const trimmedEnd = rest.trimEnd();
    const selfClosing = VOID_TAGS.has(tag) || trimmedEnd.endsWith("/");
    const attrSlice = trimmedEnd.endsWith("/") ? trimmedEnd.slice(0, -1) : rest;
    const attrs = parseAttributes(attrSlice);

    tokens.push({ type: "open", tag, attrs, selfClosing });
    i = gt + 1;

    // Raw text elements: consume until matching </tag>
    if (RAW_TEXT_TAGS.has(tag) && !selfClosing) {
      const closeRe = RAW_CLOSE_REGEX[tag];
      closeRe.lastIndex = i;
      const match = closeRe.exec(html);
      if (match) {
        if (match.index > i) {
          tokens.push({ type: "text", text: html.slice(i, match.index) });
        }
        tokens.push({ type: "close", tag });
        i = match.index + match[0].length;
      } else {
        if (i < len) {
          tokens.push({ type: "text", text: html.slice(i) });
        }
        i = len;
      }
    }
  }

  return tokens;
}
