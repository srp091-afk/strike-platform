import { connection, type NextRequest } from "next/server";
import { toFile } from "openai";

import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { getOpenAI } from "@/lib/openai";
import { authorizePublicVoiceSession } from "@/lib/voice/public-auth";

export const maxDuration = 30;

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const RATE_MAX_REQUESTS = 80;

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

export async function POST(request: NextRequest) {
  await connection();

  if (isRateLimited("voice-public-stt", clientIp(request), RATE_MAX_REQUESTS)) {
    return Response.json({ error: "Слишком много запросов. Попробуйте позже." }, { status: 429 });
  }

  const auth = await authorizePublicVoiceSession(request);
  if (!auth.ok) return auth.response;

  const form = await request.formData().catch(() => null);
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

  const { config } = auth.context.agent;
  const whisperLanguage =
    !config.multilingual && config.language !== "auto" ? config.language : undefined;

  try {
    const file = await toFile(Buffer.from(await audio.arrayBuffer()), `speech.${extension}`, { type: mime });
    const result = await getOpenAI().audio.transcriptions.create({
      file,
      model: "whisper-1",
      temperature: 0,
      ...(whisperLanguage ? { language: whisperLanguage } : {}),
    });
    const text = result.text.trim();
    return Response.json(
      { text: HALLUCINATION.test(text) ? "" : text },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[voice public stt]", error instanceof Error ? error.message : error);
    return Response.json({ error: "Не удалось распознать речь." }, { status: 502 });
  }
}
