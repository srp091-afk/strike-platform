import { connection } from "next/server";

import { normalizeAnswers } from "@/lib/crm/leads";
import type { BookingConfirmationData } from "@/lib/funnels/calendar-booking";
import {
  checkPublicBookingRateLimit,
  createNativeCalendarBooking,
  findPublishedFunnelBySlugOrId,
  hashBookingIp,
  syncBookingToCrm,
  verifyBookingToken,
} from "@/lib/funnels/calendar-booking-server";
import { parseQuizSchema } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

function text(value: unknown, maxLen = 200): string {
  return typeof value === "string" ? value.trim().slice(0, maxLen) : "";
}

function safeHttps(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function safeIso(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  await connection();
  const ipHash = hashBookingIp(request.headers.get("x-forwarded-for"));
  if (!checkPublicBookingRateLimit(`book:${ipHash}`, 20, 60_000)) {
    return Response.json({ error: "Слишком много запросов. Попробуйте через минуту." }, { status: 429 });
  }

  const { slug } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "Некорректный запрос." }, { status: 400 });

  const admin = createSupabaseAdminClient();
  const site = await findPublishedFunnelBySlugOrId(admin, slug);
  if (!site) {
    return Response.json({ error: "Воронка не найдена." }, { status: 404 });
  }

  const schema = parseQuizSchema(site.published_schema);
  const bookingCfg = schema.leadScreen.calendarBooking;
  if (!bookingCfg?.enabled) {
    return Response.json({ error: "Запись в календарь отключена." }, { status: 400 });
  }

  const rawToken = typeof body.bookingToken === "string" ? body.bookingToken : "";
  const verifiedToken = rawToken ? verifyBookingToken(rawToken) : null;
  if (rawToken && (!verifiedToken || verifiedToken.siteId !== site.id)) {
    return Response.json({ error: "Сессия записи истекла. Обновите страницу и попробуйте снова." }, { status: 403 });
  }

  if (!verifiedToken && bookingCfg.displayMode !== "calendar_only") {
    return Response.json({ error: "Требуется токен заявки." }, { status: 403 });
  }

  const visitorTz = text(body.timezone, 80) || bookingCfg.workingHours?.timezone || "UTC";
  let inviteeName = text(body.name, 120);
  let inviteeEmail = text(body.email, 160);
  let inviteePhone = text(body.phone, 40);
  let messenger = text(body.messenger, 40) || null;
  let answers = normalizeAnswers(body.answers);

  // When continuing from step 1, enrich contact details from saved submission if omitted
  if (verifiedToken?.submissionId) {
    const subRow = await admin
      .from("site_submissions")
      .select("contact_name, contact_email, contact_phone, preferred_messenger, answers")
      .eq("id", verifiedToken.submissionId)
      .eq("user_id", site.user_id)
      .maybeSingle();
    if (!subRow.error && subRow.data) {
      if (!inviteeName && typeof subRow.data.contact_name === "string") inviteeName = subRow.data.contact_name;
      if (!inviteeEmail && typeof subRow.data.contact_email === "string") inviteeEmail = subRow.data.contact_email;
      if (!inviteePhone && typeof subRow.data.contact_phone === "string") inviteePhone = subRow.data.contact_phone;
      if (!messenger && typeof subRow.data.preferred_messenger === "string") messenger = subRow.data.preferred_messenger;
      if (answers.length === 0 && Array.isArray(subRow.data.answers)) {
        answers = normalizeAnswers(subRow.data.answers);
      }
    }
  }

  let booked: BookingConfirmationData;

  if (bookingCfg.provider === "google_native") {
    const slotStartIso = text(body.slotStartIso, 64);
    if (!slotStartIso) {
      return Response.json({ error: "Выберите время встречи." }, { status: 400 });
    }
    const nativeRes = await createNativeCalendarBooking({
      ownerId: site.user_id,
      siteId: site.id,
      siteTitle: site.title,
      siteAgentId: site.agent_id,
      booking: bookingCfg,
      slotStartIso,
      visitorTimezone: visitorTz,
      name: inviteeName,
      email: inviteeEmail,
      phone: inviteePhone,
      messenger,
      answers,
    });
    if (!nativeRes.ok) {
      return Response.json(
        { error: nativeRes.error, code: nativeRes.code },
        { status: nativeRes.conflict ? 409 : nativeRes.code === "INVALID_SLOT" ? 400 : 503 },
      );
    }
    booked = nativeRes.booking;
  } else {
    const startAt = safeIso(body.startAt) ?? "";
    const endAt = safeIso(body.endAt);
    booked = {
      provider: bookingCfg.provider,
      startAt,
      endAt,
      timezone: visitorTz,
      meetUrl: safeHttps(body.meetUrl),
      eventUrl: safeHttps(body.eventUrl),
      title: text(body.title, 160) || `Встреча: ${inviteeName || site.title}`.slice(0, 160),
      durationMinutes: bookingCfg.durationMinutes ?? 30,
    };
  }

  let submissionId: string | null = verifiedToken?.submissionId ?? null;
  let dealId: string | null = verifiedToken?.dealId ?? null;
  let contactId: string | null = verifiedToken?.contactId ?? null;

  // calendar_only mode: create site_submissions row on booking event
  if (!submissionId) {
    const payload = {
      site_id: site.id,
      user_id: site.user_id,
      site_type: String(site.site_type ?? "quiz"),
      source_type: "site",
      source_title: String(site.title ?? "Сайт").slice(0, 160),
      status: "new",
      contact_name: inviteeName || null,
      contact_phone: inviteePhone || null,
      contact_email: inviteeEmail || null,
      preferred_messenger: messenger,
      answers,
      page_url: text(body.pageUrl, 500) || null,
      utm_params: body.utm && typeof body.utm === "object" && !Array.isArray(body.utm) ? body.utm : {},
      updated_at: new Date().toISOString(),
      meta: {
        ipHash,
        device: text(body.device, 20),
        userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? "",
        bookingOnly: true,
      },
    };
    let inserted = await admin
      .from("site_submissions")
      .insert({ ...payload, booking_data: booked })
      .select("id")
      .maybeSingle();
    if (inserted.error && /booking_data|source_type|source_title|page_url|updated_at|status/i.test(inserted.error.message)) {
      const legacy = {
        site_id: payload.site_id,
        user_id: payload.user_id,
        site_type: payload.site_type,
        contact_name: payload.contact_name,
        contact_phone: payload.contact_phone,
        contact_email: payload.contact_email,
        preferred_messenger: payload.preferred_messenger,
        answers: payload.answers,
        utm_params: payload.utm_params,
        meta: payload.meta,
      };
      inserted = await admin.from("site_submissions").insert(legacy).select("id").maybeSingle();
    }
    if (!inserted.error && typeof inserted.data?.id === "string") {
      submissionId = inserted.data.id;
      const { count } = await admin
        .from("site_submissions")
        .select("id", { count: "exact", head: true })
        .eq("site_id", site.id);
      await admin.from("landings").update({ leads_count: Number(count ?? 0) }).eq("id", site.id);
    }
  }

  const synced = await syncBookingToCrm({
    admin,
    ownerId: site.user_id,
    siteId: site.id,
    siteTitle: site.title,
    submissionId,
    dealId,
    contactId,
    booking: booked,
    name: inviteeName,
    phone: inviteePhone,
    email: inviteeEmail,
    messenger,
    answers,
  });
  dealId = synced.dealId;
  contactId = synced.contactId;

  return Response.json({
    ok: true,
    submissionId,
    dealId,
    booking: booked,
  });
}
