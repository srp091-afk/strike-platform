import { connection } from "next/server";

import { encryptSecret } from "@/lib/crypto-secrets";
import { ensureDefaultPipelineCore } from "@/lib/crm/core";
import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import {
  isMissingCrmMetaCapiConfigTableError,
  isMissingMetaCapiCrmColumnsError,
  isMissingMetaCapiEventsTableError,
  isValidMetaEventName,
  normalizeCrmMetaCapiConfig,
  normalizeCrmStageMappings,
  normalizeDealCurrency,
  sanitizeTestEventCode,
  toCrmMetaCapiClientSummary,
  type CrmMetaStageMapping,
  type MetaCapiLogRow,
} from "@/lib/meta/capi";
import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";
import { parseAnalytics } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function mapLogRow(
  row: Record<string, unknown>,
  dealTitles: Map<string, string>,
  stageNames: Map<string, string>,
): MetaCapiLogRow {
  const statusRaw = typeof row.status === "string" ? row.status : "failed";
  const status: "sent" | "failed" | "skipped" =
    statusRaw === "sent" || statusRaw === "skipped" ? statusRaw : "failed";
  const crmDealId = typeof row.crm_deal_id === "string" && row.crm_deal_id ? row.crm_deal_id : null;
  const crmStageId =
    typeof row.crm_stage_id === "string" && row.crm_stage_id ? row.crm_stage_id : null;
  const rawVal = row.deal_value;
  const dealValue =
    typeof rawVal === "number" && Number.isFinite(rawVal)
      ? rawVal
      : typeof rawVal === "string" && rawVal.trim() && Number.isFinite(Number(rawVal))
        ? Number(rawVal)
        : null;

  return {
    id: String(row.id ?? ""),
    eventName: String(row.event_name ?? ""),
    eventId: String(row.event_id ?? ""),
    pixelId: String(row.pixel_id ?? ""),
    isTest: row.is_test === true,
    status,
    httpStatus: typeof row.http_status === "number" ? row.http_status : null,
    eventsReceived: typeof row.events_received === "number" ? row.events_received : null,
    fbtraceId:
      typeof row.fbtrace_id === "string" && row.fbtrace_id.trim() ? row.fbtrace_id.trim() : null,
    matchKeys: Array.isArray(row.match_keys)
      ? row.match_keys.filter((item): item is string => typeof item === "string")
      : [],
    errorMessage:
      typeof row.error_message === "string" && row.error_message.trim()
        ? row.error_message.trim()
        : null,
    createdAt: String(row.created_at ?? ""),
    crmDealId,
    crmStageId,
    dealValue,
    dealCurrency:
      typeof row.deal_currency === "string" && row.deal_currency.trim()
        ? row.deal_currency.trim()
        : null,
    dealTitle: crmDealId ? dealTitles.get(crmDealId) ?? null : null,
    stageName: crmStageId ? stageNames.get(crmStageId) ?? null : null,
  };
}

export async function GET() {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const admin = createSupabaseAdminClient();
    const userId = ctx.userId;

    const [{ pipelines }, sitesRes, cfgRes] = await Promise.all([
      ensureDefaultPipelineCore(admin, userId, { skipLegacySync: true }),
      admin
        .from("landings")
        .select("id, title, analytics_config")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(50),
      admin
        .from("crm_meta_capi_configs")
        .select(
          "user_id, enabled, pixel_id, token_encrypted, token_last4, test_event_code, default_currency, stage_mappings, updated_at",
        )
        .eq("user_id", userId)
        .maybeSingle(),
    ]);

    let migrationRequired = false;
    let config = toCrmMetaCapiClientSummary(null);

    if (cfgRes.error) {
      if (isMissingCrmMetaCapiConfigTableError(cfgRes.error.message)) {
        migrationRequired = true;
      } else {
        throw new Error(cfgRes.error.message);
      }
    } else if (cfgRes.data) {
      config = toCrmMetaCapiClientSummary(cfgRes.data);
    }

    const sitePixels: Array<{ landingId: string; title: string; pixelId: string }> = [];
    if (!sitesRes.error && Array.isArray(sitesRes.data)) {
      for (const row of sitesRes.data as Array<Record<string, unknown>>) {
        const analytics = parseAnalytics(row.analytics_config);
        const cleanPixel = sanitizeMetaPixelId(analytics.metaPixelId);
        if (!cleanPixel) continue;
        sitePixels.push({
          landingId: String(row.id ?? ""),
          title: typeof row.title === "string" && row.title.trim() ? row.title.trim() : "Site",
          pixelId: cleanPixel,
        });
      }
    }

    const stageNames = new Map<string, string>();
    for (const pipe of pipelines) {
      for (const stage of pipe.stages) {
        stageNames.set(stage.id, stage.name);
      }
    }

    let rawEvents: Array<Record<string, unknown>> = [];
    let eventsRes = await admin
      .from("meta_capi_events")
      .select(
        "id, event_name, event_id, pixel_id, is_test, status, http_status, events_received, fbtrace_id, match_keys, error_message, created_at, crm_deal_id, crm_stage_id, deal_value, deal_currency",
      )
      .eq("user_id", userId)
      .eq("action_source", "system_generated")
      .order("created_at", { ascending: false })
      .limit(15);

    if (eventsRes.error && isMissingMetaCapiCrmColumnsError(eventsRes.error.message)) {
      migrationRequired = true;
      eventsRes = (await admin
        .from("meta_capi_events")
        .select(
          "id, event_name, event_id, pixel_id, is_test, status, http_status, events_received, fbtrace_id, match_keys, error_message, created_at, crm_deal_id",
        )
        .eq("user_id", userId)
        .eq("action_source", "system_generated")
        .order("created_at", { ascending: false })
        .limit(15)) as typeof eventsRes;
    }

    if (eventsRes.error) {
      if (isMissingMetaCapiEventsTableError(eventsRes.error.message)) {
        migrationRequired = true;
      } else {
        console.error("[meta-capi-crm-get-events]", eventsRes.error.message);
      }
    } else if (Array.isArray(eventsRes.data)) {
      rawEvents = eventsRes.data as Array<Record<string, unknown>>;
    }

    const dealIds = [
      ...new Set(
        rawEvents
          .map((row) => (typeof row.crm_deal_id === "string" ? row.crm_deal_id : ""))
          .filter(Boolean),
      ),
    ];
    const dealTitles = new Map<string, string>();
    if (dealIds.length > 0) {
      const dealsRes = await admin
        .from("crm_deals")
        .select("id, title")
        .eq("user_id", userId)
        .in("id", dealIds);
      if (!dealsRes.error && Array.isArray(dealsRes.data)) {
        for (const row of dealsRes.data as Array<Record<string, unknown>>) {
          const id = typeof row.id === "string" ? row.id : "";
          const title = typeof row.title === "string" ? row.title.trim() : "";
          if (id && title) dealTitles.set(id, title);
        }
      }
    }

    const events = rawEvents.map((row) => mapLogRow(row, dealTitles, stageNames));

    return Response.json(
      {
        migrationRequired,
        canManageSettings: ctx.canManageSettings,
        config,
        pipelines,
        sitePixels,
        events,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить настройки Meta CRM CAPI.", 401);
  }
}

export async function PUT(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { error: "Настройки Meta CRM CAPI может изменять только владелец аккаунта." },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    const body = (await request.json().catch(() => null)) as {
      enabled?: boolean;
      pixelId?: string;
      accessToken?: string;
      clearToken?: boolean;
      testEventCode?: string;
      defaultCurrency?: string;
      stageMappings?: unknown;
    } | null;

    if (!body || typeof body !== "object") {
      return Response.json(
        { error: "Некорректный запрос." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const admin = createSupabaseAdminClient();
    const userId = ctx.userId;

    const currentRes = await admin
      .from("crm_meta_capi_configs")
      .select(
        "user_id, enabled, pixel_id, token_encrypted, token_last4, test_event_code, default_currency, stage_mappings",
      )
      .eq("user_id", userId)
      .maybeSingle();

    if (currentRes.error) {
      if (isMissingCrmMetaCapiConfigTableError(currentRes.error.message)) {
        return Response.json(
          {
            error: "Примените SQL-миграцию 20261245_meta_capi_crm_events.sql.",
            migrationRequired: true,
          },
          { status: 503, headers: NO_STORE_HEADERS },
        );
      }
      throw new Error(currentRes.error.message);
    }

    const current = normalizeCrmMetaCapiConfig(currentRes.data);

    let pixelId = current.pixelId;
    if (typeof body.pixelId === "string") {
      const trimmed = body.pixelId.trim();
      if (trimmed.length > 0 && !sanitizeMetaPixelId(trimmed)) {
        return Response.json(
          { error: "Meta Pixel ID должен содержать только цифры (5–25 цифр)." },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      pixelId = trimmed;
    }

    let tokenEncrypted = current.tokenEncrypted;
    let tokenLast4 = current.tokenLast4;

    if (body.clearToken === true) {
      tokenEncrypted = null;
      tokenLast4 = null;
    } else if (typeof body.accessToken === "string" && body.accessToken.trim().length > 0) {
      const cleanToken = body.accessToken.trim();
      if (cleanToken.length < 10 || cleanToken.length > 2048 || /\s/.test(cleanToken)) {
        return Response.json(
          { error: "Access Token имеет неверный формат (строка без пробелов, от 10 символов)." },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      tokenEncrypted = encryptSecret(cleanToken);
      tokenLast4 = cleanToken.slice(-4);
    }

    let stageMappings: CrmMetaStageMapping[] = current.stageMappings;
    if (body.stageMappings !== undefined) {
      if (!Array.isArray(body.stageMappings)) {
        return Response.json(
          { error: "stageMappings должен быть массивом." },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }

      // Validate event names strictly before normalizing
      for (const item of body.stageMappings) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const rec = item as Record<string, unknown>;
        const rawEventName = typeof rec.eventName === "string" ? rec.eventName : "";
        if (!isValidMetaEventName(rawEventName)) {
          return Response.json(
            {
              error:
                "Некорректное имя события Meta. Используйте латиницу, цифры, _ или - (до 50 символов, начинается с буквы).",
            },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
      }

      const normalizedMappings = normalizeCrmStageMappings(body.stageMappings);
      if (normalizedMappings.length > 0) {
        const [pipeRes, stageRes] = await Promise.all([
          admin.from("crm_pipelines").select("id").eq("user_id", userId),
          admin.from("crm_stages").select("id, pipeline_id").eq("user_id", userId),
        ]);
        if (pipeRes.error) throw new Error(pipeRes.error.message);
        if (stageRes.error) throw new Error(stageRes.error.message);

        const validPipeIds = new Set(
          (pipeRes.data ?? []).map((r) => String((r as Record<string, unknown>).id)),
        );
        const stageToPipe = new Map(
          (stageRes.data ?? []).map((r) => {
            const rec = r as Record<string, unknown>;
            return [String(rec.id), String(rec.pipeline_id)];
          }),
        );

        for (const mapping of normalizedMappings) {
          if (!validPipeIds.has(mapping.pipelineId)) {
            return Response.json(
              { error: "Одна из выбранных воронок CRM не найдена." },
              { status: 400, headers: NO_STORE_HEADERS },
            );
          }
          if (stageToPipe.get(mapping.stageId) !== mapping.pipelineId) {
            return Response.json(
              { error: "Один из выбранных этапов не принадлежит указанной воронке." },
              { status: 400, headers: NO_STORE_HEADERS },
            );
          }
        }
      }
      stageMappings = normalizedMappings;
    }

    const row = {
      user_id: userId,
      enabled: typeof body.enabled === "boolean" ? body.enabled : current.enabled,
      pixel_id: pixelId,
      token_encrypted: tokenEncrypted,
      token_last4: tokenLast4,
      test_event_code:
        typeof body.testEventCode === "string"
          ? sanitizeTestEventCode(body.testEventCode)
          : current.testEventCode,
      default_currency:
        typeof body.defaultCurrency === "string"
          ? normalizeDealCurrency(body.defaultCurrency, current.defaultCurrency)
          : current.defaultCurrency,
      stage_mappings: stageMappings,
      updated_at: new Date().toISOString(),
    };

    const upsertRes = await admin
      .from("crm_meta_capi_configs")
      .upsert(row, { onConflict: "user_id" })
      .select(
        "user_id, enabled, pixel_id, token_encrypted, token_last4, test_event_code, default_currency, stage_mappings, updated_at",
      )
      .single();

    if (upsertRes.error) {
      if (isMissingCrmMetaCapiConfigTableError(upsertRes.error.message)) {
        return Response.json(
          {
            error: "Примените SQL-миграцию 20261245_meta_capi_crm_events.sql.",
            migrationRequired: true,
          },
          { status: 503, headers: NO_STORE_HEADERS },
        );
      }
      throw new Error(upsertRes.error.message);
    }

    return Response.json(
      {
        ok: true,
        migrationRequired: false,
        config: toCrmMetaCapiClientSummary(upsertRes.data),
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return crmErrorResponse(error, "Не удалось сохранить настройки Meta CRM CAPI.");
  }
}
