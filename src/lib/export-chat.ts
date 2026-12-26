import {
  formatFileSize,
  parseDisplayMessage,
  type ChatAttachmentKind,
  type ChatMessageAttachment,
} from "@/lib/chat-media";
import type { ChatAgentOption, ChatMessage, ChatThread } from "@/lib/chat-types";
import type { AppLocale } from "@/lib/i18n";
import { channelLabel } from "@/lib/integration-catalog";

export type ExportChatOptions = {
  locale?: AppLocale;
  origin?: string;
};

type ExportCopy = {
  htmlLang: string;
  titlePrefix: string;
  reportSubtitle: string;
  statusActive: string;
  statusPaused: string;
  statusInactive: string;
  labelClient: string;
  labelContact: string;
  labelChannel: string;
  labelAgent: string;
  labelDialogId: string;
  labelMessages: string;
  labelDuration: string;
  labelStarted: string;
  labelEnded: string;
  senderClient: string;
  senderAgent: string;
  senderSystem: string;
  empty: string;
  open: string;
  download: string;
  tooLarge: string;
  failed: string;
  unavailable: string;
  media: Record<ChatAttachmentKind, string>;
  sec: string;
  min: string;
  hour: string;
  day: string;
};

const COPY: Record<AppLocale, ExportCopy> = {
  ru: {
    htmlLang: "ru",
    titlePrefix: "Диалог",
    reportSubtitle: "Экспорт диалога",
    statusActive: "Агент активен",
    statusPaused: "На паузе",
    statusInactive: "Агент выключен",
    labelClient: "Клиент",
    labelContact: "Контакт",
    labelChannel: "Канал",
    labelAgent: "Агент",
    labelDialogId: "ID диалога",
    labelMessages: "Сообщений",
    labelDuration: "Длительность",
    labelStarted: "Начало",
    labelEnded: "Завершение",
    senderClient: "Клиент",
    senderAgent: "ИИ-агент",
    senderSystem: "Система",
    empty: "В этом диалоге пока нет сообщений.",
    open: "Открыть",
    download: "Скачать",
    tooLarge: "Файл превышает лимит размера",
    failed: "Не удалось загрузить файл",
    unavailable: "Медиафайл недоступен",
    media: {
      video: "Видео",
      image: "Фото",
      audio: "Голосовое",
      document: "Файл",
      sticker: "Стикер",
      contact: "Контакт",
      location: "Геолокация",
    },
    sec: "сек",
    min: "мин",
    hour: "ч",
    day: "д",
  },
  en: {
    htmlLang: "en",
    titlePrefix: "Conversation",
    reportSubtitle: "Conversation export",
    statusActive: "Agent active",
    statusPaused: "Paused",
    statusInactive: "Agent off",
    labelClient: "Customer",
    labelContact: "Contact",
    labelChannel: "Channel",
    labelAgent: "Agent",
    labelDialogId: "Dialog ID",
    labelMessages: "Messages",
    labelDuration: "Duration",
    labelStarted: "Started",
    labelEnded: "Ended",
    senderClient: "Customer",
    senderAgent: "AI Agent",
    senderSystem: "System",
    empty: "No messages in this conversation yet.",
    open: "Open",
    download: "Download",
    tooLarge: "File exceeds size limit",
    failed: "Failed to load file",
    unavailable: "Media unavailable",
    media: {
      video: "Video",
      image: "Photo",
      audio: "Voice message",
      document: "File",
      sticker: "Sticker",
      contact: "Contact",
      location: "Location",
    },
    sec: "s",
    min: "min",
    hour: "h",
    day: "d",
  },
  sk: {
    htmlLang: "sk",
    titlePrefix: "Konverzácia",
    reportSubtitle: "Export konverzácie",
    statusActive: "Agent aktívny",
    statusPaused: "Pozastavené",
    statusInactive: "Agent vypnutý",
    labelClient: "Klient",
    labelContact: "Kontakt",
    labelChannel: "Kanál",
    labelAgent: "Agent",
    labelDialogId: "ID dialógu",
    labelMessages: "Správ",
    labelDuration: "Trvanie",
    labelStarted: "Začiatok",
    labelEnded: "Koniec",
    senderClient: "Klient",
    senderAgent: "AI agent",
    senderSystem: "Systém",
    empty: "V tejto konverzácii zatiaľ nie sú žiadne správy.",
    open: "Otvoriť",
    download: "Stiahnuť",
    tooLarge: "Súbor prekračuje limit veľkosti",
    failed: "Nepodarilo sa načítať súbor",
    unavailable: "Médium nie je dostupné",
    media: {
      video: "Video",
      image: "Fotka",
      audio: "Hlasová správa",
      document: "Súbor",
      sticker: "Nálepka",
      contact: "Kontakt",
      location: "Poloha",
    },
    sec: "s",
    min: "min",
    hour: "h",
    day: "d",
  },
};

const DATE_FORMATTERS: Record<AppLocale, Intl.DateTimeFormat> = {
  ru: new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }),
  en: new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }),
  sk: new Intl.DateTimeFormat("sk-SK", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }),
};

/**
 * Self-contained Dark Premium HTML conversation export (Linear / Stripe / Vercel aesthetic).
 * Supports RTL (`dir="auto"` + `unicode-bidi: plaintext`), embedded media, and clean light `@media print`.
 */
export function generateChatHtml(
  dialog: ChatThread,
  messages: ChatMessage[],
  agent: Pick<ChatAgentOption, "name"> | null | undefined,
  options?: ExportChatOptions,
): string {
  const locale: AppLocale = options?.locale === "en" || options?.locale === "sk" ? options.locale : "ru";
  const copy = COPY[locale];
  const origin = options?.origin?.trim().replace(/\/$/, "") ?? "";
  const visible = messages.filter(
    (message) => message.role === "user" || message.role === "assistant" || message.role === "system",
  );
  const firstAt = visible.length > 0 ? visible[0]!.createdAt : null;
  const lastAt = visible.length > 0 ? visible[visible.length - 1]!.createdAt : null;
  const agentName = agent?.name || dialog.operatorName || copy.senderAgent;
  const clientName = dialog.title || copy.senderClient;
  const showHandle = Boolean(dialog.handle && dialog.handle !== dialog.title);

  const statusText = dialog.botActive
    ? copy.statusActive
    : dialog.pausedReason === "bot_detected"
      ? copy.statusPaused
      : copy.statusInactive;
  const statusClass = dialog.botActive
    ? "status-active"
    : dialog.pausedReason === "bot_detected"
      ? "status-paused"
      : "status-off";

  const meta: Array<{ label: string; value: string; mono?: boolean; autoDir?: boolean }> = [
    { label: copy.labelClient, value: clientName, autoDir: true },
    ...(showHandle ? [{ label: copy.labelContact, value: dialog.handle, mono: true }] : []),
    { label: copy.labelChannel, value: channelLabel(dialog.provider) },
    { label: copy.labelAgent, value: agent?.name || "—" },
    { label: copy.labelMessages, value: String(visible.length), mono: true },
    { label: copy.labelDuration, value: formatDuration(firstAt, lastAt, copy), mono: true },
    { label: copy.labelStarted, value: formatDateTime(firstAt, locale), mono: true },
    { label: copy.labelEnded, value: formatDateTime(lastAt, locale), mono: true },
    { label: copy.labelDialogId, value: dialog.id, mono: true },
  ];

  const metaHtml = meta
    .map(
      (item) => `
        <div class="meta-item">
          <div class="meta-label">${escapeHtml(item.label)}</div>
          <div class="meta-value${item.mono ? " tabular" : ""}"${item.autoDir ? ' dir="auto"' : ""}>${escapeHtml(item.value)}</div>
        </div>`,
    )
    .join("");

  const messagesHtml = visible.length
    ? visible
        .map((message) =>
          renderMessage(message, {
            copy,
            locale,
            origin,
            clientName,
            agentName,
          }),
        )
        .join("\n")
    : `<p class="empty">${escapeHtml(copy.empty)}</p>`;

  return `<!doctype html>
<html lang="${copy.htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(copy.titlePrefix)} ${escapeHtml(dialog.id)} — STRIKE</title>
<style>
  *, *::before, *::after { box-sizing: border-box; }
  :root {
    --bg: #09090B;
    --surface: #111114;
    --client-bg: #18181B;
    --border: rgba(255, 255, 255, 0.08);
    --border-agent: rgba(217, 30, 72, 0.32);
    --accent: #D91E48;
    --text: #F4F4F5;
    --muted: #71717A;
    --subtle: #A1A1AA;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--text);
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 14px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
    font-variant-numeric: tabular-nums;
  }
  .wrap {
    max-width: 900px;
    margin: 0 auto;
    padding: 36px 20px 56px;
  }
  .summary-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-top: 2px solid var(--accent);
    border-radius: 16px;
    padding: 24px 26px 22px;
    margin-bottom: 24px;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .brand-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 18px;
    margin-bottom: 18px;
    border-bottom: 1px solid var(--border);
  }
  .brand {
    display: flex;
    align-items: baseline;
    gap: 12px;
  }
  .logo {
    margin: 0;
    color: var(--text);
    font-size: 20px;
    font-weight: 700;
    letter-spacing: 0.08em;
  }
  .brand-dot { color: var(--accent); }
  .subtitle {
    font-size: 12px;
    color: var(--muted);
    font-weight: 500;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    border: 1px solid var(--border);
    background: rgba(255, 255, 255, 0.03);
    color: var(--subtle);
  }
  .pill-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--muted);
  }
  .status-active { color: #D4D4D8; border-color: rgba(16, 185, 129, 0.28); background: rgba(16, 185, 129, 0.08); }
  .status-active .pill-dot { background: #10B981; }
  .status-paused { color: #FDE68A; border-color: rgba(245, 158, 11, 0.3); background: rgba(245, 158, 11, 0.08); }
  .status-paused .pill-dot { background: #F59E0B; }
  .status-off .pill-dot { background: #71717A; }
  .meta {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
    gap: 10px;
  }
  .meta-item {
    background: rgba(255, 255, 255, 0.02);
    border: 1px solid rgba(255, 255, 255, 0.06);
    border-radius: 10px;
    padding: 10px 12px;
    min-width: 0;
  }
  .meta-label {
    color: var(--muted);
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    margin-bottom: 4px;
  }
  .meta-value {
    color: var(--text);
    font-size: 13px;
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  .tabular { font-variant-numeric: tabular-nums; }
  .messages {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .msg {
    max-width: 78%;
    border-radius: 14px;
    padding: 12px 15px;
    font-size: 14px;
    line-height: 1.6;
    overflow-wrap: anywhere;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .msg-client {
    align-self: flex-start;
    background: var(--client-bg);
    border: 1px solid var(--border);
    color: var(--text);
    border-bottom-left-radius: 4px;
  }
  .msg-agent {
    align-self: flex-end;
    background: linear-gradient(135deg, #1F1519 0%, #161215 100%);
    border: 1px solid var(--border-agent);
    color: var(--text);
    border-bottom-right-radius: 4px;
  }
  .msg-system {
    align-self: center;
    max-width: 88%;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--subtle);
    font-size: 12px;
    text-align: center;
    padding: 8px 14px;
  }
  .msg-sender {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.03em;
    color: var(--subtle);
  }
  .msg-agent .msg-sender {
    color: #E4E4E7;
  }
  .agent-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--accent);
    flex: none;
  }
  .msg-body {
    unicode-bidi: plaintext;
    text-align: start;
    white-space: pre-wrap;
  }
  .msg-media {
    margin-bottom: 8px;
  }
  .msg-media:last-child {
    margin-bottom: 0;
  }
  .media-video {
    display: block;
    width: 100%;
    max-width: 380px;
    max-height: 300px;
    border-radius: 10px;
    background: #000000;
    border: 1px solid var(--border);
  }
  .media-image {
    display: block;
    max-width: 360px;
    max-height: 300px;
    border-radius: 10px;
    border: 1px solid var(--border);
    object-fit: contain;
  }
  .media-audio {
    display: block;
    width: 280px;
    max-width: 100%;
    height: 38px;
  }
  .media-links {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 6px;
    font-size: 11px;
    color: var(--subtle);
  }
  .media-links a {
    color: #E4E4E7;
    text-decoration: none;
    border-bottom: 1px solid rgba(255, 255, 255, 0.2);
  }
  .media-links a:hover {
    color: #FFFFFF;
    border-bottom-color: var(--accent);
  }
  .file-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: rgba(255, 255, 255, 0.03);
    color: var(--text);
    text-decoration: none;
    font-size: 13px;
  }
  .file-card:hover {
    border-color: rgba(217, 30, 72, 0.4);
  }
  .file-meta {
    display: block;
    font-size: 11px;
    color: var(--muted);
    margin-top: 2px;
  }
  .media-badge {
    display: inline-flex;
    flex-direction: column;
    gap: 2px;
    padding: 7px 11px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: rgba(255, 255, 255, 0.03);
    font-size: 12px;
    color: var(--subtle);
  }
  .media-badge strong { color: var(--text); font-weight: 500; }
  .media-badge span { font-size: 11px; color: var(--muted); }
  .msg-time {
    margin-top: 7px;
    font-size: 11px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .msg-agent .msg-time { text-align: right; }
  .empty {
    color: var(--muted);
    font-size: 14px;
    text-align: center;
    padding: 40px 0;
  }
  @media (max-width: 640px) {
    .wrap { padding: 20px 14px 40px; }
    .msg { max-width: 90%; }
  }
  @media print {
    :root {
      --bg: #FFFFFF;
      --surface: #FAFAFA;
      --client-bg: #F4F4F5;
      --border: #E4E4E7;
      --border-agent: rgba(217, 30, 72, 0.35);
      --text: #111827;
      --muted: #6B7280;
      --subtle: #4B5563;
    }
    html, body { background: #FFFFFF; color: #111827; }
    .wrap { max-width: none; padding: 12px; }
    .summary-card { box-shadow: none; background: #FAFAFA; }
    .meta-item { background: #FFFFFF; border-color: #E4E4E7; }
    .msg-client { background: #F4F4F5; border-color: #E4E4E7; color: #111827; }
    .msg-agent { background: #FDF2F5; border-color: rgba(217, 30, 72, 0.32); color: #111827; }
    .msg-agent .msg-sender { color: #111827; }
    .msg-system { background: #F9FAFB; color: #4B5563; }
    .media-links a { color: #111827; border-bottom-color: #9CA3AF; }
    .file-card { background: #FFFFFF; color: #111827; }
    .media-badge { background: #FFFFFF; }
  }
</style>
</head>
<body>
  <div class="wrap">
    <header class="summary-card">
      <div class="brand-row">
        <div class="brand">
          <p class="logo">STRIKE<span class="brand-dot">.</span></p>
          <span class="subtitle">${escapeHtml(copy.reportSubtitle)}</span>
        </div>
        <div class="pills">
          <span class="pill">${escapeHtml(channelLabel(dialog.provider))}</span>
          <span class="pill ${statusClass}"><span class="pill-dot"></span>${escapeHtml(statusText)}</span>
        </div>
      </div>
      <div class="meta">${metaHtml}
      </div>
    </header>
    <main class="messages">
${messagesHtml}
    </main>
  </div>
</body>
</html>`;
}

function renderMessage(
  message: ChatMessage,
  ctx: {
    copy: ExportCopy;
    locale: AppLocale;
    origin: string;
    clientName: string;
    agentName: string;
  },
): string {
  const kind =
    message.role === "assistant" ? "msg-agent" : message.role === "system" ? "msg-system" : "msg-client";
  const parsed = parseDisplayMessage({ content: message.content, attachments: message.attachments });
  const mediaHtml = parsed.attachments
    .map((att) => renderAttachment(att, ctx.copy, ctx.origin))
    .join("");
  const bodyHtml = parsed.text
    ? `<div class="msg-body" dir="auto">${escapeHtml(parsed.text).replace(/\n/g, "<br>")}</div>`
    : "";

  const senderHtml =
    message.role === "assistant"
      ? `<div class="msg-sender"><span class="agent-dot"></span><span dir="auto">${escapeHtml(ctx.agentName)}</span></div>`
      : message.role === "user"
        ? `<div class="msg-sender"><span dir="auto">${escapeHtml(ctx.clientName)}</span></div>`
        : `<div class="msg-sender">${escapeHtml(ctx.copy.senderSystem)}</div>`;

  return `      <article class="msg ${kind}">
        ${senderHtml}
        ${mediaHtml}
        ${bodyHtml}
        <div class="msg-time">${escapeHtml(formatDateTime(message.createdAt, ctx.locale))}</div>
      </article>`;
}

function renderAttachment(attachment: ChatMessageAttachment, copy: ExportCopy, origin: string): string {
  const kindLabel = copy.media[attachment.kind] ?? copy.media.document;
  const sizeLabel = formatFileSize(attachment.sizeBytes);
  const safeUrl = attachment.status === "ready" ? resolveSafeExportUrl(attachment.url, origin) : null;
  const downloadUrl = safeUrl ? `${safeUrl}${safeUrl.includes("?") ? "&" : "?"}download=1` : null;

  if (attachment.kind === "video" && safeUrl && downloadUrl) {
    return `<div class="msg-media">
          <video class="media-video" controls playsinline preload="metadata" src="${escapeHtml(safeUrl)}"></video>
          <div class="media-links">
            <span>${escapeHtml(attachment.fileName || kindLabel)}${sizeLabel ? ` · ${escapeHtml(sizeLabel)}` : ""}</span>
            <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.open)}</a>
            <a href="${escapeHtml(downloadUrl)}" download="${escapeHtml(attachment.fileName || "video.mp4")}">${escapeHtml(copy.download)}</a>
          </div>
        </div>`;
  }

  if (attachment.kind === "image" && safeUrl && downloadUrl) {
    return `<div class="msg-media">
          <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">
            <img class="media-image" src="${escapeHtml(safeUrl)}" alt="${escapeHtml(attachment.fileName || kindLabel)}" loading="lazy">
          </a>
        </div>`;
  }

  if (attachment.kind === "audio" && safeUrl && downloadUrl) {
    return `<div class="msg-media">
          <audio class="media-audio" controls preload="metadata" src="${escapeHtml(safeUrl)}"></audio>
          <div class="media-links">
            <span>${escapeHtml(kindLabel)}${sizeLabel ? ` · ${escapeHtml(sizeLabel)}` : ""}</span>
            <a href="${escapeHtml(downloadUrl)}" download="${escapeHtml(attachment.fileName || "audio.ogg")}">${escapeHtml(copy.download)}</a>
          </div>
        </div>`;
  }

  if (attachment.kind === "document" && safeUrl && downloadUrl) {
    return `<div class="msg-media">
          <a class="file-card" href="${escapeHtml(downloadUrl)}" target="_blank" rel="noopener noreferrer" download="${escapeHtml(attachment.fileName || "file")}">
            <span>
              <strong>${escapeHtml(attachment.fileName || kindLabel)}</strong>
              <span class="file-meta">${escapeHtml(sizeLabel ? `${kindLabel} · ${sizeLabel}` : kindLabel)}</span>
            </span>
            <span>${escapeHtml(copy.download)}</span>
          </a>
        </div>`;
  }

  const detail = attachment.fileName || attachment.label || "";
  const note =
    attachment.status === "too_large"
      ? copy.tooLarge
      : attachment.status === "failed"
        ? copy.failed
        : attachment.kind === "sticker" || attachment.kind === "contact" || attachment.kind === "location"
          ? ""
          : copy.unavailable;

  return `<div class="msg-media">
          <div class="media-badge">
            <strong>${escapeHtml(detail ? `${kindLabel} · ${detail}` : kindLabel)}</strong>
            ${note ? `<span>${escapeHtml(note)}</span>` : ""}
          </div>
        </div>`;
}

function resolveSafeExportUrl(raw: string | null | undefined, origin: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return origin && /^https?:\/\//i.test(origin) ? `${origin}${trimmed}` : trimmed;
  }
  return null;
}

function formatDuration(firstAt: string | null, lastAt: string | null, copy: ExportCopy): string {
  if (!firstAt || !lastAt) return "—";
  const diffMs = new Date(lastAt).getTime() - new Date(firstAt).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return "—";
  const totalSeconds = Math.round(diffMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds} ${copy.sec}`;
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (days > 0) return `${days} ${copy.day} ${hours} ${copy.hour} ${minutes} ${copy.min}`;
  if (hours > 0) return `${hours} ${copy.hour} ${minutes} ${copy.min}`;
  return `${minutes} ${copy.min}`;
}

function formatDateTime(value: string | null, locale: AppLocale): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return DATE_FORMATTERS[locale].format(date);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
