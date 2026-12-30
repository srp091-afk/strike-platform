"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  MessageCircle,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";

import {
  SettingsAccordionRow,
  SettingsIcon,
  SettingsStatusPill,
  settingsLabelClass,
} from "@/components/sites/settings-accordion";
import { StudioSelect } from "@/components/sites/studio-controls";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  DEFAULT_LEAD_WHATSAPP_CONFIG,
  FIRST_MESSAGE_DELAY_PRESETS,
  FOLLOWUP_DELAY_PRESETS,
  LEAD_WHATSAPP_TEMPLATE_CHIPS,
  LEAD_WHATSAPP_TIMEZONES,
  MAX_LEAD_WHATSAPP_AI_PROMPT_LENGTH,
  countEnabledFollowUps,
  createDefaultFollowUp,
  normalizeLeadWhatsAppConfig,
  type LeadWhatsAppConfig,
  type LeadWhatsAppFollowUpConfig,
  type LeadWhatsAppMessageMode,
  type LeadWhatsAppStats,
} from "@/lib/lead-whatsapp/config";
import {
  MAX_EXACT_TEXT_LENGTH,
  MAX_EXACT_TEXT_VARIANTS,
} from "@/lib/outreach/exact-text-variants";
import { isWhatsAppOutreachChannel } from "@/lib/outreach-types";

type WhatsAppChannelOption = {
  channelId: string;
  agentId: string;
  agentName: string;
  provider: string;
  transport: "evolution" | "green";
  phoneNumber: string | null;
  connected: boolean;
  label: string;
};

type AgentOption = {
  id: string;
  name: string;
};

type PreviewSample = {
  leadName: string;
  answersSummary: string;
  source: "latest_submission" | "quiz_schema";
};

type StepPreviewState = {
  loading: boolean;
  message: string | null;
  error: string | null;
  sample: PreviewSample | null;
};

type Props = {
  siteId: string;
  siteTitle: string;
  siteLanguage: string;
  siteAgentId: string;
  agents: AgentOption[];
  config: LeadWhatsAppConfig | undefined;
  onChange: (next: LeadWhatsAppConfig) => void;
};

function formatHourOption(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

export function SiteWhatsAppFollowupSection({
  siteId,
  siteTitle,
  siteLanguage,
  siteAgentId,
  agents: fallbackAgents,
  config: rawConfig,
  onChange,
}: Props) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [loadedSiteId, setLoadedSiteId] = useState<string | null>(null);
  const [channels, setChannels] = useState<WhatsAppChannelOption[]>([]);
  const [apiAgents, setApiAgents] = useState<AgentOption[]>([]);
  const [stats, setStats] = useState<LeadWhatsAppStats | null>(null);
  const [defaultTimezone, setDefaultTimezone] = useState<string>(
    DEFAULT_LEAD_WHATSAPP_CONFIG.firstMessage.timezone,
  );
  const [previews, setPreviews] = useState<Partial<Record<0 | 1 | 2, StepPreviewState>>>({});
  const loaded = loadedSiteId === siteId;
  const loading = !loaded;

  const config = useMemo(
    () =>
      normalizeLeadWhatsAppConfig(rawConfig ?? DEFAULT_LEAD_WHATSAPP_CONFIG, {
        preserveDraftVariants: true,
      }),
    [rawConfig],
  );

  const whatsappChannels = useMemo(
    () => channels.filter((ch) => isWhatsAppOutreachChannel(ch.provider)),
    [channels],
  );

  const agents = apiAgents.length > 0 ? apiAgents : fallbackAgents;
  const effectiveAgentId = config.agentId || siteAgentId || "";

  const agentChannels = useMemo(
    () =>
      effectiveAgentId
        ? whatsappChannels.filter((ch) => ch.agentId === effectiveAgentId)
        : whatsappChannels,
    [whatsappChannels, effectiveAgentId],
  );

  const selectedChannel = useMemo(
    () =>
      config.channelId
        ? whatsappChannels.find((ch) => ch.channelId === config.channelId) ?? null
        : agentChannels[0] ?? null,
    [whatsappChannels, agentChannels, config.channelId],
  );

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/sites/${encodeURIComponent(siteId)}/whatsapp-followup`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            channels?: WhatsAppChannelOption[];
            agents?: AgentOption[];
            defaultTimezone?: string;
            stats?: LeadWhatsAppStats;
          } | null,
        ) => {
          if (cancelled || !data) return;
          if (Array.isArray(data.channels)) setChannels(data.channels);
          if (Array.isArray(data.agents)) setApiAgents(data.agents);
          if (typeof data.defaultTimezone === "string" && data.defaultTimezone.trim()) {
            setDefaultTimezone(data.defaultTimezone.trim());
          }
          if (data.stats) setStats(data.stats);
        },
      )
      .catch(() => {
        // Keep silent fallback so settings screen never breaks before migration
      })
      .finally(() => {
        if (!cancelled) {
          setLoadedSiteId(siteId);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [siteId]);

  const enabledFollowUpsCount = countEnabledFollowUps(config);

  const statusBadgeLabel = config.enabled
    ? enabledFollowUpsCount > 0
      ? t("sites.whatsappFollowup.badgeActiveWithFollowups", { count: enabledFollowUpsCount })
      : t("sites.whatsappFollowup.badgeActive")
    : t("sites.whatsappFollowup.badgeDisabled");

  function emit(next: LeadWhatsAppConfig) {
    onChange(normalizeLeadWhatsAppConfig(next, { preserveDraftVariants: true }));
  }

  function handleToggleEnabled(enabled: boolean) {
    let nextAgentId = config.agentId || siteAgentId || null;
    let nextChannelId = config.channelId;
    if (enabled) {
      if (!nextChannelId) {
        const match =
          (nextAgentId
            ? whatsappChannels.find((ch) => ch.agentId === nextAgentId && ch.connected) ??
              whatsappChannels.find((ch) => ch.agentId === nextAgentId)
            : null) ??
          whatsappChannels.find((ch) => ch.connected) ??
          whatsappChannels[0] ??
          null;
        if (match) {
          nextChannelId = match.channelId;
          if (!nextAgentId) nextAgentId = match.agentId;
        }
      }
      setOpen(true);
    }
    emit({
      ...config,
      enabled,
      agentId: nextAgentId,
      channelId: nextChannelId,
      firstMessage: {
        ...config.firstMessage,
        timezone: rawConfig?.firstMessage?.timezone || defaultTimezone,
      },
    });
  }

  function handleSelectAgent(nextAgentId: string) {
    const cleanAgentId = nextAgentId || null;
    const match = cleanAgentId
      ? whatsappChannels.find((ch) => ch.agentId === cleanAgentId && ch.connected) ??
        whatsappChannels.find((ch) => ch.agentId === cleanAgentId) ??
        null
      : null;
    emit({
      ...config,
      agentId: cleanAgentId,
      channelId: match ? match.channelId : null,
    });
  }

  function handleSelectChannel(nextChannelId: string) {
    const cleanChannelId = nextChannelId || null;
    const found = cleanChannelId
      ? whatsappChannels.find((ch) => ch.channelId === cleanChannelId)
      : null;
    emit({
      ...config,
      channelId: cleanChannelId,
      agentId: found ? found.agentId : config.agentId,
    });
  }

  function updateFollowUp(index: 0 | 1, patch: Partial<LeadWhatsAppFollowUpConfig>) {
    const base: LeadWhatsAppFollowUpConfig[] = [
      config.followUps[0] ?? createDefaultFollowUp(0),
      config.followUps[1] ?? createDefaultFollowUp(1),
    ];
    base[index] = { ...base[index]!, ...patch };
    if (index === 0 && patch.enabled === false) {
      base[1] = { ...base[1]!, enabled: false };
    }
    emit({ ...config, followUps: base });
  }

  async function runAiPreview(stepIndex: 0 | 1 | 2, aiPrompt: string) {
    if (!effectiveAgentId) {
      setPreviews((current) => ({
        ...current,
        [stepIndex]: {
          loading: false,
          message: null,
          error: t("sites.whatsappFollowup.previewSelectAgentHint"),
          sample: null,
        },
      }));
      return;
    }

    const previousMessage =
      stepIndex === 1
        ? previews[0]?.message ?? undefined
        : stepIndex === 2
          ? previews[1]?.message || previews[0]?.message || undefined
          : undefined;

    setPreviews((current) => ({
      ...current,
      [stepIndex]: {
        loading: true,
        message: current[stepIndex]?.message ?? null,
        error: null,
        sample: current[stepIndex]?.sample ?? null,
      },
    }));

    try {
      const response = await fetch(
        `/api/sites/${encodeURIComponent(siteId)}/whatsapp-followup/preview`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stepIndex,
            agentId: effectiveAgentId,
            aiPrompt,
            previousMessage,
            draftTitle: siteTitle,
            draftLanguage: siteLanguage,
          }),
        },
      );
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        error?: string;
        sample?: PreviewSample;
      } | null;

      if (!response.ok || !data?.ok || !data.message) {
        setPreviews((current) => ({
          ...current,
          [stepIndex]: {
            loading: false,
            message: null,
            error: data?.error || t("sites.whatsappFollowup.previewErrorFallback"),
            sample: null,
          },
        }));
        return;
      }

      setPreviews((current) => ({
        ...current,
        [stepIndex]: {
          loading: false,
          message: data.message ?? null,
          error: null,
          sample: data.sample ?? null,
        },
      }));
    } catch {
      setPreviews((current) => ({
        ...current,
        [stepIndex]: {
          loading: false,
          message: null,
          error: t("sites.whatsappFollowup.previewErrorFallback"),
          sample: null,
        },
      }));
    }
  }

  function delayFirstLabel(sec: number): string {
    if (sec === 0) return t("sites.whatsappFollowup.delayNow");
    if (sec < 60) return t("sites.whatsappFollowup.delaySec", { count: sec });
    return t("sites.whatsappFollowup.delayMin", { count: Math.round(sec / 60) });
  }

  function delayFollowUpLabel(min: number): string {
    const hours = Math.round(min / 60);
    return t("sites.whatsappFollowup.delayHours", { count: hours });
  }

  const chips = LEAD_WHATSAPP_TEMPLATE_CHIPS[locale] ?? LEAD_WHATSAPP_TEMPLATE_CHIPS.ru;
  const followUp1 = config.followUps[0] ?? createDefaultFollowUp(0);
  const followUp2 = config.followUps[1] ?? createDefaultFollowUp(1);
  const startHours = Array.from({ length: 23 }, (_, i) => i);
  const endHours = Array.from({ length: 23 - config.firstMessage.workStartHour }, (_, i) => config.firstMessage.workStartHour + 1 + i);

  const timezoneOptions = useMemo(() => {
    const list = LEAD_WHATSAPP_TIMEZONES.includes(config.firstMessage.timezone)
      ? LEAD_WHATSAPP_TIMEZONES
      : [config.firstMessage.timezone, ...LEAD_WHATSAPP_TIMEZONES];
    return list.map((tz) => ({ value: tz, label: tz }));
  }, [config.firstMessage.timezone]);

  const noChannelForSelection =
    loaded && !loading && (whatsappChannels.length === 0 || (Boolean(effectiveAgentId) && agentChannels.length === 0));

  return (
    <SettingsAccordionRow
      icon={
        <SettingsIcon tone="bg-neutral-100 text-neutral-800">
          <MessageCircle className="h-4 w-4" aria-hidden />
        </SettingsIcon>
      }
      title={t("sites.whatsappFollowup.title")}
      description={t("sites.whatsappFollowup.description")}
      open={open}
      onToggleOpen={() => setOpen((value) => !value)}
      badge={
        <SettingsStatusPill
          label={statusBadgeLabel}
          active={config.enabled}
        />
      }
      switchControl={{
        checked: config.enabled,
        label: t("sites.whatsappFollowup.title"),
        accent: "ink",
        onChange: handleToggleEnabled,
      }}
    >
      <div className="space-y-5">
        {stats?.migrationPending ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden />
            <span>{t("sites.whatsappFollowup.migrationNotice")}</span>
          </div>
        ) : null}

        {stats && !stats.migrationPending && stats.total > 0 ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 py-2.5 text-xs text-neutral-600 tabular-nums">
            <span>{t("sites.whatsappFollowup.statsQueued", { queued: stats.queued })}</span>
            <span className="text-neutral-300" aria-hidden>·</span>
            <span>{t("sites.whatsappFollowup.statsSent", { sent: stats.sent })}</span>
            <span className="text-neutral-300" aria-hidden>·</span>
            <span className="font-medium text-neutral-900">
              {t("sites.whatsappFollowup.statsReplied", { replied: stats.replied })}
            </span>
            <span className="text-neutral-300" aria-hidden>·</span>
            <span className={stats.noWhatsapp > 0 ? "text-amber-800" : ""}>
              {t("sites.whatsappFollowup.statsNoWhatsapp", { noWhatsapp: stats.noWhatsapp })}
            </span>
          </div>
        ) : null}

        {/* Section 1: Channel & Schedule */}
        <section className="space-y-3.5 rounded-xl border border-neutral-200 bg-[#ffffff] p-4">
          <h4 className="font-sans text-xs font-semibold uppercase tracking-wider text-neutral-500">
            {t("sites.whatsappFollowup.sectionChannelTitle")}
          </h4>

          {loading ? (
            <div className="flex items-center gap-2 text-xs text-neutral-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              <span>{t("sites.whatsappFollowup.loadingChannels")}</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={settingsLabelClass}>{t("sites.whatsappFollowup.agentLabel")}</span>
                <StudioSelect
                  ariaLabel={t("sites.whatsappFollowup.agentLabel")}
                  value={effectiveAgentId}
                  onChange={handleSelectAgent}
                  options={[
                    { value: "", label: t("sites.whatsappFollowup.agentPlaceholder") },
                    ...agents.map((agent) => ({ value: agent.id, label: agent.name })),
                  ]}
                />
              </label>

              <label className="block">
                <span className={settingsLabelClass}>{t("sites.whatsappFollowup.channelLabel")}</span>
                <StudioSelect
                  ariaLabel={t("sites.whatsappFollowup.channelLabel")}
                  value={selectedChannel?.channelId ?? ""}
                  onChange={handleSelectChannel}
                  disabled={agentChannels.length === 0}
                  options={
                    agentChannels.length > 0
                      ? agentChannels.map((ch) => ({
                          value: ch.channelId,
                          label: ch.connected
                            ? ch.label
                            : `${ch.label} (${t("sites.whatsappFollowup.channelOffline")})`,
                        }))
                      : [{ value: "", label: t("sites.whatsappFollowup.channelEmpty") }]
                  }
                />
              </label>
            </div>
          )}

          {noChannelForSelection ? (
            <div className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden />
                <span>{t("sites.whatsappFollowup.noChannelCallout")}</span>
              </div>
              <Link
                href="/agents"
                className="inline-flex shrink-0 items-center gap-1 font-medium text-amber-900 underline underline-offset-2 hover:text-neutral-900"
              >
                <span>{t("sites.whatsappFollowup.connectChannelLink")}</span>
                <ExternalLink className="h-3 w-3" aria-hidden />
              </Link>
            </div>
          ) : null}

          <div className="space-y-1.5 border-t border-neutral-100 pt-3">
            <span className={settingsLabelClass}>{t("sites.whatsappFollowup.firstDelayLabel")}</span>
            <div className="flex flex-wrap gap-1.5">
              {FIRST_MESSAGE_DELAY_PRESETS.map((sec) => {
                const active = config.firstMessage.delaySeconds === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      emit({
                        ...config,
                        firstMessage: { ...config.firstMessage, delaySeconds: sec },
                      })
                    }
                    className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-medium tabular-nums transition-colors ${
                      active
                        ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                        : "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50"
                    }`}
                  >
                    {delayFirstLabel(sec)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5 border-t border-neutral-100 pt-3">
            <span className={settingsLabelClass}>{t("sites.whatsappFollowup.scheduleModeLabel")}</span>
            <div
              role="radiogroup"
              aria-label={t("sites.whatsappFollowup.scheduleModeLabel")}
              className="grid grid-cols-2 gap-1 rounded-xl border border-neutral-200 bg-neutral-100 p-1"
            >
              {(["always", "working_hours"] as const).map((mode) => {
                const active = config.firstMessage.scheduleMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() =>
                      emit({
                        ...config,
                        firstMessage: { ...config.firstMessage, scheduleMode: mode },
                      })
                    }
                    className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-center text-xs transition ${
                      active
                        ? "bg-[#ffffff] font-medium text-neutral-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                        : "text-neutral-600 hover:text-neutral-900"
                    }`}
                  >
                    {mode === "always"
                      ? t("sites.whatsappFollowup.scheduleAlways")
                      : t("sites.whatsappFollowup.scheduleWorkingHours")}
                  </button>
                );
              })}
            </div>

            {config.firstMessage.scheduleMode === "always" ? (
              <p className="text-xs leading-5 text-neutral-500">
                {t("sites.whatsappFollowup.scheduleAlwaysHint", {
                  start: formatHourOption(config.firstMessage.workStartHour),
                  end: formatHourOption(config.firstMessage.workEndHour),
                })}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-3">
                <label className="block">
                  <span className={settingsLabelClass}>{t("sites.whatsappFollowup.workStartLabel")}</span>
                  <StudioSelect
                    ariaLabel={t("sites.whatsappFollowup.workStartLabel")}
                    value={String(config.firstMessage.workStartHour)}
                    options={startHours.map((h) => ({ value: String(h), label: formatHourOption(h) }))}
                    onChange={(val) => {
                      const nextStart = Number(val);
                      const nextEnd = Math.max(nextStart + 1, config.firstMessage.workEndHour);
                      emit({
                        ...config,
                        firstMessage: {
                          ...config.firstMessage,
                          workStartHour: nextStart,
                          workEndHour: Math.min(23, nextEnd),
                        },
                      });
                    }}
                  />
                </label>
                <label className="block">
                  <span className={settingsLabelClass}>{t("sites.whatsappFollowup.workEndLabel")}</span>
                  <StudioSelect
                    ariaLabel={t("sites.whatsappFollowup.workEndLabel")}
                    value={String(config.firstMessage.workEndHour)}
                    options={endHours.map((h) => ({ value: String(h), label: formatHourOption(h) }))}
                    onChange={(val) =>
                      emit({
                        ...config,
                        firstMessage: { ...config.firstMessage, workEndHour: Number(val) },
                      })
                    }
                  />
                </label>
                <label className="block">
                  <span className={settingsLabelClass}>{t("sites.whatsappFollowup.timezoneLabel")}</span>
                  <StudioSelect
                    ariaLabel={t("sites.whatsappFollowup.timezoneLabel")}
                    value={config.firstMessage.timezone}
                    options={timezoneOptions}
                    onChange={(tz) =>
                      emit({
                        ...config,
                        firstMessage: { ...config.firstMessage, timezone: tz },
                      })
                    }
                  />
                </label>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-neutral-100 pt-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-neutral-900">
                {t("sites.whatsappFollowup.dedupeLabel")}
              </p>
              <p className="mt-0.5 text-xs text-neutral-500">
                {t("sites.whatsappFollowup.dedupeHint")}
              </p>
            </div>
            <InkSwitch
              checked={config.dedupeWindowHours > 0}
              label={t("sites.whatsappFollowup.dedupeLabel")}
              onChange={(checked) =>
                emit({ ...config, dedupeWindowHours: checked ? 24 : 0 })
              }
            />
          </div>
        </section>

        {/* Section 2: First Message */}
        <section className="space-y-3.5 rounded-xl border border-neutral-200 bg-[#ffffff] p-4">
          <h4 className="font-sans text-xs font-semibold uppercase tracking-wider text-neutral-500">
            {t("sites.whatsappFollowup.sectionFirstMessageTitle")}
          </h4>
          <MessageEditor
            mode={config.firstMessage.mode}
            aiPrompt={config.firstMessage.aiPrompt}
            exactVariants={config.firstMessage.exactVariants}
            chips={chips}
            aiHint={t("sites.whatsappFollowup.firstAiHint")}
            aiPlaceholder={t("sites.whatsappFollowup.firstAiPlaceholder")}
            canPreview={Boolean(effectiveAgentId)}
            previewState={previews[0]}
            onGeneratePreview={() => void runAiPreview(0, config.firstMessage.aiPrompt)}
            onModeChange={(mode) =>
              emit({ ...config, firstMessage: { ...config.firstMessage, mode } })
            }
            onAiPromptChange={(aiPrompt) =>
              emit({ ...config, firstMessage: { ...config.firstMessage, aiPrompt } })
            }
            onVariantsChange={(exactVariants) =>
              emit({ ...config, firstMessage: { ...config.firstMessage, exactVariants } })
            }
          />
        </section>

        {/* Section 3: Automated Follow-ups (1 & 2) */}
        <section className="space-y-3">
          <div>
            <h4 className="font-sans text-xs font-semibold uppercase tracking-wider text-neutral-500">
              {t("sites.whatsappFollowup.sectionFollowUpsTitle")}
            </h4>
            <p className="mt-1 text-xs leading-5 text-neutral-500">
              {t("sites.whatsappFollowup.followUpsExplanation")}
            </p>
          </div>

          <FollowUpCard
            title={t("sites.whatsappFollowup.followUp1Title")}
            delayLabel={t("sites.whatsappFollowup.followUp1DelayLabel")}
            config={followUp1}
            disabled={false}
            chips={chips}
            delayLabelFn={delayFollowUpLabel}
            aiHint={t("sites.whatsappFollowup.followUpAiHint")}
            aiPlaceholder={t("sites.whatsappFollowup.followUpAiPlaceholder")}
            canPreview={Boolean(effectiveAgentId)}
            previewState={previews[1]}
            onGeneratePreview={() => void runAiPreview(1, followUp1.aiPrompt)}
            onChange={(patch) => updateFollowUp(0, patch)}
          />

          <FollowUpCard
            title={t("sites.whatsappFollowup.followUp2Title")}
            delayLabel={t("sites.whatsappFollowup.followUp2DelayLabel")}
            config={followUp2}
            disabled={!followUp1.enabled}
            disabledHint={t("sites.whatsappFollowup.followUp2RequiresFirst")}
            chips={chips}
            delayLabelFn={delayFollowUpLabel}
            aiHint={t("sites.whatsappFollowup.followUpAiHint")}
            aiPlaceholder={t("sites.whatsappFollowup.followUpAiPlaceholder")}
            canPreview={Boolean(effectiveAgentId)}
            previewState={previews[2]}
            onGeneratePreview={() => void runAiPreview(2, followUp2.aiPrompt)}
            onChange={(patch) => updateFollowUp(1, patch)}
          />
        </section>
      </div>
    </SettingsAccordionRow>
  );
}

function InkSwitch({
  checked,
  label,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      style={{ backgroundColor: checked ? "#09090b" : "#e4e4e7" }}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border-0 p-0 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-neutral-900/35 focus-visible:ring-offset-1 ${
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
      }`}
    >
      <span
        aria-hidden="true"
        style={{ backgroundColor: "#ffffff", width: "1rem", height: "1rem" }}
        className={`pointer-events-none block h-4 w-4 rounded-full bg-[#ffffff] shadow-xs transition-transform ${
          checked ? "translate-x-4" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

function FollowUpCard({
  title,
  delayLabel,
  config,
  disabled,
  disabledHint,
  chips,
  delayLabelFn,
  aiHint,
  aiPlaceholder,
  canPreview,
  previewState,
  onGeneratePreview,
  onChange,
}: {
  title: string;
  delayLabel: string;
  config: LeadWhatsAppFollowUpConfig;
  disabled: boolean;
  disabledHint?: string;
  chips: readonly string[];
  delayLabelFn: (minutes: number) => string;
  aiHint: string;
  aiPlaceholder: string;
  canPreview: boolean;
  previewState?: StepPreviewState;
  onGeneratePreview: () => void;
  onChange: (patch: Partial<LeadWhatsAppFollowUpConfig>) => void;
}) {
  return (
    <div
      className={`space-y-3.5 rounded-xl border border-neutral-200 bg-[#ffffff] p-4 ${
        disabled ? "opacity-75" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-neutral-900">{title}</p>
          {disabled && disabledHint ? (
            <p className="mt-0.5 text-xs text-neutral-500">{disabledHint}</p>
          ) : null}
        </div>
        <InkSwitch
          checked={!disabled && config.enabled}
          disabled={disabled}
          label={title}
          onChange={(enabled) => onChange({ enabled })}
        />
      </div>

      {!disabled && config.enabled ? (
        <div className="space-y-3.5 border-t border-neutral-100 pt-3">
          <div className="space-y-1.5">
            <span className={settingsLabelClass}>{delayLabel}</span>
            <div className="flex flex-wrap gap-1.5">
              {FOLLOWUP_DELAY_PRESETS.map((min) => {
                const active = config.delayMinutes === min;
                return (
                  <button
                    key={min}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChange({ delayMinutes: min })}
                    className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-medium tabular-nums transition-colors ${
                      active
                        ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                        : "border-neutral-200 bg-[#ffffff] text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50"
                    }`}
                  >
                    {delayLabelFn(min)}
                  </button>
                );
              })}
            </div>
          </div>

          <MessageEditor
            mode={config.mode}
            aiPrompt={config.aiPrompt}
            exactVariants={config.exactVariants}
            chips={chips}
            aiHint={aiHint}
            aiPlaceholder={aiPlaceholder}
            canPreview={canPreview}
            previewState={previewState}
            onGeneratePreview={onGeneratePreview}
            onModeChange={(mode) => onChange({ mode })}
            onAiPromptChange={(aiPrompt) => onChange({ aiPrompt })}
            onVariantsChange={(exactVariants) => onChange({ exactVariants })}
          />
        </div>
      ) : null}
    </div>
  );
}

function MessageEditor({
  mode,
  aiPrompt,
  exactVariants,
  chips,
  aiHint,
  aiPlaceholder,
  canPreview,
  previewState,
  onGeneratePreview,
  onModeChange,
  onAiPromptChange,
  onVariantsChange,
}: {
  mode: LeadWhatsAppMessageMode;
  aiPrompt: string;
  exactVariants: string[];
  chips: readonly string[];
  aiHint: string;
  aiPlaceholder: string;
  canPreview: boolean;
  previewState?: StepPreviewState;
  onGeneratePreview: () => void;
  onModeChange: (mode: LeadWhatsAppMessageMode) => void;
  onAiPromptChange: (value: string) => void;
  onVariantsChange: (variants: string[]) => void;
}) {
  const { t } = useI18n();
  const editable =
    exactVariants.length > 0 ? exactVariants.slice(0, MAX_EXACT_TEXT_VARIANTS) : [""];
  const [activeVariantIdx, setActiveVariantIdx] = useState(0);
  const textareaRefs = useRef<Array<HTMLTextAreaElement | null>>([]);

  function insertChip(token: string) {
    const idx = Math.min(activeVariantIdx, editable.length - 1);
    const current = editable[idx] ?? "";
    const area = textareaRefs.current[idx];
    const start = area?.selectionStart ?? current.length;
    const end = area?.selectionEnd ?? current.length;
    const nextText = `${current.slice(0, start)}${token}${current.slice(end)}`.slice(
      0,
      MAX_EXACT_TEXT_LENGTH,
    );
    const nextList = [...editable];
    nextList[idx] = nextText;
    onVariantsChange(nextList);
    window.requestAnimationFrame(() => {
      if (!area) return;
      area.focus();
      const cursor = Math.min(start + token.length, nextText.length);
      area.setSelectionRange(cursor, cursor);
    });
  }

  function updateVariant(idx: number, value: string) {
    const nextList = [...editable];
    nextList[idx] = value.slice(0, MAX_EXACT_TEXT_LENGTH);
    onVariantsChange(nextList);
  }

  function addVariant() {
    if (editable.length >= MAX_EXACT_TEXT_VARIANTS) return;
    const nextList = [...editable, ""];
    const nextIdx = nextList.length - 1;
    onVariantsChange(nextList);
    setActiveVariantIdx(nextIdx);
    window.requestAnimationFrame(() => {
      textareaRefs.current[nextIdx]?.focus();
    });
  }

  function removeVariant(idx: number) {
    if (editable.length <= 1) {
      onVariantsChange([""]);
      setActiveVariantIdx(0);
      return;
    }
    const nextList = editable.filter((_, i) => i !== idx);
    onVariantsChange(nextList);
    setActiveVariantIdx((prev) => Math.max(0, Math.min(prev, nextList.length - 1)));
  }

  return (
    <div className="space-y-3">
      <div
        role="radiogroup"
        aria-label={t("sites.whatsappFollowup.modeLabel")}
        className="grid grid-cols-2 gap-1 rounded-xl border border-neutral-200 bg-neutral-100 p-1"
      >
        {(["ai", "exact"] as const).map((item) => {
          const active = mode === item;
          return (
            <button
              key={item}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onModeChange(item)}
              className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-center text-xs transition ${
                active
                  ? "bg-[#ffffff] font-medium text-neutral-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                  : "text-neutral-600 hover:text-neutral-900"
              }`}
            >
              {item === "ai"
                ? t("sites.whatsappFollowup.modeAi")
                : t("sites.whatsappFollowup.modeExact")}
            </button>
          );
        })}
      </div>

      {mode === "ai" ? (
        <div className="space-y-2.5">
          <label className="block">
            <span className={settingsLabelClass}>
              {t("sites.whatsappFollowup.aiPromptLabel")}
            </span>
            <textarea
              rows={3}
              value={aiPrompt}
              placeholder={aiPlaceholder}
              onChange={(event) =>
                onAiPromptChange(event.target.value.slice(0, MAX_LEAD_WHATSAPP_AI_PROMPT_LENGTH))
              }
              className="w-full resize-none rounded-xl border border-neutral-200 bg-[#ffffff] px-3 py-2 text-xs leading-5 text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
            />
          </label>
          <p className="text-xs leading-5 text-neutral-500">{aiHint}</p>

          <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
            <button
              type="button"
              disabled={!canPreview || Boolean(previewState?.loading)}
              onClick={onGeneratePreview}
              className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-neutral-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-900 transition-colors hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-55"
            >
              {previewState?.loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-600" aria-hidden />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-neutral-700" aria-hidden />
              )}
              <span>
                {previewState?.loading
                  ? t("sites.whatsappFollowup.previewGenerating")
                  : t("sites.whatsappFollowup.previewButton")}
              </span>
            </button>
            {!canPreview ? (
              <span className="text-xs text-neutral-500">
                {t("sites.whatsappFollowup.previewSelectAgentHint")}
              </span>
            ) : null}
          </div>

          {previewState?.error ? (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {previewState.error}
            </p>
          ) : null}

          {previewState?.message ? (
            <div className="space-y-2 rounded-xl border border-neutral-200 bg-neutral-50/90 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-neutral-500">
                  {previewState.sample?.source === "latest_submission"
                    ? t("sites.whatsappFollowup.previewSourceSubmission", {
                        name: previewState.sample.leadName,
                      })
                    : t("sites.whatsappFollowup.previewSourceQuiz")}
                </span>
                <button
                  type="button"
                  disabled={Boolean(previewState.loading) || !canPreview}
                  onClick={onGeneratePreview}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-200/70 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${previewState.loading ? "animate-spin" : ""}`}
                    aria-hidden
                  />
                  <span>{t("sites.whatsappFollowup.previewRegenerate")}</span>
                </button>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-900">
                {previewState.message}
              </p>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-neutral-500">
              {t("sites.whatsappFollowup.variablesLabel")}
            </span>
            {chips.map((token) => (
              <button
                key={token}
                type="button"
                onClick={() => insertChip(token)}
                className="cursor-pointer rounded-full border border-neutral-200 bg-[#ffffff] px-2 py-0.5 text-[11px] font-medium text-neutral-700 transition-colors hover:border-neutral-400 hover:bg-neutral-50 hover:text-neutral-900"
              >
                {token}
              </button>
            ))}
          </div>

          <div className="space-y-2">
            {editable.map((text, idx) => (
              <div
                key={idx}
                className={`rounded-xl border p-2.5 transition-colors ${
                  activeVariantIdx === idx
                    ? "border-neutral-400 bg-[#ffffff]"
                    : "border-neutral-200 bg-neutral-50/40"
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-neutral-500 tabular-nums">
                    {t("sites.whatsappFollowup.variantLabel", { count: idx + 1 })}
                  </span>
                  {editable.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => removeVariant(idx)}
                      aria-label={t("sites.whatsappFollowup.removeVariant")}
                      className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden />
                    </button>
                  ) : null}
                </div>
                <textarea
                  ref={(el) => {
                    textareaRefs.current[idx] = el;
                  }}
                  rows={3}
                  value={text}
                  onFocus={() => setActiveVariantIdx(idx)}
                  placeholder={t("sites.whatsappFollowup.exactPlaceholder")}
                  onChange={(event) => updateVariant(idx, event.target.value)}
                  className="w-full resize-none rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 py-2 text-xs leading-5 text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-neutral-500">
              {t("sites.whatsappFollowup.variantsHint")}
            </p>
            {editable.length < MAX_EXACT_TEXT_VARIANTS ? (
              <button
                type="button"
                onClick={addVariant}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 py-1.5 text-xs font-medium text-neutral-800 transition-colors hover:bg-neutral-50"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                <span>{t("sites.whatsappFollowup.addVariant")}</span>
              </button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
