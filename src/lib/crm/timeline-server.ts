import "server-only";

import { toFile } from "openai";

import { getAccountProfile } from "@/lib/auth-user";
import {
  CRM_ATTACHMENTS_BUCKET,
  MAX_CRM_FILE_BYTES,
  type StorageSigner,
  type StorageUploader,
  type VoiceTranscriber,
} from "@/lib/crm/timeline";
import type { CrmAuthor } from "@/lib/crm/timeline-types";
import { getOpenAI } from "@/lib/openai";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const HALLUCINATION =
  /^(?:\W*(?:продолжение следует|субтитры\b.*|редактор субтитров.*|спасибо за просмотр|thanks? for watching|thank you for watching|subtitles by.*|amara\.org.*)\W*)$/i;

let bucketReady: Promise<void> | null = null;

export async function ensureCrmAttachmentsBucket(
  admin = createSupabaseAdminClient(),
): Promise<void> {
  if (!bucketReady) {
    bucketReady = (async () => {
      const existing = await admin.storage.getBucket(CRM_ATTACHMENTS_BUCKET);
      if (existing.data) return;
      const created = await admin.storage.createBucket(CRM_ATTACHMENTS_BUCKET, {
        public: false,
        fileSizeLimit: MAX_CRM_FILE_BYTES,
      });
      if (created.error && !/already exists/i.test(created.error.message)) {
        throw new Error(created.error.message);
      }
    })().catch((err) => {
      bucketReady = null;
      throw err;
    });
  }
  await bucketReady;
}

export async function resolveCrmAuthor(): Promise<CrmAuthor> {
  const profile = await getAccountProfile().catch(() => null);
  return {
    id: profile?.id ?? null,
    name: profile?.displayName || profile?.email || "Менеджер",
  };
}

export function createCrmStorageHelpers(admin = createSupabaseAdminClient()): {
  uploadStorage: StorageUploader;
  signUrl: StorageSigner;
  downloadStorage: (path: string) => Promise<Buffer>;
} {
  return {
    uploadStorage: async (path, bytes, mimeType) => {
      await ensureCrmAttachmentsBucket(admin);
      const res = await admin.storage.from(CRM_ATTACHMENTS_BUCKET).upload(path, bytes, {
        contentType: mimeType,
        cacheControl: "3600",
        upsert: false,
      });
      if (res.error) throw new Error(res.error.message);
    },
    signUrl: async (path) => {
      const res = await admin.storage.from(CRM_ATTACHMENTS_BUCKET).createSignedUrl(path, 3600);
      return res.data?.signedUrl ?? null;
    },
    downloadStorage: async (path) => {
      const res = await admin.storage.from(CRM_ATTACHMENTS_BUCKET).download(path);
      if (res.error || !res.data) {
        throw new Error(res.error?.message || "Не удалось скачать аудиофайл из хранилища.");
      }
      return Buffer.from(await res.data.arrayBuffer());
    },
  };
}

export const transcribeCrmVoiceAudio: VoiceTranscriber = async (bytes, mimeType, ext) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const runModel = async (model: "gpt-4o-mini-transcribe" | "whisper-1") => {
      const file = await toFile(bytes, `voice-note.${ext}`, { type: mimeType });
      return getOpenAI().audio.transcriptions.create(
        {
          file,
          model,
          temperature: 0,
        },
        { signal: controller.signal },
      );
    };

    let result: { text: string };
    try {
      result = await runModel("gpt-4o-mini-transcribe");
    } catch {
      if (controller.signal.aborted) throw new Error("Таймаут транскрибации.");
      result = await runModel("whisper-1");
    }

    const text = result.text.trim();
    return HALLUCINATION.test(text) ? "" : text;
  } finally {
    clearTimeout(timer);
  }
};

export async function generateCrmAiSummaryJson(contextText: string): Promise<string> {
  const completion = await getOpenAI().chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.2,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: `Ты старший CRM-аналитик. Проанализируй данные сделки, заметки, звонки и переписку с клиентом и верни строгий JSON со следующими 4 ключами (на том же языке, на котором идёт переписка, по умолчанию — русский):
{
  "need": "Что хочет клиент (1-3 коротких предложения, по существу)",
  "objections": "Ключевые возражения, сомнения и риски (если нет — кратко напиши что явных возражений нет)",
  "agreements": "Текущие договорённости, цены, сроки (если нет — кратко напиши что договорённости в процессе)",
  "nextStep": "Конкретный рекомендуемый следующий шаг менеджера"
}
Без markdown, без лишнего текста, только валидный JSON.`,
      },
      {
        role: "user",
        content: contextText,
      },
    ],
  });

  return completion.choices[0]?.message?.content?.trim() || "{}";
}
