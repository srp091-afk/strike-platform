export const MAX_CUSTOM_CODE_LENGTH = 20_000;

export type CustomTagAttributes = Record<string, string>;

export type CustomMetaNode = {
  kind: "meta";
  attrs: CustomTagAttributes;
};

export type CustomLinkNode = {
  kind: "link";
  attrs: CustomTagAttributes;
};

export type CustomStyleNode = {
  kind: "style";
  attrs: CustomTagAttributes;
  css: string;
};

export type CustomScriptNode = {
  kind: "script";
  attrs: CustomTagAttributes;
  src?: string;
  content: string;
};

export type CustomNoscriptNode = {
  kind: "noscript";
  html: string;
};

export type CustomHtmlNode = {
  kind: "html";
  html: string;
};

export type ParsedCustomCode = {
  metas: CustomMetaNode[];
  links: CustomLinkNode[];
  styles: CustomStyleNode[];
  scripts: CustomScriptNode[];
  noscripts: CustomNoscriptNode[];
  htmlBlocks: CustomHtmlNode[];
};

const META_PIXEL_ID_RE = /^\d{5,25}$/;
const GA4_ID_RE = /^[A-Za-z0-9_-]{2,40}$/;
const YANDEX_METRIKA_ID_RE = /^\d{4,15}$/;
const DANGEROUS_META_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function sanitizeMetaPixelId(value: string | undefined | null): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return META_PIXEL_ID_RE.test(trimmed) ? trimmed : "";
}

export function sanitizeGa4Id(value: string | undefined | null): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return GA4_ID_RE.test(trimmed) ? trimmed : "";
}

export function sanitizeYandexMetrikaId(value: string | undefined | null): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return YANDEX_METRIKA_ID_RE.test(trimmed) ? trimmed : "";
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/gi, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
}

function isNameChar(ch: string): boolean {
  return /[A-Za-z0-9_:\-.]/.test(ch);
}

/**
 * Находит конец открывающего HTML-тега `>` с учётом кавычек внутри значений атрибутов.
 * Возвращает индекс символа `>` или `-1`, если тег незакрыт.
 */
function findTagEnd(source: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

/**
 * Разбирает строку атрибутов HTML-тега в объект с ключами в нижнем регистре.
 */
function parseAttributes(rawAttrs: string): CustomTagAttributes {
  const attrs: CustomTagAttributes = {};
  let i = 0;
  const len = rawAttrs.length;

  while (i < len) {
    while (i < len && (isWhitespace(rawAttrs[i]) || rawAttrs[i] === "/")) {
      i += 1;
    }
    if (i >= len) break;

    const nameStart = i;
    while (i < len && isNameChar(rawAttrs[i])) {
      i += 1;
    }
    if (i === nameStart) {
      // Пропускаем неожиданный символ, чтобы не зациклиться на битой разметке.
      i += 1;
      continue;
    }

    const name = rawAttrs.slice(nameStart, i).toLowerCase();
    while (i < len && isWhitespace(rawAttrs[i])) i += 1;

    let value = "";
    if (i < len && rawAttrs[i] === "=") {
      i += 1;
      while (i < len && isWhitespace(rawAttrs[i])) i += 1;
      if (i < len && (rawAttrs[i] === '"' || rawAttrs[i] === "'")) {
        const quote = rawAttrs[i];
        i += 1;
        const valStart = i;
        while (i < len && rawAttrs[i] !== quote) i += 1;
        value = decodeHtmlEntities(rawAttrs.slice(valStart, i));
        if (i < len && rawAttrs[i] === quote) i += 1;
      } else {
        const valStart = i;
        while (i < len && !isWhitespace(rawAttrs[i]) && rawAttrs[i] !== ">") i += 1;
        value = decodeHtmlEntities(rawAttrs.slice(valStart, i));
      }
    }

    if (!DANGEROUS_META_KEYS.has(name)) {
      attrs[name] = value;
    }
  }

  return attrs;
}

function findClosingTag(source: string, tagName: string, fromIndex: number): { start: number; end: number } | null {
  const lower = source.toLowerCase();
  const needle = `</${tagName}`;
  let searchFrom = fromIndex;

  while (searchFrom < source.length) {
    const idx = lower.indexOf(needle, searchFrom);
    if (idx === -1) return null;
    const afterName = idx + needle.length;
    const nextChar = source[afterName];
    if (nextChar === undefined || nextChar === ">" || isWhitespace(nextChar) || nextChar === "/") {
      const closeEnd = source.indexOf(">", afterName);
      if (closeEnd === -1) return { start: idx, end: source.length };
      return { start: idx, end: closeEnd + 1 };
    }
    searchFrom = afterName;
  }

  return null;
}

function readTagName(source: string, index: number): { name: string; afterName: number } | null {
  if (source[index] !== "<") return null;
  let i = index + 1;
  if (i >= source.length || !/[A-Za-z]/.test(source[i])) return null;
  const start = i;
  while (i < source.length && /[A-Za-z0-9-]/.test(source[i])) i += 1;
  return { name: source.slice(start, i).toLowerCase(), afterName: i };
}

/**
 * Последовательный сканер произвольного HTML/JS/CSS-кода (Meta Pixel, GTM, TikTok Pixel,
 * `<meta>` верификации домена, `<link>`, `<style>`, `<noscript>`, виджеты).
 * Комментарии и теги внутри `<script>`/`<style>`/`<noscript>` не вырезаются и не парсятся.
 */
export function parseCustomCode(raw: string | undefined | null): ParsedCustomCode {
  const result: ParsedCustomCode = {
    metas: [],
    links: [],
    styles: [],
    scripts: [],
    noscripts: [],
    htmlBlocks: [],
  };

  if (typeof raw !== "string") return result;
  const source = raw.trim();
  if (!source) return result;

  let cursor = 0;
  let htmlBuffer = "";

  const flushHtmlBuffer = () => {
    const trimmed = htmlBuffer.trim();
    if (trimmed) {
      result.htmlBlocks.push({ kind: "html", html: trimmed });
    }
    htmlBuffer = "";
  };

  while (cursor < source.length) {
    const nextLt = source.indexOf("<", cursor);
    if (nextLt === -1) {
      htmlBuffer += source.slice(cursor);
      break;
    }

    if (nextLt > cursor) {
      htmlBuffer += source.slice(cursor, nextLt);
      cursor = nextLt;
    }

    // HTML-комментарий <!-- ... -->
    if (source.startsWith("<!--", cursor)) {
      const commentEnd = source.indexOf("-->", cursor + 4);
      if (commentEnd === -1) {
        cursor = source.length;
      } else {
        cursor = commentEnd + 3;
      }
      continue;
    }

    const tag = readTagName(source, cursor);
    if (
      tag &&
      (tag.name === "script" ||
        tag.name === "style" ||
        tag.name === "noscript" ||
        tag.name === "meta" ||
        tag.name === "link")
    ) {
      const boundary = source[tag.afterName];
      const validBoundary =
        boundary === undefined || boundary === ">" || boundary === "/" || isWhitespace(boundary);

      if (validBoundary) {
        const tagEnd = findTagEnd(source, tag.afterName);
        if (tagEnd === -1) {
          // Незакрытый тег в конце строки — сохраняем как обычный HTML и выходим.
          htmlBuffer += source.slice(cursor);
          break;
        }

        const rawAttrs = source.slice(tag.afterName, tagEnd);
        const attrs = parseAttributes(rawAttrs);

        if (tag.name === "meta") {
          flushHtmlBuffer();
          if (Object.keys(attrs).length > 0) {
            result.metas.push({ kind: "meta", attrs });
          }
          cursor = tagEnd + 1;
          continue;
        }

        if (tag.name === "link") {
          flushHtmlBuffer();
          if (Object.keys(attrs).length > 0) {
            result.links.push({ kind: "link", attrs });
          }
          cursor = tagEnd + 1;
          continue;
        }

        // Сырые блочные теги: script, style, noscript
        flushHtmlBuffer();
        const isSelfClosing = rawAttrs.trimEnd().endsWith("/");
        const contentStart = tagEnd + 1;

        if (isSelfClosing) {
          if (tag.name === "script") {
            result.scripts.push({
              kind: "script",
              attrs,
              ...(attrs.src ? { src: attrs.src } : {}),
              content: "",
            });
          } else if (tag.name === "style") {
            result.styles.push({ kind: "style", attrs, css: "" });
          } else if (tag.name === "noscript") {
            // пустой self-closing noscript не несёт контента
          }
          cursor = contentStart;
          continue;
        }

        const closing = findClosingTag(source, tag.name, contentStart);
        const inner = closing ? source.slice(contentStart, closing.start) : source.slice(contentStart);
        cursor = closing ? closing.end : source.length;

        if (tag.name === "script") {
          result.scripts.push({
            kind: "script",
            attrs,
            ...(attrs.src ? { src: attrs.src } : {}),
            content: inner,
          });
        } else if (tag.name === "style") {
          result.styles.push({ kind: "style", attrs, css: inner });
        } else if (tag.name === "noscript") {
          const trimmedNoscript = inner.trim();
          if (trimmedNoscript) {
            result.noscripts.push({ kind: "noscript", html: trimmedNoscript });
          }
        }
        continue;
      }
    }

    // Неизвестный тег или одиночный `<` — продвигаем курсор минимум на 1 символ.
    htmlBuffer += source[cursor];
    cursor += 1;
  }

  flushHtmlBuffer();
  return result;
}

/**
 * Извлекает `<meta name="..." content="...">` из кода `<head>` для передачи в Next.js `Metadata.other`.
 * Это гарантирует попадание мета-тега (например, `facebook-domain-verification`) в исходный SSR HTML.
 */
export function extractMetadataOther(rawHeadCode: string | undefined | null): Record<string, string | string[]> {
  const other: Record<string, string | string[]> = {};
  if (!rawHeadCode) return other;

  const { metas } = parseCustomCode(rawHeadCode);
  for (const node of metas) {
    const name = node.attrs.name?.trim();
    const content = node.attrs.content;
    if (!name || content === undefined) continue;
    if (node.attrs.property || node.attrs["http-equiv"]) continue;
    if (DANGEROUS_META_KEYS.has(name.toLowerCase())) continue;

    const existing = other[name];
    if (existing === undefined) {
      other[name] = content;
    } else if (Array.isArray(existing)) {
      existing.push(content);
    } else {
      other[name] = [existing, content];
    }
  }

  return other;
}

export function resolvePublishedCustomCode(site: {
  status?: string;
  published?: { customHeadCode?: string; customFooterCode?: string } | null;
  analytics?: { customHeadCode?: string; customFooterCode?: string; headCode?: string } | null;
}): { headCode: string; footerCode: string } {
  if (site.status !== "published") {
    return { headCode: "", footerCode: "" };
  }

  const legacyHead = site.analytics?.customHeadCode || site.analytics?.headCode || "";
  const legacyFooter = site.analytics?.customFooterCode || "";

  if (site.published) {
    const headCode =
      site.published.customHeadCode !== undefined ? site.published.customHeadCode : legacyHead;
    const footerCode =
      site.published.customFooterCode !== undefined ? site.published.customFooterCode : legacyFooter;
    return {
      headCode: headCode.trim(),
      footerCode: footerCode.trim(),
    };
  }

  return {
    headCode: legacyHead.trim(),
    footerCode: legacyFooter.trim(),
  };
}

/**
 * Детерминированный FNV-1a хеш (32-bit hex) для стабильных DOM-маркеров.
 */
export function hashCustomCode(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
