import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { toFile } from "openai";

import {
  buildMediaSystemMarker,
  cleanMediaMimeType,
  DOCUMENT_TEXT_DELIMITER,
  formatMediaMessageContent,
  MAX_CHAT_MEDIA_BYTES,
  type ChatMessageAttachment,
} from "@/lib/chat-media";
import { makeTooLargeAttachment, uploadChatMedia } from "@/lib/chat-media-server";
import { downloadEvolutionMedia } from "@/lib/evolution-api";
import { type EvolutionInboundMedia } from "@/lib/evolution-inbound";
import { downloadGreenFile, type GreenCredentials } from "@/lib/green-api";
import { extractDocumentText } from "@/lib/knowledge";
import { getOpenAI } from "@/lib/openai";

export type WhatsAppMedia = {
  kind: "audio" | "image" | "video" | "document";
  chatId: string;
  messageId: string;
  downloadUrl: string;
  mimeType: string;
  fileName: string;
  caption: string;
};

export type VisionImage = {
  mimeType: string;
  base64: string;
};

export type MediaStorageContext = {
  supabase: SupabaseClient;
  userId: string;
  conversationId: string;
};

export type ResolvedMediaResult = {
  text: string;
  image: VisionImage | null;
  attachment: ChatMessageAttachment | null;
};

const AUDIO_TYPES = new Set(["audioMessage", "voiceMessage", "pttMessage"]);
const VIDEO_TYPES = new Set(["videoMessage", "ptvMessage"]);
const DOCUMENT_TYPES = new Set(["documentMessage", "documentWithCaptionMessage"]);

export function readGreenMedia(
  messageData: Record<string, unknown>,
  chatId: string,
  messageId: string,
): WhatsAppMedia | null {
  if (!chatId || !messageId) return null;
  const type = text(messageData.typeMessage);
  if (AUDIO_TYPES.has(type)) {
    const data = record(messageData.audioMessageData ?? messageData.voiceMessageData ?? messageData.fileMessageData);
    return {
      kind: "audio",
      chatId,
      messageId,
      downloadUrl: text(data.downloadUrl),
      mimeType: cleanMime(text(data.mimeType), "audio/ogg"),
      fileName: text(data.fileName) || "voice.ogg",
      caption: "",
    };
  }
  if (VIDEO_TYPES.has(type)) {
    const data = record(messageData.videoMessageData ?? messageData.fileMessageData);
    return {
      kind: "video",
      chatId,
      messageId,
      downloadUrl: text(data.downloadUrl),
      mimeType: cleanMime(text(data.mimeType), "video/mp4"),
      fileName: text(data.fileName) || "video.mp4",
      caption: text(data.caption).slice(0, 8000),
    };
  }
  if (type === "imageMessage") {
    const data = record(messageData.imageMessageData ?? messageData.fileMessageData);
    return {
      kind: "image",
      chatId,
      messageId,
      downloadUrl: text(data.downloadUrl),
      mimeType: cleanMime(text(data.mimeType), "image/jpeg"),
      fileName: text(data.fileName) || "image.jpg",
      caption: text(data.caption).slice(0, 8000),
    };
  }
  if (DOCUMENT_TYPES.has(type)) {
    const data = record(messageData.fileMessageData ?? messageData.documentMessageData);
    const mimeType = cleanMime(text(data.mimeType), "application/octet-stream");
    const kind: WhatsAppMedia["kind"] = mimeType.startsWith("video/")
      ? "video"
      : mimeType.startsWith("image/")
        ? "image"
        : mimeType.startsWith("audio/")
          ? "audio"
          : "document";
    return {
      kind,
      chatId,
      messageId,
      downloadUrl: text(data.downloadUrl),
      mimeType,
      fileName: text(data.fileName) || defaultFileName(kind, mimeType),
      caption: text(data.caption).slice(0, 8000),
    };
  }
  return null;
}

export async function resolveWhatsAppMedia(
  media: WhatsAppMedia,
  credentials: GreenCredentials,
  storage?: MediaStorageContext,
): Promise<ResolvedMediaResult> {
  let file: { bytes: Buffer; mimeType: string };
  try {
    file = await downloadGreenFile(
      { chatId: media.chatId, messageId: media.messageId, downloadUrl: media.downloadUrl },
      credentials,
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error ?? "");
    if (msg === "FILE_TOO_LARGE") {
      const attachment = makeTooLargeAttachment({
        kind: media.kind,
        mimeType: media.mimeType,
        fileName: media.fileName,
      });
      return {
        text: formatMediaMessageContent(media.kind, media.caption, {
          fileName: media.kind === "document" ? media.fileName : null,
          status: "too_large",
        }).slice(0, 8000),
        image: null,
        attachment,
      };
    }
    throw error;
  }

  const mimeType = cleanMime(file.mimeType || media.mimeType, defaultMime(media.kind));
  const fileName = media.fileName || defaultFileName(media.kind, mimeType);
  return processDownloadedMedia({
    kind: media.kind,
    bytes: file.bytes,
    mimeType,
    fileName,
    caption: media.caption,
    lead: "",
    storage,
  });
}

/**
 * Скачивает реальный файл из Evolution API, сохраняет в приватный бакет `chat-media`,
 * возвращает языко-нейтральный маркер `[SYSTEM_EVENT: ...]` + оригинальную подпись/транскрипцию.
 */
export async function resolveEvolutionMedia(
  instanceName: string,
  media: EvolutionInboundMedia,
  storage?: MediaStorageContext,
): Promise<ResolvedMediaResult> {
  const caption = stripQuoteIfNeeded(media.lead.trim()) || media.caption.trim();
  const quotePrefix = extractLeadingQuote(media.lead.trim());

  // Size guard BEFORE downloading large videos into memory.
  if (media.fileLength && media.fileLength > MAX_CHAT_MEDIA_BYTES && !media.base64) {
    const attachment = makeTooLargeAttachment({
      kind: media.kind,
      mimeType: media.mimeType,
      fileName: media.fileName,
      sizeBytes: media.fileLength,
    });
    const body = formatMediaMessageContent(media.kind, caption, {
      fileName: media.kind === "document" ? media.fileName : null,
      status: "too_large",
    });
    return {
      text: (quotePrefix ? `${quotePrefix}\n${body}` : body).slice(0, 8000),
      image: null,
      attachment,
    };
  }

  const downloaded = media.base64
    ? { base64: media.base64, mimeType: media.mimeType, fileName: media.fileName }
    : await downloadEvolutionMedia(instanceName, media.key, media.message, media.unwrappedMessage);

  const mimeType = cleanMime(downloaded.mimeType || media.mimeType, defaultMime(media.kind));
  const fileName = downloaded.fileName || media.fileName || defaultFileName(media.kind, mimeType);
  const bytes = Buffer.from(downloaded.base64, "base64");
  if (bytes.length < 8) throw new Error("Пустой медиафайл.");

  return processDownloadedMedia({
    kind: resolveEffectiveKind(media.kind, mimeType),
    bytes,
    mimeType,
    fileName,
    caption,
    lead: quotePrefix,
    storage,
  });
}

async function processDownloadedMedia(input: {
  kind: EvolutionInboundMedia["kind"];
  bytes: Buffer;
  mimeType: string;
  fileName: string;
  caption: string;
  lead: string;
  storage?: MediaStorageContext;
}): Promise<ResolvedMediaResult> {
  const { kind, bytes, mimeType, fileName, caption, lead, storage } = input;

  if (bytes.length > MAX_CHAT_MEDIA_BYTES) {
    const attachment = makeTooLargeAttachment({
      kind,
      mimeType,
      fileName,
      sizeBytes: bytes.length,
    });
    const body = formatMediaMessageContent(kind, caption, {
      fileName: kind === "document" ? fileName : null,
      status: "too_large",
    });
    return {
      text: (lead ? `${lead}\n${body}` : body).slice(0, 8000),
      image: null,
      attachment,
    };
  }

  const attachment = storage
    ? await uploadChatMedia(storage.supabase, {
        userId: storage.userId,
        conversationId: storage.conversationId,
        kind,
        bytes,
        mimeType,
        fileName,
      })
    : null;

  if (kind === "video") {
    const body = formatMediaMessageContent("video", caption, { status: attachment?.status });
    return {
      text: (lead ? `${lead}\n${body}` : body).slice(0, 8000),
      image: null,
      attachment,
    };
  }

  if (kind === "audio") {
    let transcript = "";
    try {
      transcript = await transcribeAudio(
        bytes,
        mimeType.startsWith("audio/") ? mimeType : "audio/ogg",
        fileName,
      );
    } catch (error) {
      console.error("[chat media] whisper", error instanceof Error ? error.message : error);
    }
    const marker = buildMediaSystemMarker("audio", { status: attachment?.status });
    const body = transcript ? `${marker}\n${transcript}` : marker;
    return {
      text: (lead ? `${lead}\n${body}` : body).slice(0, 8000),
      image: null,
      attachment,
    };
  }

  if (kind === "image") {
    const body = formatMediaMessageContent("image", caption, { status: attachment?.status });
    const visionImage: VisionImage | null =
      bytes.length <= 8_000_000
        ? {
            mimeType: mimeType.startsWith("image/") ? mimeType : "image/jpeg",
            base64: bytes.toString("base64"),
          }
        : null;
    return {
      text: (lead ? `${lead}\n${body}` : body).slice(0, 8000),
      image: visionImage,
      attachment,
    };
  }

  let extracted: string | null = null;
  try {
    extracted = await extractDocumentText(fileName, mimeType, bytes);
  } catch (error) {
    console.error("[chat media] document extract", error instanceof Error ? error.message : error);
  }
  const head = formatMediaMessageContent("document", caption, {
    fileName,
    status: attachment?.status,
  });
  const body = extracted ? `${head}\n\n${DOCUMENT_TEXT_DELIMITER}\n${extracted}` : head;
  return {
    text: (lead ? `${lead}\n${body}` : body).slice(0, 8000),
    image: null,
    attachment,
  };
}

function resolveEffectiveKind(
  declared: EvolutionInboundMedia["kind"],
  mimeType: string,
): EvolutionInboundMedia["kind"] {
  if (declared !== "document") return declared;
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("audio/")) return "audio";
  return "document";
}

function defaultMime(kind: EvolutionMediaKind) {
  if (kind === "video") return "video/mp4";
  if (kind === "audio") return "audio/ogg";
  if (kind === "image") return "image/jpeg";
  return "application/octet-stream";
}

function defaultFileName(kind: EvolutionMediaKind, mimeType: string) {
  if (kind === "video") {
    if (mimeType.includes("quicktime")) return "video.mov";
    if (mimeType.includes("webm")) return "video.webm";
    return "video.mp4";
  }
  if (kind === "audio") return audioName("", mimeType);
  if (kind === "image") return "image.jpg";
  return "file";
}

type EvolutionMediaKind = EvolutionInboundMedia["kind"];

export function visionModel(agentModel: string) {
  if (/gpt-4o|gpt-4\.1|gpt-5|gpt-6|gpt-4-turbo/i.test(agentModel)) return agentModel;
  return "gpt-4o";
}

async function transcribeAudio(bytes: Buffer, mimeType: string, fileName: string) {
  const file = await toFile(bytes, audioName(fileName, mimeType), { type: mimeType || "audio/ogg" });
  const result = await getOpenAI().audio.transcriptions.create({
    file,
    model: "whisper-1",
  });
  return result.text.trim();
}

function audioName(fileName: string, mimeType: string) {
  if (/\.[a-z0-9]+$/i.test(fileName)) return fileName;
  if (mimeType.includes("mpeg")) return "voice.mp3";
  if (mimeType.includes("mp4")) return "voice.mp4";
  if (mimeType.includes("wav")) return "voice.wav";
  if (mimeType.includes("webm")) return "voice.webm";
  return "voice.ogg";
}

function extractLeadingQuote(lead: string): string {
  if (!lead.startsWith(">")) return "";
  const newline = lead.indexOf("\n");
  return newline === -1 ? lead : lead.slice(0, newline).trim();
}

function stripQuoteIfNeeded(lead: string): string {
  if (!lead.startsWith(">")) return lead;
  const newline = lead.indexOf("\n");
  return newline === -1 ? "" : lead.slice(newline + 1).trim();
}

function cleanMime(value: string, fallback: string) {
  return cleanMediaMimeType(value, fallback);
}

function record(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function text(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}
