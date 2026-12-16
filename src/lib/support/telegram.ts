import "server-only";

import { readStrikeWallet } from "@/lib/strike-credits";
import { MAX_SUPPORT_ATTACHMENT_BYTES, type SupportAttachmentMeta } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const SUPPORT_ATTACHMENTS_BUCKET = "support_attachments";

export function resolveSupportTelegramBotToken(dbToken?: string | null): {
  token: string | null;
  source: "db" | "env" | null;
} {
  const fromDb = typeof dbToken === "string" ? dbToken.trim() : "";
  if (fromDb) return { token: fromDb, source: "db" };
  const fromEnv = process.env.SUPPORT_TELEGRAM_BOT_TOKEN?.trim() ?? "";
  if (fromEnv) return { token: fromEnv, source: "env" };
  return { token: null, source: null };
}

export function resolveSupportAppUrl(requestOrigin?: string | null): string {
  const fromEnv =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    "";
  if (fromEnv) return fromEnv.replace(/\/+$/, "");

  const origin = (requestOrigin ?? "").trim().replace(/\/+$/, "");
  if (origin.startsWith("https://")) return origin;
  return "https://www.strikeplatform.io";
}

export async function telegramSupportGetMe(token: string) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
      result?: { username?: string; first_name?: string };
    } | null;
    if (!response.ok || !payload?.ok || !payload.result?.username) {
      return {
        ok: false as const,
        error: payload?.description || `Не удалось проверить токен бота (HTTP ${response.status}).`,
      };
    }
    return {
      ok: true as const,
      username: payload.result.username,
      firstName: payload.result.first_name ?? "",
    };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : "Ошибка соединения с Telegram Bot API.",
    };
  }
}

export async function telegramSupportSetWebhook(input: {
  token: string;
  webhookUrl: string;
  secretToken: string;
}) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${input.token}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: input.webhookUrl,
        secret_token: input.secretToken,
        allowed_updates: ["message"],
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
    } | null;
    if (!response.ok || !payload?.ok) {
      return {
        ok: false as const,
        error: payload?.description || `Не удалось зарегистрировать webhook (HTTP ${response.status}).`,
      };
    }
    return { ok: true as const };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : "Ошибка регистрации webhook в Telegram.",
    };
  }
}

export async function telegramSupportDeleteWebhook(token: string) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ drop_pending_updates: false }),
      signal: AbortSignal.timeout(15_000),
    });
    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
    } | null;
    if (!response.ok || !payload?.ok) {
      return {
        ok: false as const,
        error: payload?.description || `Не удалось отключить webhook (HTTP ${response.status}).`,
      };
    }
    return { ok: true as const };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : "Ошибка отключения webhook.",
    };
  }
}

export async function telegramSupportSendMessage(input: {
  token: string;
  chatId: number | string;
  text: string;
}): Promise<{ ok: true; messageId: number | null } | { ok: false; error: string }> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${input.token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: input.chatId,
        text: input.text.slice(0, 4096),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number };
    } | null;
    if (!response.ok || !payload?.ok) {
      return {
        ok: false as const,
        error: payload?.description || `Telegram sendMessage ${response.status}`,
      };
    }
    const messageId = typeof payload.result?.message_id === "number" ? payload.result.message_id : null;
    return { ok: true as const, messageId };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : "Не удалось отправить сообщение в Telegram.",
    };
  }
}

async function ensureSupportBucketForTelegram() {
  const admin = createSupabaseAdminClient();
  const options = {
    public: false,
    fileSizeLimit: MAX_SUPPORT_ATTACHMENT_BYTES,
    allowedMimeTypes: ["image/png", "image/jpeg", "image/webp"],
  };
  const existing = await admin.storage.getBucket(SUPPORT_ATTACHMENTS_BUCKET);
  if (existing.data) return;
  await admin.storage.createBucket(SUPPORT_ATTACHMENTS_BUCKET, options).catch(() => undefined);
}

/**
 * Скачивает фото из Telegram по file_id и сохраняет в приватный бакет support_attachments,
 * чтобы токен бота никогда не попадал в БД или URL браузера.
 */
export async function downloadTelegramPhotoToStorage(input: {
  token: string;
  fileId: string;
  scopeKey: string;
}): Promise<SupportAttachmentMeta | null> {
  try {
    const metaRes = await fetch(
      `https://api.telegram.org/bot${input.token}/getFile?file_id=${encodeURIComponent(input.fileId)}`,
      { signal: AbortSignal.timeout(12_000), cache: "no-store" },
    );
    const metaPayload = (await metaRes.json().catch(() => null)) as {
      ok?: boolean;
      result?: { file_path?: string; file_size?: number };
    } | null;
    const filePath = metaPayload?.ok ? metaPayload.result?.file_path : undefined;
    if (!filePath) return null;

    const fileRes = await fetch(`https://api.telegram.org/file/bot${input.token}/${filePath}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!fileRes.ok) return null;

    const arrayBuffer = await fileRes.arrayBuffer();
    if (arrayBuffer.byteLength <= 0 || arrayBuffer.byteLength > MAX_SUPPORT_ATTACHMENT_BYTES) return null;

    const lower = filePath.toLowerCase();
    const ext = lower.endsWith(".png") ? "png" : lower.endsWith(".webp") ? "webp" : "jpg";
    const mimeType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
    const storagePath = `telegram/${input.scopeKey}/${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`;

    await ensureSupportBucketForTelegram();
    const admin = createSupabaseAdminClient();
    const upload = await admin.storage
      .from(SUPPORT_ATTACHMENTS_BUCKET)
      .upload(storagePath, Buffer.from(arrayBuffer), { contentType: mimeType, upsert: false });
    if (upload.error) return null;

    return {
      path: storagePath,
      name: `telegram-photo.${ext}`,
      size: arrayBuffer.byteLength,
      mimeType,
    };
  } catch {
    return null;
  }
}

export async function resolveStrikeUserSnapshot(userId: string): Promise<{
  userId: string;
  name: string;
  email: string | null;
  tier: string;
  strikeCredits: number;
} | null> {
  const admin = createSupabaseAdminClient();
  try {
    const [userRes, profileRes, wallet] = await Promise.all([
      admin.auth.admin.getUserById(userId),
      admin.from("profiles").select("full_name").eq("id", userId).maybeSingle(),
      readStrikeWallet(userId).catch(() => ({ credits: 0, tier: "trial" })),
    ]);

    const user = userRes.data.user;
    if (!user) return null;
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const metaName =
      (typeof meta.full_name === "string" && meta.full_name.trim()) ||
      (typeof meta.name === "string" && meta.name.trim()) ||
      "";
    const profileName =
      typeof profileRes.data?.full_name === "string" ? profileRes.data.full_name.trim() : "";
    const email = user.email?.trim() || null;

    return {
      userId: user.id,
      name: profileName || metaName || email || "Пользователь STRIKE",
      email,
      tier: wallet.tier,
      strikeCredits: wallet.credits,
    };
  } catch {
    return null;
  }
}
