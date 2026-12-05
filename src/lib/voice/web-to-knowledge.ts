import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import * as cheerio from "cheerio";

import { fetchSiteMarkdown, normalizeSiteUrl } from "@/lib/jina-reader";
import { getOpenAI } from "@/lib/openai";
import {
  assembleVoicePromptFromBlueprint,
  cleanSiteText,
  deduplicateSubpageText,
  extractMarkdownLinks,
  inspectVoicePromptQuality,
  selectPrioritySubpageLinks,
  stripMarkdownCodeFence,
  type PrioritySubpageCandidate,
  type VoicePromptQualityReport,
  type VoiceSiteBlueprint,
} from "@/lib/voice/web-to-knowledge-utils";

const DEFAULT_BUDGET_MS = 8_000;
const MAX_HTML_BYTES = 1_500_000;
const MAX_REDIRECTS = 3;
const DEFAULT_MAX_SUBPAGES = 3;
const DEFAULT_MAX_TOTAL_CHARS = 24_000;
const HOMEPAGE_BUDGET_CHARS = 14_000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

type ExtractedHtmlPage = {
  url: string;
  title: string;
  description: string;
  bodyText: string;
  links: PrioritySubpageCandidate[];
  contacts: string[];
  structuredFacts: string[];
};

export type SiteKnowledgeResult =
  | {
      ok: true;
      url: string;
      markdown: string;
      pagesFetched: string[];
    }
  | {
      ok: false;
      error: string;
    };

export type VoicePromptGenerationResult =
  | {
      ok: true;
      url: string;
      greeting: string;
      prompt: string;
      pagesFetched: string[];
      quality: VoicePromptQualityReport;
      repaired: boolean;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

function isPrivateAddress(address: string): boolean {
  const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const value = mapped ? mapped[1]! : address.toLowerCase();

  if (isIP(value) === 4) {
    const [a, b] = value.split(".").map(Number) as [number, number, number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (isIP(value) === 6) {
    return value === "::" || value === "::1" || /^f[cd]/.test(value) || /^fe[89ab]/.test(value);
  }
  return true;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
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

async function assertPublicUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Unsupported protocol");
  if (url.username || url.password) throw new Error("Credentials in URL are not allowed");
  if (url.port && url.port !== "80" && url.port !== "443") throw new Error("Unsupported port");

  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Private host");
  }
  const addresses = isIP(host) ? [{ address: host }] : await withTimeout(lookup(host, { all: true }), 2500);
  if (addresses.length === 0 || addresses.some((item) => isPrivateAddress(item.address))) {
    throw new Error("Private address");
  }
  return url;
}

async function readLimitedText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_HTML_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

function extractJsonLdFacts($: cheerio.CheerioAPI): string[] {
  const facts: string[] = [];
  const seen = new Set<string>();
  const addFact = (line: string) => {
    const clean = line.replace(/\s+/g, " ").trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    facts.push(clean);
  };

  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj["@graph"])) {
      walk(obj["@graph"]);
    }

    const typeVal = String(obj["@type"] ?? "");
    if (/Organization|LocalBusiness|HomeAndConstructionBusiness|MedicalClinic|Store|Service/i.test(typeVal)) {
      if (typeof obj.name === "string") addFact(`Организация: ${obj.name}`);
      if (typeof obj.description === "string") addFact(`Описание организации: ${obj.description.slice(0, 350)}`);
      if (typeof obj.telephone === "string") addFact(`Телефон: ${obj.telephone}`);
      if (typeof obj.email === "string") addFact(`Email: ${obj.email}`);
      if (typeof obj.priceRange === "string") addFact(`Ценовой диапазон: ${obj.priceRange}`);
      if (typeof obj.openingHours === "string") addFact(`График работы: ${obj.openingHours}`);
      if (Array.isArray(obj.openingHours)) {
        addFact(`График работы: ${obj.openingHours.filter((x) => typeof x === "string").join(", ")}`);
      }
      if (typeof obj.areaServed === "string") addFact(`География: ${obj.areaServed}`);
      if (obj.address && typeof obj.address === "object") {
        const addr = obj.address as Record<string, unknown>;
        const parts = [addr.addressCountry, addr.addressLocality, addr.streetAddress]
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0);
        if (parts.length > 0) addFact(`Адрес: ${parts.join(", ")}`);
      }
    }

    if (/Question/i.test(typeVal) && typeof obj.name === "string") {
      const answerObj =
        obj.acceptedAnswer && typeof obj.acceptedAnswer === "object"
          ? (obj.acceptedAnswer as Record<string, unknown>)
          : null;
      const answerText = typeof answerObj?.text === "string" ? answerObj.text : "";
      if (answerText) {
        addFact(`FAQ: ${obj.name} — ${answerText.slice(0, 400)}`);
      }
    }

    if (/Offer|Product|Service/i.test(typeVal) && typeof obj.name === "string") {
      const offers = obj.offers && typeof obj.offers === "object" ? (obj.offers as Record<string, unknown>) : null;
      const price = offers?.price ?? obj.price;
      const currency = offers?.priceCurrency ?? obj.priceCurrency ?? "";
      if (price !== undefined && price !== null && String(price).trim()) {
        addFact(`Предложение: ${obj.name} — ${price} ${currency}`.trim());
      }
    }

    if (Array.isArray(obj.mainEntity)) walk(obj.mainEntity);
    if (Array.isArray(obj.itemListElement)) walk(obj.itemListElement);
  };

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text().trim();
    if (!raw) return;
    try {
      walk(JSON.parse(raw));
    } catch {
      // ignore malformed JSON-LD
    }
  });

  return facts.slice(0, 25);
}

function extractDomContacts($: cheerio.CheerioAPI): string[] {
  const contacts: string[] = [];
  const seen = new Set<string>();
  const add = (label: string) => {
    const clean = label.replace(/\s+/g, " ").trim();
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    contacts.push(clean);
  };

  $('a[href^="tel:"], a[href^="mailto:"]').each((_, el) => {
    const href = ($(el).attr("href") ?? "").trim();
    const cleanVal = href.replace(/^(?:tel:|mailto:)/i, "").split("?")[0]?.trim();
    if (cleanVal) {
      add(href.toLowerCase().startsWith("tel:") ? `Телефон: ${cleanVal}` : `Email: ${cleanVal}`);
    }
  });

  $('a[href*="wa.me"], a[href*="whatsapp.com"], a[href*="t.me/"], a[href*="telegram."]').each((_, el) => {
    const href = ($(el).attr("href") ?? "").trim();
    const label = $(el).text().replace(/\s+/g, " ").trim();
    if (/wa\.me|whatsapp/i.test(href)) {
      add(`WhatsApp: ${label || "подключён на сайте"}`);
    } else if (/t\.me|telegram/i.test(href)) {
      add(`Telegram: ${label || "подключён на сайте"}`);
    }
  });

  const footerText = $("footer, [class*='footer'], [id*='footer'], [class*='contact'], [id*='contact']")
    .text()
    .replace(/\s+/g, " ")
    .trim();
  if (footerText) {
    const phoneMatches = footerText.match(/(?:\+?\d[\d\s().-]{7,18}\d)/g) ?? [];
    for (const phone of phoneMatches.slice(0, 3)) {
      add(`Телефон из контактов: ${phone.trim()}`);
    }
  }

  return contacts.slice(0, 10);
}

function extractReadableBodyText($: cheerio.CheerioAPI): string {
  $(
    "script, style, noscript, svg, iframe, template, [aria-hidden='true'], [class*='cookie'], [id*='cookie'], [class*='consent'], [id*='consent']",
  ).remove();

  // Добавляем переносы вокруг структурных тегов, чтобы сохранить заголовки, карточки тарифов, таблицы и FAQ
  $("h1, h2, h3, h4, h5, p, li, tr, dt, dd, section, article, summary, div[class*='card'], div[class*='price']").each(
    (_, el) => {
      $(el).prepend("\n").append("\n");
    },
  );
  $("td, th").each((_, el) => {
    $(el).append(" | ");
  });

  // Убираем чисто навигационные меню после сбора ссылок, чтобы меню не съедало бюджет текста
  $("nav, [role='navigation']").remove();

  const rawBody = $("body").text();
  return cleanSiteText(rawBody);
}

async function fetchDirectHtmlPage(rawUrl: string, timeoutMs: number): Promise<ExtractedHtmlPage | null> {
  if (timeoutMs < 600) return null;
  try {
    let currentUrl = await assertPublicUrl(rawUrl);
    let response: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      response = await fetch(currentUrl, {
        redirect: "manual",
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
        },
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        currentUrl = await assertPublicUrl(new URL(location, currentUrl).toString());
        continue;
      }
      break;
    }

    if (!response || !response.ok) return null;
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.includes("html") && !contentType.includes("text/plain")) return null;

    const html = await readLimitedText(response);
    if (!html || html.length < 100) return null;

    const $ = cheerio.load(html);
    const title = $("title").first().text().replace(/\s+/g, " ").trim();
    const description =
      $('meta[name="description"]').attr("content")?.replace(/\s+/g, " ").trim() ??
      $('meta[property="og:description"]').attr("content")?.replace(/\s+/g, " ").trim() ??
      "";

    const links: PrioritySubpageCandidate[] = [];
    $("a[href]").each((_, el) => {
      const href = ($(el).attr("href") ?? "").trim();
      if (!href || href.startsWith("#") || /^(?:mailto:|tel:|javascript:|data:)/i.test(href)) return;
      const label = ($(el).text() || $(el).attr("aria-label") || $(el).attr("title") || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 100);
      links.push({ url: href, label });
    });

    const contacts = extractDomContacts($);
    const structuredFacts = extractJsonLdFacts($);
    const bodyText = extractReadableBodyText($);

    return {
      url: currentUrl.toString(),
      title,
      description,
      bodyText,
      links,
      contacts,
      structuredFacts,
    };
  } catch {
    return null;
  }
}

/**
 * Глубоко извлекает факты с главной страницы и 1–3 ключевых внутренних разделов (цены, услуги, FAQ, контакты)
 * в пределах жёсткого общего бюджета времени (по умолчанию 8 сек).
 */
export async function extractSiteKnowledge(
  rawUrl: string,
  options?: { budgetMs?: number; maxSubpages?: number; maxTotalChars?: number },
): Promise<SiteKnowledgeResult> {
  const normalized = normalizeSiteUrl(rawUrl);
  if (!normalized) return { ok: false, error: "Некорректный адрес сайта." };

  const budgetMs = options?.budgetMs ?? DEFAULT_BUDGET_MS;
  const maxSubpages = options?.maxSubpages ?? DEFAULT_MAX_SUBPAGES;
  const maxTotalChars = options?.maxTotalChars ?? DEFAULT_MAX_TOTAL_CHARS;
  const startedAt = Date.now();
  const remainingMs = () => Math.max(0, budgetMs - (Date.now() - startedAt));

  let homeUrl = normalized;
  let homeTitle = "";
  let homeDescription = "";
  let homeText = "";
  let homeLinks: PrioritySubpageCandidate[] = [];
  let contacts: string[] = [];
  let structuredFacts: string[] = [];
  const pagesFetched: string[] = [];

  const directHome = await fetchDirectHtmlPage(normalized, Math.min(3_500, remainingMs()));
  if (directHome) {
    homeUrl = directHome.url;
    homeTitle = directHome.title;
    homeDescription = directHome.description;
    homeText = directHome.bodyText;
    homeLinks = directHome.links;
    contacts = directHome.contacts;
    structuredFacts = directHome.structuredFacts;
  }

  // Если прямой HTML не сработал или страница SPA с минимальным текстом (< 900 символов) — пробуем Jina Reader
  if (homeText.length < 900 && remainingMs() >= 1_800) {
    const jina = await fetchSiteMarkdown(homeUrl, Math.min(5_500, remainingMs()));
    if (jina.ok) {
      const cleanedJina = cleanSiteText(jina.markdown);
      if (cleanedJina.length > homeText.length) {
        homeText = cleanedJina;
        homeUrl = jina.url;
        const mdLinks = extractMarkdownLinks(jina.markdown, homeUrl);
        if (mdLinks.length > 0) {
          homeLinks = [...homeLinks, ...mdLinks];
        }
      }
    }
  }

  if (homeText.length < 40 && structuredFacts.length === 0) {
    return { ok: false, error: "Сайт недоступен или не вернул читаемого контента." };
  }

  pagesFetched.push(homeUrl);

  const seenLines = new Set<string>();
  for (const line of homeText.split("\n")) {
    const key = line.trim().replace(/\s+/g, " ").toLowerCase();
    if (key.length >= 10) seenLines.add(key);
  }

  const subpageUrls = selectPrioritySubpageLinks(homeLinks, homeUrl, maxSubpages);
  const subpageBlocks: string[] = [];

  if (subpageUrls.length > 0 && remainingMs() >= 1_500) {
    const subTimeout = Math.min(3_500, remainingMs());
    const settled = await Promise.allSettled(
      subpageUrls.map((subUrl) => fetchDirectHtmlPage(subUrl, subTimeout)),
    );

    const emptySubUrls: string[] = [];
    for (let idx = 0; idx < settled.length; idx += 1) {
      const outcome = settled[idx]!;
      const subUrl = subpageUrls[idx]!;
      if (outcome.status !== "fulfilled" || !outcome.value) {
        emptySubUrls.push(subUrl);
        continue;
      }
      const page = outcome.value;
      if (page.contacts.length > 0) {
        for (const c of page.contacts) {
          if (!contacts.includes(c)) contacts.push(c);
        }
      }
      if (page.structuredFacts.length > 0) {
        for (const f of page.structuredFacts) {
          if (!structuredFacts.includes(f)) structuredFacts.push(f);
        }
      }
      const uniqueBody = deduplicateSubpageText(page.bodyText, seenLines);
      if (uniqueBody.length >= 150) {
        pagesFetched.push(page.url);
        let pathname = page.url;
        try {
          pathname = new URL(page.url).pathname;
        } catch {
          // keep full url
        }
        const label = page.title ? `${page.title} (${pathname})` : pathname;
        subpageBlocks.push(`=== РАЗДЕЛ САЙТА: ${label} ===\n${uniqueBody.slice(0, 4_500)}`);
      } else {
        emptySubUrls.push(subUrl);
      }
    }

    // Если SPA-подстраницы отдали пустой HTML, пробуем догрузить самую приоритетную через Jina при остатке времени
    if (subpageBlocks.length === 0 && emptySubUrls.length > 0 && remainingMs() >= 2_000) {
      const jinaSub = await fetchSiteMarkdown(emptySubUrls[0]!, Math.min(3_000, remainingMs()));
      if (jinaSub.ok) {
        const uniqueBody = deduplicateSubpageText(cleanSiteText(jinaSub.markdown), seenLines);
        if (uniqueBody.length >= 150) {
          pagesFetched.push(jinaSub.url);
          subpageBlocks.push(`=== РАЗДЕЛ САЙТА: ${jinaSub.url} ===\n${uniqueBody.slice(0, 4_500)}`);
        }
      }
    }
  }

  const sections: string[] = [];
  const homeHeader = [
    `=== ГЛАВНАЯ СТРАНИЦА (${homeUrl}) ===`,
    homeTitle ? `Заголовок: ${homeTitle}` : "",
    homeDescription ? `Описание: ${homeDescription}` : "",
    homeText.slice(0, HOMEPAGE_BUDGET_CHARS),
  ]
    .filter(Boolean)
    .join("\n");
  sections.push(homeHeader);

  const metaLines = [...new Set([...structuredFacts, ...contacts])].slice(0, 25);
  if (metaLines.length > 0) {
    sections.push(`=== КОНТАКТЫ И СТРУКТУРИРОВАННЫЕ ДАННЫЕ ===\n${metaLines.join("\n")}`);
  }

  let assembled = sections.join("\n\n");
  for (const block of subpageBlocks) {
    if (assembled.length >= maxTotalChars) break;
    const room = maxTotalChars - assembled.length - 2;
    if (room < 200) break;
    assembled += `\n\n${block.slice(0, room)}`;
  }

  return {
    ok: true,
    url: homeUrl,
    markdown: assembled.slice(0, maxTotalChars).trim(),
    pagesFetched,
  };
}

const VOICE_GENERATOR_SYSTEM_PROMPT = `Ты — ведущий архитектор голосовых ИИ-агентов (Speech & Voice Prompt Engineer). По материалам сайта верни ТОЛЬКО валидный JSON-объект (без markdown-обёрток) с 24 полями для сборки эталонной голосовой инструкции.

ЖЁСТКИЕ ПРАВИЛА ДЛЯ КАЖДОГО ПОЛЯ:
1. ТОЛЬКО ВТОРОЕ ЛИЦО: пиши от 2-го лица («Ты — живой голосовой консультант компании ...», «Спроси...», «Объясни...», «Попроси...»), никогда в 3-м лице («ассистент выполняет», «бот отвечает»).
2. НОЛЬ КВАДРАТНЫХ СКОБОК: ни в одном поле не должно быть [...] вроде [сумма прописью] или [Название]. Если точных цен, сроков, графика или имени менеджера нет на сайте — сформулируй естественное рабочее правило без скобок («точные цены рассчитываются индивидуально после замера и уточнения параметров», «график работы уточняется при подтверждении звонка менеджером»).
3. НИКАКОГО ВЫМЫСЛА: не придумывай несуществующие ограничения в «kbExclusions» — если сайт не перечисляет, от чего компания отказывается, укажи честную рабочую рамку («не берём задачи вне профиля компании и не называем окончательную смету вслепую без понимания параметров объекта»).
4. АДАПТАЦИЯ ВЕБ-МЕХАНИК ПОД ГОЛОС: запрещено переносить фразы «пройдите тест», «пройдите квиз», «нажмите на кнопку», «заполните форму» — вместо этого описывай живой голосовой сбор параметров и передачу специалисту на расчёт или осмотр.
5. ВСЕ ЧИСЛА И ТЕЛЕФОНЫ ПРОПИСЬЮ: в полях «spokenNumberExamples», «funnelPhoneExample» и во всех полях «kb*» записывай ВСЕ суммы, проценты, сроки, метражи, годы, часы работы и телефоны СЛОВАМИ («от сорока до шестидесяти пяти квадратных метров», «за девяносто дней», «гарантия два года», «с девяти до семнадцати ежедневно», «плюс девятьсот девяносто пять, пятьсот девяносто пять, ноль тридцать семь, шестьсот девяносто пять»). Знак «+» в телефоне пиши словом «плюс», без цифр и без знаков «$», «€», «₽», «%», «м²», «09:00».
6. БЕЗ MARKDOWN И СЛЭШЕЙ: никаких #, **, списков и слэшей между словами (пиши «работ и гарантий», «белый и зелёный каркас»).
7. МАКСИМУМ ФАКТОВ В БАЗЕ ЗНАНИЙ: перенеси ВСЕ реальные детали сайта — каждое состояние объекта, каждый тариф и класс с описанием, диапазоны площадей, варианты дизайн-проекта, технологии, показатели, гарантии, реальные телефоны, почту и мессенджеры.

СХЕМА JSON (все поля обязательны, непустые строки):
{
  "greeting": "1–2 живых предложения стартового приветствия с реальным названием компании и одним простым вопросом.",
  "companyName": "Реальное название компании с сайта",
  "roleParagraph": "Ты — живой голосовой консультант компании <название>. Подробно кто мы, чем занимаемся, для кого и в каком регионе, и цель звонка за 2–3 реплики.",
  "toneParagraph": "Характер подачи голоса под нишу (как опытный старший менеджер) и запрет на канцелярит и штампы колл-центров с 2–3 примерами.",
  "spokenNumberExamples": "2–3 конкретных примера чисел, площадей, сроков или цен из этого бизнеса словами в кавычках.",
  "nicheTaboos": "1–2 конкретных нишевых запрета для данного бизнеса от 2-го лица (например, запрещено обещать точную смету до осмотра инженера или навязывать лишние услуги).",
  "funnelStage1": "Конкретная логика 1-го шага под эту нишу (какой первый параметр уточнить у собеседника).",
  "funnelStage2": "Конкретная логика 2-го шага под эту нишу (какие масштаб, класс, проект или сроки уточнить одним вопросом + вежливый выход, если запрос не по профилю).",
  "funnelStage3": "Конкретная логика 3-го шага: в одном предложении показать решение с реальными плюсами с сайта, предложить целевой шаг (осмотр, расчёт, консультацию) и попросить имя и телефон.",
  "funnelPhoneExample": "Пример сверки номера группами цифр словами под код страны бизнеса (например: «Давайте сверим, плюс девятьсот девяносто пять, пятьсот девяносто пять, ноль тридцать семь, шестьсот девяносто пять — всё верно?»).",
  "funnelStage4AfterConfirm": "Инструкция от 2-го лица без кавычек со строчной буквы, что сделать после подтверждения номера (например: «поблагодари собеседника по имени, скажи, что инженер скоро свяжется, и тепло попрощайся без новых вопросов»).",
  "funnelCostAtStart": "Инструкция от 2-го лица: как ответить на «Сколько стоит» в самом начале — дать ориентир из Базы знаний или объяснить факторы цены с сайта в 1 предложении и мягко вернуть одним вопросом к уточнению задачи.",
  "kbCompanyAndProfile": "Подробное описание компании, профиля, позиционирования и опыта с сайта словами.",
  "kbServicesAndPrices": "Максимально подробно ВСЕ услуги, расшифровку каждого класса или тарифа, все состояния объектов, варианты дизайн-проекта, диапазоны площадей и цены словами (либо честное правило расчёта, если точных цен нет).",
  "kbTimelineAndFormat": "Подробно сроки, этапы работ, порядок оплаты, формат взаимодействия словами.",
  "kbBenefitsAndGuarantees": "Подробно все преимущества, стандарты качества, технологии, опыт, число реализованных проектов и гарантии с сайта словами.",
  "kbGeographyAndHours": "Города, регионы работы и график работы словами.",
  "kbSpecialistsAndContacts": "Кто именно и в каком канале связывается с клиентом после заявки, плюс реальные телефоны словами (без знака + и цифр), email и мессенджеры с сайта.",
  "kbExclusions": "Что компания не делает по фактам сайта или честная рабочая рамка без выдумок.",
  "objectionExpensive": "Инструкция агенту от 2-го лица (не прямая цитата): как отреагировать на «Дорого» с опорой на реальные гарантии и выгоды компании с сайта и предложить подобрать вариант со специалистом.",
  "objectionJustAsking": "Инструкция агенту от 2-го лица: как мягко отреагировать на «Я просто спросить» или «Надо подумать» без давления и предложить отправить ориентир расчёта или примеры работ.",
  "objectionWhatsapp": "Инструкция агенту от 2-го лица: согласиться передать запрос на отправку материалов в мессенджер, попросить номер телефона со сверкой цифр вслух и зафиксировать через notify_manager.",
  "objectionHumanManager": "Инструкция агенту от 2-го лица: сразу подтвердить передачу заявки профильному специалисту, уточнить имя и телефон со сверкой цифр и зафиксировать через notify_manager.",
  "objectionIsRobot": "Инструкция агенту от 2-го лица: честно и легко ответить, что ты голосовой ассистент компании, помочь по условиям и вернуться к вопросу клиента."
}`;

async function runVoiceBlueprintCompletion(
  messages: Array<{ role: "system" | "user"; content: string }>,
  temperature: number,
): Promise<VoiceSiteBlueprint | null> {
  const completion = await getOpenAI().chat.completions.create({
    model: "gpt-4o",
    temperature,
    max_tokens: 3500,
    response_format: { type: "json_object" },
    messages,
  });
  const raw = stripMarkdownCodeFence(completion.choices[0]?.message?.content ?? "");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as VoiceSiteBlueprint;
  } catch {
    return null;
  }
}

/**
 * Генерирует эталонную голосовую инструкцию и стартовое приветствие по URL сайта
 * с глубоким парсингом дочерних разделов и программной проверкой/доочисткой качества.
 */
export async function generateVoicePromptFromSite(rawUrl: string): Promise<VoicePromptGenerationResult> {
  const site = await extractSiteKnowledge(rawUrl);
  if (!site.ok) {
    return { ok: false, status: 422, error: site.error };
  }

  try {
    let blueprint = await runVoiceBlueprintCompletion(
      [
        { role: "system", content: VOICE_GENERATOR_SYSTEM_PROMPT },
        {
          role: "user",
          content: `Проанализируй материалы сайта ниже и заполни JSON-объект VoiceSiteBlueprint максимально подробно по всем требованиям.\n\n${site.markdown}`,
        },
      ],
      0.25,
    );

    if (!blueprint) {
      return { ok: false, status: 502, error: "Модель не вернула структурированную инструкцию." };
    }

    let assembled = assembleVoicePromptFromBlueprint(blueprint);
    let quality = inspectVoicePromptQuality(assembled.prompt, assembled.greeting);
    let repaired = false;

    if (!quality.ok) {
      const repairedBlueprint = await runVoiceBlueprintCompletion(
        [
          { role: "system", content: VOICE_GENERATOR_SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              "Исправь JSON-объект так, чтобы устранить ВСЕ перечисленные ниже замечания, сохранив при этом максимум конкретных фактов с сайта (все состояния, тарифы и классы, сроки, гарантии, телефоны словами).",
              "",
              `ЗАМЕЧАНИЯ К ИСПРАВЛЕНИЮ:\n${quality.issues.map((item, idx) => `${idx + 1}. ${item}`).join("\n")}`,
              "",
              `МАТЕРИАЛЫ САЙТА:\n${site.markdown.slice(0, 14_000)}`,
              "",
              `ТЕКУЩИЙ JSON ДЛЯ ИСПРАВЛЕНИЯ:\n${JSON.stringify(blueprint, null, 2)}`,
            ].join("\n"),
          },
        ],
        0.2,
      );

      if (repairedBlueprint) {
        const repairedAssembled = assembleVoicePromptFromBlueprint(repairedBlueprint);
        const repairedQuality = inspectVoicePromptQuality(repairedAssembled.prompt, repairedAssembled.greeting);
        if (repairedQuality.ok || repairedQuality.issues.length <= quality.issues.length) {
          blueprint = repairedBlueprint;
          assembled = repairedAssembled;
          quality = repairedQuality;
          repaired = true;
        }
      }
    }

    return {
      ok: true,
      url: site.url,
      greeting: assembled.greeting,
      prompt: assembled.prompt,
      pagesFetched: site.pagesFetched,
      quality,
      repaired,
    };
  } catch (error) {
    console.error("[voice web-to-knowledge]", error instanceof Error ? error.message : error);
    return { ok: false, status: 502, error: "Не удалось составить голосовую инструкцию по сайту." };
  }
}
