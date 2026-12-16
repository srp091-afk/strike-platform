import { connection, type NextRequest } from "next/server";

import { getAccountProfile } from "@/lib/auth-user";
import { isRateLimited } from "@/lib/demo-rate-limit";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";
import { isMissingSupportSchemaError } from "@/lib/support/pure";
import {
  appendSupportMessage,
  ensureActiveSupportThread,
  getActiveSupportThread,
  getOrCreateSupportAgent,
  getSupportSettings,
  streamSupportChatCompletion,
} from "@/lib/support/server";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  await connection();

  const account = await getAccountProfile();
  if (!account) {
    return Response.json({ error: "Требуется авторизация." }, { status: 401 });
  }

  if (isRateLimited("support_chat", account.id, 30)) {
    return Response.json(
      { error: "Слишком много запросов в поддержку. Подождите пару минут." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Некорректный JSON." }, { status: 400 });
  }

  const record = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const message = typeof record.message === "string" ? record.message.trim() : "";
  const pathname = typeof record.pathname === "string" ? record.pathname.trim().slice(0, 300) : "/";
  const uiLanguage = record.uiLanguage === "en" ? "en" : "ru";

  if (!message) {
    return Response.json({ error: "Введите сообщение." }, { status: 400 });
  }
  if (message.length > 4000) {
    return Response.json({ error: "Сообщение не должно превышать 4000 символов." }, { status: 400 });
  }

  try {
    const [settings, adminStatus] = await Promise.all([getSupportSettings(), getPlatformAdminStatus()]);
    if (!settings.enabled && !adminStatus.isAdmin) {
      return Response.json({ error: "Виджет поддержки временно отключён." }, { status: 403 });
    }

    const agent = await getOrCreateSupportAgent(account.id);
    if (!agent.isActive && !adminStatus.isAdmin) {
      return Response.json({ error: "ИИ-консультант временно недоступен. Обратитесь через живую поддержку." }, { status: 503 });
    }

    const active = await getActiveSupportThread(account.id);
    const threadId = active.threadId ?? (await ensureActiveSupportThread(account.id, pathname));
    const history = active.messages
      .filter((item): item is { id: string; role: "user" | "assistant"; content: string; createdAt: string } =>
        item.role === "user" || item.role === "assistant",
      )
      .slice(-16)
      .map((item) => ({ role: item.role, content: item.content }));

    const userSaved = await appendSupportMessage({
      threadId,
      role: "user",
      content: message,
      metadata: { pathname, uiLanguage },
    });

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (payload: Record<string, unknown>) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        };

        try {
          send({ type: "thread", threadId, userMessageId: userSaved.id });

          const completion = await streamSupportChatCompletion({
            agent,
            history,
            userMessage: message,
            pathname,
            uiLanguage,
            onDelta: (delta) => {
              send({ type: "delta", delta });
            },
          });

          const finalText =
            completion.text.trim() ||
            "Не удалось сформировать ответ. Попробуйте переформулировать вопрос или передайте обращение команде.";

          const assistantSaved = await appendSupportMessage({
            threadId,
            role: "assistant",
            content: finalText,
            metadata: {
              shouldEscalate: completion.shouldEscalate,
              pathname,
              model: agent.model,
            },
          });

          send({
            type: "done",
            threadId,
            messageId: assistantSaved.id,
            content: finalText,
            shouldEscalate: completion.shouldEscalate,
          });
        } catch (err) {
          send({
            type: "error",
            message: err instanceof Error ? err.message : "Не удалось получить ответ ИИ-поддержки.",
          });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    const messageText = error instanceof Error ? error.message : "Не удалось обработать сообщение.";
    const status = isMissingSupportSchemaError(messageText) ? 503 : 500;
    return Response.json({ error: messageText }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
