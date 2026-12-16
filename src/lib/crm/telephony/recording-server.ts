import "server-only";

import { assertSafeWebhookUrl } from "@/lib/crm/automation";
import type { CrmCallRecord } from "@/lib/crm/phase5-types";
import { parseCallAiSummaryJson, type RawTelephonyConfig } from "@/lib/crm/telephony/service";
import { MAX_CRM_FILE_BYTES } from "@/lib/crm/timeline";
import { createCrmStorageHelpers, transcribeCrmVoiceAudio } from "@/lib/crm/timeline-server";
import { getOpenAI } from "@/lib/openai";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const AUDIO_CONTENT_TYPE_TO_EXT: Record<string, { mime: string; ext: string }> = {
  "audio/mpeg": { mime: "audio/mpeg", ext: "mp3" },
  "audio/mp3": { mime: "audio/mpeg", ext: "mp3" },
  "audio/wav": { mime: "audio/wav", ext: "wav" },
  "audio/x-wav": { mime: "audio/wav", ext: "wav" },
  "audio/ogg": { mime: "audio/ogg", ext: "ogg" },
  "audio/webm": { mime: "audio/webm", ext: "webm" },
  "audio/mp4": { mime: "audio/mp4", ext: "m4a" },
  "audio/m4a": { mime: "audio/mp4", ext: "m4a" },
  "audio/x-m4a": { mime: "audio/mp4", ext: "m4a" },
};

async function generateCallAiSummary(transcript: string): Promise<string> {
  const completion = await getOpenAI().chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.2,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: `Ты старший аналитик отдела продаж. Проанализируй транскрипт телефонного звонка и верни строгий JSON с 3 ключами на русском языке:
{
  "summary": "Суть разговора в 1-2 коротких предложениях",
  "sentiment": "positive" | "neutral" | "negative",
  "nextStep": "Конкретный следующий шаг для менеджера"
}
Без markdown и лишнего текста.`,
      },
      { role: "user", content: transcript.slice(0, 8000) },
    ],
  });
  return completion.choices[0]?.message?.content?.trim() || "{}";
}

export async function processCallRecordingAndAiSummary(input: {
  call: CrmCallRecord;
  config: RawTelephonyConfig;
}): Promise<void> {
  const { call, config } = input;
  if (!call.recordingUrl || !config.autoTranscribe) return;
  if (call.storagePath && call.transcript) return;

  try {
    let targetUrl = call.recordingUrl;
    if (
      config.provider === "twilio" &&
      targetUrl.includes("api.twilio.com") &&
      !/\.(mp3|wav)(\?|$)/i.test(targetUrl)
    ) {
      targetUrl = `${targetUrl}.mp3`;
    }

    const safe = await assertSafeWebhookUrl(targetUrl, {
      allowHttpInDev: process.env.NODE_ENV !== "production",
    });
    if (!safe.ok) {
      console.warn("[crm-telephony-recording] unsafe URL blocked:", safe.error);
      return;
    }

    const headers: Record<string, string> = {};
    if (
      config.provider === "twilio" &&
      config.credentials.accountSid &&
      config.credentials.authToken
    ) {
      const auth = Buffer.from(
        `${config.credentials.accountSid}:${config.credentials.authToken}`,
      ).toString("base64");
      headers.Authorization = `Basic ${auth}`;
    }

    const response = await fetch(safe.url.toString(), {
      method: "GET",
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      console.warn("[crm-telephony-recording] HTTP", response.status);
      return;
    }

    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (contentLength > MAX_CRM_FILE_BYTES) {
      console.warn("[crm-telephony-recording] file exceeds 20MB limit");
      return;
    }

    const arrayBuf = await response.arrayBuffer();
    const bytes = Buffer.from(arrayBuf);
    if (bytes.length === 0 || bytes.length > MAX_CRM_FILE_BYTES) return;

    const rawCt = (response.headers.get("content-type") ?? "audio/mpeg")
      .split(";")[0]
      ?.trim()
      .toLowerCase();
    const mapped = AUDIO_CONTENT_TYPE_TO_EXT[rawCt] ?? { mime: "audio/mpeg", ext: "mp3" };

    const admin = createSupabaseAdminClient();
    const { uploadStorage } = createCrmStorageHelpers(admin);
    const storagePath = `${call.userId}/calls/${call.id}-${Date.now()}.${mapped.ext}`;
    await uploadStorage(storagePath, bytes, mapped.mime);

    let transcript = "";
    try {
      transcript = await transcribeCrmVoiceAudio(bytes, mapped.mime, mapped.ext);
    } catch (err) {
      console.warn(
        "[crm-telephony-stt]",
        err instanceof Error ? err.message : err,
      );
    }

    let aiSummary = call.aiSummary;
    if (transcript) {
      try {
        const rawSummary = await generateCallAiSummary(transcript);
        aiSummary = parseCallAiSummaryJson(rawSummary);
      } catch (err) {
        console.warn(
          "[crm-telephony-summary]",
          err instanceof Error ? err.message : err,
        );
      }
    }

    const nowIso = new Date().toISOString();
    await admin
      .from("crm_calls")
      .update({
        storage_path: storagePath,
        transcript: transcript || null,
        ai_summary: aiSummary,
        updated_at: nowIso,
      })
      .eq("id", call.id)
      .eq("user_id", call.userId);

    if (call.activityId) {
      const actRes = await admin
        .from("crm_activities")
        .select("metadata")
        .eq("id", call.activityId)
        .eq("user_id", call.userId)
        .maybeSingle();
      const prevMeta =
        actRes.data?.metadata &&
        typeof actRes.data.metadata === "object" &&
        !Array.isArray(actRes.data.metadata)
          ? (actRes.data.metadata as Record<string, unknown>)
          : {};
      await admin
        .from("crm_activities")
        .update({
          metadata: {
            ...prevMeta,
            storagePath,
            ...(transcript ? { plainTranscript: transcript } : {}),
            ...(aiSummary ? { aiSummary } : {}),
          },
        })
        .eq("id", call.activityId)
        .eq("user_id", call.userId);
    }
  } catch (error) {
    console.error(
      "[crm-telephony-recording]",
      error instanceof Error ? error.message : error,
    );
  }
}
