import { connection, type NextRequest } from "next/server";

import { getWorkspaceContext } from "@/lib/account-context";
import { parseStoredAttachments } from "@/lib/chat-media";
import { CHAT_MEDIA_BUCKET } from "@/lib/chat-media-server";
import { isChatUuid } from "@/lib/chats-core";
import { canAccessConversationByScope } from "@/lib/chats-scope";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const ATTACHMENT_ID_RE = /^[0-9a-zA-Z_-]{4,80}$/;
const DANGEROUS_MIME_RE =
  /^(text\/html|image\/svg\+xml|application\/xhtml\+xml|text\/javascript|application\/javascript)/i;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ messageId: string; attachmentId: string }> },
) {
  await connection();

  const { messageId, attachmentId } = await params;
  if (!isChatUuid(messageId) || !ATTACHMENT_ID_RE.test(attachmentId)) {
    return Response.json({ error: "Файл не найден." }, { status: 404 });
  }

  let ctx;
  try {
    ctx = await getWorkspaceContext();
  } catch {
    return Response.json({ error: "Нет доступа." }, { status: 403 });
  }
  if (!ctx.effectiveUserId) {
    return Response.json({ error: "Требуется авторизация." }, { status: 401 });
  }

  const admin = createSupabaseAdminClient();
  const { data: msg, error: msgError } = await admin
    .from("messages")
    .select("id, conversation_id, attachments")
    .eq("id", messageId)
    .maybeSingle();

  if (msgError) {
    if (msgError.message.includes("attachments")) {
      return Response.json({ error: "Файл не найден." }, { status: 404 });
    }
    return Response.json({ error: msgError.message }, { status: 500 });
  }
  if (!msg?.conversation_id) {
    return Response.json({ error: "Файл не найден." }, { status: 404 });
  }

  const conversationId = String(msg.conversation_id);
  const { data: conv, error: convError } = await admin
    .from("conversations")
    .select("id, user_id")
    .eq("id", conversationId)
    .maybeSingle();

  if (convError) return Response.json({ error: convError.message }, { status: 500 });
  if (!conv || String(conv.user_id) !== ctx.effectiveUserId) {
    return Response.json({ error: "Файл не найден." }, { status: 404 });
  }

  if (ctx.permissions.crmScope !== "all") {
    const allowed = await canAccessConversationByScope(
      admin,
      { userId: ctx.effectiveUserId, actorId: ctx.sessionUserId, crmScope: ctx.permissions.crmScope },
      conversationId,
    );
    if (!allowed) {
      return Response.json({ error: "Нет доступа к файлу этого диалога." }, { status: 403 });
    }
  }

  const stored = parseStoredAttachments(msg.attachments);
  const attachment = stored.find((item) => item.id === attachmentId);
  if (
    !attachment ||
    attachment.status !== "ready" ||
    !attachment.storagePath ||
    !attachment.storagePath.startsWith(`${ctx.effectiveUserId}/`)
  ) {
    return Response.json({ error: "Файл не найден." }, { status: 404 });
  }

  const signed = await admin.storage.from(CHAT_MEDIA_BUCKET).createSignedUrl(attachment.storagePath, 120);
  if (signed.error || !signed.data?.signedUrl) {
    return Response.json({ error: "Не удалось получить файл." }, { status: 502 });
  }

  const range = request.headers.get("range");
  let upstream: Response;
  try {
    upstream = await fetch(signed.data.signedUrl, {
      headers: range ? { Range: range } : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return Response.json({ error: "Хранилище недоступно." }, { status: 502 });
  }

  if ((!upstream.ok && upstream.status !== 206) || !upstream.body) {
    return Response.json({ error: "Файл недоступен." }, { status: upstream.status === 404 ? 404 : 502 });
  }

  const rawMime = (
    attachment.mimeType ||
    upstream.headers.get("content-type") ||
    "application/octet-stream"
  )
    .split(";")[0]!
    .trim()
    .toLowerCase();

  const forceDownload = request.nextUrl.searchParams.get("download") === "1";
  const isDangerous = DANGEROUS_MIME_RE.test(rawMime);
  const contentType = isDangerous ? "application/octet-stream" : rawMime || "application/octet-stream";
  const dispositionType = forceDownload || isDangerous ? "attachment" : "inline";
  const fileName = sanitizeHeaderFileName(attachment.fileName || "file");
  const asciiFallback = fileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_") || "file";

  const headers = new Headers({
    "Content-Type": contentType,
    "Content-Disposition": `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, max-age=300",
  });

  for (const headerName of ["content-length", "content-range", "accept-ranges"]) {
    const val = upstream.headers.get(headerName);
    if (val) headers.set(headerName, val);
  }
  if (!headers.has("accept-ranges")) {
    headers.set("Accept-Ranges", "bytes");
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers,
  });
}

function sanitizeHeaderFileName(value: string): string {
  return value.replace(/[\\/\r\n\0"]+/g, "_").trim().slice(0, 140) || "file";
}
