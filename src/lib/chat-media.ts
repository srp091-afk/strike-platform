/** Shared chat media types, neutral LLM markers, and display/preview parsers. Pure — safe for client & server. */

export type ChatAttachmentKind =
  | "video"
  | "image"
  | "audio"
  | "document"
  | "sticker"
  | "contact"
  | "location";

export type ChatAttachmentStatus = "ready" | "too_large" | "failed" | "legacy";

export type ChatMessageAttachment = {
  id: string;
  kind: ChatAttachmentKind;
  status: ChatAttachmentStatus;
  mimeType?: string | null;
  fileName?: string | null;
  sizeBytes?: number | null;
  /** Server-only storage path inside `chat-media`. Never sent to browser. */
  storagePath?: string | null;
  /** Authorized proxy URL served to UI / export. */
  url?: string | null;
  /** Extra label (e.g. contact displayName or location name). */
  label?: string | null;
};

/** 28 MB hard cap for inbound chat media (safe headroom under 30 MB bucket limit). */
export const MAX_CHAT_MEDIA_BYTES = 28 * 1024 * 1024;

export const DOCUMENT_TEXT_DELIMITER = "[DOCUMENT_TEXT]";

const VALID_KINDS = new Set<ChatAttachmentKind>([
  "video",
  "image",
  "audio",
  "document",
  "sticker",
  "contact",
  "location",
]);

const VALID_STATUSES = new Set<ChatAttachmentStatus>(["ready", "too_large", "failed", "legacy"]);

export function buildMediaSystemMarker(
  kind: ChatAttachmentKind,
  meta?: { fileName?: string | null; status?: ChatAttachmentStatus; label?: string | null },
): string {
  const cleanName = cleanInlineMeta(meta?.fileName);
  const cleanLabel = cleanInlineMeta(meta?.label);
  const tooLargeSuffix = meta?.status === "too_large" ? " (exceeds size limit)" : "";

  switch (kind) {
    case "video":
      return `[SYSTEM_EVENT: user sent a video attachment${tooLargeSuffix}]`;
    case "image":
      return `[SYSTEM_EVENT: user sent an image attachment${tooLargeSuffix}]`;
    case "audio":
      return `[SYSTEM_EVENT: user sent an audio attachment${tooLargeSuffix}]`;
    case "document": {
      const target = cleanName ? `: ${cleanName}` : "";
      return `[SYSTEM_EVENT: user sent a document attachment${tooLargeSuffix}${target}]`;
    }
    case "sticker":
      return "[SYSTEM_EVENT: user sent a sticker]";
    case "contact":
      return cleanLabel
        ? `[SYSTEM_EVENT: user sent a contact card: ${cleanLabel}]`
        : "[SYSTEM_EVENT: user sent a contact card]";
    case "location":
      return cleanLabel
        ? `[SYSTEM_EVENT: user sent a location: ${cleanLabel}]`
        : "[SYSTEM_EVENT: user sent a location]";
  }
}

export function formatMediaMessageContent(
  kind: ChatAttachmentKind,
  caption?: string | null,
  meta?: { fileName?: string | null; status?: ChatAttachmentStatus; label?: string | null },
): string {
  const marker = buildMediaSystemMarker(kind, meta);
  const cleanCaption = typeof caption === "string" ? caption.trim() : "";
  if (!cleanCaption || isExactMediaMarkerOrStub(cleanCaption)) return marker;
  return `${marker}\n${cleanCaption}`;
}

const SYSTEM_MEDIA_LINE_RE =
  /^\[SYSTEM_EVENT:\s*user sent (?:an?|the)\s+(video|image|audio|document|media|sticker|contact|location)(?:\s+(?:attachment|card))?(\s*\(exceeds size limit\))?(?::\s*([^\]]+))?\s*\]$/i;

const LEGACY_FILE_LINE_RE = /^Клиент прислал файл\s+[«"']([^»"']+)[»"']\.?\s*(.*)$/i;
const LEGACY_DOC_COLON_RE = /^Документ:\s*(.+)$/i;
const LEGACY_CAPTION_PREFIX_RE = /^Подпись:\s*/i;

type ParsedMediaLine = {
  kind: ChatAttachmentKind;
  status: "too_large" | "legacy";
  fileName: string | null;
  label: string | null;
  rest: string;
};

function matchMediaLine(line: string): ParsedMediaLine | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const sysMatch = trimmed.match(SYSTEM_MEDIA_LINE_RE);
  if (sysMatch) {
    const rawKind = sysMatch[1]!.toLowerCase();
    const kind: ChatAttachmentKind =
      rawKind === "media" ? "document" : (rawKind as ChatAttachmentKind);
    const tooLarge = Boolean(sysMatch[2]);
    const detail = sysMatch[3]?.trim() || null;
    return {
      kind,
      status: tooLarge ? "too_large" : "legacy",
      fileName: kind === "document" ? detail : null,
      label: kind === "contact" || kind === "location" ? detail : null,
      rest: "",
    };
  }

  let match: RegExpMatchArray | null;

  match = trimmed.match(/^Клиент прислал видео\.?\s*(.*)$/i);
  if (match) {
    return { kind: "video", status: "legacy", fileName: null, label: null, rest: match[1]?.trim() ?? "" };
  }

  match = trimmed.match(/^Клиент прислал (?:фото|изображение)\.?\s*(.*)$/i);
  if (match) {
    return { kind: "image", status: "legacy", fileName: null, label: null, rest: match[1]?.trim() ?? "" };
  }

  match = trimmed.match(/^Клиент прислал (?:аудио|голосовое(?:\s+сообщение)?)\.?\s*(.*)$/i);
  if (match) {
    return { kind: "audio", status: "legacy", fileName: null, label: null, rest: match[1]?.trim() ?? "" };
  }

  match = trimmed.match(/^Клиент прислал стикер\.?\s*(.*)$/i);
  if (match) {
    return { kind: "sticker", status: "legacy", fileName: null, label: null, rest: match[1]?.trim() ?? "" };
  }

  match = trimmed.match(/^Клиент прислал контакт(?::\s*(.+?))?\.?$/i);
  if (match) {
    return { kind: "contact", status: "legacy", fileName: null, label: match[1]?.trim() || null, rest: "" };
  }

  match = trimmed.match(/^Клиент прислал геолокацию(?::\s*(.+?))?\.?$/i);
  if (match) {
    return { kind: "location", status: "legacy", fileName: null, label: match[1]?.trim() || null, rest: "" };
  }

  match = trimmed.match(LEGACY_FILE_LINE_RE);
  if (match) {
    return {
      kind: "document",
      status: "legacy",
      fileName: match[1]?.trim() || null,
      label: null,
      rest: match[2]?.trim() ?? "",
    };
  }

  match = trimmed.match(/^Клиент прислал документ\.?\s*(.*)$/i);
  if (match) {
    return { kind: "document", status: "legacy", fileName: null, label: null, rest: match[1]?.trim() ?? "" };
  }

  match = trimmed.match(LEGACY_DOC_COLON_RE);
  if (match) {
    return { kind: "document", status: "legacy", fileName: match[1]?.trim() || null, label: null, rest: "" };
  }

  if (trimmed === "Изображение") {
    return { kind: "image", status: "legacy", fileName: null, label: null, rest: "" };
  }

  if (trimmed === "Голосовое сообщение") {
    return { kind: "audio", status: "legacy", fileName: null, label: null, rest: "" };
  }

  if (trimmed === "Документ") {
    return { kind: "document", status: "legacy", fileName: null, label: null, rest: "" };
  }

  if (trimmed === "Медиасообщение") {
    return { kind: "document", status: "legacy", fileName: null, label: null, rest: "" };
  }

  return null;
}

function isExactMediaMarkerOrStub(text: string): boolean {
  const parsed = matchMediaLine(text);
  return Boolean(parsed && !parsed.rest);
}

/**
 * Normalizes a customer message before sending it to the LLM.
 * Guarantees legacy Russian stubs (e.g. `Клиент прислал видео.`) are converted to
 * language-neutral `[SYSTEM_EVENT: ...]` markers — including inside multi-line collapsed bursts.
 */
export function normalizeUserContentForLlm(
  rawContent: string,
  attachments?: readonly ChatMessageAttachment[] | null,
): string {
  const normalized = rawContent.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const out: string[] = [];
  let hadMediaEvent = false;
  let lastWasLegacyFile = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push("");
      lastWasLegacyFile = false;
      continue;
    }

    // Preserve extracted document body as-is without stripping its text.
    if (trimmed === DOCUMENT_TEXT_DELIMITER) {
      out.push(DOCUMENT_TEXT_DELIMITER);
      lastWasLegacyFile = false;
      continue;
    }

    // Strip Russian `Подпись: ` label right after a legacy `Клиент прислал файл «...».` line.
    if (lastWasLegacyFile && LEGACY_CAPTION_PREFIX_RE.test(trimmed)) {
      const caption = trimmed.replace(LEGACY_CAPTION_PREFIX_RE, "").trim();
      if (caption) out.push(caption);
      lastWasLegacyFile = false;
      continue;
    }

    const parsed = matchMediaLine(trimmed);
    if (parsed) {
      hadMediaEvent = true;
      const marker = buildMediaSystemMarker(parsed.kind, {
        fileName: parsed.fileName,
        status: parsed.status,
        label: parsed.label,
      });
      out.push(marker);
      if (parsed.rest) {
        const cleanedRest = parsed.rest.replace(LEGACY_CAPTION_PREFIX_RE, "").trim();
        if (cleanedRest) out.push(cleanedRest);
      }
      lastWasLegacyFile = LEGACY_FILE_LINE_RE.test(trimmed);
      continue;
    }

    // Standalone generic `Клиент прислал ...` fallback for any unexpected Russian media stub.
    if (trimmed === "Клиент прислал изображение.") {
      hadMediaEvent = true;
      out.push(buildMediaSystemMarker("image"));
      lastWasLegacyFile = false;
      continue;
    }

    out.push(rawLine);
    lastWasLegacyFile = false;
  }

  let result = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();

  if (attachments && attachments.length > 0 && !hadMediaEvent && !/\[SYSTEM_EVENT:/i.test(result)) {
    const first = attachments[0]!;
    const marker = buildMediaSystemMarker(first.kind, {
      fileName: first.fileName,
      status: first.status,
      label: first.label,
    });
    result = result ? `${marker}\n${result}` : marker;
  }

  return result;
}

export function normalizeDialogueForLlm<
  T extends { role: "user" | "assistant"; content: string; attachments?: readonly ChatMessageAttachment[] | null },
>(dialogue: readonly T[]): Array<{ role: "user" | "assistant"; content: string }> {
  return dialogue.map((item) => {
    if (item.role !== "user") {
      return { role: item.role, content: item.content };
    }
    return {
      role: "user",
      content: normalizeUserContentForLlm(item.content, item.attachments),
    };
  });
}

export function buildChatMediaProxyUrl(
  messageId: string,
  attachmentId: string,
  options?: { download?: boolean; origin?: string },
): string {
  const path = `/api/chats/media/${encodeURIComponent(messageId)}/${encodeURIComponent(attachmentId)}`;
  const query = options?.download ? "?download=1" : "";
  const origin = options?.origin?.trim().replace(/\/$/, "") ?? "";
  return `${origin}${path}${query}`;
}

/**
 * Safely parses `messages.attachments` jsonb from DB.
 * When `messageId` is provided, maps ready attachments to authorized proxy URLs
 * and strips `storagePath` so internal paths never leave the server.
 */
export function parseStoredAttachments(raw: unknown, messageId?: string): ChatMessageAttachment[] {
  if (!Array.isArray(raw)) return [];
  const result: ChatMessageAttachment[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const id = typeof row.id === "string" ? row.id.trim() : "";
    const kind = typeof row.kind === "string" ? (row.kind.trim() as ChatAttachmentKind) : null;
    const status = typeof row.status === "string" ? (row.status.trim() as ChatAttachmentStatus) : null;
    if (!id || !kind || !VALID_KINDS.has(kind) || !status || !VALID_STATUSES.has(status)) continue;

    const mimeType = typeof row.mimeType === "string" && row.mimeType.trim() ? row.mimeType.trim() : null;
    const fileName = typeof row.fileName === "string" && row.fileName.trim() ? row.fileName.trim() : null;
    const sizeBytes =
      typeof row.sizeBytes === "number" && Number.isFinite(row.sizeBytes) && row.sizeBytes >= 0
        ? Math.round(row.sizeBytes)
        : null;
    const storagePath =
      typeof row.storagePath === "string" && row.storagePath.trim() ? row.storagePath.trim() : null;
    const label = typeof row.label === "string" && row.label.trim() ? row.label.trim() : null;
    const rawUrl = typeof row.url === "string" && row.url.trim() ? row.url.trim() : null;

    if (messageId) {
      const url =
        status === "ready" && storagePath
          ? buildChatMediaProxyUrl(messageId, id)
          : rawUrl;
      result.push({
        id,
        kind,
        status,
        ...(mimeType ? { mimeType } : {}),
        ...(fileName ? { fileName } : {}),
        ...(sizeBytes !== null ? { sizeBytes } : {}),
        ...(url ? { url } : {}),
        ...(label ? { label } : {}),
      });
    } else {
      result.push({
        id,
        kind,
        status,
        ...(mimeType ? { mimeType } : {}),
        ...(fileName ? { fileName } : {}),
        ...(sizeBytes !== null ? { sizeBytes } : {}),
        ...(storagePath ? { storagePath } : {}),
        ...(rawUrl ? { url: rawUrl } : {}),
        ...(label ? { label } : {}),
      });
    }
  }

  return result;
}

/**
 * Splits a stored chat message into clean display text (no system markers, no legacy Russian stubs,
 * no raw `[DOCUMENT_TEXT]` dump) plus structured attachments (with fallback badges for legacy/missing files).
 */
export function parseDisplayMessage(message: {
  content: string;
  attachments?: readonly ChatMessageAttachment[] | null;
}): { text: string; attachments: ChatMessageAttachment[] } {
  const withoutDocDump = stripDocumentTextDump(message.content ?? "");
  const lines = withoutDocDump.replace(/\r\n/g, "\n").split("\n");
  const visibleLines: string[] = [];
  const detected: ChatMessageAttachment[] = [];
  let lastWasLegacyFile = false;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();

    if (!trimmed) {
      if (visibleLines.length > 0 && visibleLines[visibleLines.length - 1] !== "") {
        visibleLines.push("");
      }
      lastWasLegacyFile = false;
      continue;
    }

    const parsed = matchMediaLine(trimmed);
    if (parsed) {
      detected.push({
        id: `fallback-${i}`,
        kind: parsed.kind,
        status: parsed.status,
        ...(parsed.fileName ? { fileName: parsed.fileName } : {}),
        ...(parsed.label ? { label: parsed.label } : {}),
      });
      if (parsed.rest) {
        const caption = parsed.rest.replace(LEGACY_CAPTION_PREFIX_RE, "").trim();
        if (caption) visibleLines.push(caption);
      }
      lastWasLegacyFile = LEGACY_FILE_LINE_RE.test(trimmed);
      continue;
    }

    if (lastWasLegacyFile && LEGACY_CAPTION_PREFIX_RE.test(trimmed)) {
      const caption = trimmed.replace(LEGACY_CAPTION_PREFIX_RE, "").trim();
      if (caption) visibleLines.push(caption);
      lastWasLegacyFile = false;
      continue;
    }

    visibleLines.push(rawLine);
    lastWasLegacyFile = false;
  }

  const text = visibleLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const explicit = message.attachments && message.attachments.length > 0 ? [...message.attachments] : [];
  return {
    text,
    attachments: explicit.length > 0 ? explicit : detected,
  };
}

/** Parses `conversations.last_message_preview` into media kind + optional caption for the sidebar list. */
export function parsePreviewMedia(preview: string): {
  kind: ChatAttachmentKind | null;
  caption: string;
  fileName: string | null;
  label: string | null;
} {
  const normalized = (preview ?? "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return { kind: null, caption: "", fileName: null, label: null };

  const lines = normalized.split("\n");
  const first = matchMediaLine(lines[0] ?? "");
  if (!first) {
    return { kind: null, caption: normalized, fileName: null, label: null };
  }

  const tailLines = lines
    .slice(1)
    .map((line) => line.replace(LEGACY_CAPTION_PREFIX_RE, "").trim())
    .filter((line) => line && line !== DOCUMENT_TEXT_DELIMITER);
  const caption = [first.rest.replace(LEGACY_CAPTION_PREFIX_RE, "").trim(), ...tailLines]
    .filter(Boolean)
    .join(" ")
    .trim();

  return {
    kind: first.kind,
    caption,
    fileName: first.fileName,
    label: first.label,
  };
}

export function formatFileSize(bytes?: number | null): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Strips parameters like `; codecs=opus` or `; charset=utf-8` and lowercases MIME type. */
export function cleanMediaMimeType(
  value: string | null | undefined,
  fallback = "application/octet-stream",
): string {
  if (!value) return fallback;
  const cleaned = value.split(";")[0]?.trim().toLowerCase() ?? "";
  return cleaned || fallback;
}

/**
 * Parses Evolution API `getBase64FromMediaMessage` response payloads.
 * Handles plain base64, `data:<mime>;base64,...` URIs, and nested `media.base64` / `data.base64`.
 */
export function parseEvolutionMediaResponse(payload: unknown): {
  base64: string;
  mimeType: string;
  fileName: string;
} | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const root = payload as Record<string, unknown>;
  const nestedMedia =
    root.media && typeof root.media === "object" && !Array.isArray(root.media)
      ? (root.media as Record<string, unknown>)
      : {};
  const nestedData =
    root.data && typeof root.data === "object" && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : {};

  const pickString = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const raw = pickString(root.base64) || pickString(nestedMedia.base64) || pickString(nestedData.base64);
  if (!raw) return null;

  const dataUriMatch = raw.match(/^data:([^;]+)(?:;[^,]*)?;base64,([\s\S]+)$/i);
  const embeddedMime = dataUriMatch?.[1]?.trim() ?? "";
  const cleanedBase64 = (dataUriMatch ? dataUriMatch[2]! : raw).replace(/\s/g, "");
  if (cleanedBase64.length < 32) return null;

  const rawMime =
    pickString(root.mimetype) ||
    pickString(root.mimeType) ||
    pickString(nestedMedia.mimetype) ||
    pickString(nestedData.mimetype) ||
    embeddedMime;
  const fileName =
    pickString(root.fileName) ||
    pickString(nestedMedia.fileName) ||
    pickString(nestedData.fileName);

  return {
    base64: cleanedBase64,
    mimeType: cleanMediaMimeType(rawMime, ""),
    fileName,
  };
}

function stripDocumentTextDump(content: string): string {
  const idx = content.indexOf(DOCUMENT_TEXT_DELIMITER);
  if (idx === -1) return content;
  return content.slice(0, idx).trim();
}

function cleanInlineMeta(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/[\[\]\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
}
