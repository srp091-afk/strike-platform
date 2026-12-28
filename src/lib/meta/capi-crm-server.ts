import "server-only";

import { decryptSecret } from "@/lib/crypto-secrets";
import {
  buildCrmMetaEventId,
  buildMetaCapiRequestPayload,
  hasMinimumCrmMatchData,
  isMissingCrmMetaCapiConfigTableError,
  isMissingMetaCapiColumnError,
  isMissingMetaCapiEventsTableError,
  normalizeCrmMetaCapiConfig,
  normalizeDealCurrency,
  normalizeDealValue,
  redactMetaError,
  resolveCrmStageMapping,
  type MetaAttributionData,
} from "@/lib/meta/capi";
import { recordMetaCapiSkippedEvent, sendMetaCapiEvent } from "@/lib/meta/capi-server";
import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

function asAttributionObject(value: unknown): MetaAttributionData {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as MetaAttributionData;
}

function mergeFallbackAttribution(
  primary: MetaAttributionData,
  fallback: MetaAttributionData,
): MetaAttributionData {
  return {
    eventId: primary.eventId ?? fallback.eventId ?? null,
    scheduleEventId: primary.scheduleEventId ?? fallback.scheduleEventId ?? null,
    fbp: primary.fbp ?? fallback.fbp ?? null,
    fbc: primary.fbc ?? fallback.fbc ?? null,
    fbclid: primary.fbclid ?? fallback.fbclid ?? null,
    clientIp: primary.clientIp ?? fallback.clientIp ?? null,
    clientUserAgent: primary.clientUserAgent ?? fallback.clientUserAgent ?? null,
    eventSourceUrl: primary.eventSourceUrl ?? fallback.eventSourceUrl ?? null,
    pixelId: primary.pixelId ?? fallback.pixelId ?? null,
  };
}

function strOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function handleCrmStageChangeForMetaCapi(input: {
  userId: string;
  dealId: string;
  pipelineId: string;
  stageId: string;
  previousStageId?: string | null;
}): Promise<void> {
  try {
    if (!input.userId || !input.dealId || !input.pipelineId || !input.stageId) return;
    if (input.previousStageId && input.previousStageId === input.stageId) return;

    const admin = createSupabaseAdminClient();

    const cfgRes = await admin
      .from("crm_meta_capi_configs")
      .select(
        "user_id, enabled, pixel_id, token_encrypted, token_last4, test_event_code, default_currency, stage_mappings",
      )
      .eq("user_id", input.userId)
      .maybeSingle();

    if (cfgRes.error) {
      if (isMissingCrmMetaCapiConfigTableError(cfgRes.error.message)) return;
      console.error("[meta-capi-crm-cfg]", cfgRes.error.message);
      return;
    }
    if (!cfgRes.data) return;

    const cfg = normalizeCrmMetaCapiConfig(cfgRes.data);
    const cleanPixelId = sanitizeMetaPixelId(cfg.pixelId);
    if (!cfg.enabled || !cfg.tokenEncrypted || !cleanPixelId) return;

    const mapping = resolveCrmStageMapping(
      cfg.stageMappings,
      input.pipelineId,
      input.stageId,
    );
    if (!mapping) return;

    const eventId = buildCrmMetaEventId(input.dealId, input.stageId, mapping.eventName);
    const isTestMode = Boolean(cfg.testEventCode);

    // Hard idempotency check for live events before loading extra data or calling Meta API.
    if (!isTestMode) {
      const existingRes = await admin
        .from("meta_capi_events")
        .select("id")
        .eq("user_id", input.userId)
        .eq("crm_deal_id", input.dealId)
        .eq("event_id", eventId)
        .eq("status", "sent")
        .eq("is_test", false)
        .limit(1)
        .maybeSingle();

      if (existingRes.error && !isMissingMetaCapiEventsTableError(existingRes.error.message)) {
        console.error("[meta-capi-crm-dedupe]", existingRes.error.message);
      }
      if (existingRes.data?.id) {
        return;
      }
    }

    // Load deal (with zero-downtime fallback if meta_attribution column does not exist yet).
    let dealRes = await admin
      .from("crm_deals")
      .select("id, title, amount, currency, contact_id, meta_attribution, legacy_lead_id")
      .eq("id", input.dealId)
      .eq("user_id", input.userId)
      .maybeSingle();

    if (dealRes.error && isMissingMetaCapiColumnError(dealRes.error.message)) {
      dealRes = (await admin
        .from("crm_deals")
        .select("id, title, amount, currency, contact_id, legacy_lead_id")
        .eq("id", input.dealId)
        .eq("user_id", input.userId)
        .maybeSingle()) as typeof dealRes;
    }

    if (dealRes.error || !dealRes.data) return;
    const deal = dealRes.data as Record<string, unknown>;

    let email: string | null = null;
    let phone: string | null = null;
    let name: string | null = null;
    let attribution = asAttributionObject(deal.meta_attribution);

    const contactId = strOrNull(deal.contact_id);
    if (contactId) {
      const contactRes = await admin
        .from("crm_contacts")
        .select("email, phone, name")
        .eq("id", contactId)
        .eq("user_id", input.userId)
        .maybeSingle();
      if (!contactRes.error && contactRes.data) {
        const contact = contactRes.data as Record<string, unknown>;
        email = strOrNull(contact.email);
        phone = strOrNull(contact.phone);
        name = strOrNull(contact.name);
      }
    }

    const legacyLeadId = strOrNull(deal.legacy_lead_id);
    const needsSubmissionFallback =
      legacyLeadId &&
      (!email || !phone || !name || (!attribution.fbp && !attribution.fbc && !attribution.fbclid));

    if (needsSubmissionFallback && legacyLeadId) {
      let subRes = await admin
        .from("site_submissions")
        .select("contact_email, contact_phone, contact_name, meta_attribution, page_url")
        .eq("id", legacyLeadId)
        .eq("user_id", input.userId)
        .maybeSingle();
      if (subRes.error && isMissingMetaCapiColumnError(subRes.error.message)) {
        subRes = (await admin
          .from("site_submissions")
          .select("contact_email, contact_phone, contact_name, page_url")
          .eq("id", legacyLeadId)
          .eq("user_id", input.userId)
          .maybeSingle()) as typeof subRes;
      }
      if (!subRes.error && subRes.data) {
        const sub = subRes.data as Record<string, unknown>;
        email = email ?? strOrNull(sub.contact_email);
        phone = phone ?? strOrNull(sub.contact_phone);
        name = name ?? strOrNull(sub.contact_name);
        const subAttr = asAttributionObject(sub.meta_attribution);
        if (!subAttr.eventSourceUrl) {
          const pageUrl = strOrNull(sub.page_url);
          if (pageUrl) subAttr.eventSourceUrl = pageUrl;
        }
        attribution = mergeFallbackAttribution(attribution, subAttr);
      }
    }

    const rawAmount = deal.amount;
    const normalizedValue = mapping.includeDealValue ? normalizeDealValue(rawAmount) : null;
    const normalizedCurrency =
      normalizedValue !== null
        ? normalizeDealCurrency(deal.currency, cfg.defaultCurrency)
        : null;

    const { matchKeys } = buildMetaCapiRequestPayload({
      eventName: mapping.eventName,
      eventId,
      actionSource: "system_generated",
      contact: {
        email,
        phone,
        name,
        externalId: input.dealId,
      },
      attribution,
      includeDealValue: mapping.includeDealValue,
      dealValue: rawAmount as number | string | null | undefined,
      dealCurrency: strOrNull(deal.currency),
      defaultCurrency: cfg.defaultCurrency,
    });

    if (!hasMinimumCrmMatchData(matchKeys)) {
      await recordMetaCapiSkippedEvent({
        userId: input.userId,
        landingId: null,
        crmDealId: input.dealId,
        crmStageId: input.stageId,
        pixelId: cleanPixelId,
        eventName: mapping.eventName,
        eventId,
        actionSource: "system_generated",
        isTest: isTestMode,
        matchKeys,
        errorMessage: "no_match_identifiers",
        dealValue: normalizedValue,
        dealCurrency: normalizedCurrency,
      });
      return;
    }

    let accessToken: string;
    try {
      accessToken = decryptSecret(cfg.tokenEncrypted);
    } catch (error) {
      const msg = redactMetaError(
        error instanceof Error
          ? `Failed to decrypt Meta CRM CAPI token: ${error.message}`
          : "Failed to decrypt Meta CRM CAPI token",
      );
      await recordMetaCapiSkippedEvent({
        userId: input.userId,
        landingId: null,
        crmDealId: input.dealId,
        crmStageId: input.stageId,
        pixelId: cleanPixelId,
        eventName: mapping.eventName,
        eventId,
        actionSource: "system_generated",
        isTest: isTestMode,
        matchKeys,
        errorMessage: msg,
        dealValue: normalizedValue,
        dealCurrency: normalizedCurrency,
      });
      return;
    }

    await sendMetaCapiEvent({
      userId: input.userId,
      landingId: null,
      submissionId: legacyLeadId,
      crmDealId: input.dealId,
      crmStageId: input.stageId,
      pixelId: cleanPixelId,
      accessToken,
      testEventCode: cfg.testEventCode || undefined,
      eventName: mapping.eventName,
      eventId,
      actionSource: "system_generated",
      eventSourceUrl: attribution.eventSourceUrl ?? undefined,
      contact: {
        email,
        phone,
        name,
        externalId: input.dealId,
      },
      attribution,
      includeDealValue: mapping.includeDealValue,
      dealValue: rawAmount as number | string | null | undefined,
      dealCurrency: strOrNull(deal.currency),
      defaultCurrency: cfg.defaultCurrency,
      isTest: isTestMode,
    });
  } catch (error) {
    console.error("[meta-capi-crm-stage]", redactMetaError(error));
  }
}
