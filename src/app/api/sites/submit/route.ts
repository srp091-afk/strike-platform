import { createHash, randomUUID } from "node:crypto";

import { after, connection } from "next/server";

import { readOwnerSitesQuota } from "@/lib/billing/sites-entitlements";
import { isSiteLeadUnlocked } from "@/lib/billing/sites-plans";
import { fireDealCreatedHooks } from "@/lib/crm/ingest";
import { normalizeAnswers } from "@/lib/crm/leads";
import {
  isMissingLandingsCrmConfigColumnError,
  normalizeSiteCrmConfig,
  routeSiteLeadToCrmCore,
} from "@/lib/crm/site-routing";
import type { BookingConfirmationData } from "@/lib/funnels/calendar-booking";
import {
  createNativeCalendarBooking,
  signBookingToken,
  syncBookingToCrm,
} from "@/lib/funnels/calendar-booking-server";
import { handleSiteFormSubmitForEmailSequences } from "@/lib/leads/email-sequence-server";
import { shouldSkipLegacyWhatsAppAutomation } from "@/lib/lead-whatsapp/config";
import { enqueueLeadWhatsAppSequence } from "@/lib/lead-whatsapp/server";
import {
  isMissingMetaCapiColumnError,
  mergeMetaAttribution,
} from "@/lib/meta/capi";
import { dispatchLandingMetaCapiEvent } from "@/lib/meta/capi-server";
import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";
import { deliverLockedSiteLeadTeaser, deliverSiteLead } from "@/lib/sites/lead-delivery";
import { computeQuizResult, type QuizAnswerInput } from "@/lib/sites/quiz-calculator";
import { parseAnalytics, parseQuizSchema } from "@/lib/sites/quiz-schema";
import { resolveSubmittedBonus } from "@/lib/sites/thank-you";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  await connection();
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const siteId = typeof body?.siteId === "string" ? body.siteId : "";
  const name = text(body?.name).slice(0, 120);
  const phone = text(body?.phone).slice(0, 32);
  const email = text(body?.email).slice(0, 160);
  const messenger = text(body?.messenger).slice(0, 40) || null;
  const answers = normalizeAnswers(body?.answers);
  if (!siteId) return Response.json({ error: "Сайт не найден." }, { status: 400 });
  if (!name && !phone && !email) return Response.json({ error: "Оставьте контакт." }, { status: 400 });

  const admin = createSupabaseAdminClient();
  let site = await admin
    .from("landings")
    .select("id, user_id, title, site_type, agent_id, analytics_config, crm_config, status, draft_schema, published_schema")
    .eq("id", siteId)
    .maybeSingle();
  if (site.error && isMissingLandingsCrmConfigColumnError(site.error.message)) {
    site = (await admin
      .from("landings")
      .select("id, user_id, title, site_type, agent_id, analytics_config, status, draft_schema, published_schema")
      .eq("id", siteId)
      .maybeSingle()) as typeof site;
  }
  if (site.error || !site.data || site.data.status !== "published") {
    return Response.json({ error: "Сайт не принимает заявки." }, { status: 404 });
  }
  const ownerId = String(site.data.user_id ?? "");
  const siteTitle = String(site.data.title ?? "Сайт").slice(0, 160);
  const siteCrmConfig = normalizeSiteCrmConfig((site.data as Record<string, unknown>).crm_config);
  const schema = parseQuizSchema(site.data.published_schema);
  const bookingCfg = schema.leadScreen.calendarBooking;
  const bookingSlotObj = object(body?.bookingSlot);
  const bookingSlotStartIso = text(bookingSlotObj.startIso).slice(0, 64);
  const bookingVisitorTz = text(bookingSlotObj.timezone).slice(0, 80) || bookingCfg?.workingHours?.timezone || "UTC";

  let bookedMeeting: BookingConfirmationData | null = null;
  if (bookingCfg?.enabled && bookingCfg.provider === "google_native" && bookingSlotStartIso) {
    const bookRes = await createNativeCalendarBooking({
      ownerId,
      siteId,
      siteTitle,
      siteAgentId: typeof site.data.agent_id === "string" ? site.data.agent_id : null,
      booking: bookingCfg,
      slotStartIso: bookingSlotStartIso,
      visitorTimezone: bookingVisitorTz,
      name,
      email,
      phone,
      messenger,
      answers,
    });
    if (!bookRes.ok) {
      if (bookRes.conflict) {
        return Response.json(
          { error: bookRes.error, code: bookRes.code },
          { status: 409 },
        );
      }
      // If calendar is temporarily unavailable, keep lead capture working gracefully
      console.error("[site-submit-booking]", bookRes.error);
    } else {
      bookedMeeting = bookRes.booking;
    }
  }

  const resolvedBonus = resolveSubmittedBonus(schema, text(body?.bonusTitle));
  const calculated = schema.resultPreview.enabled ? computeQuizResult(schema, answerMap(schema, answers)) : null;
  const analyticsPixelId = sanitizeMetaPixelId(parseAnalytics(site.data.analytics_config).metaPixelId);
  const metaAttribution = mergeMetaAttribution(body?.metaAttribution, {
    headers: request.headers,
    pixelId: analyticsPixelId,
    fallbackEventSourceUrl: text(body?.pageUrl),
  });
  const leadEventId = metaAttribution.eventId || randomUUID();
  metaAttribution.eventId = leadEventId;
  const scheduleEventId = bookedMeeting ? metaAttribution.scheduleEventId || randomUUID() : null;
  if (scheduleEventId) {
    metaAttribution.scheduleEventId = scheduleEventId;
  }

  const payload = {
    site_id: siteId,
    user_id: ownerId,
    site_type: String(site.data.site_type ?? "quiz"),
    source_type: "site",
    source_title: siteTitle,
    status: "new",
    contact_name: name || null,
    contact_phone: phone || null,
    contact_email: email || null,
    preferred_messenger: messenger,
    answers,
    bonus_title: resolvedBonus || null,
    page_url: text(body?.pageUrl).slice(0, 500) || null,
    utm_params: object(body?.utm),
    updated_at: new Date().toISOString(),
    meta: {
      referrer: text(body?.referrer).slice(0, 300),
      userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? "",
      device: text(body?.device).slice(0, 20),
      ipHash: hashIp(request.headers.get("x-forwarded-for") ?? ""),
    },
  };
  const fullInsertRow: Record<string, unknown> = {
    ...payload,
    calculated_result: calculated,
    meta_attribution: metaAttribution,
    ...(bookedMeeting ? { booking_data: bookedMeeting } : {}),
  };
  let inserted = await admin
    .from("site_submissions")
    .insert(fullInsertRow)
    .select("id")
    .maybeSingle();
  if (inserted.error && isMissingMetaCapiColumnError(inserted.error.message)) {
    delete fullInsertRow.meta_attribution;
    inserted = await admin.from("site_submissions").insert(fullInsertRow).select("id").maybeSingle();
  }
  if (inserted.error && /booking_data|calculated_result|source_type|source_title|bonus_title|page_url|updated_at|status|meta_attribution/i.test(inserted.error.message)) {
    const legacy = { ...payload } as Record<string, unknown>;
    delete legacy.source_type;
    delete legacy.source_title;
    delete legacy.status;
    delete legacy.bonus_title;
    delete legacy.page_url;
    delete legacy.updated_at;
    inserted = await admin.from("site_submissions").insert(legacy).select("id").maybeSingle();
  }
  if (inserted.error) return Response.json({ error: "Не удалось сохранить заявку." }, { status: 500 });
  const submissionId = typeof inserted.data?.id === "string" ? inserted.data.id : null;

  await admin.from("landings").update({ leads_count: Number(await countLeads(admin, siteId)) }).eq("id", siteId);
  const submitUtm = object(body?.utm);
  const submitDeviceRaw = text(body?.device).toLowerCase();
  const submitDevice = submitDeviceRaw === "mobile" || submitDeviceRaw === "desktop" ? submitDeviceRaw : null;
  const rawElapsed = typeof body?.elapsedMs === "number" ? body.elapsedMs : Number(body?.elapsedMs);
  const elapsedMs = Number.isFinite(rawElapsed) && rawElapsed > 0 && rawElapsed <= 30 * 60 * 1000 ? Math.round(rawElapsed) : null;
  const submitSessionId = text(body?.sessionId).slice(0, 80) || null;
  let alreadyRecordedLead = false;
  if (submitSessionId) {
    const existingLead = await admin
      .from("site_events")
      .select("id")
      .eq("site_id", siteId)
      .eq("session_id", submitSessionId)
      .eq("event_type", "lead_submit")
      .limit(1)
      .maybeSingle();
    alreadyRecordedLead = Boolean(existingLead.data?.id);
  }
  if (!alreadyRecordedLead) {
    const leadEventInsert = await admin.from("site_events").insert({
      site_id: siteId,
      event_type: "lead_submit",
      step_id: "thank_you",
      step_index: schema.steps.length + 1,
      session_id: submitSessionId,
      device_type: submitDevice,
      utm_source: text(submitUtm.utm_source).slice(0, 120) || null,
      utm_medium: text(submitUtm.utm_medium).slice(0, 120) || null,
      utm_campaign: text(submitUtm.utm_campaign).slice(0, 120) || null,
      metadata: elapsedMs !== null ? { elapsedMs } : null,
    });
    if (
      leadEventInsert.error &&
      (leadEventInsert.error.code === "42703" ||
        /step_index|device_type|utm_source|utm_medium|utm_campaign|metadata/i.test(leadEventInsert.error.message))
    ) {
      await admin.from("site_events").insert({
        site_id: siteId,
        event_type: "lead_submit",
        session_id: submitSessionId,
      });
    }
  }

  const [quota, totalOwnerLeads] = await Promise.all([
    readOwnerSitesQuota(ownerId),
    countOwnerLeads(admin, ownerId),
  ]);
  const leadUnlocked = isSiteLeadUnlocked(quota.plan, totalOwnerLeads, quota.freeLeadLimit);

  const integrations = parseQuizSchema(site.data.draft_schema).integrations ?? schema.integrations;
  const utm = object(body?.utm);
  const notice = {
    siteId,
    siteTitle: String(site.data.title ?? "Сайт"),
    name,
    phone,
    email,
    messenger: messenger ?? "",
    answers,
    bonus: resolvedBonus,
    utm: {
      utm_source: text(utm.utm_source),
      utm_medium: text(utm.utm_medium),
      utm_campaign: text(utm.utm_campaign),
      utm_content: text(utm.utm_content),
      utm_term: text(utm.utm_term),
    },
  };
  const resultSummary =
    calculated && typeof calculated === "object"
      ? String((calculated as Record<string, unknown>).plainTextSummary || (calculated as Record<string, unknown>).headline || "").slice(0, 1200)
      : "";
  const crmSource = String(site.data.site_type ?? "quiz") === "quiz" ? "quiz" : "site";
  const crmAnswersPayload = {
    items: answers,
    ...(notice.bonus ? { bonusTitle: notice.bonus } : {}),
    ...(resultSummary ? { resultText: resultSummary } : {}),
    ...(payload.page_url ? { pageUrl: payload.page_url } : {}),
    ...(messenger ? { messenger } : {}),
    ...(bookedMeeting
      ? {
          booking: {
            provider: bookedMeeting.provider,
            startAt: bookedMeeting.startAt,
            endAt: bookedMeeting.endAt ?? null,
            timezone: bookedMeeting.timezone ?? null,
            meetUrl: bookedMeeting.meetUrl ?? null,
            eventUrl: bookedMeeting.eventUrl ?? null,
            title: bookedMeeting.title ?? null,
          },
        }
      : {}),
    siteId,
  };

  const leadWhatsAppAnswers = answers.map((item) => ({
    question: item.questionTitle || "",
    answer: item.answerText || "",
    ...(item.questionId ? { stepId: item.questionId } : {}),
  }));
  const leadWhatsAppConfig =
    parseQuizSchema(site.data.draft_schema).integrations?.whatsapp_auto_followup ??
    schema.integrations?.whatsapp_auto_followup ??
    null;
  const skipLegacyWhatsAppAutomation = shouldSkipLegacyWhatsAppAutomation(leadWhatsAppConfig);

  const needsImmediateDeal = Boolean(
    bookingCfg?.enabled && (bookingCfg.displayMode === "after_contact" || bookedMeeting),
  );

  if (needsImmediateDeal) {
    let dealId: string | null = null;
    let contactId: string | null = null;
    let shouldFireCreatedHooks = false;
    let createdPipelineId: string | null = null;
    let createdStageId: string | null = null;
    if (siteCrmConfig.enabled) {
      try {
        const ingested = await routeSiteLeadToCrmCore(admin, {
          siteCrmConfig,
          lead: {
            userId: ownerId,
            legacyLeadId: submissionId,
            source: crmSource,
            sourceLabel: siteTitle,
            name,
            phone,
            email,
            messenger,
            utm: notice.utm,
            answers: crmAnswersPayload,
            metaAttribution,
          },
        });
        dealId = ingested.dealId;
        contactId = ingested.contactId;
        createdPipelineId = ingested.pipelineId ?? null;
        createdStageId = ingested.stageId ?? null;
        shouldFireCreatedHooks = Boolean(
          !ingested.skipped &&
            ingested.dealId &&
            !ingested.updated &&
            !ingested.deduplicated &&
            ingested.pipelineId &&
            ingested.stageId,
        );
      } catch (error) {
        console.error("[site-submit-crm]", error instanceof Error ? error.message : error);
      }
    }

    after(async () => {
      await Promise.allSettled([
        (leadUnlocked
          ? deliverSiteLead(integrations, notice)
          : deliverLockedSiteLeadTeaser(integrations, { siteId, siteTitle, freeLeadLimit: quota.freeLeadLimit })
        ).catch((error) => console.error("[site-lead]", error instanceof Error ? error.message : error)),
        ...(shouldFireCreatedHooks && dealId && createdPipelineId && createdStageId
          ? [
              fireDealCreatedHooks({
                userId: ownerId,
                dealId,
                contactId,
                pipelineId: createdPipelineId,
                stageId: createdStageId,
                source: crmSource,
                sourceLabel: siteTitle,
                dealTitle: name || siteTitle,
                contactName: name || null,
                skipLegacyWhatsAppAutomation,
              }),
            ]
          : []),
        ...(bookedMeeting && siteCrmConfig.enabled
          ? [
              syncBookingToCrm({
                admin,
                ownerId,
                siteId,
                siteTitle,
                siteCrmConfig,
                submissionId,
                dealId,
                contactId,
                booking: bookedMeeting,
                name,
                phone,
                email,
                messenger,
                answers,
                metaAttribution,
                skipLegacyWhatsAppAutomation,
              }),
            ]
          : []),
        dispatchLandingMetaCapiEvent({
          landingId: siteId,
          userId: ownerId,
          eventName: "Lead",
          eventId: leadEventId,
          submissionId,
          crmDealId: dealId,
          contact: { email, phone, name },
          attribution: metaAttribution,
          customData: { content_name: siteTitle },
        }),
        ...(bookedMeeting && scheduleEventId
          ? [
              dispatchLandingMetaCapiEvent({
                landingId: siteId,
                userId: ownerId,
                eventName: "Schedule",
                eventId: scheduleEventId,
                submissionId,
                crmDealId: dealId,
                contact: { email, phone, name },
                attribution: metaAttribution,
                customData: { content_name: siteTitle },
              }),
            ]
          : []),
        ...(email
          ? [
              handleSiteFormSubmitForEmailSequences({
                userId: ownerId,
                landingId: siteId,
                siteTitle,
                email,
                name,
                crmContactId: contactId,
                crmDealId: dealId,
                configuredSequenceId: siteCrmConfig.emailSequenceId,
              }),
            ]
          : []),
        ...(phone && leadWhatsAppConfig?.enabled
          ? [
              enqueueLeadWhatsAppSequence(
                {
                  userId: ownerId,
                  sourceType: "funnel",
                  sourceId: siteId,
                  sourceTitle: siteTitle,
                  submissionId,
                  dealId,
                  contactId,
                  language: schema.language ?? "ru",
                  leadName: name || null,
                  phone,
                  email: email || null,
                  answers: leadWhatsAppAnswers,
                  utm: notice.utm,
                  bonusTitle: notice.bonus || null,
                  resultText: resultSummary || null,
                  pageUrl: payload.page_url || null,
                },
                leadWhatsAppConfig,
              ),
            ]
          : []),
      ]);
    });

    const bookingToken =
      bookingCfg?.displayMode === "after_contact" && submissionId
        ? signBookingToken({ submissionId, siteId, dealId, contactId })
        : undefined;

    return Response.json({
      ok: true,
      submissionId,
      ...(bookingToken ? { bookingToken } : {}),
      ...(bookedMeeting ? { booking: bookedMeeting } : {}),
    });
  }

  after(async () => {
    await Promise.allSettled([
      (leadUnlocked
        ? deliverSiteLead(integrations, notice)
        : deliverLockedSiteLeadTeaser(integrations, { siteId, siteTitle, freeLeadLimit: quota.freeLeadLimit })
      ).catch((error) => console.error("[site-lead]", error instanceof Error ? error.message : error)),
      ...(siteCrmConfig.enabled
        ? [
            (async () => {
              const ingested = await routeSiteLeadToCrmCore(admin, {
                siteCrmConfig,
                lead: {
                  userId: ownerId,
                  legacyLeadId: submissionId,
                  source: crmSource,
                  sourceLabel: siteTitle,
                  name,
                  phone,
                  email,
                  messenger,
                  utm: notice.utm,
                  answers: crmAnswersPayload,
                  metaAttribution,
                },
              });
              await dispatchLandingMetaCapiEvent({
                landingId: siteId,
                userId: ownerId,
                eventName: "Lead",
                eventId: leadEventId,
                submissionId,
                crmDealId: ingested.dealId,
                contact: { email, phone, name },
                attribution: metaAttribution,
                customData: { content_name: siteTitle },
              });
              if (
                !ingested.skipped &&
                ingested.dealId &&
                !ingested.updated &&
                !ingested.deduplicated &&
                ingested.pipelineId &&
                ingested.stageId
              ) {
                await fireDealCreatedHooks({
                  userId: ownerId,
                  dealId: ingested.dealId,
                  contactId: ingested.contactId,
                  pipelineId: ingested.pipelineId,
                  stageId: ingested.stageId,
                  source: crmSource,
                  sourceLabel: siteTitle,
                  dealTitle: name || siteTitle,
                  contactName: name || null,
                  skipLegacyWhatsAppAutomation,
                });
              }
              if (email) {
                await handleSiteFormSubmitForEmailSequences({
                  userId: ownerId,
                  landingId: siteId,
                  siteTitle,
                  email,
                  name,
                  crmContactId: ingested.contactId,
                  crmDealId: ingested.dealId,
                  configuredSequenceId: siteCrmConfig.emailSequenceId,
                });
              }
              if (phone && leadWhatsAppConfig?.enabled) {
                await enqueueLeadWhatsAppSequence(
                  {
                    userId: ownerId,
                    sourceType: "funnel",
                    sourceId: siteId,
                    sourceTitle: siteTitle,
                    submissionId,
                    dealId: ingested.dealId,
                    contactId: ingested.contactId,
                    language: schema.language ?? "ru",
                    leadName: name || null,
                    phone,
                    email: email || null,
                    answers: leadWhatsAppAnswers,
                    utm: notice.utm,
                    bonusTitle: notice.bonus || null,
                    resultText: resultSummary || null,
                    pageUrl: payload.page_url || null,
                  },
                  leadWhatsAppConfig,
                );
              }
            })().catch(async (error) => {
              console.error("[site-submit-crm]", error instanceof Error ? error.message : error);
              await dispatchLandingMetaCapiEvent({
                landingId: siteId,
                userId: ownerId,
                eventName: "Lead",
                eventId: leadEventId,
                submissionId,
                crmDealId: null,
                contact: { email, phone, name },
                attribution: metaAttribution,
                customData: { content_name: siteTitle },
              });
            }),
          ]
        : [
            dispatchLandingMetaCapiEvent({
              landingId: siteId,
              userId: ownerId,
              eventName: "Lead",
              eventId: leadEventId,
              submissionId,
              crmDealId: null,
              contact: { email, phone, name },
              attribution: metaAttribution,
              customData: { content_name: siteTitle },
            }),
            ...(email
              ? [
                  handleSiteFormSubmitForEmailSequences({
                    userId: ownerId,
                    landingId: siteId,
                    siteTitle,
                    email,
                    name,
                    crmContactId: null,
                    crmDealId: null,
                    configuredSequenceId: siteCrmConfig.emailSequenceId,
                  }),
                ]
              : []),
            ...(phone && leadWhatsAppConfig?.enabled
              ? [
                  enqueueLeadWhatsAppSequence(
                    {
                      userId: ownerId,
                      sourceType: "funnel",
                      sourceId: siteId,
                      sourceTitle: siteTitle,
                      submissionId,
                      dealId: null,
                      contactId: null,
                      language: schema.language ?? "ru",
                      leadName: name || null,
                      phone,
                      email: email || null,
                      answers: leadWhatsAppAnswers,
                      utm: notice.utm,
                      bonusTitle: notice.bonus || null,
                      resultText: resultSummary || null,
                      pageUrl: payload.page_url || null,
                    },
                    leadWhatsAppConfig,
                  ),
                ]
              : []),
          ]),
    ]);
  });

  return Response.json({ ok: true });
}

async function countLeads(admin: ReturnType<typeof createSupabaseAdminClient>, siteId: string) {
  const { count } = await admin.from("site_submissions").select("id", { count: "exact", head: true }).eq("site_id", siteId);
  return count ?? 0;
}

async function countOwnerLeads(admin: ReturnType<typeof createSupabaseAdminClient>, userId: string) {
  const { count } = await admin.from("site_submissions").select("id", { count: "exact", head: true }).eq("user_id", userId);
  return count ?? 1;
}

function hashIp(value: string) {
  const ip = value.split(",")[0]?.trim() ?? "";
  if (!ip) return "";
  return createHash("sha256").update(`${ip}|strike-sites`).digest("hex").slice(0, 32);
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function object(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function answerMap(schema: ReturnType<typeof parseQuizSchema>, answers: unknown[]) {
  const map: Record<string, QuizAnswerInput> = {};
  for (const item of answers) {
    const row = object(item);
    const stepId = text(row.stepId);
    const step = schema.steps.find((entry) => entry.id === stepId) ?? schema.steps.find((entry) => entry.title === text(row.question));
    if (!step) continue;
    const optionIds = Array.isArray(row.optionIds) ? row.optionIds.filter((id): id is string => typeof id === "string") : [];
    const label = text(row.answer);
    const matched = optionIds.length > 0 ? optionIds : step.options.filter((option) => label.split(", ").includes(option.label)).map((option) => option.id);
    const numeric = Number(row.value);
    map[step.id] = { optionIds: matched, text: label, value: Number.isFinite(numeric) ? numeric : undefined };
  }
  return map;
}
