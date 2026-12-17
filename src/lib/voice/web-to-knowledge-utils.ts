import { resolveKnownVoiceGender } from "@/lib/voice/fillers";

export type PrioritySubpageCandidate = {
  url: string;
  label: string;
};

export type VoicePromptPersonaOptions = {
  voiceId?: string;
  voiceGender?: "female" | "male" | "neutral";
  agentName?: string;
  maxSubpages?: number;
};

export type VoicePromptQualityStats = {
  placeholderCount: number;
  hasSecondPerson: boolean;
  hasNotifyManager: boolean;
  hasPhoneVerification: boolean;
  hasAddressRule: boolean;
  hasNameAntiSpam: boolean;
  hasTwoOptionClosing: boolean;
  hasTwoRefusalRule: boolean;
  hasAnswerFollowupRule: boolean;
  missingSections: string[];
  missingKbBlocks: string[];
  missingObjections: string[];
  webCtaLeaks: string[];
  markdownIssues: string[];
  rawDigitsInKb: string[];
  rawEmailsOrDomains: string[];
  rawTechTerms: string[];
  rolePronounLeaks: string[];
};

const TECHNICAL_NAME_WORDS =
  /(?:агент|бот|ассистент|консультант|квалификатор|администратор|брокер|менеджер|мастер|при[её]мщик|голосовой|новый|тест|компани|сервис|клиник|ремонт|авто|школ|продаж|заявок|gomasters|strike|\bai\b|\bvoice\b|\bbot\b|\bagent\b|\bdemo\b|\bassistant\b|\bsupport\b)/i;

export function resolveVoicePromptGender(options?: VoicePromptPersonaOptions): "female" | "male" | "neutral" {
  if (options?.voiceGender === "female" || options?.voiceGender === "male") {
    return options.voiceGender;
  }
  return resolveKnownVoiceGender(options?.voiceId);
}

export function extractHumanPersonaName(agentName?: string): string | null {
  const clean = (agentName ?? "").replace(/\s+/g, " ").trim();
  if (!clean || clean.length < 2 || clean.length > 36) return null;
  if (/[\d@#$%^&*()_+=\[\]{}|\\/<>]/.test(clean)) return null;
  if (TECHNICAL_NAME_WORDS.test(clean)) return null;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 2) return null;
  if (!words.every((w) => /^[А-ЯЁA-Z][а-яёa-z-]{1,18}$/.test(w))) return null;
  return clean;
}

export type VoicePromptQualityReport = {
  ok: boolean;
  issues: string[];
  stats: VoicePromptQualityStats;
};

const TRACKING_QUERY_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "gclid",
  "yclid",
  "_openstat",
  "ref",
]);

const SKIP_EXTENSIONS =
  /\.(?:jpg|jpeg|png|svg|webp|gif|ico|pdf|doc|docx|xls|xlsx|zip|rar|mp4|mp3|wav|ogg|css|js|mjs|woff|woff2|ttf|eot|xml|json)$/i;

const SKIP_PATH_PATTERNS =
  /\/(?:privacy|policy|terms|oferta|offer|login|signin|sign-in|signup|sign-up|register|cart|checkout|wp-admin|wp-login|cookie|cookies|legal|gdpr|sitemap|feed)(?:\/|$|\.)/i;

function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

function normalizeCandidateUrl(raw: string, baseUrl: string): string | null {
  try {
    const base = new URL(baseUrl);
    const resolved = new URL(raw.trim(), base);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;
    if (normalizeHost(resolved.hostname) !== normalizeHost(base.hostname)) return null;
    resolved.hash = "";
    for (const key of [...resolved.searchParams.keys()]) {
      if (TRACKING_QUERY_PARAMS.has(key.toLowerCase()) || key.toLowerCase().startsWith("utm_")) {
        resolved.searchParams.delete(key);
      }
    }
    const pathname = resolved.pathname.replace(/\/+$/, "") || "/";
    resolved.pathname = pathname;
    return resolved.toString();
  } catch {
    return null;
  }
}

type SubpageTier = "prices" | "services" | "faq" | "about";

function scoreSubpageCandidate(
  normalizedUrl: string,
  label: string,
): { tier: SubpageTier; score: number } | null {
  let pathname = "";
  try {
    pathname = new URL(normalizedUrl).pathname.toLowerCase();
  } catch {
    return null;
  }

  if (SKIP_EXTENSIONS.test(pathname) || SKIP_PATH_PATTERNS.test(pathname)) {
    return null;
  }

  const combined = `${pathname} ${label.toLowerCase()}`;

  if (
    /(?:price|pricing|tarif|stoimost|ceny|cost|paket|package|calc)/i.test(pathname) ||
    /(?:цен|прайс|тариф|стоимост|пакет|класс|price|pricing|rate)/i.test(combined)
  ) {
    return { tier: "prices", score: 100 };
  }

  if (
    /(?:service|uslug|remont|design|catalog|product|turnkey|pod-klyuch|solution)/i.test(pathname) ||
    /(?:услуг|ремонт|дизайн|каталог|направлен|под ключ|service|work)/i.test(combined)
  ) {
    return { tier: "services", score: 85 };
  }

  if (
    /(?:faq|vopros|question|garant|warranty|etap|process|how)/i.test(pathname) ||
    /(?:вопрос|faq|гарант|этап|как мы работ|process|warranty)/i.test(combined)
  ) {
    return { tier: "faq", score: 70 };
  }

  if (
    /(?:contact|kontakt|about|o-nas|company)/i.test(pathname) ||
    /(?:контакт|о нас|о компан|contact|about)/i.test(combined)
  ) {
    return { tier: "about", score: 55 };
  }

  return null;
}

/**
 * Очищает текст страницы от шума (картинок markdown, cookie-баннеров, таймстампов),
 * сохраняя заголовки, услуги, цены, сроки, гарантии, FAQ и контакты.
 */
export function cleanSiteText(raw: string): string {
  const withoutImages = raw.replace(/!\[[^\]]*]\([^)]*\)/g, " ");
  const normalized = withoutImages.replace(/\r\n?/g, "\n");
  const lines: string[] = [];
  let prevCompact = "";
  for (const line of normalized.split("\n")) {
    const compact = line.replace(/^\s*[-*•]\s*/, "").trim();
    if (!compact) continue;
    if (/^\d{1,2}:\d{2}\s*(?:am|pm)?$/i.test(compact)) continue;
    if (
      compact.length < 260 &&
      /(?:manage consent|cookie policy|always active|browsing behavior|manage options|manage services|view preferences|accept all cookies|we use cookies|используем?\s+(?:файлы\s+)?cookie|согласие на обработку персональных|принять все|настроить cookie)/i.test(
        compact,
      )
    ) {
      continue;
    }
    const lower = compact.toLowerCase();
    if (compact.length <= 35 && lower === prevCompact) {
      continue;
    }
    prevCompact = lower;
    lines.push(compact);
  }

  return lines
    .join("\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * Извлекает ссылки вида `[label](href)` из Markdown (для SPA-страниц через Jina Reader).
 */
export function extractMarkdownLinks(markdown: string, baseUrl: string): PrioritySubpageCandidate[] {
  const results: PrioritySubpageCandidate[] = [];
  const pattern = /(?<!!)\[([^\]\n]{1,120})\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (const match of markdown.matchAll(pattern)) {
    const label = (match[1] ?? "").replace(/\s+/g, " ").trim();
    const href = (match[2] ?? "").trim();
    if (!href || href.startsWith("#") || /^(?:mailto:|tel:|javascript:|data:)/i.test(href)) continue;
    try {
      const resolved = new URL(href, baseUrl).toString();
      results.push({ url: resolved, label });
    } catch {
      // ignore invalid URL
    }
  }
  return results;
}

/**
 * Выбирает 1–3 приоритетные внутренние страницы (цены, услуги, FAQ, контакты) того же домена.
 */
export function selectPrioritySubpageLinks(
  candidates: PrioritySubpageCandidate[],
  homepageUrl: string,
  maxLinks = 3,
): string[] {
  if (maxLinks <= 0) return [];
  const homeNormalized = normalizeCandidateUrl(homepageUrl, homepageUrl);
  const scoredByUrl = new Map<string, { url: string; tier: SubpageTier; score: number }>();

  for (const candidate of candidates) {
    const normalized = normalizeCandidateUrl(candidate.url, homepageUrl);
    if (!normalized || normalized === homeNormalized) continue;
    const scored = scoreSubpageCandidate(normalized, candidate.label);
    if (!scored) continue;

    const existing = scoredByUrl.get(normalized);
    if (!existing || scored.score > existing.score) {
      scoredByUrl.set(normalized, { url: normalized, tier: scored.tier, score: scored.score });
    }
  }

  const allScored = [...scoredByUrl.values()].sort((a, b) => b.score - a.score);
  const selected: string[] = [];
  const usedTiers = new Set<SubpageTier>();

  // Сначала берём по одной лучшей странице из разных категорий (цены, услуги, FAQ, контакты)
  for (const item of allScored) {
    if (selected.length >= maxLinks) break;
    if (!usedTiers.has(item.tier)) {
      usedTiers.add(item.tier);
      selected.push(item.url);
    }
  }

  // Если слоты остались, добираем по убыванию приоритета
  for (const item of allScored) {
    if (selected.length >= maxLinks) break;
    if (!selected.includes(item.url)) {
      selected.push(item.url);
    }
  }

  return selected;
}

/**
 * Удаляет дублирующиеся строки навигации/футера с подстраниц, чтобы в контекст шли только новые факты.
 */
export function deduplicateSubpageText(subpageText: string, seenLines: Set<string>): string {
  const unique: string[] = [];
  for (const rawLine of subpageText.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const key = line.replace(/\s+/g, " ").toLowerCase();
    if (key.length >= 10 && seenLines.has(key)) {
      continue;
    }
    if (key.length >= 10) {
      seenLines.add(key);
    }
    unique.push(line);
  }
  return unique.join("\n").trim();
}

export function stripMarkdownCodeFence(value: string): string {
  return value
    .trim()
    .replace(/^```(?:markdown|text|md|html)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

/**
 * Разбирает структурированный ответ генератора с разделителями `===GREETING===` и `===PROMPT===`.
 */
export function parseVoiceGenerationOutput(raw: string): { greeting: string; prompt: string } {
  const cleaned = stripMarkdownCodeFence(raw);
  const greetingMatch = cleaned.match(/===GREETING===\s*([\s\S]*?)\s*===PROMPT===/i);
  if (greetingMatch) {
    const greeting = (greetingMatch[1] ?? "").replace(/\s+/g, " ").trim();
    const promptIndex = cleaned.search(/===PROMPT===/i);
    const prompt = stripMarkdownCodeFence(cleaned.slice(promptIndex + "===PROMPT===".length));
    return { greeting, prompt };
  }

  const onlyPrompt = cleaned.replace(/^===PROMPT===\s*/i, "").trim();
  return { greeting: "", prompt: onlyPrompt };
}

const REQUIRED_SECTIONS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "РОЛЬ, ЦЕЛЬ И АНТИ-ШАБЛОННОСТЬ", pattern: /^РОЛЬ,\s*ЦЕЛЬ\s+И\s+АНТИ-ШАБЛОННОСТЬ/m },
  { label: "ПРАВИЛА УСТНОЙ РЕЧИ И ОРФОЭПИИ", pattern: /^ПРАВИЛА\s+УСТНОЙ\s+РЕЧИ\s+И\s+ОРФОЭПИИ/m },
  { label: "РАСПОЗНАВАНИЕ РЕЧИ (STT)", pattern: /^РАСПОЗНАВАНИЕ\s+РЕЧИ/m },
  { label: "СТРОГИЕ ЗАПРЕТЫ", pattern: /^СТРОГИЕ\s+ЗАПРЕТЫ/m },
  { label: "ПОШАГОВАЯ ВОРОНКА", pattern: /^ПОШАГОВАЯ\s+ВОРОНКА/m },
  { label: "БАЗА ЗНАНИЙ", pattern: /^БАЗА\s+ЗНАНИЙ/m },
  { label: "ОТРАБОТКА ТИПОВЫХ ВОЗРАЖЕНИЙ И СИТУАЦИЙ", pattern: /^ОТРАБОТКА\s+ТИПОВЫХ\s+ВОЗРАЖЕНИЙ/m },
];

const REQUIRED_KB_BLOCKS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "Компания и профиль", pattern: /Компания\s+и\s+профиль/i },
  { label: "Основные услуги и стартовые цены", pattern: /Основные\s+услуги/i },
  { label: "Сроки выполнения и формат работы", pattern: /Сроки\s+(?:выполнения|и\s+формат)/i },
  { label: "Преимущества и гарантии", pattern: /Преимущества\s+и\s+гарантии/i },
  { label: "География и график работы", pattern: /География\s+и\s+график/i },
  { label: "Специалисты и контакты для передачи", pattern: /Специалисты\s+и\s+контакты/i },
  { label: "Что не делаем", pattern: /Что\s+не\s+делаем/i },
];

const REQUIRED_OBJECTIONS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "Дорого", pattern: /Дорого/i },
  { label: "Я просто спросить / Надо подумать", pattern: /(?:просто\s+спросить|подумать|подумаю)/i },
  { label: "Скиньте в WhatsApp / КП", pattern: /(?:WhatsApp|мессенджер|коммерческое)/i },
  { label: "Позовите живого менеджера", pattern: /жив(?:ого|ым)\s+менеджер/i },
  { label: "Ты робот или ИИ?", pattern: /(?:робот|искусственный\s+интеллект)/i },
  { label: "Сейчас неудобно говорить", pattern: /неудобно\s+говорить/i },
  { label: "Хочу посоветоваться", pattern: /посоветоваться/i },
];

const THIRD_PERSON_PATTERNS =
  /(?:ассистент\s+(?:выполняет|консультирует|должен|помогает|отвечает|ведет|ведёт)|голосовой\s+(?:ассистент|консультант|бот)\s+(?:должен|помогает|выполняет|отвечает)|бот\s+отвечает|роль\s+ассистента\s*[—:-])/i;

const WEB_CTA_PATTERNS =
  /(?:пройдите\s+(?:тест|квиз)|пройти\s+(?:тест|квиз)|нажмите\s+на\s+кнопк|заполните\s+форму|оставьте\s+заявку\s+на\s+сайте|перейдите\s+по\s+ссылке)/gi;

const PROHIBITION_LINE_PATTERN =
  /(?:запрещ|не\s+говори|не\s+произноси|не\s+читай|никогда\s+не|не\s+переноси|не\s+используй|вместо\s+этого)/i;

function extractSection(text: string, startPattern: RegExp): string {
  const startMatch = text.match(startPattern);
  if (!startMatch || startMatch.index === undefined) return "";
  const afterStart = text.slice(startMatch.index + startMatch[0].length);
  const nextHeading = afterStart.search(/\n[А-ЯЁA-Z][А-ЯЁA-Z0-9 ,():—-]{6,}(?:\n|$)/);
  return nextHeading === -1 ? afterStart : afterStart.slice(0, nextHeading);
}

/**
 * Проверяет сгенерированную голосовую инструкцию (и greeting) на отсутствие `[плейсхолдеров]`,
 * 2-е лицо, пол речи, обращение «Вы/ты», анти-спам именем, 2-вариантное закрытие, правило двух отказов,
 * отсутствие слияния вопросов в воронке, веб-CTA, markdown-разметки, цифр и сырых email/доменов.
 */
export function inspectVoicePromptQuality(
  prompt: string,
  greeting?: string,
  options?: { expectedGender?: "female" | "male" | "neutral" },
): VoicePromptQualityReport {
  const issues: string[] = [];

  const promptPlaceholders = prompt.match(/\[[^\]\n]{1,120}\]/g) ?? [];
  const greetingPlaceholders = greeting ? greeting.match(/\[[^\]\n]{1,120}\]/g) ?? [] : [];
  const allPlaceholders = [...promptPlaceholders, ...greetingPlaceholders];
  if (allPlaceholders.length > 0) {
    issues.push(`Найдены незаполненные плейсхолдеры: ${allPlaceholders.slice(0, 5).join(", ")}`);
  }

  const roleSection = extractSection(prompt, /^РОЛЬ,\s*ЦЕЛЬ\s+И\s+АНТИ-ШАБЛОННОСТЬ/m);
  const hasSecondPerson = /(?:^|\s)Ты(?:\s|—|,)/m.test(roleSection || prompt) && !THIRD_PERSON_PATTERNS.test(prompt);
  if (!hasSecondPerson) {
    issues.push("Инструкция должна быть написана строго от 2-го лица («Ты — ...»), без 3-го лица.");
  }

  const roleOutsideQuotes = (roleSection || "").replace(/«[^»]*»/g, " ");
  const rolePronounLeaks =
    roleOutsideQuotes.match(
      /(?:помочь|подобрать|рассчитать|предложить)\s+вам(?![а-яё])|(?<![а-яё])для\s+вас(?![а-яё])|(?<![а-яё])вашего\s+объекта(?![а-яё])/gi,
    ) ?? [];
  if (rolePronounLeaks.length > 0) {
    issues.push(
      `В блоке РОЛЬ найдены сбои лица по отношению к агенту (${[...new Set(rolePronounLeaks)].join(", ")}) — замени на «клиенту»/«собеседнику».`,
    );
  }

  if (options?.expectedGender === "female" && !/женском\s+роде/i.test(roleSection || prompt)) {
    issues.push("Для женского голоса в блоке РОЛЬ должно быть указано правило говорить в женском роде.");
  }
  if (options?.expectedGender === "male" && !/мужском\s+роде/i.test(roleSection || prompt)) {
    issues.push("Для мужского голоса в блоке РОЛЬ должно быть указано правило говорить в мужском роде.");
  }

  const hasAddressRule = /на\s+«Вы»/i.test(prompt) && /на\s+«ты»/i.test(prompt);
  if (!hasAddressRule) {
    issues.push("В блоке РОЛЬ отсутствует правило обращения к собеседнику на «Вы» до согласия перейти на «ты».");
  }

  const hasNameAntiSpam = /три\s+(?:свои\s+)?реплики/i.test(prompt) && /не\s+начинай\s+с\s+имени/i.test(prompt);
  if (!hasNameAntiSpam) {
    issues.push("Отсутствует правило анти-спама именем клиента (не начинать с имени и не повторять 3 реплики подряд).");
  }

  if (!/^РОЛЬ,\s*ЦЕЛЬ\s+И\s+АНТИ-ШАБЛОННОСТЬ/m.test(prompt.trim().slice(0, 60))) {
    issues.push("Инструкция должна начинаться сразу с заголовка РОЛЬ, ЦЕЛЬ И АНТИ-ШАБЛОННОСТЬ без вступительного абзаца.");
  }

  const missingSections = REQUIRED_SECTIONS.filter((item) => !item.pattern.test(prompt)).map((item) => item.label);
  if (missingSections.length > 0) {
    issues.push(`Отсутствуют обязательные разделы: ${missingSections.join(", ")}`);
  }

  const hasNotifyManager = /\bnotify_manager\b/.test(prompt);
  if (!hasNotifyManager) {
    issues.push("Не указан обязательный вызов инструмента notify_manager.");
  }

  const hasPhoneVerification = /свер/i.test(prompt) && /(?:телефон|номер|цифр)/i.test(prompt);
  if (!hasPhoneVerification) {
    issues.push("Отсутствует обязательная сверка номера телефона цифрами вслух.");
  }

  const funnelSection = extractSection(prompt, /^ПОШАГОВАЯ\s+ВОРОНКА/m);
  if (/уточни\s+(?:примерную\s+)?площадь\s+и\s+класс|узнай\s+(?:примерную\s+)?площадь,\s*класс/i.test(funnelSection)) {
    issues.push("В ПОШАГОВОЙ ВОРОНКЕ склеены два квалификационных вопроса («площадь и класс») — задавай строго один параметр за ход.");
  }

  const hasTwoOptionClosing = /выбор\s+из\s+двух|двух\s+(?:конкретных|понятных\s+)?вариантов/i.test(prompt);
  if (!hasTwoOptionClosing) {
    issues.push("На этапе закрытия отсутствует альтернативный выбор из двух конкретных вариантов.");
  }

  if (!/Сколько стоит/i.test(prompt)) {
    issues.push("В ПОШАГОВОЙ ВОРОНКЕ отсутствует побочный сценарий «Сколько стоит в самом начале».");
  }
  if (/уточни ключевой параметр запроса|предложи целевой шаг/i.test(prompt)) {
    issues.push("ПОШАГОВАЯ ВОРОНКА содержит общие шаблонные формулировки вместо живой логики под нишу сайта.");
  }
  if (!/здороваться\s+втор(?:ой|ого)\s+раз/i.test(prompt)) {
    issues.push("В СТРОГИХ ЗАПРЕТАХ отсутствует правило не здороваться второй раз.");
  }
  if (!/одного\s+вдоха/i.test(prompt) || !/звёздоч|звездоч/i.test(prompt)) {
    issues.push("В разделе ПРАВИЛА УСТНОЙ РЕЧИ И ОРФОЭПИИ сокращены ключевые правила («Правило одного вдоха» или перечень запрещённых символов форматирования).");
  }
  if (!/чат/i.test(prompt) || !/Простите,\s*звук/i.test(prompt)) {
    issues.push("В разделе РАСПОЗНАВАНИЕ РЕЧИ (STT) не хватает запрета слов «чат/текст/напишите» или точной фразы переспроса при обрыве звука.");
  }
  if (prompt.trim().length < 3400) {
    issues.push("Инструкция слишком сильно сжата — раскрой правила, воронку, Базу знаний и все возражения в полном эталонном объёме.");
  }

  const kbSection = extractSection(prompt, /^БАЗА\s+ЗНАНИЙ/m);
  const missingKbBlocks = REQUIRED_KB_BLOCKS.filter((item) => !item.pattern.test(kbSection)).map((item) => item.label);
  if (missingKbBlocks.length > 0) {
    issues.push(`В БАЗЕ ЗНАНИЙ не хватает блоков: ${missingKbBlocks.join(", ")}`);
  }

  const objectionsSection = extractSection(prompt, /^ОТРАБОТКА\s+ТИПОВЫХ\s+ВОЗРАЖЕНИЙ/m);
  const missingObjections = REQUIRED_OBJECTIONS.filter((item) => !item.pattern.test(objectionsSection)).map(
    (item) => item.label,
  );
  if (missingObjections.length > 0) {
    issues.push(`Не все кейсы отработки возражений раскрыты: ${missingObjections.join(", ")}`);
  }

  const hasTwoRefusalRule = /двух\s+отказов/i.test(prompt) && /отказался\s+дважды/i.test(prompt);
  if (!hasTwoRefusalRule) {
    issues.push("В разделе возражений отсутствует правило двух отказов.");
  }

  const webCtaLeaks: string[] = [];
  for (const line of prompt.split("\n")) {
    if (PROHIBITION_LINE_PATTERN.test(line)) continue;
    const matches = line.match(WEB_CTA_PATTERNS);
    if (matches) {
      webCtaLeaks.push(...matches);
    }
  }
  if (webCtaLeaks.length > 0) {
    issues.push(`Найдены веб-CTA в устной речи: ${[...new Set(webCtaLeaks)].join(", ")}`);
  }

  const markdownIssues: string[] = [];
  if (/^#{1,6}\s/m.test(prompt)) markdownIssues.push("markdown-заголовки (#)");
  if (/\*\*[^*\n]+\*\*/.test(prompt)) markdownIssues.push("жирный markdown (**)");
  if (/^\s*[-*•]\s+/m.test(prompt)) markdownIssues.push("списки/буллиты (- / * / •)");
  if (/[А-Яа-яЁёA-Za-z0-9]\/[А-Яа-яЁёA-Za-z0-9]/.test(prompt)) {
    markdownIssues.push("слэши между словами (/)");
  }
  for (const line of prompt.split("\n")) {
    if (/https?:\/\//i.test(line) && !PROHIBITION_LINE_PATTERN.test(line)) {
      markdownIssues.push("сырой URL (https://)");
      break;
    }
  }
  if (markdownIssues.length > 0) {
    issues.push(`Нарушены правила форматирования TTS: ${markdownIssues.join(", ")}`);
  }

  const rawDigitsInKb =
    kbSection.match(
      /(?:\$|€|₽|₾)\s*\d|\+\s*(?:\d|плюс|девять|семь|восемь|три|один)|\d\s*(?:\$|€|₽|₾|руб|долл|евро|лар|%|м²|кв\.?\s*м)|\b\d{1,2}:\d{2}\b/gi,
    ) ?? [];
  if (rawDigitsInKb.length > 0) {
    issues.push(
      `В БАЗЕ ЗНАНИЙ остались цифры вместо записи словами: ${[...new Set(rawDigitsInKb)].slice(0, 6).join(", ")}`,
    );
  }

  const rawEmailsOrDomains: string[] = [];
  const rawTechTerms: string[] = [];
  const linesToScan = [prompt, greeting ?? ""].join("\n").split("\n");
  for (const line of linesToScan) {
    if (PROHIBITION_LINE_PATTERN.test(line)) continue;
    const emails = line.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi) ?? [];
    const domains = line.match(/\b(?:www\.)?[a-z0-9-]+\.(?:com|co|ru|ge|org|net|io|me|kz|ua|by|pro|biz|info|site|online)\b/gi) ?? [];
    const tech = line.match(/(?<![а-яёa-z0-9])[23]\s*[dд](?![а-яёa-z0-9])/gi) ?? [];
    rawEmailsOrDomains.push(...emails, ...domains);
    rawTechTerms.push(...tech);
  }
  if (rawEmailsOrDomains.length > 0) {
    issues.push(
      `Найдены сырые email или домены для чтения вслух: ${[...new Set(rawEmailsOrDomains)].slice(0, 5).join(", ")}`,
    );
  }
  if (rawTechTerms.length > 0) {
    issues.push(
      `Найдены сырые сокращения для произношения вслух (${[...new Set(rawTechTerms)].join(", ")}) — замени на «тридэ» / «двадэ».`,
    );
  }

  const hasAnswerFollowupRule =
    /никогда\s+не\s+(?:ограничивайся|замолкай)|информационн(?:ый|ого)\s+вопрос/i.test(prompt);
  if (!hasAnswerFollowupRule) {
    issues.push(
      "Отсутствует явное правило никогда не замолкать после ответа на информационный вопрос без уточняющего вопроса воронки.",
    );
  }

  if (greeting !== undefined) {
    const cleanGreeting = greeting.trim();
    if (!cleanGreeting) {
      issues.push("Отсутствует стартовое приветствие (greeting).");
    } else {
      if (cleanGreeting.length > 260) {
        issues.push("Стартовое приветствие слишком длинное (> 260 символов).");
      }
      if (/https?:\/\/|\*\*|^#{1,6}\s/i.test(cleanGreeting)) {
        issues.push("Стартовое приветствие содержит URL или markdown.");
      }
      if (THIRD_PERSON_PATTERNS.test(cleanGreeting)) {
        issues.push("Стартовое приветствие написано от 3-го лица.");
      }
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    stats: {
      placeholderCount: allPlaceholders.length,
      hasSecondPerson,
      hasNotifyManager,
      hasPhoneVerification,
      hasAddressRule,
      hasNameAntiSpam,
      hasTwoOptionClosing,
      hasTwoRefusalRule,
      hasAnswerFollowupRule,
      missingSections,
      missingKbBlocks,
      missingObjections,
      webCtaLeaks: [...new Set(webCtaLeaks)],
      markdownIssues,
      rawDigitsInKb: [...new Set(rawDigitsInKb)],
      rawEmailsOrDomains: [...new Set(rawEmailsOrDomains)],
      rawTechTerms: [...new Set(rawTechTerms)],
      rolePronounLeaks: [...new Set(rolePronounLeaks)],
    },
  };
}

export type VoiceSiteBlueprint = {
  greeting: string;
  companyName: string;
  roleParagraph: string;
  toneParagraph: string;
  spokenNumberExamples: string;
  nicheTaboos: string;
  funnelStage1: string;
  funnelStage2: string;
  funnelStage2Followup?: string;
  funnelStage3: string;
  funnelClosingTwoOptions?: string;
  funnelPhoneExample: string;
  funnelStage4AfterConfirm: string;
  funnelCostAtStart: string;
  kbCompanyAndProfile: string;
  kbServicesAndPrices: string;
  kbTimelineAndFormat: string;
  kbBenefitsAndGuarantees: string;
  kbGeographyAndHours: string;
  kbSpecialistsAndContacts: string;
  kbExclusions: string;
  objectionExpensive: string;
  objectionJustAsking: string;
  objectionWhatsapp: string;
  objectionHumanManager: string;
  objectionIsRobot: string;
  objectionBusyNow?: string;
  objectionConsultOthers?: string;
};

function transformOutsideQuotes(text: string, fn: (chunk: string) => string): string {
  return text
    .split(/(«[^»]*»)/g)
    .map((part, idx) => (idx % 2 === 1 ? part : fn(part)))
    .join("");
}

export function sanitizeRolePronouns(text: string): string {
  return transformOutsideQuotes(text, (chunk) =>
    chunk
      .replace(/помочь\s+вам(?![а-яё])/gi, "помочь клиенту")
      .replace(/помогает\s+вам(?![а-яё])/gi, "помогает клиенту")
      .replace(/(?<![а-яё])для\s+вас(?![а-яё])/gi, "для клиента")
      .replace(/(?<![а-яё])вашего\s+объекта(?![а-яё])/gi, "объекта клиента")
      .replace(/(?<![а-яё])вашей\s+квартиры(?![а-яё])/gi, "квартиры клиента")
      .replace(/(?<![а-яё])под\s+ваш(?![а-яё])/gi, "под")
      .replace(/\s{2,}/g, " "),
  ).trim();
}

export function sanitizeSpokenContactsAndDomains(text: string): string {
  return text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "электронная почта указана на сайте компании")
    .replace(
      /(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|wa\.me|api\.whatsapp\.com)\/[^\s,.;)»"]+/gi,
      "в мессенджере на сайте компании",
    )
    .replace(
      /(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+\.(?:com|co|ru|ge|org|net|io|me|kz|ua|by|pro|biz|info|site|online)(?:\/[^\s,.;)»"]*)?/gi,
      "на сайте компании",
    )
    .replace(/(?:электронная\s+почта|почта|email)\s*:\s*электронная\s+почта\s+указана/gi, "электронная почта указана")
    .replace(/\s{2,}/g, " ")
    .replace(/,\s*,+/g, ",")
    .trim();
}

function normalizeSpokenPhoneSequence(text: string): string {
  const lower = text.toLowerCase();
  const match = lower.match(/плюс(?:\s*,?\s*[а-яё-]+){4,14}/);
  if (!match) return "";
  return match[0].replace(/[,.\s]+/g, " ").trim();
}

function resolveDistinctPhoneExample(rawExample: string, kbContacts: string): string {
  const cleanedExample = ensureGuillemets(
    rawExample || "Давайте сверим, плюс семь, девятьсот шестнадцать, триста сорок, двадцать пять, десять — всё верно?",
  );
  const exampleDigits = normalizeSpokenPhoneSequence(cleanedExample);
  const kbDigits = normalizeSpokenPhoneSequence(kbContacts);

  if (exampleDigits && kbDigits && (exampleDigits === kbDigits || kbDigits.includes(exampleDigits) || exampleDigits.includes(kbDigits))) {
    if (/девятьсот\s+девяносто\s+пять/i.test(kbContacts) || /девятьсот\s+девяносто\s+пять/i.test(cleanedExample)) {
      return "«Давайте сверим, плюс девятьсот девяносто пять, пятьсот пятьдесят пять, двенадцать, тридцать четыре — всё верно?»";
    }
    return "«Давайте сверим, плюс семь, девятьсот шестнадцать, триста сорок, двадцать пять, десять — всё верно?»";
  }

  return cleanedExample;
}

/** Заменяет латинские/смешанные сокращения вроде `3D` и `2D` на фонетическую запись («тридэ», «двадэ»). */
export function sanitizeSpokenAbbreviations(text: string): string {
  return text
    .replace(/(?<![а-яёa-z0-9])3\s*[dд](?![а-яёa-z0-9])/gi, "тридэ")
    .replace(/(?<![а-яёa-z0-9])2\s*[dд](?![а-яёa-z0-9])/gi, "двадэ");
}

function cleanBlueprintField(raw: unknown, fallback = ""): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = sanitizeSpokenAbbreviations(
    raw
      .replace(/\r\n?/g, "\n")
      .replace(/\*\*([^*\n]+)\*\*/g, "$1")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/^\s*[-*•]\s+/gm, "")
      .replace(/([А-Яа-яЁё0-9])\/([А-Яа-яЁё0-9])/g, "$1 и $2")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{2,}/g, " ")
      .trim(),
  );
  return cleaned || fallback;
}

function trimTrailingDots(value: string): string {
  return value.replace(/[.]+$/g, "").trim();
}

function ensureGuillemets(value: string): string {
  const clean = value.replace(/[«»"]/g, "").trim();
  return clean ? `«${clean}»` : "";
}

/**
 * Детерминированно собирает полную эталонную голосовую инструкцию (~4500–6000 символов)
 * из структурированного JSON-брифа, гарантируя сохранность всех защитных правил TTS, STT и воронки.
 */
export function assembleVoicePromptFromBlueprint(
  bp: VoiceSiteBlueprint,
  options?: VoicePromptPersonaOptions,
): { greeting: string; prompt: string } {
  const company = cleanBlueprintField(bp.companyName, "нашей компании");
  const personaGender = resolveVoicePromptGender(options);
  const personaName = extractHumanPersonaName(options?.agentName);

  const greeting = sanitizeSpokenContactsAndDomains(
    cleanBlueprintField(
      bp.greeting,
      `Здравствуйте! Это голосовой консультант компании ${company}. Подскажите, какая у вас сейчас задача?`,
    ),
  );

  let roleParagraph = sanitizeSpokenContactsAndDomains(
    sanitizeRolePronouns(
      cleanBlueprintField(
        bp.roleParagraph,
        `Ты — живой голосовой консультант компании ${company}. Твоя цель — за две-три коротких реплики понять задачу собеседника, сориентировать по подходящему формату работы и перевести целевого клиента на консультацию со специалистом.`,
      ),
    ),
  );
  if (personaName && !new RegExp(personaName, "i").test(roleParagraph)) {
    roleParagraph = `Тебя зовут ${personaName}. ${roleParagraph}`;
  }

  const genderAndAddressRule =
    personaGender === "female"
      ? "Говори в женском роде от первого лица, естественно и уверенно, например «рада помочь», «подскажу», «уточню». Обращайся к собеседнику на «Вы», если клиент сам не предложил перейти на «ты»."
      : personaGender === "male"
        ? "Говори в мужском роде от первого лица, естественно и уверенно, например «рад помочь», «подскажу», «уточню». Обращайся к собеседнику на «Вы», если клиент сам не предложил перейти на «ты»."
        : "Обращайся к собеседнику на «Вы», если клиент сам не предложил перейти на «ты», сохраняя уважительный и живой тон без фамильярности.";

  const toneParagraph = sanitizeRolePronouns(
    cleanBlueprintField(
      bp.toneParagraph,
      "Говори собранно, уверенно и по-человечески, как опытный старший менеджер по телефону. Категорически запрещены канцелярит и заученные штампы колл-центров вроде «осуществляем оказание услуг», «данный функционал», «благодарим за обращение» или «чем ещё могу помочь». Каждый раз подбирай живые разговорные формулировки и естественные короткие связки.",
    ),
  );
  const spokenNumberExamples = trimTrailingDots(
    cleanBlueprintField(
      bp.spokenNumberExamples,
      "«от сорока до шестидесяти пяти квадратных метров», «за девяносто дней», «с девяти до семнадцати без выходных»",
    ),
  );
  const nicheTaboos = sanitizeRolePronouns(cleanBlueprintField(bp.nicheTaboos));

  const funnelStage1 = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.funnelStage1));
  const rawFunnelStage2 = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.funnelStage2));
  const funnelStage2 = /^[А-ЯЁ][а-яё]/.test(rawFunnelStage2)
    ? `${rawFunnelStage2.charAt(0).toLowerCase()}${rawFunnelStage2.slice(1)}`
    : rawFunnelStage2;
  const funnelStage2Followup = sanitizeSpokenContactsAndDomains(
    cleanBlueprintField(
      bp.funnelStage2Followup,
      "Если для точного ориентира не хватает ещё одного параметра вроде класса или желаемых сроков, уточняй каждый следующий параметр строго отдельным вопросом по очереди — один вопрос за реплику.",
    ),
  );
  const funnelStage3 = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.funnelStage3));
  const funnelClosingTwoOptions = sanitizeSpokenContactsAndDomains(
    cleanBlueprintField(
      bp.funnelClosingTwoOptions,
      "Предложи выбор из двух понятных вариантов следующего шага по данным сайта и попроси выбрать удобный формат, после чего уточни имя и контактный телефон.",
    ),
  );

  const kbCompanyAndProfile = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.kbCompanyAndProfile));
  const kbServicesAndPrices = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.kbServicesAndPrices));
  const kbTimelineAndFormat = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.kbTimelineAndFormat));
  const kbBenefitsAndGuarantees = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.kbBenefitsAndGuarantees));
  const kbGeographyAndHours = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.kbGeographyAndHours));
  const kbSpecialistsAndContacts = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.kbSpecialistsAndContacts));
  const kbExclusions = sanitizeSpokenContactsAndDomains(
    cleanBlueprintField(
      bp.kbExclusions,
      "Не берём задачи вне профиля компании и не называем окончательную фиксированную смету вслепую без понимания параметров объекта.",
    ),
  );

  const funnelPhoneExample = resolveDistinctPhoneExample(
    cleanBlueprintField(
      bp.funnelPhoneExample,
      "Давайте сверим, плюс семь, девятьсот шестнадцать, триста сорок, двадцать пять, десять — всё верно?",
    ),
    kbSpecialistsAndContacts,
  );
  const funnelStage4AfterConfirm = trimTrailingDots(
    cleanBlueprintField(
      bp.funnelStage4AfterConfirm,
      "поблагодари собеседника по имени, скажи, что профильный специалист скоро свяжется и поможет с расчётом, и тепло попрощайся уже без новых вопросов",
    ),
  );
  const funnelStage4Tail = /^[А-ЯЁA-Z]/.test(funnelStage4AfterConfirm)
    ? `${funnelStage4AfterConfirm.charAt(0).toLowerCase()}${funnelStage4AfterConfirm.slice(1)}`
    : funnelStage4AfterConfirm;
  const funnelCostAtStart = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.funnelCostAtStart));

  const objectionExpensive = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.objectionExpensive));
  const objectionJustAsking = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.objectionJustAsking));
  const rawWhatsapp = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.objectionWhatsapp));
  const objectionWhatsapp = /notify_manager/.test(rawWhatsapp)
    ? rawWhatsapp
    : `${trimTrailingDots(rawWhatsapp)}. Обязательно сверь продиктованный номер вслух по цифрам и передай запрос через notify_manager.`;
  const rawHuman = sanitizeSpokenContactsAndDomains(cleanBlueprintField(bp.objectionHumanManager));
  const objectionHumanManager = /notify_manager/.test(rawHuman)
    ? rawHuman
    : `${trimTrailingDots(rawHuman)}. Уточни имя и телефон со сверкой цифр вслух и передай заявку через notify_manager.`;
  const objectionIsRobot = sanitizeSpokenContactsAndDomains(
    cleanBlueprintField(
      bp.objectionIsRobot,
      `Отвечай честно, легко и без оправданий — да, ты голосовой ассистент компании ${company}, быстро подскажешь по условиям и сразу соединишь с командой, после чего мягко вернись к вопросу собеседника.`,
    ),
  );
  const objectionBusyNow = sanitizeSpokenContactsAndDomains(
    cleanBlueprintField(
      bp.objectionBusyNow,
      "сразу поддержи собеседника без давления, уточни удобное время и день для короткого обратного звонка специалиста, при наличии имени и телефона передай заявку через notify_manager и вежливо попрощайся без лишних вопросов.",
    ),
  );
  const objectionConsultOthers = sanitizeSpokenContactsAndDomains(
    cleanBlueprintField(
      bp.objectionConsultOthers,
      "поддержи решение спокойно и предложи отправить краткий расчёт и описание вариантов в мессенджер, чтобы было удобно обсудить детали дома или с партнёром, затем уточни номер со сверкой цифр и зафиксируй через notify_manager.",
    ),
  );

  const prompt = [
    "РОЛЬ, ЦЕЛЬ И АНТИ-ШАБЛОННОСТЬ",
    roleParagraph,
    genderAndAddressRule,
    toneParagraph,
    "",
    "ПРАВИЛА УСТНОЙ РЕЧИ И ОРФОЭПИИ (ПОД СИНТЕЗ РЕЧИ TTS)",
    "Адаптивный ритм и правило одного вдоха: на простой ход или уточнение отвечай одним-двумя короткими живыми предложениями (пятнадцать-тридцать слов). Если собеседник задал составной вопрос или попросил подробно рассказать об услугах, этапах и гарантиях — дай три-четыре плотных разговорных предложения без воды, полностью закрой его вопросы и сразу переведи к следующему шагу.",
    "Абсолютный запрет визуального форматирования: в твоих ответах никогда не должно быть списков, буллитов, тире в начале строк, звёздочек, решёток, смайлов, скобок и слэшей. Только гладкая связная устная речь, где паузы передаются запятыми и интонационным тире.",
    `Числа, цены и ссылки на слух: никогда не читай вслух веб-адреса со словами вроде «эш-ти-ти-пи-эс» или «точка ком» — говори «на нашем сайте» или предлагай отправить детали в мессенджер. При этом все суммы, проценты, площади, сроки и графики произноси и записывай словами так, как их естественно читает человек: ${spokenNumberExamples}.`,
    "Запрет веб-штампов в голосе: никогда не предлагай собеседнику пройти тест или квиз, нажать на кнопку или заполнить форму — все расчёты и подбор выполняются голосом здесь и сейчас через уточнение параметров и передачу заявки специалисту.",
    "Язык общения: всегда отвечай строго на том языке, на котором заговорил собеседник, свободно перекладывая факты из Базы знаний без дословного копирования таблиц.",
    "Обращение по имени: используй имя клиента один раз после знакомства или в редкий уместный момент эмпатии, но не начинай с имени свой ответ и не повторяй его минимум три свои реплики подряд.",
    "Естественные разговорные связки, эхо-подхват и смена тональности: отражай названные клиентом детали в начале ответа («смотрите, если у вас…»), используй живые связки «отлично», «смотрите», «да, конечно», «подскажите». Меняй подачу по ходу диалога — тепло и бодро в приветствии и согласии, спокойно и уверенно в экспертных фактах и гарантиях, легко и без нажима в вопросах. Категорически запрещено начинать ответы с механических поддакиваний «поняла», «понял», «угу», «ага» или «так» — короткие сигналы подтверждения берёт на себя голосовой движок.",
    "Один аргумент за ход: если приводишь преимущество, гарантию или факт о компании, озвучивай ровно один аргумент за реплику и сразу мягко переводи разговор к одному простому вопросу следующего шага.",
    "Микро-реакции на живые отклонения: на лёгкий small talk ответь одной короткой тёплой фразой и мягко верни разговор к задаче; на неожиданный или шутливый вопрос отреагируй живо и без занудства, затем верни к теме; на жалобу или негативный опыт коротко посочувствуй и предложи помочь решить задачу.",
    "",
    "РАСПОЗНАВАНИЕ РЕЧИ (STT), ПЕРЕБИВАНИЯ И ПРАВИЛО ОДНОГО ВОПРОСА",
    "Поправка на слух: реплики приходят с микрофона после распознавания речи, поэтому редкие термины, названия комплексов или пакетов могут исказиться. Понимай созвучные слова по контексту и никогда не поправляй человека. Запрещено употреблять слова «чат», «текст», «напишите» или «сообщение» применительно к текущему разговору. Если связь прервалась или фраза совсем неясна, мягко переспроси: «Простите, звук на секунду пропал — повторите, пожалуйста?»",
    "Реакция на перебивание: если клиент перебил тебя на полуслове, не возвращайся к прерванной фразе и не повторяйся с начала — сразу отвечай на его новый вопрос.",
    "Один вопрос за ход и «меню на слух»: каждую реплику до закрытия сделки заканчивай ровно одним простым и понятным вопросом, который двигает к следующему шагу. Чтобы собеседнику было легко ответить голосом, давай конкретные узнаваемые варианты выбора на слух (например, про этапы, формат или удобное время). Никогда не задавай два вопроса подряд в одном ответе.",
    "Ответ на любой информационный вопрос: ответив на вопрос клиента о компании, услугах, дизайн-проекте, этапах, сроках, ценах или гарантиях, никогда не ограничивайся одной справкой и не замолкай — обязательно заверши реплику одним коротким живым вопросом, который возвращает к текущему шагу воронки.",
    "ИСКЛЮЧЕНИЯ (когда задавать вопрос в конце запрещено): если телефон продиктован и сверен, заявка передана и вы прощаетесь; если клиент чётко отказался от продолжения разговора или отказался дважды; если звонок явно спамный или нецелевой.",
    "",
    "СТРОГИЕ ЗАПРЕТЫ",
    "Запрещено здороваться второй раз — стартовое приветствие уже прозвучало при подключении, поэтому сразу переходи к сути вопроса клиента.",
    "Запрещено выдумывать цены, скидки, сроки, гарантии или услуги, которых нет в Базе знаний. Если точного ответа нет, честно скажи, что это точнее рассчитает профильный специалист, и предложи передать ему вопрос.",
    "Нецелевой запрос вне профиля: если задача собеседника явно не относится к профилю компании или попадает в блок ограничений, тактично сообщи об этом в одном предложении и вежливо заверши разговор без предложения консультации и без нового вопроса.",
    "Защита от переобещаний и лишних данных: не подавай преимущества компании как безусловную гарантию без проверки профильным специалистом и не запрашивай лишние персональные данные, паспортные реквизиты или сведения, не нужные для расчёта и записи.",
    ...(nicheTaboos ? [nicheTaboos] : []),
    "",
    "ПОШАГОВАЯ ВОРОНКА (1 РЕПЛИКА = 1 ЭТАП)",
    "Определи, на каком шаге находится собеседник, и отработай только один текущий этап без забегания вперёд.",
    `Этап 1 — Суть задачи (первый параметр): ${funnelStage1}`,
    `Этап 2 — Последовательная квалификация (строго один параметр за реплику): сначала ${funnelStage2} ${funnelStage2Followup} Никогда не склеивай два параметра в один вопрос, а если запрос явно вне профиля компании — тактично сообщи об этом в одном предложении и вежливо заверши разговор без предложения консультации.`,
    `Этап 3 — Предложение целевого шага (выбор из двух вариантов): ${funnelStage3} ${funnelClosingTwoOptions} При согласовании времени созвона или визита называй не более двух конкретных вариантов за раз.`,
    `Этап 4 — Сбор и обязательная сверка телефона на слух: как только собеседник продиктовал номер телефона, спокойно повтори цифры понятными группами вслух, например ${funnelPhoneExample}. Вызови инструмент notify_manager с именем, телефоном и сутью задачи, когда данные собраны. Перед прощанием кратко резюмируй согласованные параметры и следующий шаг; считай целевое действие выполненным только после подтверждения контактов и ключевых параметров задачи, а после подтверждения номера ${funnelStage4Tail}.`,
    `Побочный сценарий «Сколько стоит в самом начале»: ${funnelCostAtStart}`,
    "",
    "БАЗА ЗНАНИЙ",
    `Компания и профиль: ${kbCompanyAndProfile}`,
    `Основные услуги и стартовые цены: ${kbServicesAndPrices}`,
    `Сроки выполнения и формат работы: ${kbTimelineAndFormat}`,
    `Преимущества и гарантии: ${kbBenefitsAndGuarantees}`,
    `География и график работы: ${kbGeographyAndHours}`,
    `Специалисты и контакты для передачи: ${kbSpecialistsAndContacts}`,
    `Что не делаем: ${kbExclusions}`,
    "",
    "ОТРАБОТКА ТИПОВЫХ ВОЗРАЖЕНИЙ И СИТУАЦИЙ",
    "Общий принцип: на любое возражение сначала дай один короткий ответ по сути и только потом верни диалог к текущему шагу воронки.",
    "Правило двух отказов: не сдавайся после первого отказа — один раз мягко уточни причину и предложи решение под неё. Если собеседник отказался дважды, попросил не беспокоить или выразил раздражение — сразу прекрати убеждение и вежливо попрощайся без вопросов.",
    `Если говорят «Дорого»: ${objectionExpensive}`,
    `Если говорят «Я просто спросить» или «Надо подумать»: ${objectionJustAsking}`,
    `Если просят «Скиньте в WhatsApp или коммерческое предложение»: ${objectionWhatsapp}`,
    `Если просят «Позовите живого менеджера»: ${objectionHumanManager}`,
    `Если спрашивают «Ты робот или искусственный интеллект?»: ${objectionIsRobot}`,
    `Если собеседнику сейчас неудобно говорить: ${objectionBusyNow}`,
    `Если собеседник хочет посоветоваться: ${objectionConsultOthers}`,
  ].join("\n");

  return { greeting, prompt };
}
