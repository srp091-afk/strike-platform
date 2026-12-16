import { randomBytes } from "node:crypto";
import { connection, type NextRequest } from "next/server";

import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import {
  DEFAULT_TELEGRAM_START_GREETING,
  isMissingTelegramInboxSchemaError,
  isValidTelegramBotToken,
} from "@/lib/support/pure";
import { getSupportSettings, getSupportTelegramSecrets } from "@/lib/support/server";
import {
  resolveSupportAppUrl,
  telegramSupportDeleteWebhook,
  telegramSupportGetMe,
  telegramSupportSetWebhook,
} from "@/lib/support/telegram";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

function errorStatus(error: unknown): number {
  return error instanceof PlatformAdminError ? error.status : 500;
}

export async function POST(request: NextRequest) {
  await connection();
  try {
    await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const rawToken = typeof body?.botToken === "string" ? body.botToken.trim() : "";
    const greetingInput =
      typeof body?.startGreeting === "string" && body.startGreeting.trim()
        ? body.startGreeting.trim().slice(0, 1000)
        : undefined;

    const secrets = await getSupportTelegramSecrets();
    const tokenToUse = rawToken || secrets.botToken || "";
    if (!tokenToUse) {
      return Response.json(
        { error: "Укажите токен бота от @BotFather или задайте SUPPORT_TELEGRAM_BOT_TOKEN." },
        { status: 400 },
      );
    }
    if (!isValidTelegramBotToken(tokenToUse)) {
      return Response.json({ error: "Некорректный формат токена Telegram-бота." }, { status: 400 });
    }

    const me = await telegramSupportGetMe(tokenToUse);
    if (!me.ok) {
      return Response.json({ error: me.error }, { status: 400 });
    }

    const appUrl = resolveSupportAppUrl(request.nextUrl.origin);
    const webhookUrl = `${appUrl}/api/support/telegram/webhook`;
    const secretToken = randomBytes(24).toString("hex");

    const hooked = await telegramSupportSetWebhook({
      token: tokenToUse,
      webhookUrl,
      secretToken,
    });
    if (!hooked.ok) {
      return Response.json({ error: hooked.error }, { status: 502 });
    }

    const admin = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();
    const updatePayload: Record<string, unknown> = {
      id: "default",
      telegram_bot_username: me.username,
      telegram_webhook_secret: secretToken,
      telegram_webhook_connected_at: nowIso,
      updated_at: nowIso,
    };

    if (rawToken || secrets.botTokenSource === "db") {
      updatePayload.telegram_bot_token = tokenToUse;
    }
    if (greetingInput !== undefined) {
      updatePayload.telegram_start_greeting = greetingInput;
    } else if (!secrets.startGreeting) {
      updatePayload.telegram_start_greeting = DEFAULT_TELEGRAM_START_GREETING;
    }

    const { error } = await admin.from("platform_support_settings").upsert(updatePayload, { onConflict: "id" });
    if (error) {
      if (isMissingTelegramInboxSchemaError(error.message)) {
        return Response.json(
          { error: "Примените миграцию 20261217_support_telegram_inbox.sql в Supabase." },
          { status: 503 },
        );
      }
      throw new Error(error.message);
    }

    const settings = await getSupportSettings();
    return Response.json(
      { ok: true, username: me.username, webhookUrl, settings },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось подключить Webhook Telegram-бота." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function DELETE() {
  await connection();
  try {
    await requirePlatformAdmin();
    const secrets = await getSupportTelegramSecrets();
    if (secrets.botToken) {
      await telegramSupportDeleteWebhook(secrets.botToken);
    }

    const admin = createSupabaseAdminClient();
    const { error } = await admin
      .from("platform_support_settings")
      .update({
        telegram_bot_token: null,
        telegram_webhook_secret: null,
        telegram_webhook_connected_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", "default");

    if (error && !isMissingTelegramInboxSchemaError(error.message)) {
      throw new Error(error.message);
    }

    const settings = await getSupportSettings();
    return Response.json({ ok: true, settings }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось отключить Webhook." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
