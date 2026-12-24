"use client";

import { AlertCircle, Calendar, CheckCircle2, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { StudioSelect, StudioToggle } from "@/components/sites/studio-controls";
import { CALENDAR_TIMEZONES } from "@/lib/calendar-timezones";
import {
  BOOKING_BUFFER_OPTIONS,
  BOOKING_DAYS_AHEAD_OPTIONS,
  BOOKING_DISPLAY_MODES,
  BOOKING_DURATION_OPTIONS,
  BOOKING_PROVIDERS,
  defaultCalendarBookingConfig,
  getDefaultDisplayMode,
  validateBookingEmbedUrl,
  type BookingDisplayMode,
  type BookingProvider,
  type FunnelCalendarBookingConfig,
} from "@/lib/funnels/calendar-booking";
import { useI18n } from "@/lib/i18n/locale-provider";

type ConnectionAccount = {
  id: string;
  source: "profile" | "agent";
  label: string;
  email: string | null;
  defaultCalendarId: string;
  defaultTimezone: string;
  calendars: Array<{ id: string; summary: string; primary: boolean; timeZone?: string }>;
  unavailable?: boolean;
};

type ConnectionsPayload = {
  connected: boolean;
  email: string | null;
  accounts: ConnectionAccount[];
  calendars: Array<{ id: string; summary: string; primary: boolean; timeZone?: string }>;
  connectUrl: string;
  error?: string;
};

const compactField =
  "h-9 w-full min-w-0 max-w-full rounded-xl border border-[#e4e4e7] bg-[#fff] px-2.5 text-xs text-[#09090b] outline-none placeholder:text-[#a1a1aa] focus:border-[#09090b]";

const WEEKDAY_KEYS = [
  [1, "d1"],
  [2, "d2"],
  [3, "d3"],
  [4, "d4"],
  [5, "d5"],
  [6, "d6"],
  [7, "d7"],
] as const;

export function CalendarBookingInspector({
  siteId,
  config,
  leadPreviewStep = "contact",
  onLeadPreviewStepChange,
  onChange,
}: {
  siteId: string;
  config?: FunnelCalendarBookingConfig;
  leadPreviewStep?: "contact" | "calendar";
  onLeadPreviewStepChange?: (step: "contact" | "calendar") => void;
  onChange: (next: FunnelCalendarBookingConfig) => void;
}) {
  const { t } = useI18n();
  const current = config ?? defaultCalendarBookingConfig("google_native");
  const [displayModeTouched, setDisplayModeTouched] = useState(false);
  const [connections, setConnections] = useState<ConnectionsPayload | null>(null);
  const [loadingConn, setLoadingConn] = useState(false);
  const [connError, setConnError] = useState<string | null>(null);

  const loadConnections = useCallback(async () => {
    setLoadingConn(true);
    setConnError(null);
    try {
      const response = await fetch(
        `/api/funnels/calendar/connections?funnelId=${encodeURIComponent(siteId)}`,
        { credentials: "same-origin", cache: "no-store" },
      );
      const data = (await response.json().catch(() => null)) as ConnectionsPayload | null;
      if (!response.ok || !data) {
        setConnError(data?.error || t("funnelBooking.google.notConnected"));
        return;
      }
      setConnections(data);
    } catch {
      setConnError(t("funnelBooking.google.notConnected"));
    } finally {
      setLoadingConn(false);
    }
  }, [siteId, t]);

  useEffect(() => {
    if (!current.enabled || current.provider !== "google_native") return;
    let active = true;
    void (async () => {
      try {
        const response = await fetch(
          `/api/funnels/calendar/connections?funnelId=${encodeURIComponent(siteId)}`,
          { credentials: "same-origin", cache: "no-store" },
        );
        const data = (await response.json().catch(() => null)) as ConnectionsPayload | null;
        if (!active) return;
        if (!response.ok || !data) {
          setConnError(data?.error || t("funnelBooking.google.notConnected"));
          return;
        }
        setConnections(data);
        setConnError(null);
      } catch {
        if (active) setConnError(t("funnelBooking.google.notConnected"));
      }
    })();
    return () => {
      active = false;
    };
  }, [current.enabled, current.provider, siteId, t]);

  function patch(partial: Partial<FunnelCalendarBookingConfig>) {
    onChange({ ...current, ...partial });
  }

  function handleProviderChange(nextProvider: BookingProvider) {
    const recommendedMode = getDefaultDisplayMode(nextProvider);
    const shouldAutoSwitch = !displayModeTouched;
    patch({
      provider: nextProvider,
      ...(shouldAutoSwitch ? { displayMode: recommendedMode } : {}),
    });
  }

  function handleModeChange(nextMode: BookingDisplayMode) {
    setDisplayModeTouched(true);
    patch({ displayMode: nextMode });
  }

  const workingHours = current.workingHours ?? {
    timezone: "Europe/Moscow",
    days: [1, 2, 3, 4, 5],
    start: "09:00",
    end: "18:00",
  };

  function patchWorkingHours(partial: Partial<typeof workingHours>) {
    patch({ workingHours: { ...workingHours, ...partial } });
  }

  function toggleWeekday(day: number) {
    const exists = workingHours.days.includes(day);
    if (exists && workingHours.days.length === 1) return;
    const nextDays = exists
      ? workingHours.days.filter((d) => d !== day)
      : [...workingHours.days, day].sort((a, b) => a - b);
    patchWorkingHours({ days: nextDays });
  }

  const selectedAccount =
    connections?.accounts.find((a) => a.id === current.calendarAccountId) ??
    connections?.accounts.find((a) => !a.unavailable && a.calendars.length > 0) ??
    connections?.accounts[0] ??
    null;
  const availableCalendars = selectedAccount?.calendars ?? connections?.calendars ?? [];

  const embedValidation =
    current.provider !== "google_native" && (current.embedUrl ?? "").trim().length > 0
      ? validateBookingEmbedUrl(current.provider, current.embedUrl ?? "")
      : null;

  const recommendedMode = getDefaultDisplayMode(current.provider);
  const urlPlaceholder =
    current.provider === "calendly"
      ? t("funnelBooking.embed.urlPlaceholderCalendly")
      : current.provider === "cal_com"
        ? t("funnelBooking.embed.urlPlaceholderCalCom")
        : t("funnelBooking.embed.urlPlaceholderGoogle");

  const modeLabels: Record<BookingDisplayMode, string> = {
    inline: t("funnelBooking.modes.inline"),
    after_contact: t("funnelBooking.modes.after_contact"),
    calendar_only: t("funnelBooking.modes.calendar_only"),
  };
  const modeHints: Record<BookingDisplayMode, string> = {
    inline: t("funnelBooking.modeHints.inline"),
    after_contact: t("funnelBooking.modeHints.after_contact"),
    calendar_only: t("funnelBooking.modeHints.calendar_only"),
  };
  const providerLabels: Record<BookingProvider, string> = {
    google_native: t("funnelBooking.providers.google_native"),
    calendly: t("funnelBooking.providers.calendly"),
    cal_com: t("funnelBooking.providers.cal_com"),
    google_embed: t("funnelBooking.providers.google_embed"),
  };

  return (
    <div className="grid grid-cols-1 min-w-0 gap-3 rounded-xl border border-[#e4e4e7] p-3">
      <StudioToggle
        label={t("funnelBooking.sectionTitle")}
        checked={current.enabled}
        onChange={(enabled) => {
          if (enabled && !config) {
            onChange({ ...defaultCalendarBookingConfig("google_native"), enabled: true });
            return;
          }
          patch({ enabled });
        }}
      />

      {current.enabled ? (
        <>
          <div className="grid grid-cols-1 min-w-0 gap-1.5">
            <p className="text-[11px] font-medium text-[#52525b]">
              <span>{t("funnelBooking.providerLabel")}</span>
            </p>
            <div className="grid grid-cols-2 min-w-0 gap-1.5">
              {BOOKING_PROVIDERS.map((provider) => {
                const active = current.provider === provider;
                return (
                  <button
                    key={provider}
                    type="button"
                    onClick={() => handleProviderChange(provider)}
                    className={`min-w-0 cursor-pointer rounded-lg border px-2 py-2 text-left text-[11.5px] font-medium leading-tight transition ${
                      active
                        ? "border-[#cf0234] bg-[#fff5f7] text-[#09090b]"
                        : "border-[#e4e4e7] bg-[#fff] text-[#52525b] hover:bg-[#fafafa]"
                    }`}
                  >
                    <span className="block truncate">{providerLabels[provider]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 min-w-0 gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-medium text-[#52525b]">
                <span>{t("funnelBooking.displayModeLabel")}</span>
              </p>
              {current.displayMode === recommendedMode ? (
                <span className="rounded bg-[#f4f4f5] px-1.5 py-0.5 text-[10px] font-medium text-[#52525b]">
                  {t("funnelBooking.recommendedBadge")}
                </span>
              ) : null}
            </div>
            <div className="grid grid-cols-1 min-w-0 gap-1 rounded-lg bg-[#f4f4f5] p-0.5">
              {BOOKING_DISPLAY_MODES.map((mode) => {
                const active = current.displayMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => handleModeChange(mode)}
                    className={`cursor-pointer rounded-md px-2.5 py-1.5 text-left text-[11.5px] transition ${
                      active
                        ? "bg-[#fff] font-medium text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
                        : "text-[#71717a] hover:text-[#09090b]"
                    }`}
                  >
                    <span>{modeLabels[mode]}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] leading-snug text-[#71717a]">
              <span>{modeHints[current.displayMode]}</span>
            </p>
          </div>

          {current.displayMode === "after_contact" && onLeadPreviewStepChange ? (
            <div className="grid grid-cols-2 min-w-0 gap-1 rounded-lg border border-[#e4e4e7] bg-[#fafafa] p-0.5">
              <button
                type="button"
                onClick={() => onLeadPreviewStepChange("contact")}
                className={`cursor-pointer rounded-md px-2 py-1.5 text-[11px] font-medium transition ${
                  leadPreviewStep === "contact"
                    ? "bg-[#09090b] text-[#fff]"
                    : "text-[#52525b] hover:text-[#09090b]"
                }`}
              >
                <span>{t("funnelBooking.previewSwitcher.step1Contact")}</span>
              </button>
              <button
                type="button"
                onClick={() => onLeadPreviewStepChange("calendar")}
                className={`cursor-pointer rounded-md px-2 py-1.5 text-[11px] font-medium transition ${
                  leadPreviewStep === "calendar"
                    ? "bg-[#09090b] text-[#fff]"
                    : "text-[#52525b] hover:text-[#09090b]"
                }`}
              >
                <span>{t("funnelBooking.previewSwitcher.step2Calendar")}</span>
              </button>
            </div>
          ) : null}

          {current.provider === "google_native" ? (
            <div className="grid grid-cols-1 min-w-0 gap-2.5 border-t border-[#e4e4e7] pt-2.5">
              <div className="rounded-xl border border-[#e4e4e7] bg-[#fafafa] p-2.5">
                {loadingConn && !connections ? (
                  <div className="flex items-center gap-2 text-[11.5px] text-[#71717a]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    <span>{t("funnelBooking.google.checking")}</span>
                  </div>
                ) : connections?.connected ? (
                  <div className="grid gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          {connections.email
                            ? t("funnelBooking.google.connected", { email: connections.email })
                            : t("funnelBooking.google.connectedNoEmail")}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void loadConnections()}
                        aria-label={t("funnelBooking.google.refreshButton")}
                        className="grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-md text-[#71717a] hover:bg-[#e4e4e7]/60 hover:text-[#09090b]"
                      >
                        <RefreshCw className={`h-3 w-3 ${loadingConn ? "animate-spin" : ""}`} />
                      </button>
                    </div>
                    <a
                      href={connections.connectUrl}
                      className="inline-flex w-fit items-center gap-1 text-[11px] font-medium text-[#52525b] underline underline-offset-2 hover:text-[#09090b]"
                    >
                      <span>{t("funnelBooking.google.reconnectButton")}</span>
                    </a>
                  </div>
                ) : (
                  <div className="grid gap-2">
                    <p className="text-[11.5px] leading-snug text-[#52525b]">
                      <span>{connError || t("funnelBooking.google.notConnected")}</span>
                    </p>
                    <a
                      href={connections?.connectUrl ?? `/api/funnels/calendar/auth?funnelId=${encodeURIComponent(siteId)}`}
                      className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-[#09090b] px-3 text-[11.5px] font-medium text-[#fff] transition hover:opacity-90"
                    >
                      <Calendar className="h-3.5 w-3.5 shrink-0" />
                      <span>{t("funnelBooking.google.connectButton")}</span>
                    </a>
                  </div>
                )}
              </div>

              {connections && connections.accounts.length > 1 ? (
                <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
                  <span>{t("funnelBooking.google.accountLabel")}</span>
                  <StudioSelect
                    ariaLabel={t("funnelBooking.google.accountLabel")}
                    value={selectedAccount?.id ?? ""}
                    onChange={(calendarAccountId) => patch({ calendarAccountId, calendarId: "primary" })}
                    options={connections.accounts.map((acc) => ({
                      value: acc.id,
                      label: acc.label,
                    }))}
                  />
                </label>
              ) : null}

              {availableCalendars.length > 0 ? (
                <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
                  <span>{t("funnelBooking.google.calendarLabel")}</span>
                  <StudioSelect
                    ariaLabel={t("funnelBooking.google.calendarLabel")}
                    value={current.calendarId ?? "primary"}
                    onChange={(calendarId) => patch({ calendarId })}
                    options={availableCalendars.map((cal) => ({
                      value: cal.id,
                      label: cal.primary ? `${cal.summary} (primary)` : cal.summary,
                    }))}
                  />
                </label>
              ) : null}

              <div className="grid grid-cols-2 min-w-0 gap-2">
                <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
                  <span>{t("funnelBooking.google.durationLabel")}</span>
                  <StudioSelect
                    ariaLabel={t("funnelBooking.google.durationLabel")}
                    value={String(current.durationMinutes ?? 30)}
                    onChange={(v) => {
                      const durationMinutes = Number(v);
                      patch({ durationMinutes, slotStepMinutes: durationMinutes });
                    }}
                    options={BOOKING_DURATION_OPTIONS.map((min) => ({
                      value: String(min),
                      label: t("funnelBooking.google.durationOption", { min }),
                    }))}
                  />
                </label>
                <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
                  <span>{t("funnelBooking.google.bufferLabel")}</span>
                  <StudioSelect
                    ariaLabel={t("funnelBooking.google.bufferLabel")}
                    value={String(current.bufferMinutes ?? 15)}
                    onChange={(v) => patch({ bufferMinutes: Number(v) })}
                    options={BOOKING_BUFFER_OPTIONS.map((min) => ({
                      value: String(min),
                      label: t("funnelBooking.google.bufferOption", { min }),
                    }))}
                  />
                </label>
              </div>

              <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
                <span>{t("funnelBooking.google.daysAheadLabel")}</span>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
                  {BOOKING_DAYS_AHEAD_OPTIONS.map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => patch({ daysAhead: days })}
                      className={`cursor-pointer rounded-md py-1.5 transition ${
                        (current.daysAhead ?? 14) === days
                          ? "bg-[#fff] font-medium text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                          : "text-[#71717a]"
                      }`}
                    >
                      <span>{t("funnelBooking.google.daysOption", { days })}</span>
                    </button>
                  ))}
                </div>
              </label>

              <div className="grid min-w-0 gap-1">
                <p className="text-[11px] font-medium text-[#52525b]">
                  <span>{t("funnelBooking.google.workingDaysLabel")}</span>
                </p>
                <div className="grid grid-cols-7 gap-1">
                  {WEEKDAY_KEYS.map(([dayNum, key]) => {
                    const active = workingHours.days.includes(dayNum);
                    return (
                      <button
                        key={dayNum}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleWeekday(dayNum)}
                        className={`h-7 cursor-pointer rounded-md border text-[10.5px] font-medium transition ${
                          active
                            ? "border-[#09090b] bg-[#09090b] text-[#fff]"
                            : "border-[#e4e4e7] bg-[#fff] text-[#71717a] hover:bg-[#fafafa]"
                        }`}
                      >
                        <span>{t(`funnelBooking.google.weekdays.${key}`)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 min-w-0 gap-2">
                <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
                  <span>{t("funnelBooking.google.timeStartLabel")}</span>
                  <input
                    type="time"
                    className={compactField}
                    value={workingHours.start}
                    onChange={(event) => patchWorkingHours({ start: event.target.value })}
                  />
                </label>
                <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
                  <span>{t("funnelBooking.google.timeEndLabel")}</span>
                  <input
                    type="time"
                    className={compactField}
                    value={workingHours.end}
                    onChange={(event) => patchWorkingHours({ end: event.target.value })}
                  />
                </label>
              </div>

              <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
                <span>{t("funnelBooking.google.timezoneLabel")}</span>
                <StudioSelect
                  ariaLabel={t("funnelBooking.google.timezoneLabel")}
                  value={workingHours.timezone}
                  onChange={(timezone) => patchWorkingHours({ timezone })}
                  options={CALENDAR_TIMEZONES.map((tz) => ({ value: tz.id, label: tz.label }))}
                />
              </label>

              <StudioToggle
                label={t("funnelBooking.google.createMeetLink")}
                checked={current.createMeetLink !== false}
                onChange={(createMeetLink) => patch({ createMeetLink })}
              />

              <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
                <span>{t("funnelBooking.google.eventTitleLabel")}</span>
                <input
                  className={compactField}
                  maxLength={160}
                  placeholder={t("funnelBooking.google.eventTitlePlaceholder")}
                  value={current.eventTitleTemplate ?? ""}
                  onChange={(event) => patch({ eventTitleTemplate: event.target.value })}
                />
                <span className="text-[10.5px] font-normal text-[#71717a]">
                  {t("funnelBooking.google.eventTitleHint")}
                </span>
              </label>

              {current.displayMode === "inline" ? (
                <StudioToggle
                  label={t("funnelBooking.google.optionalSlot")}
                  checked={current.optionalSlot !== false}
                  onChange={(optionalSlot) => patch({ optionalSlot })}
                />
              ) : null}
            </div>
          ) : (
            <div className="grid grid-cols-1 min-w-0 gap-2 border-t border-[#e4e4e7] pt-2.5">
              <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
                <span>{t("funnelBooking.embed.urlLabel")}</span>
                <input
                  type="url"
                  className={compactField}
                  placeholder={urlPlaceholder}
                  value={current.embedUrl ?? ""}
                  onChange={(event) => patch({ embedUrl: event.target.value })}
                />
              </label>
              {embedValidation ? (
                embedValidation.ok ? (
                  <p className="flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="flex-1 truncate">{t("funnelBooking.embed.urlValid")}</span>
                    <a
                      href={embedValidation.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 text-[#52525b] hover:text-[#09090b]"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </p>
                ) : (
                  <p className="flex items-start gap-1 text-[11px] font-medium text-[#b91c1c]">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{t("funnelBooking.embed.urlInvalid")}</span>
                  </p>
                )
              ) : null}
            </div>
          )}

          <div className="grid grid-cols-1 min-w-0 gap-2 border-t border-[#e4e4e7] pt-2.5">
            <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
              <span>{t("funnelBooking.copy.headingLabel")}</span>
              <input
                className={compactField}
                maxLength={140}
                placeholder={t("funnelBooking.copy.headingPlaceholder")}
                value={current.heading ?? ""}
                onChange={(event) => patch({ heading: event.target.value })}
              />
            </label>
            <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
              <span>{t("funnelBooking.copy.subheadingLabel")}</span>
              <input
                className={compactField}
                maxLength={280}
                placeholder={t("funnelBooking.copy.subheadingPlaceholder")}
                value={current.subheading ?? ""}
                onChange={(event) => patch({ subheading: event.target.value })}
              />
            </label>
            <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
              <span>{t("funnelBooking.copy.badgeLabel")}</span>
              <input
                className={compactField}
                maxLength={60}
                placeholder={t("funnelBooking.copy.badgePlaceholder")}
                value={current.badgeText ?? ""}
                onChange={(event) => patch({ badgeText: event.target.value })}
              />
            </label>

            {current.displayMode === "after_contact" ? (
              <>
                <StudioToggle
                  label={t("funnelBooking.copy.allowSkip")}
                  checked={current.allowSkip !== false}
                  onChange={(allowSkip) => patch({ allowSkip })}
                />
                {current.allowSkip !== false ? (
                  <label className="grid min-w-0 gap-1 text-[11px] font-medium text-[#52525b]">
                    <span>{t("funnelBooking.copy.skipLabel")}</span>
                    <input
                      className={compactField}
                      maxLength={80}
                      placeholder={t("funnelBooking.copy.skipPlaceholder")}
                      value={current.skipLabel ?? ""}
                      onChange={(event) => patch({ skipLabel: event.target.value })}
                    />
                  </label>
                ) : null}
              </>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
