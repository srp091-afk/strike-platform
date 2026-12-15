/**
 * Безопасный парсер сообщений виджета («Голос + Чат») и очистка текста от URL перед TTS.
 * Модуль не зависит от React/DOM/server-only и может использоваться как на клиенте, так и на сервере и в тестах.
 */

export type WidgetMessageSegment =
  | { type: "text"; text: string }
  | { type: "link"; label: string; url: string; domain: string };

const SAFE_SCHEMES = new Set(["http:", "https:"]);
const BARE_URL_RE = /^https?:\/\/[^\s<>"'`]+/i;

export function normalizeSafeHttpUrl(raw: string): { url: string; domain: string } | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\s]/.test(trimmed)) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    if (!SAFE_SCHEMES.has(parsed.protocol)) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || (!host.includes(".") && host !== "localhost")) return null;
    return {
      url: parsed.toString(),
      domain: host.replace(/^www\./i, ""),
    };
  } catch {
    return null;
  }
}

function buildFriendlyUrlLabel(url: string, domain: string): string {
  try {
    const parsed = new URL(url);
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    if (!cleanPath || cleanPath === "/") return domain;
    const segments = cleanPath.split("/").filter(Boolean);
    const tail = segments[segments.length - 1] ?? "";
    if (!tail || tail.length > 28) return domain;
    return `${domain}/${segments.length > 1 ? `…/${tail}` : tail}`;
  } catch {
    return domain;
  }
}

function trimBareUrlToken(rawToken: string): { candidate: string; trailing: string } {
  let candidate = rawToken;
  let trailing = "";

  while (candidate.length > 0) {
    const last = candidate[candidate.length - 1]!;
    if (/[.,!?;:»"'\]}>]/.test(last)) {
      trailing = last + trailing;
      candidate = candidate.slice(0, -1);
      continue;
    }
    if (last === ")") {
      const opens = (candidate.match(/\(/g) ?? []).length;
      const closes = (candidate.match(/\)/g) ?? []).length;
      if (closes > opens) {
        trailing = last + trailing;
        candidate = candidate.slice(0, -1);
        continue;
      }
    }
    break;
  }

  return { candidate, trailing };
}

function tryReadMarkdownLink(
  input: string,
  startIndex: number,
): { endIndex: number; label: string; rawHref: string } | null {
  if (input[startIndex] !== "[") return null;
  const closeBracket = input.indexOf("]", startIndex + 1);
  if (closeBracket <= startIndex + 1 || closeBracket - startIndex > 200) return null;
  const label = input.slice(startIndex + 1, closeBracket);
  if (label.includes("\n") || label.includes("[")) return null;
  if (input[closeBracket + 1] !== "(") return null;

  let depth = 1;
  let cursor = closeBracket + 2;
  while (cursor < input.length && cursor - closeBracket < 1200) {
    const ch = input[cursor]!;
    if (ch === "\n") return null;
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return {
          endIndex: cursor + 1,
          label: label.trim(),
          rawHref: input.slice(closeBracket + 2, cursor).trim(),
        };
      }
    }
    cursor += 1;
  }

  return null;
}

function pushTextSegment(segments: WidgetMessageSegment[], text: string) {
  if (!text) return;
  const prev = segments[segments.length - 1];
  if (prev && prev.type === "text") {
    prev.text += text;
  } else {
    segments.push({ type: "text", text });
  }
}

/**
 * Разбирает текст сообщения в последовательность безопасных сегментов (`text` и `link`).
 * Поддерживает Markdown-ссылки `[Текст](https://...)` и обычные `http(s)://...` URL.
 * Блокирует `javascript:`, `data:` и прочие не-HTTP схемы.
 */
export function parseWidgetMessageSegments(text: string): WidgetMessageSegment[] {
  if (!text) return [];
  const segments: WidgetMessageSegment[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    if (text[cursor] === "[") {
      const md = tryReadMarkdownLink(text, cursor);
      if (md) {
        const safe = normalizeSafeHttpUrl(md.rawHref);
        if (safe) {
          const cleanLabel =
            !md.label || /^https?:\/\//i.test(md.label)
              ? buildFriendlyUrlLabel(safe.url, safe.domain)
              : md.label;
          segments.push({
            type: "link",
            label: cleanLabel,
            url: safe.url,
            domain: safe.domain,
          });
        } else {
          // Опасная или невалидная схема (javascript:, data:, и т.д.) — оставляем только безопасный текст.
          pushTextSegment(segments, md.label);
        }
        cursor = md.endIndex;
        continue;
      }
    }

    if ((text[cursor] === "h" || text[cursor] === "H") && /^https?:\/\//i.test(text.slice(cursor, cursor + 8))) {
      const prevChar = cursor > 0 ? text[cursor - 1]! : "";
      const boundaryOk = !prevChar || !/[a-z0-9]/i.test(prevChar);
      if (boundaryOk) {
        const match = BARE_URL_RE.exec(text.slice(cursor));
        if (match) {
          const rawToken = match[0];
          const { candidate, trailing } = trimBareUrlToken(rawToken);
          const safe = normalizeSafeHttpUrl(candidate);
          if (safe) {
            segments.push({
              type: "link",
              label: buildFriendlyUrlLabel(safe.url, safe.domain),
              url: safe.url,
              domain: safe.domain,
            });
            pushTextSegment(segments, trailing);
            cursor += rawToken.length;
            continue;
          }
        }
      }
    }

    const nextBracket = text.indexOf("[", cursor + 1);
    const nextHttp = text.slice(cursor + 1).search(/https?:\/\//i);
    const nextHttpIndex = nextHttp >= 0 ? cursor + 1 + nextHttp : -1;

    let nextStop = text.length;
    if (nextBracket >= 0 && nextBracket < nextStop) nextStop = nextBracket;
    if (nextHttpIndex >= 0 && nextHttpIndex < nextStop) nextStop = nextHttpIndex;

    pushTextSegment(segments, text.slice(cursor, nextStop));
    cursor = nextStop;
  }

  return segments;
}

export function messageHasLinks(text: string): boolean {
  return parseWidgetMessageSegments(text).some((segment) => segment.type === "link");
}

/**
 * Проверяет, есть ли в конце буфера незакрытая Markdown-ссылка (`[Текст` или `[Текст](https://...`),
 * чтобы потоковый чанкер TTS не резал ссылку посередине URL.
 */
export function hasUnclosedMarkdownLink(text: string): boolean {
  if (!text) return false;
  const lastOpenBracket = text.lastIndexOf("[");
  if (lastOpenBracket < 0) return false;
  const afterOpenBracket = text.slice(lastOpenBracket + 1);
  if (afterOpenBracket.includes("\n")) return false;
  const closeBracket = afterOpenBracket.indexOf("]");
  if (closeBracket < 0) return true;
  const afterClose = afterOpenBracket.slice(closeBracket + 1);
  if (!afterClose.startsWith("(")) return false;

  let depth = 1;
  for (let i = 1; i < afterClose.length; i += 1) {
    const ch = afterClose[i]!;
    if (ch === "\n") return false;
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return false;
    }
  }
  return true;
}

/**
 * Очищает текст ответа агента перед отправкой в TTS:
 * - `[каталог](https://...)` -> `каталог` (если текст внутри скобок сам является URL — удаляется);
 * - голые URL (`https://...`, `http://...`, `www....`) удаляются без разрыва пунктуации;
 * - убираются пустые скобки, висячие двоеточия перед точкой/концом и лишние пробелы.
 */
export function sanitizeTextForTts(text: string): string {
  if (!text) return "";

  let out = "";
  let cursor = 0;

  while (cursor < text.length) {
    if (text[cursor] === "[") {
      const md = tryReadMarkdownLink(text, cursor);
      if (md) {
        const isUrlHref = /^(?:https?:\/\/|www\.)/i.test(md.rawHref) || /^[a-z]+:/i.test(md.rawHref);
        if (isUrlHref || normalizeSafeHttpUrl(md.rawHref)) {
          const cleanLabel =
            /^(?:https?:\/\/|www\.)/i.test(md.label) ? "" : md.label;
          out += cleanLabel;
          cursor = md.endIndex;
          continue;
        }
      }
    }
    out += text[cursor]!;
    cursor += 1;
  }

  // Удаляем голые URL (https://..., http://..., www....), сохраняя финальную пунктуацию фразы.
  out = out.replace(/(?:https?:\/\/|www\.)[^\s<>"'`]+/gi, (rawToken) => {
    const { trailing } = trimBareUrlToken(rawToken);
    return trailing;
  });

  // Убираем пустые скобки и артефакты пунктуации после удаления URL.
  out = out
    .replace(/\(\s*\)|\[\s*\]/g, "")
    .replace(/:\s*(?=[.!?…\n]|$)/g, "")
    .replace(/[ \t]+([,.;:!?…])/g, "$1")
    .replace(/([«"„“(])\s+/g, "$1")
    .replace(/\s+([»")])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return out;
}

/**
 * При потоковой генерации убирает незакрытый хвост Markdown-ссылки (`[Текст` или `[Текст](https://...`),
 * чтобы сырой синтаксис не мелькал в пузыре сообщения до завершения ссылки.
 */
export function stripTrailingUnclosedMarkdownLink(text: string): string {
  if (!text || !hasUnclosedMarkdownLink(text)) return text;
  const lastOpenBracket = text.lastIndexOf("[");
  return lastOpenBracket >= 0 ? text.slice(0, lastOpenBracket).trimEnd() : text;
}

/**
 * Оценивает длительность озвучивания фразы (в секундах) по реально озвучиваемому тексту без URL
 * и текущей скорости речи (`speech_rate`), для плавной синхронизации во время потокового TTS.
 */
export function estimateSpeechDurationSec(text: string, speechRate = 1): number {
  const spoken = sanitizeTextForTts(text);
  const safeRate = Number.isFinite(speechRate) ? Math.min(1.3, Math.max(0.7, speechRate)) : 1;
  if (!spoken) return 0.6;
  const charsPerSec = 14.5 * safeRate;
  return Math.max(0.6, spoken.length / charsPerSec);
}

export type SpeechRevealToken =
  | { type: "word"; text: string; leadingSpace: string; trailingSpace: string; visible: boolean; index: number }
  | {
      type: "link_inline";
      label: string;
      url: string;
      domain: string;
      leadingSpace: string;
      trailingSpace: string;
      visible: boolean;
      index: number;
    };

export type SpeechRevealState = {
  totalWords: number;
  revealedWords: number;
  tokens: SpeechRevealToken[];
  visibleLinks: Array<{ label: string; url: string; domain: string }>;
  isComplete: boolean;
};

/**
 * Раскладывает сообщение ассистента на атомарные слова и ссылки (не разрывая Markdown-ссылки)
 * и вычисляет, какие токены и карточки ссылок уже раскрыты при заданном прогрессе [0..1].
 */
export function computeSpeechRevealState(
  text: string,
  progress: number,
  options?: { streaming?: boolean },
): SpeechRevealState {
  const prepared = options?.streaming ? stripTrailingUnclosedMarkdownLink(text) : text;
  const segments = parseWidgetMessageSegments(prepared);
  const tokens: SpeechRevealToken[] = [];
  let tokenIndex = 0;
  let pendingLeadingSpace = "";

  for (const segment of segments) {
    if (segment.type === "link") {
      tokens.push({
        type: "link_inline",
        label: segment.label,
        url: segment.url,
        domain: segment.domain,
        leadingSpace: pendingLeadingSpace,
        trailingSpace: "",
        visible: false,
        index: tokenIndex,
      });
      tokenIndex += 1;
      pendingLeadingSpace = "";
      continue;
    }

    const raw = segment.text;
    const wordMatches = [...raw.matchAll(/\S+/g)];
    if (wordMatches.length === 0) {
      if (tokens.length > 0) {
        tokens[tokens.length - 1]!.trailingSpace += raw;
      } else {
        pendingLeadingSpace += raw;
      }
      continue;
    }

    for (let i = 0; i < wordMatches.length; i += 1) {
      const match = wordMatches[i]!;
      const start = match.index ?? 0;
      const word = match[0];
      const end = start + word.length;
      const lead = i === 0 ? pendingLeadingSpace + raw.slice(0, start) : "";
      const nextStart = i + 1 < wordMatches.length ? (wordMatches[i + 1]!.index ?? raw.length) : raw.length;
      const trail = raw.slice(end, nextStart);

      tokens.push({
        type: "word",
        text: word,
        leadingSpace: lead,
        trailingSpace: trail,
        visible: false,
        index: tokenIndex,
      });
      tokenIndex += 1;
      if (i === 0) pendingLeadingSpace = "";
    }
  }

  const totalWords = tokens.length;
  const clamped = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 1;
  const revealedWords =
    totalWords === 0
      ? 0
      : clamped >= 1
        ? totalWords
        : clamped <= 0
          ? 0
          : Math.min(totalWords, Math.max(1, Math.ceil(clamped * totalWords)));

  const visibleLinks: Array<{ label: string; url: string; domain: string }> = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    token.visible = i < revealedWords;
    if (token.visible && token.type === "link_inline") {
      visibleLinks.push({ label: token.label, url: token.url, domain: token.domain });
    }
  }

  return {
    totalWords,
    revealedWords,
    tokens,
    visibleLinks,
    isComplete: totalWords === 0 || revealedWords >= totalWords,
  };
}

export type MicButtonVisualState = "idle" | "connecting" | "active" | "muted" | "denied";

export type MicButtonVisualInfo = {
  state: MicButtonVisualState;
  showMicOffIcon: boolean;
  label: string;
  tooltip: string;
};

/**
 * Единая логика состояния и иконки кнопки микрофона для виджета и демо-страниц:
 * перечёркнутый MicOff показывается только при паузе/муте во время сессии или при запрете доступа.
 */
export function resolveMicButtonVisualState(input: {
  supported: boolean;
  micDenied?: boolean;
  isConnecting?: boolean;
  isRecording: boolean;
  isMicPaused?: boolean;
  limitReached?: boolean;
  labels?: Partial<Record<MicButtonVisualState, string>>;
}): MicButtonVisualInfo {
  const custom = input.labels;
  if (!input.supported || input.micDenied) {
    const label = custom?.denied ?? "Нет доступа к микрофону";
    return {
      state: "denied",
      showMicOffIcon: true,
      label,
      tooltip: label,
    };
  }
  if (input.isConnecting) {
    const label = custom?.connecting ?? "Подключаю микрофон…";
    return {
      state: "connecting",
      showMicOffIcon: false,
      label,
      tooltip: label,
    };
  }
  if (input.isRecording && !input.limitReached) {
    const label = custom?.active ?? "Микрофон включён — нажмите, чтобы поставить на паузу";
    return {
      state: "active",
      showMicOffIcon: false,
      label,
      tooltip: label,
    };
  }
  if (input.isMicPaused && !input.limitReached) {
    const label = custom?.muted ?? "Микрофон на паузе — нажмите, чтобы включить";
    return {
      state: "muted",
      showMicOffIcon: true,
      label,
      tooltip: label,
    };
  }
  const label = custom?.idle ?? "Нажмите, чтобы говорить";
  return {
    state: "idle",
    showMicOffIcon: false,
    label,
    tooltip: label,
  };
}

/**
 * Определяет показ воздушного приглашения к голосовому вопросу в пустой области чата.
 */
export function shouldShowVoiceStartPrompt(input: {
  isChatView: boolean;
  hasUserMessages: boolean;
  isSessionActive: boolean;
  isConnecting: boolean;
  hasDraftText: boolean;
}): boolean {
  return (
    input.isChatView &&
    !input.hasUserMessages &&
    !input.isSessionActive &&
    !input.isConnecting &&
    !input.hasDraftText
  );
}
