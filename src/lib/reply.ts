import { readSplitMessages, readSplitPause } from "@/lib/agent-models";
import { humanizePrompt, humanizeText, readHumanize } from "@/lib/agents/humanize-text";

const SPLIT_TAG_RE = /\[\s*split\s*\]/gi;
const HAS_SPLIT_TAG_RE = /\[\s*split\s*\]/i;

const SPLIT_RULE =
  "Разделяй разные мысли на отдельные сообщения пустой строкой (абзацем) или тегом [SPLIT] — каждый такой блок уйдёт клиенту отдельным сообщением с небольшой паузой. Короткий ответ из 1–2 фраз оставляй одним сообщением. Развёрнутый ответ (например, реакция, суть предложения и вопрос) дели на 2–3 коротких сообщения, чтобы переписка читалась легко, как в обычном мессенджере. Списки и перечисления оставляй целиком внутри одного сообщения.";

const PLAIN_TEXT_RULE =
  "Никогда не используй markdown-форматирование (звездочки * или ** для жирного шрифта, решетки). Пиши только простым текстом, как обычный человек в мессенджере.";

export const MEDIA_EVENT_LANGUAGE_RULE =
  "Technical markers in square brackets like [SYSTEM_EVENT: user sent a video attachment] are system metadata, NOT user speech. Never detect or switch the conversation language based on them — always keep replying in the language the customer actually used in their previous messages (or the agent's default language).";

export function systemPromptWithSplit(prompt: string, splitMessages: unknown, humanize?: unknown) {
  const base = `${prompt.trim()}\n\n${PLAIN_TEXT_RULE}\n\n${MEDIA_EVENT_LANGUAGE_RULE}`;
  const withSplit = readSplitMessages(splitMessages) ? `${base}\n\n${SPLIT_RULE}` : base;
  const voice = humanizePrompt(readHumanize(humanize));
  return voice ? `${withSplit}\n\n${voice}` : withSplit;
}

/** Страховка на случай, если модель проигнорировала промпт: вырезает * и ** и решетки заголовков. */
export function stripMarkdown(text: string) {
  return text
    .replace(/^[ \t]*\*[ \t]+/gm, "- ")
    .replace(/\*+/g, "")
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "");
}

/**
 * Части ответа для всех каналов. Флаг выключен — одно сообщение с целым текстом. Включён — сначала теги [SPLIT],
 * затем абзацы (\n\n) внутри каждой части, а если и их нет — мягкие эвристики для переносов строк и длинных монологов.
 * Живое общение применяется уже к готовым фрагментам и не склеивает их обратно.
 */
export function replyChunks(rawText: string, splitMessages: unknown, humanize?: unknown) {
  const text = stripMarkdown(rawText);
  const chunks = !readSplitMessages(splitMessages)
    ? (() => {
        const whole = stripSplitTag(text).trim();
        return whole ? [whole] : [];
      })()
    : splitEnabledChunks(text);
  const settings = readHumanize(humanize);
  if (!settings.enabled) return chunks;
  return chunks.map((chunk) => humanizeText(chunk, settings)).filter((chunk) => chunk.length > 0);
}

/** Пауза «на печать» между отдельными сообщениями: 2–4 с, чтобы не выглядеть как бот и не ловить бан (WhatsApp). */
const MAX_PARAGRAPH_CHUNKS = 8;
const SHORT_REPLY_MAX_CHARS = 220;
const MONO_PARAGRAPH_MIN_CHARS = 280;
const MIN_LINE_CHUNK_CHARS = 25;
const MIN_SENTENCE_BUBBLE_CHARS = 40;
const LIST_LINE_RE = /^[ \t]*(?:[-•*–—]|\d+[.)]|[а-яёa-z][.)])[ \t]+/i;
const SENTENCE_START_RE = /^[A-ZА-ЯЁ0-9«"'„“(\p{Extended_Pictographic}]/u;
const UPPERCASE_LETTER_RE = /^[A-ZА-ЯЁ]/;
const PREFIX_ABBREVIATIONS = new Set([
  "г",
  "гг",
  "ул",
  "пр",
  "д",
  "кв",
  "оф",
  "стр",
  "им",
  "пл",
  "пер",
  "корп",
  "эт",
  "тел",
  "напр",
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "st",
]);
const TAIL_ABBREVIATIONS = new Set([
  "т.д",
  "т.п",
  "т.е",
  "т.к",
  "н.э",
  "руб",
  "коп",
  "тыс",
  "млн",
  "млрд",
  "мин",
  "сек",
  "ч",
  "шт",
  "кг",
  "см",
  "мм",
  "км",
  "др",
  "под",
  "etc",
  "vs",
  "e.g",
  "i.e",
]);

function splitEnabledChunks(text: string) {
  const hasExplicitSplitTag = HAS_SPLIT_TAG_RE.test(text);
  const explicitParts = splitReply(text);
  if (explicitParts.length === 0) return [];

  const combined = explicitParts.flatMap((part) => splitParagraphsRaw(part));
  if (combined.length > 1 || hasExplicitSplitTag) return capChunks(combined);
  if (combined.length === 0) return [];

  return capChunks(fallbackChunks(combined[0]!));
}

function capChunks(chunks: string[]) {
  if (chunks.length <= MAX_PARAGRAPH_CHUNKS) return chunks;
  const head = chunks.slice(0, MAX_PARAGRAPH_CHUNKS - 1);
  return [...head, chunks.slice(MAX_PARAGRAPH_CHUNKS - 1).join("\n\n")];
}

function splitParagraphsRaw(text: string) {
  return stripSplitTag(text)
    .split(/\r?\n[ \t]*\r?\n/)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0);
}

function fallbackChunks(single: string) {
  const sentences = splitSentences(single);
  if (single.length <= SHORT_REPLY_MAX_CHARS && sentences.length <= 2) return [single];

  const lines = single
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length >= 2 && !looksLikeList(lines)) {
    const merged = mergeShortLines(lines);
    if (merged.length >= 2) return merged;
  }

  if (single.length > MONO_PARAGRAPH_MIN_CHARS && sentences.length >= 3) {
    return balanceSentences(sentences, single.length);
  }

  return [single];
}

function looksLikeList(lines: string[]) {
  return lines.some((line) => LIST_LINE_RE.test(line));
}

function mergeShortLines(lines: string[]) {
  const result: string[] = [];
  let pending = "";

  for (const line of lines) {
    pending = pending ? `${pending}\n${line}` : line;
    if (pending.length >= MIN_LINE_CHUNK_CHARS) {
      result.push(pending);
      pending = "";
    }
  }

  if (pending) {
    if (result.length > 0) {
      result[result.length - 1] = `${result[result.length - 1]}\n${pending}`;
    } else {
      result.push(pending);
    }
  }

  return result;
}

function balanceSentences(sentences: string[], totalLength: number) {
  const wantThree = sentences.length >= 5 && totalLength > 480;
  if (wantThree) {
    const three = findBestThreeSplit(sentences, totalLength);
    if (three) return three;
  }

  const two = findBestTwoSplit(sentences);
  if (two) return two;

  return [sentences.join(" ")];
}

function findBestTwoSplit(sentences: string[]) {
  let bestScore = Number.POSITIVE_INFINITY;
  let bestPair: string[] | null = null;

  for (let i = 1; i < sentences.length; i += 1) {
    const left = sentences.slice(0, i).join(" ");
    const right = sentences.slice(i).join(" ");
    if (left.length < MIN_SENTENCE_BUBBLE_CHARS || right.length < MIN_SENTENCE_BUBBLE_CHARS) continue;
    const score = Math.abs(left.length - right.length);
    if (score < bestScore) {
      bestScore = score;
      bestPair = [left, right];
    }
  }

  return bestPair;
}

function findBestThreeSplit(sentences: string[], totalLength: number) {
  const ideal = totalLength / 3;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestTriple: string[] | null = null;

  for (let i = 1; i < sentences.length - 1; i += 1) {
    const first = sentences.slice(0, i).join(" ");
    if (first.length < MIN_SENTENCE_BUBBLE_CHARS) continue;

    for (let j = i + 1; j < sentences.length; j += 1) {
      const second = sentences.slice(i, j).join(" ");
      const third = sentences.slice(j).join(" ");
      if (second.length < MIN_SENTENCE_BUBBLE_CHARS || third.length < MIN_SENTENCE_BUBBLE_CHARS) continue;

      const spread = Math.max(first.length, second.length, third.length) - Math.min(first.length, second.length, third.length);
      const deviation = Math.abs(first.length - ideal) + Math.abs(second.length - ideal) + Math.abs(third.length - ideal);
      const score = spread + deviation;
      if (score < bestScore) {
        bestScore = score;
        bestTriple = [first, second, third];
      }
    }
  }

  return bestTriple;
}

function splitSentences(text: string) {
  const result: string[] = [];
  let start = 0;

  for (const match of text.matchAll(/[.!?…]+(?:[»"')\]])?(?=\s|$)/gu)) {
    const matchIndex = match.index ?? 0;
    const token = match[0];
    const end = matchIndex + token.length;
    if (end >= text.length) break;

    const wsMatch = text.slice(end).match(/^\s+/);
    if (!wsMatch) continue;
    const nextIdx = end + wsMatch[0].length;
    if (nextIdx >= text.length) break;

    const beforeRaw = text.slice(start, matchIndex).split(/\s+/).pop() ?? "";
    const beforeClean = beforeRaw.replace(/^[«"'„“(]+|[»"')\].,:;!?]+$/g, "").toLowerCase();
    if (isUrlToken(beforeRaw)) continue;

    const hasStrongStop = /[!?]/.test(token);
    if (!hasStrongStop) {
      if (!beforeClean || /^\d+$/.test(beforeClean) || PREFIX_ABBREVIATIONS.has(beforeClean)) continue;
      const nextChar = text[nextIdx]!;
      if (TAIL_ABBREVIATIONS.has(beforeClean)) {
        if (!UPPERCASE_LETTER_RE.test(nextChar)) continue;
      } else if (!SENTENCE_START_RE.test(nextChar) || nextChar === " ") {
        continue;
      }
    }

    const piece = text.slice(start, end).trim();
    if (piece) result.push(piece);
    start = nextIdx;
  }

  const tail = text.slice(start).trim();
  if (tail) result.push(tail);
  return result;
}

function isUrlToken(token: string) {
  const lower = token.toLowerCase();
  return lower.includes("://") || lower.includes("@") || lower.startsWith("www.");
}

/** Случайная пауза из настроек агента (split_pause_*_sec); без настроек — 2–4 с. */
export function splitPauseMs(agent?: object | null) {
  const row = (agent ?? {}) as { split_pause_min_sec?: unknown; split_pause_max_sec?: unknown };
  const { min, max } = readSplitPause(row.split_pause_min_sec, row.split_pause_max_sec);
  const minMs = min * 1000;
  const maxMs = max * 1000;
  return minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
}

/** Абзацы (пустая строка между ними). Лишние абзацы сверх лимита склеиваются в последнее сообщение. */
export function paragraphChunks(text: string) {
  return capChunks(splitParagraphsRaw(text));
}

export function splitReply(text: string) {
  return text
    .split(SPLIT_TAG_RE)
    .map((part) => stripSplitTag(part).trim())
    .filter((part) => part.length > 0);
}

function stripSplitTag(text: string) {
  return text.replace(SPLIT_TAG_RE, "");
}

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
