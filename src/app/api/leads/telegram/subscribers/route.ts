import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import {
  isMissingTelegramMarketingTableError,
  normalizeTags,
  type TelegramSubscriberRecord,
} from "@/lib/leads/telegram-marketing";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const userId = gate.access.userId;

    const params = new URL(request.url).searchParams;
    const agentId = params.get("agentId")?.trim() ?? "";
    if (!agentId) {
      return Response.json({ error: "agentId required" }, { status: 400 });
    }
    const statusFilter = params.get("status")?.trim() ?? "all";
    const tagFilter = params.get("tag")?.trim().toLowerCase() ?? "";
    const deepLinkFilter = params.get("deepLinkCode")?.trim() ?? "";
    const search = params.get("search")?.trim().toLowerCase() ?? "";
    const limit = Math.min(200, Math.max(10, Number(params.get("limit") ?? 100) || 100));

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("tg_subscribers")
      .select("*")
      .eq("user_id", userId)
      .eq("agent_id", agentId)
      .order("last_interaction_at", { ascending: false })
      .range(0, 4999);

    if (error) {
      if (isMissingTelegramMarketingTableError(error)) {
        return Response.json(
          {
            subscribers: [],
            availableTags: [],
            counts: { total: 0, active: 0, blocked: 0 },
            migrationPending: true,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      }
      throw new Error(error.message);
    }

    const allRows = (data ?? []) as TelegramSubscriberRecord[];
    const tagsSet = new Set<string>();
    let activeCount = 0;
    let blockedCount = 0;

    for (const row of allRows) {
      if (row.status === "active") activeCount += 1;
      else if (row.status === "blocked") blockedCount += 1;
      for (const tag of normalizeTags(row.tags)) {
        tagsSet.add(tag);
      }
    }

    const filtered = allRows.filter((row) => {
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      if (tagFilter) {
        const hasTag = normalizeTags(row.tags).some((t) => t.toLowerCase() === tagFilter);
        if (!hasTag) return false;
      }
      if (deepLinkFilter && (row.deep_link_code ?? "") !== deepLinkFilter) return false;
      if (search) {
        const haystack = [row.first_name, row.last_name, row.username, row.chat_id, ...(row.tags ?? [])]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });

    return Response.json(
      {
        subscribers: filtered.slice(0, limit),
        totalFiltered: filtered.length,
        availableTags: [...tagsSet].sort((a, b) => a.localeCompare(b)),
        counts: { total: allRows.length, active: activeCount, blocked: blockedCount },
        migrationPending: false,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить подписчиков." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
