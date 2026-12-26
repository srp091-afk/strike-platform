import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  cleanMediaMimeType,
  MAX_CHAT_MEDIA_BYTES,
  type ChatAttachmentKind,
  type ChatMessageAttachment,
} from "@/lib/chat-media";

export const CHAT_MEDIA_BUCKET = "chat-media";
const CHAT_MEDIA_BUCKET_LIMIT = 31_457_280; // 30 MB

let bucketReady: Promise<void> | null = null;

export async function ensureChatMediaBucket(admin: SupabaseClient): Promise<void> {
  if (!bucketReady) {
    bucketReady = (async () => {
      const existing = await admin.storage.getBucket(CHAT_MEDIA_BUCKET);
      if (existing.data) return;
      const created = await admin.storage.createBucket(CHAT_MEDIA_BUCKET, {
        public: false,
        fileSizeLimit: CHAT_MEDIA_BUCKET_LIMIT,
      });
      if (created.error && !/already exists/i.test(created.error.message)) {
        throw new Error(created.error.message);
      }
    })().catch((error) => {
      bucketReady = null;
      throw error;
    });
  }
  await bucketReady;
}

export async function uploadChatMedia(
  admin: SupabaseClient,
  input: {
    userId: string;
    conversationId: string;
    kind: ChatAttachmentKind;
    bytes: Buffer;
    mimeType?: string | null;
    fileName?: string | null;
    label?: string | null;
  },
): Promise<ChatMessageAttachment> {
  const id = crypto.randomUUID();
  const mimeType = cleanMime(input.mimeType, defaultMimeForKind(input.kind));
  const fileName = sanitizeDisplayFileName(input.fileName) || defaultFileNameForKind(input.kind, mimeType);
  const sizeBytes = input.bytes.length;

  if (sizeBytes > MAX_CHAT_MEDIA_BYTES) {
    console.error(
      "[chat-media]",
      JSON.stringify({
        stage: "size_limit",
        userId: input.userId,
        conversationId: input.conversationId,
        kind: input.kind,
        mimeType,
        sizeBytes,
        limit: MAX_CHAT_MEDIA_BYTES,
      }),
    );
    return {
      id,
      kind: input.kind,
      status: "too_large",
      mimeType,
      fileName,
      sizeBytes,
      storagePath: null,
      ...(input.label ? { label: input.label } : {}),
    };
  }

  const ext = pickExtension(fileName, mimeType, input.kind);
  const storagePath = `${input.userId}/${input.conversationId}/${id}${ext}`;

  try {
    await ensureChatMediaBucket(admin);
    const { error } = await admin.storage.from(CHAT_MEDIA_BUCKET).upload(storagePath, input.bytes, {
      contentType: mimeType || "application/octet-stream",
      cacheControl: "3600",
      upsert: false,
    });
    if (error) {
      console.error(
        "[chat-media]",
        JSON.stringify({
          stage: "supabase_upload",
          userId: input.userId,
          conversationId: input.conversationId,
          kind: input.kind,
          mimeType,
          sizeBytes,
          storagePath,
          error: error.message,
        }),
      );
      return {
        id,
        kind: input.kind,
        status: "failed",
        mimeType,
        fileName,
        sizeBytes,
        storagePath: null,
        ...(input.label ? { label: input.label } : {}),
      };
    }

    return {
      id,
      kind: input.kind,
      status: "ready",
      mimeType,
      fileName,
      sizeBytes,
      storagePath,
      ...(input.label ? { label: input.label } : {}),
    };
  } catch (error) {
    console.error(
      "[chat-media]",
      JSON.stringify({
        stage: "supabase_upload",
        userId: input.userId,
        conversationId: input.conversationId,
        kind: input.kind,
        mimeType,
        sizeBytes,
        storagePath,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return {
      id,
      kind: input.kind,
      status: "failed",
      mimeType,
      fileName,
      sizeBytes,
      storagePath: null,
      ...(input.label ? { label: input.label } : {}),
    };
  }
}

export type RemoteMediaDownloadResult =
  | { ok: true; bytes: Buffer; mimeType: string }
  | { ok: false; reason: "too_large" | "failed"; sizeBytes?: number };

/**
 * Streams a remote media URL with a strict byte ceiling to prevent OOM spikes on large videos.
 */
export async function downloadRemoteMediaWithLimit(
  url: string,
  options?: { headers?: HeadersInit; maxBytes?: number; timeoutMs?: number },
): Promise<RemoteMediaDownloadResult> {
  const maxBytes = options?.maxBytes ?? MAX_CHAT_MEDIA_BYTES;
  const timeoutMs = options?.timeoutMs ?? 60_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      headers: options?.headers,
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      return { ok: false, reason: "failed" };
    }

    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader) {
      const contentLength = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        controller.abort();
        return { ok: false, reason: "too_large", sizeBytes: contentLength };
      }
    }

    const mimeType = cleanMime(response.headers.get("content-type"), "application/octet-stream");
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        controller.abort();
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: "too_large", sizeBytes: total };
      }
      chunks.push(Buffer.from(value));
    }

    if (total === 0) return { ok: false, reason: "failed" };
    return { ok: true, bytes: Buffer.concat(chunks, total), mimeType };
  } catch (error) {
    console.error("[chat-media] download error", error instanceof Error ? error.message : error);
    return { ok: false, reason: "failed" };
  } finally {
    clearTimeout(timer);
  }
}

export function makeTooLargeAttachment(input: {
  kind: ChatAttachmentKind;
  mimeType?: string | null;
  fileName?: string | null;
  sizeBytes?: number | null;
  label?: string | null;
}): ChatMessageAttachment {
  return {
    id: crypto.randomUUID(),
    kind: input.kind,
    status: "too_large",
    ...(input.mimeType ? { mimeType: cleanMime(input.mimeType, defaultMimeForKind(input.kind)) } : {}),
    ...(input.fileName ? { fileName: sanitizeDisplayFileName(input.fileName) } : {}),
    ...(typeof input.sizeBytes === "number" && Number.isFinite(input.sizeBytes) ? { sizeBytes: Math.round(input.sizeBytes) } : {}),
    storagePath: null,
    ...(input.label ? { label: input.label } : {}),
  };
}

export function isMissingAttachmentsColumn(message: string): boolean {
  return message.includes("attachments") && (message.includes("does not exist") || message.includes("schema cache"));
}

const MIME_TO_EXT: Record<string, string> = {
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "video/3gpp": ".3gp",
  "video/x-matroska": ".mkv",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "audio/ogg": ".ogg",
  "audio/opus": ".ogg",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/m4a": ".m4a",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/webm": ".webm",
  "audio/aac": ".aac",
  "application/pdf": ".pdf",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "application/zip": ".zip",
};

function pickExtension(fileName: string, mimeType: string, kind: ChatAttachmentKind): string {
  const fromName = fileName.match(/(\.[a-z0-9]{1,8})$/i)?.[1]?.toLowerCase();
  if (fromName && /^\.[a-z0-9]{1,8}$/.test(fromName)) return fromName;
  if (MIME_TO_EXT[mimeType]) return MIME_TO_EXT[mimeType]!;
  if (kind === "video") return ".mp4";
  if (kind === "image") return ".jpg";
  if (kind === "audio") return ".ogg";
  return ".bin";
}

function defaultMimeForKind(kind: ChatAttachmentKind): string {
  if (kind === "video") return "video/mp4";
  if (kind === "image") return "image/jpeg";
  if (kind === "audio") return "audio/ogg";
  return "application/octet-stream";
}

function defaultFileNameForKind(kind: ChatAttachmentKind, mimeType: string): string {
  const ext = MIME_TO_EXT[mimeType] ?? (kind === "video" ? ".mp4" : kind === "image" ? ".jpg" : kind === "audio" ? ".ogg" : ".bin");
  if (kind === "video") return `video${ext}`;
  if (kind === "image") return `image${ext}`;
  if (kind === "audio") return `voice${ext}`;
  return `file${ext}`;
}

function sanitizeDisplayFileName(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/[\\/\r\n\t\0]+/g, "_").trim().slice(0, 140);
}

function cleanMime(value: string | null | undefined, fallback: string): string {
  return cleanMediaMimeType(value, fallback);
}
