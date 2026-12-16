import { after, connection, type NextRequest } from "next/server";

import { getAccountProfile } from "@/lib/auth-user";
import { isRateLimited } from "@/lib/demo-rate-limit";
import { readStrikeWallet } from "@/lib/strike-credits";
import { notifyAdminOfSupportTicket, recordSupportCabinetNotice } from "@/lib/support/notifications";
import {
  MAX_SUPPORT_ATTACHMENTS,
  buildSupportTechContext,
  isMissingSupportSchemaError,
  isMissingTelegramInboxSchemaError,
  validateTicketInput,
  type SupportAttachmentMeta,
} from "@/lib/support/pure";
import {
  appendSupportTicketMessage,
  generateSupportThreadSummary,
  getActiveSupportThread,
  getSupportSettings,
  listUserRecentTickets,
  mapAdminTicketRow,
  uploadSupportTicketAttachments,
} from "@/lib/support/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 60;

export async function GET() {
  await connection();

  const account = await getAccountProfile();
  if (!account) {
    return Response.json({ error: "Требуется авторизация." }, { status: 401 });
  }

  try {
    const tickets = await listUserRecentTickets(account.id, 10);
    return Response.json({ tickets }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить обращения." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: NextRequest) {
  await connection();

  const account = await getAccountProfile();
  if (!account) {
    return Response.json({ error: "Требуется авторизация." }, { status: 401 });
  }

  if (isRateLimited("support_ticket", account.id, 10)) {
    return Response.json(
      { error: "Слишком много обращений за короткое время. Попробуйте чуть позже." },
      { status: 429 },
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  let rawPayload: Record<string, unknown> = {};
  let files: File[] = [];
  let language = "ru";
  let viewport: string | null = null;

  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      rawPayload = {
        name: form.get("name"),
        email: form.get("email"),
        category: form.get("category"),
        message: form.get("message"),
        telegramUsername: form.get("telegramUsername"),
        includeAiContext: form.get("includeAiContext"),
        pageUrl: form.get("pageUrl"),
      };
      language = form.get("language") === "en" ? "en" : "ru";
      const rawViewport = form.get("viewport");
      viewport = typeof rawViewport === "string" && rawViewport.trim() ? rawViewport.trim() : null;
      files = form
        .getAll("files")
        .filter((entry): entry is File => entry instanceof File && entry.size > 0)
        .slice(0, MAX_SUPPORT_ATTACHMENTS);
    } else {
      const body = (await request.json()) as Record<string, unknown>;
      rawPayload = body && typeof body === "object" ? body : {};
      language = rawPayload.language === "en" ? "en" : "ru";
      viewport = typeof rawPayload.viewport === "string" && rawPayload.viewport.trim() ? rawPayload.viewport.trim() : null;
    }
  } catch {
    return Response.json({ error: "Некорректные данные формы." }, { status: 400 });
  }

  const validated = validateTicketInput(rawPayload);
  if (!validated.ok) {
    return Response.json({ error: validated.error }, { status: 400 });
  }

  try {
    const [wallet, activeThread, settings] = await Promise.all([
      readStrikeWallet(account.id).catch(() => ({ credits: 0, tier: "trial" })),
      getActiveSupportThread(account.id).catch(() => ({ threadId: null, mode: "ai" as const, messages: [], migrationMissing: false })),
      getSupportSettings(),
    ]);

    let attachments: SupportAttachmentMeta[] = [];
    if (files.length > 0) {
      attachments = await uploadSupportTicketAttachments(account.id, files);
    }

    let aiSummary: string | null = null;
    if (validated.data.includeAiContext && activeThread.threadId && activeThread.messages.length > 0) {
      aiSummary = await generateSupportThreadSummary(activeThread.threadId);
    }

    const techContext = buildSupportTechContext({
      userId: account.id,
      tier: wallet.tier,
      strikeCredits: wallet.credits,
      language,
      pageUrl: validated.data.pageUrl,
      userAgent: request.headers.get("user-agent"),
      viewport,
    });

    const admin = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();
    const baseInsert = {
      user_id: account.id,
      thread_id: activeThread.threadId,
      user_name: validated.data.name,
      user_email: validated.data.email,
      user_telegram: validated.data.telegramUsername,
      category: validated.data.category,
      message: validated.data.message,
      ai_summary: aiSummary,
      page_url: validated.data.pageUrl,
      attachments,
      tech_context: techContext,
      status: "new",
    };

    let inserted = await admin
      .from("support_tickets")
      .insert({
        ...baseInsert,
        source: "widget",
        unread_count: 1,
        last_message_at: nowIso,
      })
      .select("*")
      .single();

    if (inserted.error && isMissingTelegramInboxSchemaError(inserted.error.message)) {
      inserted = await admin.from("support_tickets").insert(baseInsert).select("*").single();
    }

    if (inserted.error || !inserted.data) {
      throw new Error(inserted.error?.message ?? "Не удалось сохранить обращение.");
    }

    const adminTicket = mapAdminTicketRow(inserted.data as Record<string, unknown>, attachments);

    await appendSupportTicketMessage({
      ticketId: adminTicket.id,
      senderRole: "user",
      content: validated.data.message,
      attachments,
    }).catch(() => null);

    after(async () => {
      await Promise.allSettled([
        notifyAdminOfSupportTicket(adminTicket, settings).catch((err) => {
          console.error("[support_tickets] notify failed:", err instanceof Error ? err.message : err);
        }),
        recordSupportCabinetNotice({
          eventType: "widget_ticket",
          ticketId: adminTicket.id,
          ticketNumber: adminTicket.ticketNumber,
          senderName: adminTicket.userName,
          senderEmail: adminTicket.userEmail,
          senderTelegram: adminTicket.userTelegram,
          category: adminTicket.category,
          messagePreview: adminTicket.message,
        }),
      ]);
    });

    return Response.json(
      {
        ticket: {
          id: adminTicket.id,
          ticketNumber: adminTicket.ticketNumber,
          category: adminTicket.category,
          status: adminTicket.status,
          message: adminTicket.message,
          createdAt: adminTicket.createdAt,
        },
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Не удалось отправить обращение.";
    return Response.json(
      { error: msg },
      { status: isMissingSupportSchemaError(msg) ? 503 : 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
