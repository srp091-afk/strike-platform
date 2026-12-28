import { randomUUID } from "node:crypto";

import { connection } from "next/server";

import { decryptSecret } from "@/lib/crypto-secrets";
import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import {
  extractClientIpFromHeaders,
  isMissingCrmMetaCapiConfigTableError,
  normalizeCrmMetaCapiConfig,
  normalizeDealCurrency,
  sanitizeMetaEventName,
  sanitizeTestEventCode,
} from "@/lib/meta/capi";
import { sendMetaCapiEvent } from "@/lib/meta/capi-server";
import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    if (!ctx.canManageSettings) {
      return Response.json(
        { ok: false, errorMessage: "Отправлять тест Meta CRM CAPI может только владелец аккаунта." },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    const body = (await request.json().catch(() => null)) as {
      pixelId?: string;
      accessToken?: string;
      testEventCode?: string;
      eventName?: string;
      includeDealValue?: boolean;
      dealValue?: number | string;
      dealCurrency?: string;
    } | null;

    const admin = createSupabaseAdminClient();
    const userId = ctx.userId;

    const cfgRes = await admin
      .from("crm_meta_capi_configs")
      .select(
        "user_id, enabled, pixel_id, token_encrypted, token_last4, test_event_code, default_currency, stage_mappings",
      )
      .eq("user_id", userId)
      .maybeSingle();

    if (cfgRes.error && !isMissingCrmMetaCapiConfigTableError(cfgRes.error.message)) {
      throw new Error(cfgRes.error.message);
    }

    const stored = normalizeCrmMetaCapiConfig(cfgRes.data);
    const pixelId = sanitizeMetaPixelId(body?.pixelId) || sanitizeMetaPixelId(stored.pixelId);

    if (!pixelId) {
      return Response.json(
        { ok: false, errorMessage: "Укажите корректный Meta Pixel ID перед тестовой отправкой." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    let accessToken = typeof body?.accessToken === "string" ? body.accessToken.trim() : "";
    if (!accessToken) {
      if (!stored.tokenEncrypted) {
        return Response.json(
          { ok: false, errorMessage: "Введите или сохраните Access Token перед тестовой отправкой." },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      try {
        accessToken = decryptSecret(stored.tokenEncrypted);
      } catch {
        return Response.json(
          { ok: false, errorMessage: "Не удалось расшифровать сохранённый токен. Введите его заново." },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
    }

    const testEventCode =
      body?.testEventCode !== undefined
        ? sanitizeTestEventCode(body.testEventCode)
        : stored.testEventCode;

    const eventName = sanitizeMetaEventName(body?.eventName) || "QualifiedLead";
    const includeDealValue = body?.includeDealValue === true || eventName === "Purchase";
    const dealCurrency = normalizeDealCurrency(body?.dealCurrency, stored.defaultCurrency);
    const dealValue = includeDealValue ? (body?.dealValue ?? 100) : null;

    const clientIp = extractClientIpFromHeaders(request.headers);
    const clientUserAgent = request.headers.get("user-agent")?.slice(0, 512) ?? null;

    const result = await sendMetaCapiEvent({
      userId,
      landingId: null,
      pixelId,
      accessToken,
      testEventCode: testEventCode || undefined,
      eventName,
      eventId: randomUUID(),
      actionSource: "system_generated",
      contact: {
        email: "crm-capi-test@strikeplatform.io",
        phone: "+421905123456",
        name: "Strike CRM Test",
        externalId: `crm-test-${userId}`,
      },
      attribution: {
        clientIp,
        clientUserAgent,
        pixelId,
      },
      includeDealValue,
      dealValue,
      dealCurrency,
      defaultCurrency: stored.defaultCurrency,
      isTest: true,
    });

    return Response.json(
      {
        ok: result.ok,
        httpStatus: result.httpStatus,
        eventsReceived: result.eventsReceived,
        fbtraceId: result.fbtraceId,
        matchKeys: result.matchKeys,
        errorMessage: result.errorMessage,
        eventId: result.eventId,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return crmErrorResponse(error, "Не удалось отправить тестовое CRM-событие.");
  }
}
