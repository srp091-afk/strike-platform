"use client";

import {
  AlertCircle,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Globe,
  Loader2,
  Video,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  buildBookingIcs,
  buildEmbedUrl,
  computeAvailableSlots,
  formatBookingDateTime,
  formatTimezoneOffsetLabel,
  isTrustedBookingMessageOrigin,
  parseExternalBookingPostMessage,
  validateBookingEmbedUrl,
  type AvailableBookingSlot,
  type BookingConfirmationData,
  type ExternalBookingEventData,
  type FunnelCalendarBookingConfig,
} from "@/lib/funnels/calendar-booking";
import { getBookingRunnerCopy } from "@/lib/funnels/calendar-booking-copy";
import type { SiteLanguage } from "@/lib/sites/i18n";
import { contrastInk, type quizPalette } from "@/lib/sites/theme";
import type { ThemeConfig } from "@/lib/sites/quiz-schema";

type Palette = ReturnType<typeof quizPalette>;

function detectVisitorTimeZone(fallback = "UTC"): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && typeof tz === "string" ? tz : fallback;
  } catch {
    return fallback;
  }
}

function getLocalDayKey(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const y = parts.find((p) => p.type === "year")?.value ?? "1970";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    const d = parts.find((p) => p.type === "day")?.value ?? "01";
    return `${y}-${m}-${d}`;
  } catch {
    return iso.slice(0, 10);
  }
}

function formatDayPill(iso: string, timeZone: string, language: SiteLanguage) {
  const date = new Date(iso);
  const intl = language === "ru" ? "ru-RU" : language === "sk" ? "sk-SK" : "en-US";
  try {
    const weekday = new Intl.DateTimeFormat(intl, { timeZone, weekday: "short" }).format(date);
    const dayNum = new Intl.DateTimeFormat(intl, { timeZone, day: "numeric" }).format(date);
    const month = new Intl.DateTimeFormat(intl, { timeZone, month: "short" }).format(date);
    return { weekday, dayLabel: `${dayNum} ${month}` };
  } catch {
    return { weekday: "", dayLabel: iso.slice(5, 10) };
  }
}

function formatSlotClock(iso: string, timeZone: string): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  } catch {
    return iso.slice(11, 16);
  }
}

export function BookingHeader({
  config,
  language,
  theme,
  palette,
  showDefault = true,
}: {
  config: FunnelCalendarBookingConfig;
  language: SiteLanguage;
  theme: ThemeConfig;
  palette: Palette;
  showDefault?: boolean;
}) {
  const copy = getBookingRunnerCopy(language);
  const dark = theme.preset === "dark_premium";
  const heading = config.heading?.trim() || (showDefault ? copy.defaultHeading : "");
  const subheading = config.subheading?.trim() || (showDefault ? copy.defaultSubheading : "");
  const badge = config.badgeText?.trim() || "";

  if (!heading && !subheading && !badge) return null;

  return (
    <div className="mb-3.5 grid gap-1.5">
      {badge ? (
        <span
          className="inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium"
          style={{
            background: `color-mix(in srgb, ${palette.accent} ${dark ? "18%" : "12%"}, transparent)`,
            color: dark ? "#FFFFFF" : palette.fg,
            border: `1px solid color-mix(in srgb, ${palette.accent} 32%, transparent)`,
          }}
        >
          <Clock size={12} style={{ color: palette.accent }} aria-hidden="true" />
          <span>{badge}</span>
        </span>
      ) : null}
      {heading ? (
        <h3 className="text-[17px] font-semibold tracking-tight" style={{ color: palette.fg }}>
          <span>{heading}</span>
        </h3>
      ) : null}
      {subheading ? (
        <p className="text-[13px] leading-snug" style={{ color: palette.muted }}>
          <span>{subheading}</span>
        </p>
      ) : null}
    </div>
  );
}

export function NativeSlotPicker({
  config,
  theme,
  palette,
  language,
  siteSlugOrId,
  live,
  selectedSlot,
  onSelect,
  refreshNonce = 0,
  errorMessage = "",
  onAvailabilityChange,
  compactHeader = false,
}: {
  config: FunnelCalendarBookingConfig;
  theme: ThemeConfig;
  palette: Palette;
  language: SiteLanguage;
  siteSlugOrId?: string | null;
  live: boolean;
  selectedSlot: AvailableBookingSlot | null;
  onSelect: (slot: AvailableBookingSlot | null) => void;
  refreshNonce?: number;
  errorMessage?: string;
  onAvailabilityChange?: (state: { unavailable: boolean; hasSlots: boolean; loading: boolean }) => void;
  compactHeader?: boolean;
}) {
  const copy = getBookingRunnerCopy(language);
  const dark = theme.preset === "dark_premium";
  const warm = theme.preset === "editorial_warm";
  const accentInk = contrastInk(palette.accent);
  const visitorTz = useMemo(
    () => detectVisitorTimeZone(config.workingHours?.timezone ?? "UTC"),
    [config.workingHours?.timezone],
  );
  const tzLabel = useMemo(() => formatTimezoneOffsetLabel(visitorTz), [visitorTz]);

  const previewSlots = useMemo(() => {
    if (live) return [];
    return computeAvailableSlots({
      workingHours: config.workingHours,
      busyIntervals: [],
      durationMinutes: config.durationMinutes ?? 30,
      bufferMinutes: config.bufferMinutes ?? 15,
      slotStepMinutes: config.slotStepMinutes ?? config.durationMinutes ?? 30,
      daysAhead: Math.min(config.daysAhead ?? 14, 10),
      minLeadMinutes: 60,
    });
  }, [live, config.workingHours, config.durationMinutes, config.bufferMinutes, config.slotStepMinutes, config.daysAhead]);

  const [fetchedSlots, setFetchedSlots] = useState<AvailableBookingSlot[]>([]);
  const [loadedKey, setLoadedKey] = useState<string>("");
  const [unavailable, setUnavailable] = useState(false);
  const [activeDay, setActiveDay] = useState<string>("");
  const railRef = useRef<HTMLDivElement>(null);
  const fetchKey = live && siteSlugOrId ? `${siteSlugOrId}:${visitorTz}:${refreshNonce}` : "";
  const loading = Boolean(fetchKey && loadedKey !== fetchKey);

  useEffect(() => {
    if (!live || !siteSlugOrId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/funnels/${encodeURIComponent(siteSlugOrId)}/calendar/slots?timezone=${encodeURIComponent(visitorTz)}`,
          { cache: "no-store" },
        );
        const data = (await res.json().catch(() => null)) as {
          slots?: AvailableBookingSlot[];
          unavailable?: boolean;
        } | null;
        if (cancelled) return;
        if (!res.ok || !data || data.unavailable) {
          setFetchedSlots([]);
          setUnavailable(true);
          onAvailabilityChange?.({ unavailable: true, hasSlots: false, loading: false });
          return;
        }
        const nextSlots = Array.isArray(data.slots) ? data.slots : [];
        setFetchedSlots(nextSlots);
        setUnavailable(false);
        onAvailabilityChange?.({ unavailable: false, hasSlots: nextSlots.length > 0, loading: false });
      } catch {
        if (!cancelled) {
          setFetchedSlots([]);
          setUnavailable(true);
          onAvailabilityChange?.({ unavailable: true, hasSlots: false, loading: false });
        }
      } finally {
        if (!cancelled) setLoadedKey(fetchKey);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, siteSlugOrId, visitorTz, refreshNonce, fetchKey]);

  const slots = live ? fetchedSlots : previewSlots;

  const groupedDays = useMemo(() => {
    const map = new Map<string, { dayKey: string; firstIso: string; slots: AvailableBookingSlot[] }>();
    for (const slot of slots) {
      const key = getLocalDayKey(slot.startIso, visitorTz);
      const existing = map.get(key);
      if (existing) existing.slots.push(slot);
      else map.set(key, { dayKey: key, firstIso: slot.startIso, slots: [slot] });
    }
    return [...map.values()];
  }, [slots, visitorTz]);

  const effectiveDay =
    activeDay && groupedDays.some((g) => g.dayKey === activeDay)
      ? activeDay
      : (groupedDays[0]?.dayKey ?? "");

  const daySlots = useMemo(
    () => groupedDays.find((g) => g.dayKey === effectiveDay)?.slots ?? [],
    [groupedDays, effectiveDay],
  );

  const cardSurface = dark
    ? "rgba(255,255,255,0.04)"
    : warm
      ? "#FFFDF9"
      : "#FFFFFF";
  const borderCol = palette.line;
  const mutedBorder = dark ? "rgba(255,255,255,0.14)" : warm ? "rgba(28,25,23,0.14)" : "rgba(212,212,216,0.9)";

  function scrollRail(dir: -1 | 1) {
    railRef.current?.scrollBy({ left: dir * 220, behavior: "smooth" });
  }

  return (
    <div
      className="grid gap-3 border p-4"
      style={{
        background: cardSurface,
        borderColor: borderCol,
        borderRadius: Math.min(palette.radius + 4, 20),
      }}
    >
      <BookingHeader
        config={config}
        language={language}
        theme={theme}
        palette={palette}
        showDefault={!compactHeader}
      />

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-[13px]" style={{ color: palette.muted }}>
          <Loader2 size={16} className="animate-spin" style={{ color: palette.accent }} />
          <span>{copy.loadingSlots}</span>
        </div>
      ) : unavailable ? (
        <div
          className="flex items-start gap-2 rounded-xl border p-3.5 text-[13px] leading-snug"
          style={{
            borderColor: dark ? "rgba(251,191,36,0.3)" : "rgba(217,119,6,0.28)",
            background: dark ? "rgba(251,191,36,0.08)" : "rgba(254,243,199,0.45)",
            color: dark ? "#FDE68A" : "#92400E",
          }}
        >
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          <span>{copy.unavailable}</span>
        </div>
      ) : groupedDays.length === 0 ? (
        <p className="rounded-xl border p-4 text-center text-[13px]" style={{ borderColor: borderCol, color: palette.muted }}>
          <span>{copy.noSlots}</span>
        </p>
      ) : (
        <>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label={copy.prevDates}
              onClick={() => scrollRail(-1)}
              className="grid h-9 w-7 shrink-0 cursor-pointer place-items-center rounded-lg border transition"
              style={{ borderColor: mutedBorder, color: palette.muted }}
            >
              <ChevronLeft size={15} />
            </button>
            <div
              ref={railRef}
              className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {groupedDays.map((group) => {
                const { weekday, dayLabel } = formatDayPill(group.firstIso, visitorTz, language);
                const active = group.dayKey === effectiveDay;
                return (
                  <button
                    key={group.dayKey}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveDay(group.dayKey)}
                    className="flex min-w-[74px] shrink-0 cursor-pointer flex-col items-center justify-center rounded-xl border px-2.5 py-2 text-center transition"
                    style={{
                      borderColor: active ? palette.accent : mutedBorder,
                      background: active
                        ? `color-mix(in srgb, ${palette.accent} ${dark ? "18%" : "12%"}, transparent)`
                        : "transparent",
                      color: active ? (dark ? "#FFFFFF" : palette.fg) : palette.muted,
                      borderRadius: Math.min(palette.radius, 12),
                    }}
                  >
                    <span className="text-[10.5px] font-medium uppercase opacity-80">{weekday}</span>
                    <span className="mt-0.5 text-[12.5px] font-semibold whitespace-nowrap">{dayLabel}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              aria-label={copy.nextDates}
              onClick={() => scrollRail(1)}
              className="grid h-9 w-7 shrink-0 cursor-pointer place-items-center rounded-lg border transition"
              style={{ borderColor: mutedBorder, color: palette.muted }}
            >
              <ChevronRight size={15} />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 @min-[420px]/quiz:grid-cols-4">
            {daySlots.map((slot) => {
              const isSelected = selectedSlot?.startIso === slot.startIso;
              return (
                <button
                  key={slot.startIso}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelect(isSelected ? null : slot)}
                  className="h-10 cursor-pointer border px-2 text-[13px] font-semibold tabular-nums transition"
                  style={{
                    borderRadius: Math.min(palette.radius, 10),
                    borderColor: isSelected ? palette.accent : mutedBorder,
                    background: isSelected
                      ? palette.accent
                      : dark
                        ? "rgba(255,255,255,0.05)"
                        : warm
                          ? "#FFFFFF"
                          : "#FAFAFA",
                    color: isSelected ? accentInk : palette.fg,
                  }}
                >
                  <span>{formatSlotClock(slot.startIso, visitorTz)}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11.5px]" style={{ color: palette.muted }}>
            <span className="inline-flex items-center gap-1.5">
              <Globe size={12} aria-hidden="true" />
              <span>{copy.timezoneCaption.replace("{tz}", tzLabel)}</span>
            </span>
            {selectedSlot ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold"
                style={{
                  background: `color-mix(in srgb, ${palette.accent} ${dark ? "22%" : "14%"}, transparent)`,
                  color: dark ? "#FFFFFF" : palette.fg,
                }}
              >
                <CheckCircle2 size={12} style={{ color: palette.accent }} />
                <span>
                  {copy.selectedSummary.replace(
                    "{dateTime}",
                    formatBookingDateTime(selectedSlot.startIso, visitorTz, language),
                  )}
                </span>
              </span>
            ) : null}
          </div>
        </>
      )}

      {errorMessage ? (
        <p role="alert" className="flex items-start gap-1.5 text-[12.5px] font-medium" style={{ color: dark ? "#F87171" : "#DC2626" }}>
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span>{errorMessage}</span>
        </p>
      ) : null}
    </div>
  );
}

export function ExternalBookingEmbed({
  config,
  theme,
  palette,
  language,
  live,
  name,
  email,
  phone,
  notes,
  onBooked,
}: {
  config: FunnelCalendarBookingConfig;
  theme: ThemeConfig;
  palette: Palette;
  language: SiteLanguage;
  live: boolean;
  name?: string;
  email?: string;
  phone?: string;
  notes?: string;
  onBooked: (event: ExternalBookingEventData) => void;
}) {
  const copy = getBookingRunnerCopy(language);
  const dark = theme.preset === "dark_premium";
  const warm = theme.preset === "editorial_warm";
  const [iframeLoaded, setIframeLoaded] = useState(false);

  const validation = useMemo(
    () => validateBookingEmbedUrl(config.provider, config.embedUrl ?? ""),
    [config.provider, config.embedUrl],
  );

  const embedSrc = useMemo(
    () =>
      buildEmbedUrl(config, {
        name,
        email,
        phone,
        notes,
        theme: dark ? "dark" : "light",
        accentColor: palette.accent,
        backgroundColor: palette.bg,
        textColor: palette.fg,
        locale: language,
      }),
    [config, name, email, phone, notes, dark, palette.accent, palette.bg, palette.fg, language],
  );

  useEffect(() => {
    if (!live || config.provider === "google_native" || config.provider === "google_embed") return;
    function onMessage(event: MessageEvent) {
      if (!isTrustedBookingMessageOrigin(config.provider, event.origin)) return;
      const parsed = parseExternalBookingPostMessage(config.provider, event.data);
      if (parsed) onBooked(parsed);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [live, config.provider, onBooked]);

  const providerLabel =
    config.provider === "calendly"
      ? "Calendly"
      : config.provider === "cal_com"
        ? "Cal.com"
        : "Google Calendar";

  const cardBg = dark ? "rgba(255,255,255,0.04)" : warm ? "#FFFDF9" : "#FFFFFF";

  if (!live) {
    return (
      <div
        className="grid gap-3 border p-4"
        style={{
          background: cardBg,
          borderColor: palette.line,
          borderRadius: Math.min(palette.radius + 4, 20),
        }}
      >
        <BookingHeader config={config} language={language} theme={theme} palette={palette} />
        <div
          className="grid gap-3 rounded-xl border border-dashed p-5 text-center"
          style={{ borderColor: palette.line }}
        >
          <div className="mx-auto grid h-11 w-11 place-items-center rounded-full" style={{ background: `color-mix(in srgb, ${palette.accent} 14%, transparent)`, color: palette.accent }}>
            <Calendar size={20} />
          </div>
          <div>
            <p className="text-sm font-semibold" style={{ color: palette.fg }}>
              <span>{providerLabel} · {copy.previewTag}</span>
            </p>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: palette.muted }}>
              {validation.ok ? (
                <span className="break-all">{validation.url}</span>
              ) : (
                <span>{copy.defaultSubheading}</span>
              )}
            </p>
          </div>
          <div className="mx-auto grid w-full max-w-xs grid-cols-4 gap-1.5 opacity-60">
            {["10:00", "10:30", "11:00", "11:30", "14:00", "14:30", "15:00", "16:00"].map((slot) => (
              <span
                key={slot}
                className="rounded-lg border py-1.5 text-[11px] font-medium tabular-nums"
                style={{ borderColor: palette.line, color: palette.muted }}
              >
                {slot}
              </span>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!embedSrc || !validation.ok) {
    return (
      <div
        className="rounded-xl border p-4 text-[13px]"
        style={{ background: cardBg, borderColor: palette.line, color: palette.muted }}
      >
        <span>{copy.unavailable}</span>
      </div>
    );
  }

  return (
    <div className="grid gap-2.5">
      <BookingHeader config={config} language={language} theme={theme} palette={palette} />
      <div
        className="relative overflow-hidden border"
        style={{
          background: cardBg,
          borderColor: palette.line,
          borderRadius: Math.min(palette.radius + 4, 20),
          minHeight: 560,
        }}
      >
        {!iframeLoaded ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[13px]" style={{ color: palette.muted }}>
            <Loader2 size={20} className="animate-spin" style={{ color: palette.accent }} />
            <span>{copy.loadingEmbed}</span>
          </div>
        ) : null}
        <iframe
          src={embedSrc}
          title={providerLabel}
          onLoad={() => setIframeLoaded(true)}
          className="h-[640px] w-full border-0 transition-opacity duration-200"
          style={{ opacity: iframeLoaded ? 1 : 0 }}
          allow="camera; microphone; fullscreen"
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]" style={{ color: palette.muted }}>
        <a
          href={validation.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 underline underline-offset-2 transition hover:opacity-80"
        >
          <ExternalLink size={12} />
          <span>{copy.openInNewTab}</span>
        </a>
        {config.provider === "google_embed" ? (
          <button
            type="button"
            onClick={() => onBooked({})}
            className="cursor-pointer font-semibold underline underline-offset-2 transition hover:opacity-80"
            style={{ color: palette.accent }}
          >
            <span>{copy.externalBookedCta}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function BookingConfirmationCard({
  booking,
  theme,
  palette,
  language,
  siteTitle,
}: {
  booking: BookingConfirmationData;
  theme: ThemeConfig;
  palette: Palette;
  language: SiteLanguage;
  siteTitle?: string;
}) {
  const copy = getBookingRunnerCopy(language);
  const dark = theme.preset === "dark_premium";
  const accentInk = contrastInk(palette.accent);
  const tz = booking.timezone || detectVisitorTimeZone("UTC");
  const hasStart = Boolean(booking.startAt && Number.isFinite(Date.parse(booking.startAt)));
  const formattedWhen = hasStart ? formatBookingDateTime(booking.startAt, tz, language) : "";

  function handleDownloadIcs() {
    if (!hasStart) return;
    const ics = buildBookingIcs({
      title: booking.title || siteTitle || copy.confirmedTitle,
      description: booking.meetUrl ? `Google Meet: ${booking.meetUrl}` : siteTitle,
      location: booking.meetUrl || booking.eventUrl || "Online",
      startIso: booking.startAt,
      endIso: booking.endAt,
      durationMinutes: booking.durationMinutes ?? 30,
    });
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "meeting.ics";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div
      className="mb-6 w-full max-w-xl border p-5 text-left"
      style={{
        background: palette.card,
        borderColor: `color-mix(in srgb, ${palette.accent} 40%, ${palette.line})`,
        borderRadius: Math.min(palette.radius + 4, 20),
      }}
    >
      <div className="flex items-start gap-3">
        <span
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
          style={{
            background: `color-mix(in srgb, ${palette.accent} ${dark ? "22%" : "14%"}, transparent)`,
            color: palette.accent,
          }}
        >
          <Calendar size={19} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold" style={{ color: palette.fg }}>
            <span>{copy.confirmedTitle}</span>
          </p>
          <p className="mt-0.5 text-[13px] font-medium" style={{ color: palette.fg }}>
            <span>{formattedWhen || copy.confirmedPendingTime}</span>
          </p>
          {hasStart ? (
            <p className="mt-0.5 text-[11.5px]" style={{ color: palette.muted }}>
              <span>{copy.timezoneCaption.replace("{tz}", formatTimezoneOffsetLabel(tz, new Date(booking.startAt)))}</span>
            </p>
          ) : null}
          <p className="mt-1.5 text-[12px] leading-snug" style={{ color: palette.muted }}>
            <span>{copy.confirmedSubtitle}</span>
          </p>
        </div>
      </div>

      {(booking.meetUrl || hasStart || booking.eventUrl) ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {booking.meetUrl ? (
            <a
              href={booking.meetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center justify-center gap-2 px-4 text-[13px] font-semibold transition hover:opacity-90"
              style={{
                background: palette.accent,
                color: accentInk,
                borderRadius: Math.min(palette.radius, 12),
              }}
            >
              <Video size={15} />
              <span>{copy.openMeetButton}</span>
            </a>
          ) : booking.eventUrl ? (
            <a
              href={booking.eventUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center justify-center gap-2 px-4 text-[13px] font-semibold transition hover:opacity-90"
              style={{
                background: palette.accent,
                color: accentInk,
                borderRadius: Math.min(palette.radius, 12),
              }}
            >
              <ExternalLink size={15} />
              <span>{copy.openEventButton}</span>
            </a>
          ) : null}
          {hasStart ? (
            <button
              type="button"
              onClick={handleDownloadIcs}
              className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 border px-4 text-[13px] font-medium transition hover:opacity-80"
              style={{
                borderColor: palette.line,
                color: palette.fg,
                borderRadius: Math.min(palette.radius, 12),
              }}
            >
              <CalendarPlus size={15} />
              <span>{copy.downloadIcsButton}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
