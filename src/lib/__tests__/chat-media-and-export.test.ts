import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildMediaSystemMarker,
  cleanMediaMimeType,
  DOCUMENT_TEXT_DELIMITER,
  normalizeDialogueForLlm,
  normalizeUserContentForLlm,
  parseDisplayMessage,
  parseEvolutionMediaResponse,
  parsePreviewMedia,
  parseStoredAttachments,
} from "@/lib/chat-media";
import type { ChatMessage, ChatThread } from "@/lib/chat-types";
import { readEvolutionContent } from "@/lib/evolution-inbound";
import { generateChatHtml } from "@/lib/export-chat";
import { MEDIA_EVENT_LANGUAGE_RULE, systemPromptWithSplit } from "@/lib/reply";

const CYRILLIC_RE = /[\u0400-\u04FF]/;

test("readEvolutionContent emits neutral markers for video, ptv, image, audio, document, sticker, contact, location", () => {
  const video = readEvolutionContent({
    key: { id: "vid1" },
    messageType: "videoMessage",
    message: {
      videoMessage: {
        mimetype: "video/mp4",
        fileLength: "1234567",
      },
    },
  });
  assert.equal(video.media?.kind, "video");
  assert.equal(video.media?.fileLength, 1234567);
  assert.equal(video.text, "[SYSTEM_EVENT: user sent a video attachment]");
  assert.equal(CYRILLIC_RE.test(video.text), false);

  const videoWithHebrewCaption = readEvolutionContent({
    key: { id: "vid2" },
    messageType: "videoMessage",
    message: {
      videoMessage: {
        mimetype: "video/mp4",
        caption: "כמה עולה הטיפול הזה?",
        fileLength: { low: 50000, high: 0 },
      },
    },
  });
  assert.equal(videoWithHebrewCaption.media?.kind, "video");
  assert.equal(videoWithHebrewCaption.media?.fileLength, 50000);
  assert.equal(
    videoWithHebrewCaption.text,
    "[SYSTEM_EVENT: user sent a video attachment]\nכמה עולה הטיפול הזה?",
  );
  assert.equal(CYRILLIC_RE.test(videoWithHebrewCaption.text), false);

  const ptv = readEvolutionContent({
    key: { id: "ptv1" },
    messageType: "ptvMessage",
    message: {
      ptvMessage: { mimetype: "video/mp4" },
    },
  });
  assert.equal(ptv.media?.kind, "video");
  assert.equal(ptv.text, "[SYSTEM_EVENT: user sent a video attachment]");

  const image = readEvolutionContent({
    key: { id: "img1" },
    messageType: "imageMessage",
    message: { imageMessage: { mimetype: "image/jpeg" } },
  });
  assert.equal(image.media?.kind, "image");
  assert.equal(image.text, "[SYSTEM_EVENT: user sent an image attachment]");
  assert.equal(CYRILLIC_RE.test(image.text), false);

  const audio = readEvolutionContent({
    key: { id: "aud1" },
    messageType: "audioMessage",
    message: { audioMessage: { mimetype: "audio/ogg; codecs=opus" } },
  });
  assert.equal(audio.media?.kind, "audio");
  assert.equal(audio.text, "[SYSTEM_EVENT: user sent an audio attachment]");
  assert.equal(CYRILLIC_RE.test(audio.text), false);

  const doc = readEvolutionContent({
    key: { id: "doc1" },
    messageType: "documentMessage",
    message: {
      documentMessage: {
        mimetype: "application/pdf",
        fileName: "price-list.pdf",
      },
    },
  });
  assert.equal(doc.media?.kind, "document");
  assert.equal(doc.text, "[SYSTEM_EVENT: user sent a document attachment: price-list.pdf]");
  assert.equal(CYRILLIC_RE.test(doc.text), false);

  const sticker = readEvolutionContent({
    key: { id: "st1" },
    messageType: "stickerMessage",
    message: { stickerMessage: {} },
  });
  assert.equal(sticker.text, "[SYSTEM_EVENT: user sent a sticker]");
  assert.equal(sticker.passiveAttachment?.kind, "sticker");
  assert.equal(CYRILLIC_RE.test(sticker.text), false);

  const contact = readEvolutionContent({
    key: { id: "ct1" },
    message: { contactMessage: { displayName: "David Cohen" } },
  });
  assert.equal(contact.text, "[SYSTEM_EVENT: user sent a contact card: David Cohen]");
  assert.equal(contact.passiveAttachment?.label, "David Cohen");

  const location = readEvolutionContent({
    key: { id: "loc1" },
    message: { locationMessage: { name: "Tel Aviv" } },
  });
  assert.equal(location.text, "[SYSTEM_EVENT: user sent a location: Tel Aviv]");
  assert.equal(location.passiveAttachment?.label, "Tel Aviv");
});

test("normalizeUserContentForLlm eliminates legacy Russian media stubs and keeps customer language", () => {
  assert.equal(
    normalizeUserContentForLlm("Клиент прислал видео."),
    "[SYSTEM_EVENT: user sent a video attachment]",
  );
  assert.equal(
    normalizeUserContentForLlm("Клиент прислал видео. שלום, תראה את זה"),
    "[SYSTEM_EVENT: user sent a video attachment]\nשלום, תראה את זה",
  );
  assert.equal(
    normalizeUserContentForLlm("Клиент прислал фото."),
    "[SYSTEM_EVENT: user sent an image attachment]",
  );
  assert.equal(
    normalizeUserContentForLlm("Клиент прислал изображение."),
    "[SYSTEM_EVENT: user sent an image attachment]",
  );
  assert.equal(
    normalizeUserContentForLlm("Клиент прислал файл «invoice.pdf».\nПодпись: שלום"),
    "[SYSTEM_EVENT: user sent a document attachment: invoice.pdf]\nשלום",
  );
  assert.equal(normalizeUserContentForLlm("Изображение"), "[SYSTEM_EVENT: user sent an image attachment]");
  assert.equal(
    normalizeUserContentForLlm("Голосовое сообщение"),
    "[SYSTEM_EVENT: user sent an audio attachment]",
  );
  assert.equal(
    normalizeUserContentForLlm("שלום", [
      { id: "att-1", kind: "video", status: "ready", fileName: "demo.mp4" },
    ]),
    "[SYSTEM_EVENT: user sent a video attachment]\nשלום",
  );
});

test("Hebrew conversation followed by video (new or legacy stub) sends zero Cyrillic to LLM", () => {
  const historyWithLegacyStub = [
    { role: "user" as const, content: "שלום, כמה עולה ייעוץ?" },
    { role: "assistant" as const, content: "שלום! הייעוץ עולה 300 ש\"ח." },
    { role: "user" as const, content: "Клиент прислал видео." },
  ];
  const normalized = normalizeDialogueForLlm(historyWithLegacyStub);
  assert.equal(normalized[0]!.content, "שלום, כמה עולה ייעוץ?");
  assert.equal(normalized[1]!.content, "שלום! הייעוץ עולה 300 ש\"ח.");
  assert.equal(normalized[2]!.content, "[SYSTEM_EVENT: user sent a video attachment]");

  for (const msg of normalized) {
    if (msg.role === "user") {
      assert.equal(CYRILLIC_RE.test(msg.content), false, `User message must not leak Cyrillic: ${msg.content}`);
    }
  }

  const prompt = systemPromptWithSplit("You are a helpful Hebrew clinic assistant.", false);
  assert.ok(prompt.includes(MEDIA_EVENT_LANGUAGE_RULE));
  assert.ok(prompt.includes("[SYSTEM_EVENT: user sent a video attachment]"));
});

test("parseDisplayMessage and parsePreviewMedia strip markers, hide DOCUMENT_TEXT, and expose fallbacks", () => {
  const docMsg = parseDisplayMessage({
    content: `${buildMediaSystemMarker("document", { fileName: "menu.pdf" })}\nCheck page 2\n\n${DOCUMENT_TEXT_DELIMITER}\nLONG EXTRACTED TEXT`,
    attachments: [
      {
        id: "a1",
        kind: "document",
        status: "ready",
        fileName: "menu.pdf",
        url: "/api/chats/media/m1/a1",
      },
    ],
  });
  assert.equal(docMsg.text, "Check page 2");
  assert.equal(docMsg.attachments.length, 1);
  assert.equal(docMsg.attachments[0]!.fileName, "menu.pdf");

  const legacyVideo = parseDisplayMessage({
    content: "Клиент прислал видео. שלום?",
  });
  assert.equal(legacyVideo.text, "שלום?");
  assert.equal(legacyVideo.attachments.length, 1);
  assert.equal(legacyVideo.attachments[0]!.kind, "video");
  assert.equal(legacyVideo.attachments[0]!.status, "legacy");

  const tooLargePreview = parsePreviewMedia(
    buildMediaSystemMarker("video", { status: "too_large" }),
  );
  assert.equal(tooLargePreview.kind, "video");
  assert.equal(tooLargePreview.caption, "");

  const legacyFilePreview = parsePreviewMedia("Клиент прислал файл «contract.pdf».\nПодпись: Please review");
  assert.equal(legacyFilePreview.kind, "document");
  assert.equal(legacyFilePreview.fileName, "contract.pdf");
  assert.equal(legacyFilePreview.caption, "Please review");

  const stored = parseStoredAttachments(
    [
      {
        id: "att-123",
        kind: "video",
        status: "ready",
        mimeType: "video/mp4",
        fileName: "clip.mp4",
        sizeBytes: 2048,
        storagePath: "user-1/conv-1/att-123.mp4",
      },
    ],
    "msg-1",
  );
  assert.equal(stored[0]!.url, "/api/chats/media/msg-1/att-123");
  assert.equal("storagePath" in stored[0]!, false);
});

test("generateChatHtml renders Dark Premium theme, dir=auto, media blocks, print CSS, and escapes XSS", () => {
  const dialog: ChatThread = {
    id: "22222222-2222-4222-8222-222222222222",
    agentId: "44444444-4444-4444-8444-444444444444",
    title: "דוד <img src=x onerror=alert(1)>",
    handle: "+972501234567",
    provider: "whatsapp",
    preview: "video",
    lastMessageAt: "2026-12-26T10:10:00.000Z",
    botActive: true,
    pausedReason: null,
    operatorName: null,
  };
  const messages: ChatMessage[] = [
    {
      id: "m1",
      role: "user",
      content: "[SYSTEM_EVENT: user sent a video attachment]\nכמה זה עולה?",
      createdAt: "2026-12-26T10:00:00.000Z",
      attachments: [
        {
          id: "vid1",
          kind: "video",
          status: "ready",
          mimeType: "video/mp4",
          fileName: "tour.mp4",
          sizeBytes: 1_500_000,
          url: "/api/chats/media/m1/vid1",
        },
      ],
    },
    {
      id: "m2",
      role: "user",
      content: "",
      createdAt: "2026-12-26T10:02:00.000Z",
      attachments: [
        {
          id: "img1",
          kind: "image",
          status: "ready",
          mimeType: "image/jpeg",
          fileName: "pic.jpg",
          url: "/api/chats/media/m2/img1",
        },
        {
          id: "aud1",
          kind: "audio",
          status: "ready",
          mimeType: "audio/ogg",
          fileName: "voice.ogg",
          url: "/api/chats/media/m2/aud1",
        },
        {
          id: "doc1",
          kind: "document",
          status: "ready",
          mimeType: "application/pdf",
          fileName: 'evil"<script>.pdf',
          url: "/api/chats/media/m2/doc1",
        },
        {
          id: "bad1",
          kind: "document",
          status: "ready",
          fileName: "xss.pdf",
          url: "javascript:alert(1)",
        },
      ],
    },
    {
      id: "m3",
      role: "assistant",
      content: "שלום! המחיר הוא 250 ש\"ח.",
      createdAt: "2026-12-26T10:05:00.000Z",
    },
  ];

  const html = generateChatHtml(dialog, messages, { name: "Clinic AI" }, {
    locale: "ru",
    origin: "https://www.strikeplatform.io",
  });

  // Old bright red background is completely gone
  assert.equal(html.toLowerCase().includes("#dd0005"), false);

  // Dark Premium tokens
  assert.ok(html.includes("#09090B"));
  assert.ok(html.includes("#111114"));
  assert.ok(html.includes("#18181B"));
  assert.ok(html.includes("#1F1519"));
  assert.ok(html.includes("#D91E48"));
  assert.ok(html.includes("@media print"));
  assert.ok(html.includes("break-inside: avoid"));

  // RTL support
  assert.ok(html.includes('dir="auto"'));
  assert.ok(html.includes("unicode-bidi: plaintext"));

  // Media elements embedded cleanly
  assert.ok(html.includes("<video class=\"media-video\" controls"));
  assert.ok(html.includes("https://www.strikeplatform.io/api/chats/media/m1/vid1"));
  assert.ok(html.includes("<img class=\"media-image\""));
  assert.ok(html.includes("<audio class=\"media-audio\" controls"));
  assert.ok(html.includes("class=\"file-card\""));

  // XSS & unsafe protocol protection
  assert.equal(html.includes("<img src=x onerror=alert(1)>"), false);
  assert.equal(html.includes("<script>.pdf"), false);
  assert.equal(html.includes("javascript:alert(1)"), false);
  assert.ok(html.includes("&lt;script&gt;.pdf"));
  assert.ok(html.includes("+972501234567"));
});

test("parseEvolutionMediaResponse and cleanMediaMimeType handle data URIs and codec parameters", () => {
  assert.equal(cleanMediaMimeType("video/mp4; codecs=avc1.42E01E"), "video/mp4");
  assert.equal(cleanMediaMimeType("AUDIO/OGG; codecs=opus"), "audio/ogg");
  assert.equal(cleanMediaMimeType("", "application/octet-stream"), "application/octet-stream");

  const sampleB64 = "AAAAGGZ0eXBtcDQyAAAAAG1wNDJpc29tAAAAGGJl";
  const plain = parseEvolutionMediaResponse({
    mimetype: "video/mp4; codecs=avc1",
    fileName: "clip.mp4",
    base64: sampleB64,
  });
  assert.deepEqual(plain, {
    base64: sampleB64,
    mimeType: "video/mp4",
    fileName: "clip.mp4",
  });

  const dataUri = parseEvolutionMediaResponse({
    data: {
      base64: `data:video/mp4; codecs=avc1;base64,${sampleB64.slice(0, 16)}\n${sampleB64.slice(16)}`,
      fileName: "from-uri.mp4",
    },
  });
  assert.deepEqual(dataUri, {
    base64: sampleB64,
    mimeType: "video/mp4",
    fileName: "from-uri.mp4",
  });

  assert.equal(parseEvolutionMediaResponse({ base64: "short" }), null);
  assert.equal(parseEvolutionMediaResponse(null), null);
});

test("readEvolutionContent populates unwrappedMessage for associatedChildMessage video", () => {
  const parsed = readEvolutionContent({
    key: { id: "CHILD1", remoteJid: "995591063532@s.whatsapp.net", fromMe: true },
    messageType: "associatedChildMessage",
    message: {
      associatedChildMessage: {
        message: {
          videoMessage: {
            mimetype: "video/mp4; codecs=avc1",
            fileLength: "730000",
          },
        },
      },
    },
  });
  assert.equal(parsed.media?.kind, "video");
  assert.equal(parsed.media?.mimeType, "video/mp4");
  assert.ok(parsed.media?.unwrappedMessage);
  const unwrappedInner = parsed.media?.unwrappedMessage?.message as Record<string, unknown>;
  assert.ok(unwrappedInner && "videoMessage" in unwrappedInner);
  assert.equal("associatedChildMessage" in unwrappedInner, false);
});
