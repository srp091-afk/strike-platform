import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import * as cheerio from "cheerio";

import { fetchSiteMarkdown } from "@/lib/jina-reader";

const FETCH_BUDGET_MS = 20_000;
const JINA_TIMEOUT_MS = 14_000;
const MIN_FALLBACK_MS = 6_000;
const MAX_TEXT = 9_000;
const MIN_USEFUL = 120;
const MAX_URLS = 2;
const MAX_REDIRECTS = 3;
const MAX_BYTES = 1_500_000;

const EXPLICIT_URL = /(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const BARE_DOMAIN =
  /(?<![\p{L}\p{N}@./_-])(?:[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\.)+(?:[a-z]{2,24})(?:\/[^\s<>"'`]*)?/giu;
const BARE_RF = /(?<![\p{L}\p{N}@./_-])(?:[\p{L}0-9](?:[\p{L}0-9-]{0,62}[\p{L}0-9])?\.)+рф(?:\/[^\s<>"'`]*)?/giu;
const TRAILING_PUNCTUATION = /[.,!?;:)\]}"'»]+$/;
const FILE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif", "pdf", "doc", "docx", "xls", "xlsx", "zip", "mp4", "mp3"]);

export type LinkMemory = {
  url: string;
  ok: boolean;
  text: string;
  reason: string;
};

export function extractChatUrls(text: string) {
  const hits: { index: number; raw: string; explicit: boolean }[] = [];
  for (const match of text.matchAll(EXPLICIT_URL)) {
    hits.push({ index: match.index ?? 0, raw: match[0], explicit: true });
  }
  const occupied = hits.map((hit) => [hit.index, hit.index + hit.raw.length] as const);
  for (const pattern of [BARE_DOMAIN, BARE_RF]) {
    for (const match of text.matchAll(pattern)) {
      const index = match.index ?? 0;
      const overlaps = occupied.some(([start, end]) => index >= start && index < end);
      if (overlaps) continue;
      hits.push({ index, raw: match[0], explicit: false });
    }
  }
  hits.sort((left, right) => left.index - right.index);

  const found: string[] = [];
  for (const hit of hits) {
    const token = (text.slice(hit.index).match(/^[^\s<>"'`]+/)?.[0] ?? hit.raw).replace(TRAILING_PUNCTUATION, "");
    if (!hit.explicit && isBareFilename(token)) continue;
    const normalized = normalizeChatUrl(hit.explicit ? hit.raw : token, hit.explicit);
    if (!normalized || found.includes(normalized)) continue;
    found.push(normalized);
    if (found.length >= MAX_URLS) break;
  }
  return found;
}

function normalizeChatUrl(candidate: string, explicit: boolean) {
  let raw = candidate.replace(TRAILING_PUNCTUATION, "");
  if (!raw) return null;
  if (!explicit && isBareFilename(raw)) return null;
  if (/^www\./i.test(raw)) raw = `https://${raw}`;
  else if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    const href = url.toString();
    if (url.pathname === "/" && !url.search && !url.hash && !raw.endsWith("/")) return href.replace(/\/$/, "");
    return href;
  } catch {
    return null;
  }
}

/** Голое имя файла (`price.pdf`) — не сайт. Ссылка с протоколом или путём сюда не попадает. */
function isBareFilename(raw: string) {
  const path = raw.split(/[?#]/)[0] ?? raw;
  if (path.includes("/")) return false;
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return FILE_EXTENSIONS.has(extension);
}

export function formatLinkBlock(memory: LinkMemory) {
  if (memory.ok) {
    return `[ИЗУЧЕННЫЙ САЙТ КЛИЕНТА: ${memory.url}]\n${memory.text}\n[КОНЕЦ ТЕКСТА САЙТА]`;
  }
  return `[СИСТЕМА: Пользователь прислал ссылку ${memory.url}, но страницу не удалось открыть или она не отдала полезный текст. НЕ выдумывай данные о компании — честно сообщи, что ссылка не открылась, и попроси в 2–3 строчках описать бизнес.]`;
}

export function appendLinkBlock(system: string, memory: LinkMemory | null) {
  if (!memory) return system;
  return `${system.trim()}\n\n${formatLinkBlock(memory)}`;
}

/** Первая ссылка сообщения становится памятью диалога. Без новой ссылки остаётся прежняя страница. */
export async function resolveLinkMemory(userText: string, stored: LinkMemory | null) {
  const urls = extractChatUrls(userText);
  if (urls.length === 0) return stored;
  const url = urls[0]!;
  if (stored?.url === url) return stored;
  const page = await readPageForChat(url);
  if (page.ok) return { url: page.url, ok: true, text: page.text, reason: "" };
  return { url, ok: false, text: "", reason: page.reason };
}

export async function readPageForChat(rawUrl: string): Promise<{ ok: true; url: string; text: string } | { ok: false; url: string; reason: string }> {
  const started = Date.now();
  try {
    const url = await assertPublicUrl(rawUrl);
    const jinaBudget = Math.min(JINA_TIMEOUT_MS, Math.max(1_000, FETCH_BUDGET_MS - (Date.now() - started) - MIN_FALLBACK_MS));
    const jina = await fetchSiteMarkdown(url.toString(), jinaBudget);
    const jinaText = jina.ok ? usefulText(jina.markdown) : "";
    if (jinaText.length >= MIN_USEFUL && !looksBlocked(jinaText)) {
      return { ok: true, url: url.toString(), text: jinaText.slice(0, MAX_TEXT) };
    }

    const left = FETCH_BUDGET_MS - (Date.now() - started);
    const html = left >= MIN_FALLBACK_MS ? await fetchHtmlText(url, left) : null;
    if (html && html.length >= MIN_USEFUL && !looksBlocked(html)) {
      return { ok: true, url: url.toString(), text: html.slice(0, MAX_TEXT) };
    }
    return { ok: false, url: url.toString(), reason: jina.ok ? "Страница не отдала полезный текст" : jina.error };
  } catch {
    return { ok: false, url: rawUrl, reason: "Не удалось загрузить сайт" };
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function usefulText(value: string) {
  const withoutImages = value.replace(/!\[[^\]]*]\([^)]*\)/g, " ");
  const lines = withoutImages.split("\n").filter((line) => {
    const compact = line.replace(/^\s*\*\s*/, "").trim();
    if (!compact) return false;
    if (/^\d{1,2}:\d{2}\s*(am|pm)$/i.test(compact)) return false;
    if (compact.length < 240 && /manage consent|cookie policy|always active|browsing behavior|manage options|manage services|view preferences/i.test(compact)) {
      return false;
    }
    return true;
  });
  const text = lines.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  if (text.length <= MAX_TEXT) return text;
  const head = text.slice(0, 2_200);
  const rest = text.slice(2_200);
  const signal = rest.search(/€|\$|₽|₾|\/\s?day|\/\s?час|цена|стоимость|price/i);
  const from = signal >= 0 ? Math.max(0, signal - 300) : 0;
  const tailStart = Math.max(from, rest.length - 1_800);
  const middleBudget = MAX_TEXT - head.length - 1_800;
  const middle = rest.slice(from, from + Math.max(0, middleBudget));
  const tail = rest.slice(tailStart);
  return `${head}\n${middle}\n${tail}`.slice(0, MAX_TEXT);
}

function looksBlocked(value: string) {
  const sample = value.slice(0, 400).toLowerCase();
  if (/just a moment|cf-browser-verification|attention required|captcha/.test(sample)) return true;
  return value.length < 400 && /access denied|forbidden|enable javascript/.test(sample);
}

function isPrivateAddress(address: string) {
  const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const value = mapped ? mapped[1]! : address.toLowerCase();
  if (isIP(value) === 4) {
    const [a, b] = value.split(".").map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (isIP(value) === 6) {
    return value === "::" || value === "::1" || /^f[cd]/.test(value) || /^fe[89ab]/.test(value);
  }
  return true;
}

async function assertPublicUrl(raw: string) {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("protocol");
  if (url.username || url.password) throw new Error("credentials");
  if (url.port && url.port !== "80" && url.port !== "443") throw new Error("port");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("host");
  }
  const addresses = isIP(host) ? [{ address: host }] : await withTimeout(lookup(host, { all: true }), 3_000);
  if (addresses.length === 0 || addresses.some((item) => isPrivateAddress(item.address))) throw new Error("private");
  return url;
}

async function fetchHtmlText(start: URL, timeoutMs: number) {
  try {
    let url = start;
    let response: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      response = await fetch(url, {
        redirect: "manual",
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        url = await assertPublicUrl(new URL(location, url).toString());
        continue;
      }
      break;
    }
    if (!response?.ok) return null;
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("html") && !type.includes("text/plain")) return null;
    const html = await readLimited(response);
    const $ = cheerio.load(html);
    $("script, style, noscript, svg, iframe, template, nav, footer, form").remove();
    const title = $("title").first().text().replace(/\s+/g, " ").trim();
    const description = $('meta[name="description"]').attr("content")?.replace(/\s+/g, " ").trim() ?? "";
    const body = $("body").text().replace(/\s+/g, " ").trim();
    return [title && `Заголовок: ${title}`, description && `Описание: ${description}`, body].filter(Boolean).join("\n");
  } catch {
    return null;
  }
}

async function readLimited(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}
