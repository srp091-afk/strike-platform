import { connection } from "next/server";

import { normalizeAgentCrmConfig } from "@/lib/crm/agent-routing";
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
    .select("id, name, agent_type, crm_config")
    .eq("user_id", userId)
    .is("system_role", null)
    .order("created_at", { ascending: false });

  if (
    res.error &&
    (isMissingSystemRoleColumnError(res.error.message) ||
      /crm_config|agent_type/i.test(res.error.message))
  ) {
    const basicRes = await admin
      .from("agents")
      .select("id, name")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    res = basicRes as unknown as typeof res;
  }
  if (res.error || !res.data) return [];

  const rows = res.data as Array<Record<string, unknown>>;
  const voiceIds = rows
    .filter((row) => row.agent_type === "voice")
    .map((row) => String(row.id ?? ""))
    .filter(Boolean);

  const voiceCfgMap = new Map<
    string,
    {
      enabled: boolean;
      pipelineId: string | null;
      stageId: string | null;
      dedupeOpenDeal: boolean;
    }
  >();

  if (voiceIds.length > 0) {
    let vRes = await admin
      .from("voice_agent_configs")
      .select("agent_id, crm_leads_enabled, crm_pipeline_id, crm_stage_id, crm_dedupe_open_deal, integrations_config")
      .in("agent_id", voiceIds);
    if (
      vRes.error &&
      /crm_pipeline_id|crm_stage_id|crm_dedupe_open_deal|integrations_config/i.test(
        vRes.error.message,
      )
    ) {
      vRes = (await admin
        .from("voice_agent_configs")
        .select("agent_id, crm_leads_enabled")
        .in("agent_id", voiceIds)) as unknown as typeof vRes;
    }
    if (!vRes.error && vRes.data) {
      for (const v of vRes.data as Array<Record<string, unknown>>) {
        const id = String(v.agent_id ?? "");
        const integ =
          v.integrations_config &&
          typeof v.integrations_config === "object" &&
          !Array.isArray(v.integrations_config)
            ? (v.integrations_config as Record<string, unknown>)
            : {};
        const pipelineId =
          typeof v.crm_pipeline_id === "string"
            ? v.crm_pipeline_id
            : typeof integ.crm_pipeline_id === "string"
              ? integ.crm_pipeline_id
              : null;
        const stageId =
          typeof v.crm_stage_id === "string"
            ? v.crm_stage_id
            : typeof integ.crm_stage_id === "string"
              ? integ.crm_stage_id
              : null;
        const dedupeOpenDeal =
          typeof v.crm_dedupe_open_deal === "boolean"
            ? v.crm_dedupe_open_deal
            : typeof integ.crm_dedupe_open_deal === "boolean"
              ? integ.crm_dedupe_open_deal
              : true;
        if (id) {
          voiceCfgMap.set(id, {
            enabled: v.crm_leads_enabled !== false,
            pipelineId,
            stageId,
            dedupeOpenDeal,
          });
        }
      }
    }
  }

  return rows.map((row) => {
    const id = String(row.id ?? "");
    const agentType: "text" | "voice" = row.agent_type === "voice" ? "voice" : "text";
    if (agentType === "voice") {
      const vc = voiceCfgMap.get(id);
      return {
        id,
        name:
          typeof row.name === "string" && row.name.trim()
            ? row.name.trim()
            : "Агент",
        agentType,
        crmConfig: {
          mode: vc?.enabled === false ? "off" : "notify_manager",
          pipelineId: vc?.pipelineId ?? null,
          stageId: vc?.stageId ?? null,
          qualifiedStageId: null,
          dedupeOpenDeal: vc?.dedupeOpenDeal ?? true,
        },
      };
    }

    return {
      id,
      name:
        typeof row.name === "string" && row.name.trim()
          ? row.name.trim()
          : "Агент",
      agentType,
      crmConfig: normalizeAgentCrmConfig(row.crm_config),
    };
  });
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
