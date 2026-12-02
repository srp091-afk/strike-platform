import { readSplitMessages, readSplitPause } from "@/lib/agent-models";
import { humanizePrompt, humanizeText, readHumanize } from "@/lib/agents/humanize-text";

const SPLIT_TAG = "[SPLIT]";

const SPLIT_RULE =
  "Если нужно отправить несколько сообщений подряд, разделяй их тегом [SPLIT]. Списки, абзацы и обычные переносы строк оставляй внутри одного сообщения. Тег [SPLIT] ставь только между отдельными сообщениями.";

const PLAIN_TEXT_RULE =
  "Никогда не используй markdown-форматирование (звездочки * или ** для жирного шрифта, решетки). Пиши только простым текстом, как обычный человек в мессенджере.";

export function systemPromptWithSplit(prompt: string, splitMessages: unknown, humanize?: unknown) {
  const base = `${prompt.trim()}\n\n${PLAIN_TEXT_RULE}`;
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
 * а если модель их не поставила, режем по абзацам: иначе настройка «Дробить текст» ничего бы не меняла.
 * Живое общение применяется уже к готовым фрагментам и не склеивает их обратно.
 */
export function replyChunks(rawText: string, splitMessages: unknown, humanize?: unknown) {
  const text = stripMarkdown(rawText);
  const chunks = !readSplitMessages(splitMessages)
    ? (() => {
        const whole = stripSplitTag(text).trim();
        return whole ? [whole] : [];
      })()
    : (() => {
        const parts = splitReply(text);
        return parts.length === 1 ? paragraphChunks(parts[0]!) : parts;
      })();
  const settings = readHumanize(humanize);
  if (!settings.enabled) return chunks;
  return chunks.map((chunk) => humanizeText(chunk, settings)).filter((chunk) => chunk.length > 0);
}

/** Пауза «на печать» между отдельными сообщениями: 2–4 с, чтобы не выглядеть как бот и не ловить бан (WhatsApp). */
const MAX_PARAGRAPH_CHUNKS = 8;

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
  const chunks = stripSplitTag(text)
    .split(/\r?\n[ \t]*\r?\n/)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0);

  if (chunks.length <= MAX_PARAGRAPH_CHUNKS) return chunks;
  const head = chunks.slice(0, MAX_PARAGRAPH_CHUNKS - 1);
  return [...head, chunks.slice(MAX_PARAGRAPH_CHUNKS - 1).join("\n\n")];
}

export function splitReply(text: string) {
  return text
    .split(SPLIT_TAG)
    .map((part) => stripSplitTag(part).trim())
    .filter((part) => part.length > 0);
}

function stripSplitTag(text: string) {
  return text.split(SPLIT_TAG).join("");
}

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
