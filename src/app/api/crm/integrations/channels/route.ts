import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import {
  createChannelRuleCore,
  listChannelRulesCore,
} from "@/lib/crm/phase4";
import type { CrmAgentOption, CrmChannelProvider } from "@/lib/crm/phase4-types";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

async function listUserAgents(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
): Promise<CrmAgentOption[]> {
  let res = await admin
    .from("agents")
    .select("id, name")
    .eq("user_id", userId)
    .is("system_role", null)
    .order("created_at", { ascending: false });
  if (res.error && isMissingSystemRoleColumnError(res.error.message)) {
    res = await admin
      .from("agents")
      .select("id, name")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
  }
  if (res.error || !res.data) return [];
  return res.data.map((row) => ({
    id: String((row as Record<string, unknown>).id ?? ""),
    name:
      typeof (row as Record<string, unknown>).name === "string" &&
      String((row as Record<string, unknown>).name).trim()
        ? String((row as Record<string, unknown>).name).trim()
        : "Агент",
  }));
}

export async function GET() {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const admin = createSupabaseAdminClient();
    const [rules, agents] = await Promise.all([
      listChannelRulesCore(admin, ctx.userId),
      listUserAgents(admin, ctx.userId),
    ]);
    const agentNames = new Map(agents.map((a) => [a.id, a.name]));
    return Response.json({
      rules: rules.map((r) => ({
        ...r,
        agentName: r.agentId ? (agentNames.get(r.agentId) ?? null) : null,
      })),
      agents,
      canManageSettings: ctx.canManageSettings,
    });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить правила каналов.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Настраивать правила каналов может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const rule = await createChannelRuleCore(admin, ctx.userId, {
      provider: (typeof body?.provider === "string" ? body.provider : "all") as CrmChannelProvider,
      agentId: typeof body?.agentId === "string" ? body.agentId : null,
      pipelineId: typeof body?.pipelineId === "string" ? body.pipelineId : "",
      stageId: typeof body?.stageId === "string" ? body.stageId : "",
      createOnFirstMessage:
        typeof body?.createOnFirstMessage === "boolean" ? body.createOnFirstMessage : true,
      dedupeOpenDeal:
        typeof body?.dedupeOpenDeal === "boolean" ? body.dedupeOpenDeal : true,
      isActive: typeof body?.isActive === "boolean" ? body.isActive : true,
    });

    return Response.json({ rule }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать правило канала.");
  }
}
