import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import {
  processTelephonyEventCore,
  type RawTelephonyConfig,
} from "@/lib/crm/telephony/service";
import type { CrmTelephonyProvider } from "@/lib/crm/phase5-types";
import { normalizeCredentials, normalizeExtensionMap } from "@/lib/crm/telephony/adapters";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Запускать тест телефонии может только владелец аккаунта." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Подключение не найдено." }, { status: 404 });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const admin = createSupabaseAdminClient();
    const rowRes = await admin
      .from("crm_telephony_configs")
      .select("*")
      .eq("id", id)
      .eq("user_id", ctx.userId)
      .maybeSingle();
    if (rowRes.error) throw new Error(rowRes.error.message);
    if (!rowRes.data) return Response.json({ error: "Подключение не найдено." }, { status: 404 });

    const row = rowRes.data as Record<string, unknown>;
    const config: RawTelephonyConfig = {
      id: String(row.id),
      userId: String(row.user_id),
      provider: String(row.provider) as CrmTelephonyProvider,
      name: String(row.name || "Телефония"),
      publicToken: String(row.public_token),
      credentials: normalizeCredentials(row.credentials),
      extensionMap: normalizeExtensionMap(row.extension_map),
      autoCreateDeal: row.auto_create_deal !== false,
      pipelineId: typeof row.pipeline_id === "string" ? row.pipeline_id : null,
      stageId: typeof row.stage_id === "string" ? row.stage_id : null,
      autoTranscribe: row.auto_transcribe !== false,
      isActive: row.is_active !== false,
    };

    const mode = body?.mode === "completed" ? "completed" : "ringing";
    const phone =
      typeof body?.phone === "string" && body.phone.trim()
        ? body.phone.trim()
        : "+79995551234";
    const nowIso = new Date().toISOString();
    const firstExt = Object.keys(config.extensionMap)[0] ?? "101";

    const result = await processTelephonyEventCore(admin, config, {
      externalCallId: `test-call-${Date.now()}`,
      direction: "inbound",
      status: mode,
      callerNumber: phone,
      calleeNumber: config.credentials.callerNumber || firstExt,
      internalExtension: firstExt,
      durationSec: mode === "completed" ? 42 : 0,
      recordingUrl: null,
      startedAt: nowIso,
      endedAt: mode === "completed" ? nowIso : null,
    });

    return Response.json({ ok: true, call: result.call, createdDeal: result.createdDeal });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось выполнить тестовый звонок.");
  }
}
