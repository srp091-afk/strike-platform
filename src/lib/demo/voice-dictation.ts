import { TEXT_DEMO_MAX_MESSAGE_CHARS } from "@/lib/demo/text-demo-config";

export const VOICE_DICTATION_MAX_BYTES = 10 * 1024 * 1024;
export const VOICE_DICTATION_MIN_BYTES = 600;
export const VOICE_DICTATION_MIN_DURATION_MS = 500;
export const VOICE_DICTATION_MAX_DURATION_SEC = 90;
export const VOICE_DICTATION_RATE_LIMIT_PER_MIN = 15;
export const VOICE_DICTATION_RATE_WINDOW_MS = 60_000;

export const VOICE_DICTATION_MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "audio/webm": "webm",
  "audio/mp4": "mp4",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
};

const EXTENSION_TO_MIME: Readonly<Record<string, string>> = {
  webm: "audio/webm",
  mp4: "audio/mp4",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  wav: "audio/wav",
  mp3: "audio/mpeg",
};

export const VOICE_RECORDING_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
] as const;

const WHISPER_HALLUCINATION_RE =
  /^(?:\W*(?:продолжение следует|субтитры\b.*|редактор субтитров.*|спасибо за просмотр|подписывайтесь на канал.*|thanks? for watching|thank you for watching|subtitles by.*|amara\.org.*|ďakujem za pozornosť|titulky vytvoril.*)\W*)$/i;

const ONLY_PUNCTUATION_RE = /^[\s.,;:!?…\-–—'"«»„“()[\]{}]+$/;

/** Форматирует секунды записи в компактный таймер `M:SS` (`0:00`, `0:05`, `1:30`). */
export function formatRecordingTimer(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Выбирает первый поддерживаемый браузером кодек для `MediaRecorder` (Chrome / Firefox / iOS Safari). */
export function selectSupportedRecordingMimeType(
  isTypeSupported?: (mime: string) => boolean,
): string | null {
  if (typeof isTypeSupported !== "function") return null;
  for (const candidate of VOICE_RECORDING_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(candidate)) return candidate;
    } catch {
      // Ignore browser quirks on unsupported codec strings.
    }
  }
  return null;
}

/** Определяет безопасный MIME-тип и расширение для загрузки аудио в OpenAI STT. */
export function resolveAudioUploadExtension(
  mimeType: string | null | undefined,
  fileName?: string | null,
): { mime: string; extension: string } | null {
  const cleanMime = typeof mimeType === "string" ? mimeType.split(";")[0]?.trim().toLowerCase() ?? "" : "";
  if (cleanMime && cleanMime in VOICE_DICTATION_MIME_EXTENSIONS) {
    return { mime: cleanMime, extension: VOICE_DICTATION_MIME_EXTENSIONS[cleanMime]! };
  }

  if (typeof fileName === "string" && fileName.includes(".")) {
    const ext = fileName.split(".").pop()?.trim().toLowerCase() ?? "";
    if (ext && ext in EXTENSION_TO_MIME) {
      return { mime: EXTENSION_TO_MIME[ext]!, extension: ext };
    }
  }

  return null;
}

export type DictationAudioValidationResult =
  | { ok: true; mime: string; extension: string }
  | { ok: false; code: "empty" | "too_short" | "too_large" | "unsupported_mime" };

/** Валидирует метаданные аудиофайла перед отправкой в STT. */
export function validateDictationAudioMeta(input: {
  sizeBytes: number;
  durationMs?: number | null;
  mimeType?: string | null;
  fileName?: string | null;
}): DictationAudioValidationResult {
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
    return { ok: false, code: "empty" };
  }
  if (input.sizeBytes > VOICE_DICTATION_MAX_BYTES) {
    return { ok: false, code: "too_large" };
  }
  if (
    typeof input.durationMs === "number" &&
    Number.isFinite(input.durationMs) &&
    input.durationMs >= 0 &&
    input.durationMs < VOICE_DICTATION_MIN_DURATION_MS
  ) {
    return { ok: false, code: "too_short" };
  }
  const resolved = resolveAudioUploadExtension(input.mimeType, input.fileName);
  if (!resolved) {
    return { ok: false, code: "unsupported_mime" };
  }
  return { ok: true, mime: resolved.mime, extension: resolved.extension };
}

/** Аккуратно вставляет расшифрованный текст в существующий черновик с сохранением пробелов/переносов и лимита длины. */
export function mergeDictatedText(
  existingDraft: string,
  dictatedText: string,
  maxLength = TEXT_DEMO_MAX_MESSAGE_CHARS,
): string {
  const cleanDictated = dictatedText.trim();
  if (!cleanDictated) return existingDraft.slice(0, maxLength);

  if (!existingDraft.trim()) {
    return cleanDictated.slice(0, maxLength);
  }

  const separator = /\s$/.test(existingDraft) ? "" : " ";
  return `${existingDraft}${separator}${cleanDictated}`.slice(0, maxLength);
}

/** Отфильтровывает типовые «галлюцинации» Whisper/STT на тишине и шуме. */
export function isWhisperHallucination(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (ONLY_PUNCTUATION_RE.test(trimmed)) return true;
  return WHISPER_HALLUCINATION_RE.test(trimmed);
}

/**
 * Очищает результат AI-форматирования: снимает случайные кавычки/markdown-блоки
 * и защищает от ситуации, когда модель вместо редактуры решила «ответить» пользователю.
 */
export function sanitizeFormattedDictation(formatted: string, fallbackRaw: string): string {
  const raw = fallbackRaw.trim();
  let cleaned = formatted.trim();
  if (!cleaned) return raw;

  // Убираем случайные ```...``` обёртки
  const fenceMatch = /^```[a-z]*\s*([\s\S]*?)\s*```$/i.exec(cleaned);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  // Снимаем парные внешние кавычки, если исходный текст не был в кавычках
  const pairs: Array<[string, string]> = [
    ['"', '"'],
    ["«", "»"],
    ["„", "“"],
    ["'", "'"],
  ];
  for (const [open, close] of pairs) {
    if (
      cleaned.length >= 2 &&
      cleaned.startsWith(open) &&
      cleaned.endsWith(close) &&
      !(raw.startsWith(open) && raw.endsWith(close))
    ) {
      cleaned = cleaned.slice(open.length, -close.length).trim();
      break;
    }
  }

  if (!cleaned) return raw;

  // Если ответ подозрительно длиннее исходной фразы — вероятно модель начала отвечать вместо редактуры.
  if (cleaned.length > raw.length * 2.5 + 80) {
    return raw;
  }

  return cleaned;
}
