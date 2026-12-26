/** Разбор входящего messages.upsert Evolution API. Без сети и без ключей. */

import {
  buildMediaSystemMarker,
  cleanMediaMimeType,
  formatMediaMessageContent,
  type ChatMessageAttachment,
} from "@/lib/chat-media";

export type EvolutionMediaKind = "audio" | "image" | "video" | "document";

export type EvolutionInboundMedia = {
  kind: EvolutionMediaKind;
  mimeType: string;
  fileName: string;
  caption: string;
  fileLength: number | null;
  /** Текст, который уже есть в сообщении: ссылка, цитата, подпись. */
  lead: string;
  base64: string | null;
  key: Record<string, unknown>;
  /** Распакованное сообщение без тяжёлых полей (для обёрток вроде associatedChildMessage). */
  unwrappedMessage: { key: Record<string, unknown>; message: unknown } | null;
  /** Полное событие без base64 — для повторной загрузки, если в вебхуке файла нет. */
  message: unknown;
};

export type EvolutionInbound = {
  text: string;
  media: EvolutionInboundMedia | null;
  passiveAttachment: ChatMessageAttachment | null;
};

const WRAPPERS = [
  "ephemeralMessage",
  "viewOnceMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
  "documentWithCaptionMessage",
  "editedMessage",
  "associatedChildMessage",
];

export function readEvolutionContent(item: unknown): EvolutionInbound {
  const data = asRecord(item);
  const inner = unwrap(asRecord(data.message));
  const mediaNode = readMediaNode(inner);
  const lead = messageText(inner, 0).slice(0, 8000);
  const base64 = readInlineBase64(data, inner);
  const key = asRecord(data.key);
  const media: EvolutionInboundMedia | null = mediaNode
    ? {
        kind: mediaNode.kind,
        mimeType: mediaNode.mimeType,
        fileName: mediaNode.fileName,
        caption: mediaNode.caption,
        fileLength: mediaNode.fileLength,
        lead,
        base64,
        key,
        unwrappedMessage: base64 ? null : { key, message: stripHeavy(inner) },
        message: base64 ? null : stripHeavy(data),
      }
    : null;

  if (media) {
    const text = formatMediaMessageContent(media.kind, lead || media.caption, {
      fileName: media.kind === "document" ? media.fileName : null,
    }).slice(0, 8000);
    return { text, media, passiveAttachment: null };
  }

  const passive = readPassive(data, inner);
  const text = (lead || passive.text).slice(0, 8000);
  return { text, media: null, passiveAttachment: passive.attachment };
}

function readPassive(
  data: Record<string, unknown>,
  inner: Record<string, unknown>,
): { text: string; attachment: ChatMessageAttachment | null } {
  const type = text(data.messageType).toLowerCase();
  if (type.includes("sticker") || inner.stickerMessage) {
    return {
      text: buildMediaSystemMarker("sticker"),
      attachment: { id: "sticker", kind: "sticker", status: "legacy" },
    };
  }
  if (inner.contactMessage || inner.contactsArrayMessage) {
    const name = text(asRecord(inner.contactMessage).displayName) || null;
    return {
      text: buildMediaSystemMarker("contact", { label: name }),
      attachment: { id: "contact", kind: "contact", status: "ready", ...(name ? { label: name } : {}) },
    };
  }
  if (inner.locationMessage || inner.liveLocationMessage) {
    const loc = asRecord(inner.locationMessage ?? inner.liveLocationMessage);
    const name = text(loc.name) || text(loc.address) || null;
    return {
      text: buildMediaSystemMarker("location", { label: name }),
      attachment: { id: "location", kind: "location", status: "ready", ...(name ? { label: name } : {}) },
    };
  }
  return { text: "", attachment: null };
}

function readMediaNode(inner: Record<string, unknown>): {
  kind: EvolutionMediaKind;
  mimeType: string;
  fileName: string;
  caption: string;
  fileLength: number | null;
} | null {
  const video = asRecord(inner.videoMessage ?? inner.ptvMessage);
  if (Object.keys(video).length > 0) {
    const mimeType = cleanMime(text(video.mimetype), "video/mp4");
    return {
      kind: "video",
      mimeType,
      fileName: text(video.fileName) || defaultFileName("video", mimeType),
      caption: text(video.caption).slice(0, 8000),
      fileLength: readFileLength(video.fileLength),
    };
  }
  const audio = asRecord(inner.audioMessage ?? inner.pttMessage);
  if (Object.keys(audio).length > 0) {
    const mimeType = cleanMime(text(audio.mimetype), "audio/ogg");
    return {
      kind: "audio",
      mimeType,
      fileName: text(audio.fileName) || defaultFileName("audio", mimeType),
      caption: "",
      fileLength: readFileLength(audio.fileLength),
    };
  }
  const image = asRecord(inner.imageMessage);
  if (Object.keys(image).length > 0) {
    const mimeType = cleanMime(text(image.mimetype), "image/jpeg");
    return {
      kind: "image",
      mimeType,
      fileName: text(image.fileName) || defaultFileName("image", mimeType),
      caption: text(image.caption).slice(0, 8000),
      fileLength: readFileLength(image.fileLength),
    };
  }
  const document = asRecord(inner.documentMessage);
  if (Object.keys(document).length > 0) {
    const mimeType = cleanMime(text(document.mimetype), "application/octet-stream");
    const fileName = text(document.fileName) || text(document.title) || "file";
    const fileLength = readFileLength(document.fileLength);
    if (mimeType.startsWith("image/")) {
      return { kind: "image", mimeType, fileName, caption: text(document.caption).slice(0, 8000), fileLength };
    }
    if (mimeType.startsWith("audio/")) {
      return { kind: "audio", mimeType, fileName, caption: "", fileLength };
    }
    if (mimeType.startsWith("video/")) {
      return { kind: "video", mimeType, fileName, caption: text(document.caption).slice(0, 8000), fileLength };
    }
    return {
      kind: "document",
      mimeType,
      fileName,
      caption: text(document.caption).slice(0, 8000),
      fileLength,
    };
  }
  return null;
}

function defaultFileName(kind: EvolutionMediaKind, mimeType: string) {
  if (kind === "video") {
    if (mimeType.includes("quicktime")) return "video.mov";
    if (mimeType.includes("webm")) return "video.webm";
    if (mimeType.includes("3gpp")) return "video.3gp";
    return "video.mp4";
  }
  if (kind === "audio") {
    if (mimeType.includes("mpeg")) return "voice.mp3";
    if (mimeType.includes("mp4")) return "voice.m4a";
    if (mimeType.includes("wav")) return "voice.wav";
    return "voice.ogg";
  }
  if (kind === "image") {
    if (mimeType.includes("png")) return "image.png";
    if (mimeType.includes("webp")) return "image.webp";
    if (mimeType.includes("gif")) return "image.gif";
    return "image.jpg";
  }
  return "file";
}

function readFileLength(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.round(value);
  if (typeof value === "string") {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    if (typeof rec.low === "number" && Number.isFinite(rec.low)) {
      const high = typeof rec.high === "number" && Number.isFinite(rec.high) ? rec.high : 0;
      const combined = (high >>> 0) * 0x100000000 + (rec.low >>> 0);
      if (Number.isFinite(combined) && combined >= 0) return Math.round(combined);
    }
  }
  return null;
}

function messageText(message: unknown, depth: number): string {
  if (depth > 4) return "";
  const record = unwrap(asRecord(message));
  const conversation = typeof record.conversation === "string" ? record.conversation.trim() : "";
  const extended = asRecord(record.extendedTextMessage);
  const extendedText = text(extended.text);
  const link = text(extended.canonicalUrl) || text(extended.matchedText);
  let body = conversation || extendedText;
  if (link && body && !body.includes(link)) body = `${body}\n${link}`;
  if (!body && link) body = link;
  if (!body) {
    body =
      text(asRecord(record.buttonsResponseMessage).selectedDisplayText) ||
      text(asRecord(record.templateButtonReplyMessage).selectedDisplayText) ||
      text(asRecord(record.listResponseMessage).title) ||
      text(asRecord(asRecord(record.listResponseMessage).singleSelectReply).selectedRowId) ||
      text(asRecord(record.imageMessage).caption) ||
      text(asRecord(record.videoMessage).caption) ||
      text(asRecord(record.ptvMessage).caption) ||
      text(asRecord(record.documentMessage).caption);
  }
  const quote = depth === 0 ? quotedSnippet(record) : "";
  if (quote && body) return `> ${quote}\n${body}`;
  if (quote) return `> ${quote}`;
  return body;
}

function quotedSnippet(record: Record<string, unknown>) {
  const contexts = [
    asRecord(asRecord(record.extendedTextMessage).contextInfo),
    asRecord(asRecord(record.imageMessage).contextInfo),
    asRecord(asRecord(record.videoMessage).contextInfo),
    asRecord(asRecord(record.ptvMessage).contextInfo),
    asRecord(asRecord(record.documentMessage).contextInfo),
    asRecord(asRecord(record.audioMessage).contextInfo),
    asRecord(record.contextInfo),
  ];
  for (const context of contexts) {
    if (!context.quotedMessage) continue;
    const quoted = messageText(context.quotedMessage, 1).replace(/\s+/g, " ").trim();
    if (quoted) return quoted.slice(0, 500);
  }
  return "";
}

function unwrap(message: Record<string, unknown>) {
  let current = message;
  for (let depth = 0; depth < 5; depth += 1) {
    const wrapper = WRAPPERS.find((key) => current[key]);
    if (!wrapper) break;
    const next = asRecord(asRecord(current[wrapper]).message);
    if (Object.keys(next).length === 0) break;
    current = next;
  }
  return current;
}

function readInlineBase64(data: Record<string, unknown>, inner: Record<string, unknown>) {
  const message = asRecord(data.message);
  const raw = text(data.base64) || text(message.base64) || text(inner.base64);
  const cleaned = raw.replace(/^data:[^;]+;base64,/i, "").replace(/\s/g, "");
  if (cleaned.length < 32) return null;
  return cleaned;
}

function stripHeavy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripHeavy);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key === "base64" || key === "jpegThumbnail") continue;
    out[key] = stripHeavy(item);
  }
  return out;
}

function cleanMime(value: string, fallback: string) {
  return cleanMediaMimeType(value, fallback);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function text(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}
