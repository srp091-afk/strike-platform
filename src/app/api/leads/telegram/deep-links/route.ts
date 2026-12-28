import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  buildTelegramDeepLinkUrl,
  isMissingTelegramMarketingTableError,
  normalizeTags,
  slugifyDeepLinkCode,
  validateDeepLinkCode,
} from "@/lib/leads/telegram-marketing";
import { getOwnedTelegramBot } from "@/lib/leads/telegram-marketing-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const agentId = new URL(request.url).searchParams.get("agentId")?.trim() ?? "";
    if (!agentId) return Response.json({ error: "agentId required" }, { status: 400 });

    const bot = await getOwnedTelegramBot(gate.access.userId, agentId);
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("tg_deep_links")
      .select("*")
      .eq("user_id", gate.access.userId)
      .eq("agent_id", agentId)
      .order("created_at", { ascending: false });

    if (error) {
      if (isMissingTelegramMarketingTableError(error)) {
        return Response.json({ links: [], migrationPending: true }, { headers: { "Cache-Control": "no-store" } });
      }
      throw new Error(error.message);
    }

    const links = (data ?? []).map((row) => ({
      ...row,
      assign_tags: normalizeTags(row.assign_tags),
      url: bot?.username ? buildTelegramDeepLinkUrl(bot.username, String(row.code)) : null,
    }));
    return Response.json({ links, migrationPending: false }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить Deep Links." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => ({}))) as {
      agentId?: unknown;
      name?: unknown;
      code?: unknown;
      assignTags?: unknown;
      welcomeText?: unknown;
    };

    const agentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
    if (!agentId) return Response.json({ error: "agentId required" }, { status: 400 });
    if (!name) return Response.json({ error: "Укажите название ссылки." }, { status: 400 });

    const bot = await getOwnedTelegramBot(gate.access.userId, agentId);
    if (!bot) return Response.json({ error: "Telegram-бот не найден." }, { status: 404 });

    const rawCode = typeof body.code === "string" && body.code.trim() ? body.code : slugifyDeepLinkCode(name);
    const validatedCode = validateDeepLinkCode(rawCode);
    if (!validatedCode.ok) {
      return Response.json({ error: validatedCode.error }, { status: 400 });
    }

    const assignTags = normalizeTags(body.assignTags);
    const welcomeText =
      typeof body.welcomeText === "string" && body.welcomeText.trim()
        ? body.welcomeText.trim().slice(0, 4000)
        : null;

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("tg_deep_links")
      .insert({
        user_id: gate.access.userId,
        agent_id: agentId,
        code: validatedCode.code,
        name,
        assign_tags: assignTags,
        welcome_text: welcomeText,
      })
      .select("*")
      .single();

    if (error) {
      if (isMissingTelegramMarketingTableError(error)) {
        return Response.json({ error: "Примените миграцию 20261240_telegram_marketing_core.sql." }, { status: 503 });
      }
      if (error.code === "23505" || /duplicate key/i.test(error.message)) {
        return Response.json({ error: "Ссылка с таким кодом уже существует у этого бота." }, { status: 409 });
      }
      throw new Error(error.message);
    }

    return Response.json(
      {
        link: {
          ...data,
          assign_tags: assignTags,
          url: bot.username ? buildTelegramDeepLinkUrl(bot.username, validatedCode.code) : null,
        },
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось создать ссылку." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
