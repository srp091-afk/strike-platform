import { connection, type NextRequest } from "next/server";
import { toFile } from "openai";

import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { getOpenAI } from "@/lib/openai";
import { parseDemoLangParam } from "@/lib/voice/demo-i18n";
import { authorizePublicVoiceSession } from "@/lib/voice/public-auth";

export const maxDuration = 30;

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const MIN_AUDIO_BYTES = 800;
const RATE_MAX_REQUESTS = 80;
const STT_TIMEOUT_MS = 25_000;

const HALLUCINATION =
  /^(?:\W*(?:продолжение следует|субтитры\b.*|редактор субтитров.*|спасибо за просмотр|thanks? for watching|thank you for watching|subtitles by.*|amara\.org.*)\W*)$/i;

const EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "mp4",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

function linkSttAbortSignal(parent: AbortSignal, timeoutMs: number) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (parent.aborted) controller.abort();
  else parent.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parent.removeEventListener("abort", onAbort);
    },
  };
}

export async function POST(request: NextRequest) {
  await connection();
  const reqStart = performance.now();

  if (isRateLimited("voice-public-stt", clientIp(request), RATE_MAX_REQUESTS)) {
    return Response.json({ error: "Слишком много запросов. Попробуйте позже." }, { status: 429 });
  }

  const authStart = performance.now();
  const auth = await authorizePublicVoiceSession(request);
  const authMs = Math.round(performance.now() - authStart);
  if (!auth.ok) return auth.response;

  const form = await request.formData().catch(() => null);
  const isPartial = form?.get("partial") === "1";
  const audio = form?.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) {
    return Response.json({ error: "Нужен аудиофайл в поле audio." }, { status: 400 });
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return Response.json({ error: "Запись слишком длинная." }, { status: 413 });
  }

  const mime = audio.type.split(";")[0]?.trim().toLowerCase() ?? "";
  const extension = EXTENSIONS[mime];
  if (!extension) {
    return Response.json({ error: "Неподдерживаемый формат аудио." }, { status: 415 });
  }

  if (audio.size < MIN_AUDIO_BYTES) {
    const totalMs = Math.round(performance.now() - reqStart);
    return Response.json(
      { text: "" },
      {
        headers: {
          "Cache-Control": "no-store",
          "Server-Timing": `auth;dur=${authMs}, stt;dur=0, total;dur=${totalMs}`,
        },
      },
    );
  }

  const { config } = auth.context.agent;
  const preferredDemoLang =
    parseDemoLangParam(form?.get("languageCode")) ?? parseDemoLangParam(auth.context.payload.lang);
  const whisperLanguage =
    preferredDemoLang ?? (!config.multilingual && config.language !== "auto" ? config.language : undefined);

  const timeoutMs = isPartial ? 4_500 : STT_TIMEOUT_MS;
  const { signal, cleanup } = linkSttAbortSignal(request.signal, timeoutMs);
  const sttStart = performance.now();
  try {
    const audioBuf = Buffer.from(await audio.arrayBuffer());
    const transcribeWith = async (model: "gpt-4o-mini-transcribe" | "whisper-1", langHint?: string) => {
      const file = await toFile(audioBuf, `speech.${extension}`, { type: mime });
      return getOpenAI().audio.transcriptions.create(
        {
          file,
          model,
          temperature: 0,
          ...(langHint ? { language: langHint } : {}),
        },
        { signal },
      );
    };

    const isUnsupportedLanguageError = (err: unknown): boolean => {
      if (!err || typeof err !== "object") return false;
      const status = "status" in err ? Number((err as { status?: unknown }).status) : 0;
      const msg = "message" in err && typeof (err as { message?: unknown }).message === "string"
        ? (err as { message: string }).message
        : "";
      return status === 400 && /language/i.test(msg);
    };

    let modelUsed = "gpt-4o-mini-transcribe";
    let result: { text: string };
    try {
      result = await transcribeWith("gpt-4o-mini-transcribe", whisperLanguage);
    } catch (primaryError) {
      if (signal.aborted) throw primaryError;
      if (whisperLanguage && isUnsupportedLanguageError(primaryError)) {
        try {
          result = await transcribeWith("gpt-4o-mini-transcribe", undefined);
        } catch (retryError) {
          if (signal.aborted) throw retryError;
          modelUsed = "whisper-1";
          result = await transcribeWith("whisper-1", undefined);
        }
      } else {
        modelUsed = "whisper-1";
        try {
          result = await transcribeWith("whisper-1", whisperLanguage);
        } catch (fallbackError) {
          if (signal.aborted || !whisperLanguage || !isUnsupportedLanguageError(fallbackError)) {
            throw fallbackError;
          }
          result = await transcribeWith("whisper-1", undefined);
        }
      }
    }

    const sttMs = Math.round(performance.now() - sttStart);
    const totalMs = Math.round(performance.now() - reqStart);
    const text = result.text.trim();
    return Response.json(
      { text: HALLUCINATION.test(text) ? "" : text },
      {
        headers: {
          "Cache-Control": "no-store",
          "X-Voice-STT-Model": modelUsed,
          "Server-Timing": `auth;dur=${authMs}, stt;dur=${sttMs}, total;dur=${totalMs}`,
        },
      },
    );
  } catch (error) {
    if (isPartial) {
      return Response.json({ text: "" }, { status: 200, headers: { "Cache-Control": "no-store" } });
    }
    if (!request.signal.aborted) {
      console.error("[voice public stt]", error instanceof Error ? error.message : error);
    }
    return Response.json({ error: "Не удалось распознать речь." }, { status: 502 });
  } finally {
    cleanup();
  }
}
