"use client";

import {
  Check,
  Code2,
  Copy,
  Globe,
  KeyRound,
  Loader2,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Webhook,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import { CrmMetaCapiSection } from "@/components/crm/settings/crm-meta-capi-section";
import { TelephonyTab } from "@/components/crm/settings/telephony-tab";
import type { CrmFieldDefinition, CrmTeamMember } from "@/lib/crm/phase3-types";
import {
  CRM_WEBHOOK_EVENTS,
  type CrmAgentOption,
  type CrmApiKey,
  type CrmChannelProvider,
  type CrmChannelRule,
  type CrmFieldMapping,
  type CrmInboundSource,
  type CrmInboundSourceKind,
  type CrmOutgoingWebhook,
  type CrmWebhookDelivery,
  type CrmWebhookEventType,
} from "@/lib/crm/phase4-types";
import type { CrmPipeline } from "@/lib/crm/types";
import { useI18n } from "@/lib/i18n/locale-provider";

type SubSection = "sites" | "channels" | "api" | "webhooks" | "telephony" | "meta_capi";

const SOURCE_KIND_OPTIONS: Array<{ id: CrmInboundSourceKind; label: string; hint: string }> = [
  { id: "js_snippet", label: "JS-сниппет на сайт", hint: "Универсальный перехватчик HTML-форм" },
  { id: "tilda", label: "Tilda", hint: "Вебхук из Настройки сайта → Формы" },
  { id: "webflow", label: "Webflow", hint: "Form submission webhook" },
  { id: "wordpress", label: "WordPress / CF7", hint: "Contact Form 7 или Elementor" },
  { id: "taplink", label: "Taplink", hint: "Вебхук заявок Taplink" },
  { id: "custom_webhook", label: "Custom Webhook", hint: "Любая внешняя форма POST JSON/Form" },
];

const CHANNEL_PROVIDER_OPTIONS: Array<{ id: CrmChannelProvider; label: string }> = [
  { id: "whatsapp", label: "WhatsApp" },
  { id: "telegram", label: "Telegram" },
  { id: "instagram", label: "Instagram" },
  { id: "widget", label: "Web-виджет" },
  { id: "messenger", label: "Messenger" },
  { id: "viber", label: "Viber" },
  { id: "email", label: "Email" },
  { id: "sms", label: "SMS (Twilio)" },
  { id: "all", label: "Все каналы" },
];

const WEBHOOK_EVENT_LABELS: Record<CrmWebhookEventType, string> = {
  "deal.created": "Сделка создана",
  "deal.stage_changed": "Сделка сменила этап",
  "deal.won": "Сделка успешна (Won)",
  "deal.lost": "Сделка закрыта в отказ (Lost)",
  "task.created": "Задача создана",
  "task.completed": "Задача выполнена",
};

type Props = {
  pipelines: CrmPipeline[];
  dealFields: CrmFieldDefinition[];
  teamMembers?: CrmTeamMember[];
  canManageSettings: boolean;
  onTelephonyChanged?: () => void;
};

function CopyButton({ value, label = "Копировать" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    if (!value) return;
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50"
    >
      {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? "Скопировано" : label}</span>
    </button>
  );
}

export function IntegrationsTab({
  pipelines,
  dealFields,
  teamMembers = [],
  canManageSettings,
  onTelephonyChanged,
}: Props) {
  const { t } = useI18n();
  const [section, setSection] = useState<SubSection>("sites");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [origin, setOrigin] = useState("");

  // Sources
  const [sources, setSources] = useState<CrmInboundSource[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [newSourceName, setNewSourceName] = useState("");
  const [newSourceKind, setNewSourceKind] = useState<CrmInboundSourceKind>("js_snippet");
  const [newSourcePipelineId, setNewSourcePipelineId] = useState(pipelines[0]?.id ?? "");
  const [creatingSource, setCreatingSource] = useState(false);
  const [checkingSampleId, setCheckingSampleId] = useState<string | null>(null);
  const [savingMapping, setSavingMapping] = useState(false);
  const [originsDraft, setOriginsDraft] = useState("");

  // Channel rules
  const [rules, setRules] = useState<CrmChannelRule[]>([]);
  const [agents, setAgents] = useState<CrmAgentOption[]>([]);
  const [newRuleProvider, setNewRuleProvider] = useState<CrmChannelProvider>("whatsapp");
  const [newRuleAgentId, setNewRuleAgentId] = useState<string>("");
  const [newRulePipelineId, setNewRulePipelineId] = useState(pipelines[0]?.id ?? "");
  const [newRuleStageId, setNewRuleStageId] = useState(pipelines[0]?.stages[0]?.id ?? "");
  const [creatingRule, setCreatingRule] = useState(false);

  // API keys
  const [apiKeys, setApiKeys] = useState<CrmApiKey[]>([]);
  const [newKeyName, setNewKeyName] = useState("");
  const [creatingKey, setCreatingKey] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [showCurl, setShowCurl] = useState(false);
  const [showMakeGuide, setShowMakeGuide] = useState(true);
  const [makePipelineId, setMakePipelineId] = useState(
    pipelines.find((p) => p.isDefault)?.id ?? pipelines[0]?.id ?? "",
  );
  const [makeStageId, setMakeStageId] = useState(() => {
    const def = pipelines.find((p) => p.isDefault) ?? pipelines[0];
    return def?.stages.find((s) => s.stageType === "active")?.id ?? def?.stages[0]?.id ?? "";
  });

  // Outgoing webhooks
  const [webhooks, setWebhooks] = useState<CrmOutgoingWebhook[]>([]);
  const [newHookName, setNewHookName] = useState("");
  const [newHookUrl, setNewHookUrl] = useState("");
  const [newHookEvents, setNewHookEvents] = useState<CrmWebhookEventType[]>([
    "deal.created",
    "deal.stage_changed",
  ]);
  const [creatingHook, setCreatingHook] = useState(false);
  const [testingHookId, setTestingHookId] = useState<string | null>(null);
  const [openDeliveriesHookId, setOpenDeliveriesHookId] = useState<string | null>(null);
  const [deliveriesByHook, setDeliveriesByHook] = useState<Record<string, CrmWebhookDelivery[]>>({});

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      crmFetch<{ sources: CrmInboundSource[] }>("/api/crm/integrations/sources"),
      crmFetch<{ rules: CrmChannelRule[]; agents: CrmAgentOption[] }>(
        "/api/crm/integrations/channels",
      ),
      crmFetch<{ keys: CrmApiKey[] }>("/api/crm/integrations/api-keys"),
      crmFetch<{ webhooks: CrmOutgoingWebhook[] }>("/api/crm/integrations/webhooks"),
    ])
      .then(([srcRes, chRes, keyRes, hookRes]) => {
        if (cancelled) return;
        if (typeof window !== "undefined") setOrigin(window.location.origin);
        setSources(srcRes.sources);
        if (srcRes.sources[0]) {
          setSelectedSourceId(srcRes.sources[0].id);
          setOriginsDraft(srcRes.sources[0].allowedOrigins.join(", "));
        }
        setRules(chRes.rules);
        setAgents(chRes.agents);
        setApiKeys(keyRes.keys);
        setWebhooks(hookRes.webhooks);
        setError("");
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Не удалось загрузить интеграции.");
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const selectedSource = useMemo(
    () => sources.find((s) => s.id === selectedSourceId) ?? null,
    [sources, selectedSourceId],
  );

  function selectSource(src: CrmInboundSource) {
    setSelectedSourceId(src.id);
    setOriginsDraft(src.allowedOrigins.join(", "));
  }

  async function handleCreateSource(e: React.FormEvent) {
    e.preventDefault();
    if (!newSourceName.trim() || creatingSource || !canManageSettings) return;
    setError("");
    setCreatingSource(true);
    try {
      const targetPipeline =
        pipelines.find((p) => p.id === newSourcePipelineId) ?? pipelines[0];
      const firstStage =
        targetPipeline?.stages.find((s) => s.stageType === "active") ?? targetPipeline?.stages[0];
      const res = await crmFetch<{ source: CrmInboundSource }>("/api/crm/integrations/sources", {
        method: "POST",
        body: JSON.stringify({
          name: newSourceName.trim(),
          kind: newSourceKind,
          pipelineId: targetPipeline?.id,
          stageId: firstStage?.id,
        }),
      });
      setSources((prev) => [res.source, ...prev]);
      selectSource(res.source);
      setNewSourceName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать источник.");
    } finally {
      setCreatingSource(false);
    }
  }

  async function handleUpdateSource(
    sourceId: string,
    patch: Partial<{
      pipelineId: string;
      stageId: string;
      allowedOrigins: string[];
      fieldMapping: CrmFieldMapping;
      isActive: boolean;
      regenerateToken: boolean;
    }>,
  ) {
    if (!canManageSettings) return;
    setError("");
    setSavingMapping(true);
    try {
      const res = await crmFetch<{ source: CrmInboundSource }>(
        `/api/crm/integrations/sources/${sourceId}`,
        {
          method: "PATCH",
          body: JSON.stringify(patch),
        },
      );
      setSources((prev) => prev.map((s) => (s.id === sourceId ? res.source : s)));
      if (selectedSourceId === sourceId) {
        setOriginsDraft(res.source.allowedOrigins.join(", "));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось обновить источник.");
    } finally {
      setSavingMapping(false);
    }
  }

  async function handleCheckSample(sourceId: string) {
    setCheckingSampleId(sourceId);
    setError("");
    try {
      const res = await crmFetch<{ sources: CrmInboundSource[] }>("/api/crm/integrations/sources");
      setSources(res.sources);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось проверить тестовую заявку.");
    } finally {
      setCheckingSampleId(null);
    }
  }

  async function handleDeleteSource(sourceId: string) {
    if (!canManageSettings) return;
    setError("");
    try {
      await crmFetch(`/api/crm/integrations/sources/${sourceId}`, { method: "DELETE" });
      const next = sources.filter((s) => s.id !== sourceId);
      setSources(next);
      if (selectedSourceId === sourceId) {
        if (next[0]) selectSource(next[0]);
        else setSelectedSourceId("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить источник.");
    }
  }

  async function handleCreateChannelRule(e: React.FormEvent) {
    e.preventDefault();
    if (creatingRule || !canManageSettings || !newRulePipelineId || !newRuleStageId) return;
    setError("");
    setCreatingRule(true);
    try {
      const res = await crmFetch<{ rule: CrmChannelRule }>("/api/crm/integrations/channels", {
        method: "POST",
        body: JSON.stringify({
          provider: newRuleProvider,
          agentId: newRuleAgentId || null,
          pipelineId: newRulePipelineId,
          stageId: newRuleStageId,
          createOnFirstMessage: true,
          dedupeOpenDeal: true,
          isActive: true,
        }),
      });
      const agentName = agents.find((a) => a.id === res.rule.agentId)?.name ?? null;
      setRules((prev) => [{ ...res.rule, agentName }, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать правило канала.");
    } finally {
      setCreatingRule(false);
    }
  }

  async function handleToggleChannelRule(
    ruleId: string,
    patch: Partial<{ isActive: boolean; dedupeOpenDeal: boolean }>,
  ) {
    if (!canManageSettings) return;
    setError("");
    try {
      const res = await crmFetch<{ rule: CrmChannelRule }>(
        `/api/crm/integrations/channels/${ruleId}`,
        {
          method: "PATCH",
          body: JSON.stringify(patch),
        },
      );
      setRules((prev) =>
        prev.map((r) => (r.id === ruleId ? { ...res.rule, agentName: r.agentName } : r)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось обновить правило.");
    }
  }

  async function handleDeleteChannelRule(ruleId: string) {
    if (!canManageSettings) return;
    setError("");
    try {
      await crmFetch(`/api/crm/integrations/channels/${ruleId}`, { method: "DELETE" });
      setRules((prev) => prev.filter((r) => r.id !== ruleId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить правило.");
    }
  }

  async function handleCreateApiKey(e: React.FormEvent) {
    e.preventDefault();
    if (!newKeyName.trim() || creatingKey || !canManageSettings) return;
    setError("");
    setCreatingKey(true);
    try {
      const res = await crmFetch<{ apiKey: CrmApiKey; rawKey: string }>(
        "/api/crm/integrations/api-keys",
        {
          method: "POST",
          body: JSON.stringify({ name: newKeyName.trim() }),
        },
      );
      setApiKeys((prev) => [res.apiKey, ...prev]);
      setRevealedKey(res.rawKey);
      setNewKeyName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать API-ключ.");
    } finally {
      setCreatingKey(false);
    }
  }

  async function handleDeleteApiKey(keyId: string) {
    if (!canManageSettings) return;
    setError("");
    try {
      await crmFetch(`/api/crm/integrations/api-keys/${keyId}`, { method: "DELETE" });
      setApiKeys((prev) => prev.filter((k) => k.id !== keyId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отозвать API-ключ.");
    }
  }

  async function handleCreateWebhook(e: React.FormEvent) {
    e.preventDefault();
    if (!newHookName.trim() || !newHookUrl.trim() || creatingHook || !canManageSettings) return;
    setError("");
    setCreatingHook(true);
    try {
      const res = await crmFetch<{ webhook: CrmOutgoingWebhook }>(
        "/api/crm/integrations/webhooks",
        {
          method: "POST",
          body: JSON.stringify({
            name: newHookName.trim(),
            targetUrl: newHookUrl.trim(),
            events: newHookEvents,
          }),
        },
      );
      setWebhooks((prev) => [res.webhook, ...prev]);
      setNewHookName("");
      setNewHookUrl("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать вебхук.");
    } finally {
      setCreatingHook(false);
    }
  }

  async function handleTestWebhook(webhookId: string) {
    if (!canManageSettings) return;
    setTestingHookId(webhookId);
    setError("");
    try {
      const res = await crmFetch<{ delivery: CrmWebhookDelivery }>(
        `/api/crm/integrations/webhooks/${webhookId}/test`,
        { method: "POST" },
      );
      setDeliveriesByHook((prev) => ({
        ...prev,
        [webhookId]: [res.delivery, ...(prev[webhookId] ?? [])].slice(0, 20),
      }));
      setOpenDeliveriesHookId(webhookId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка отправки теста вебхука.");
    } finally {
      setTestingHookId(null);
    }
  }

  async function handleToggleDeliveries(webhookId: string) {
    if (openDeliveriesHookId === webhookId) {
      setOpenDeliveriesHookId(null);
      return;
    }
    setOpenDeliveriesHookId(webhookId);
    try {
      const res = await crmFetch<{ deliveries: CrmWebhookDelivery[] }>(
        `/api/crm/integrations/webhooks/${webhookId}/deliveries`,
      );
      setDeliveriesByHook((prev) => ({ ...prev, [webhookId]: res.deliveries }));
    } catch {
      // ignore log error
    }
  }

  async function handleDeleteWebhook(webhookId: string) {
    if (!canManageSettings) return;
    setError("");
    try {
      await crmFetch(`/api/crm/integrations/webhooks/${webhookId}`, { method: "DELETE" });
      setWebhooks((prev) => prev.filter((w) => w.id !== webhookId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить вебхук.");
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 text-[13px] text-zinc-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Загружаем Хаб интеграций…</span>
      </div>
    );
  }

  const ruleTargetPipeline =
    pipelines.find((p) => p.id === newRulePipelineId) ?? pipelines[0] ?? null;

  return (
    <div className="space-y-5">
      {/* Переключатель подсекций Хаба */}
      <div className="flex flex-wrap gap-1.5 rounded-xl bg-zinc-100 p-1">
        {(
          [
            ["sites", "Сайты и формы", Globe],
            ["channels", "Мессенджеры и соцсети", MessageSquare],
            ["telephony", "Телефония (SIP / АТС)", Phone],
            ["api", "REST API", KeyRound],
            ["webhooks", "Исходящие Webhooks", Webhook],
            ["meta_capi", t("crm.integrations.metaCapi.tabLabel"), ShieldCheck],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setError("");
              setSection(id);
            }}
            className={`inline-flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12.5px] transition-colors ${
              section === id
                ? "bg-white font-medium text-zinc-950 shadow-xs"
                : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* 1. Внешние сайты и формы */}
      {section === "sites" ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3.5 py-2.5 text-[12px] text-zinc-600">
            <span>{t("sites.crmRouting.externalFormsHint")}</span>
            <Link
              href="/funnels"
              className="shrink-0 font-medium text-[#cf0234] hover:underline"
            >
              <span>/funnels →</span>
            </Link>
          </div>
          {canManageSettings ? (
            <form
              onSubmit={(e) => void handleCreateSource(e)}
              className="grid gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 sm:grid-cols-[1.2fr_1fr_1fr_auto]"
            >
              <input
                value={newSourceName}
                onChange={(e) => setNewSourceName(e.target.value)}
                placeholder="Название сайта (напр. Лендинг Tilda)"
                className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] outline-none focus:border-zinc-400"
              />
              <select
                value={newSourceKind}
                onChange={(e) => setNewSourceKind(e.target.value as CrmInboundSourceKind)}
                className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[13px] outline-none"
              >
                {SOURCE_KIND_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                value={newSourcePipelineId}
                onChange={(e) => setNewSourcePipelineId(e.target.value)}
                className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[13px] outline-none"
              >
                {pipelines.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={creatingSource || !newSourceName.trim()}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#cf0234] px-3.5 text-[13px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Добавить</span>
              </button>
            </form>
          ) : null}

          {sources.length === 0 ? (
            <p className="rounded-xl border border-dashed border-zinc-200 px-4 py-6 text-center text-[13px] text-zinc-500">
              <span>Подключите первый сайт или конструктор (Tilda, Webflow, WordPress), чтобы заявки сразу попадали в CRM.</span>
            </p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
              <div className="space-y-1.5">
                {sources.map((src) => {
                  const kindMeta = SOURCE_KIND_OPTIONS.find((k) => k.id === src.kind);
                  return (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => selectSource(src)}
                      className={`flex w-full items-start justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        selectedSource?.id === src.id
                          ? "border-zinc-900 bg-zinc-900 text-white"
                          : "border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium">
                          <span>{src.name}</span>
                        </p>
                        <p
                          className={`mt-0.5 text-[11px] ${
                            selectedSource?.id === src.id ? "text-zinc-300" : "text-zinc-500"
                          }`}
                        >
                          <span>
                            {kindMeta?.label ?? src.kind} · {src.leadsCount} лид.
                          </span>
                        </p>
                      </div>
                      <span
                        className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                          src.isActive ? "bg-emerald-500" : "bg-zinc-400"
                        }`}
                      />
                    </button>
                  );
                })}
              </div>

              {selectedSource ? (
                <SourceDetailsPanel
                  key={selectedSource.id}
                  origin={origin}
                  source={selectedSource}
                  pipelines={pipelines}
                  dealFields={dealFields}
                  canManageSettings={canManageSettings}
                  originsDraft={originsDraft}
                  onOriginsDraftChange={setOriginsDraft}
                  checkingSample={checkingSampleId === selectedSource.id}
                  saving={savingMapping}
                  onCheckSample={() => void handleCheckSample(selectedSource.id)}
                  onUpdate={(patch) => void handleUpdateSource(selectedSource.id, patch)}
                  onDelete={() => void handleDeleteSource(selectedSource.id)}
                />
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {/* 2. Мессенджеры и соцсети */}
      {section === "channels" ? (
        <div className="space-y-5">
          {/* Обзор маршрутизации агентов */}
          <div className="rounded-xl border border-zinc-200 bg-white p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[13.5px] font-semibold text-zinc-900">
                  <span>{t("crm.agentRouting.overviewTitle")}</span>
                </p>
                <p className="mt-0.5 text-[12px] text-zinc-500">
                  <span>{t("crm.agentRouting.overviewHint")}</span>
                </p>
              </div>
              <Link
                href="/agents"
                className="text-[12px] font-medium text-[#cf0234] hover:underline"
              >
                <span>{t("crm.agentRouting.overviewConfigureLink")}</span>
              </Link>
            </div>

            {agents.length === 0 ? (
              <p className="mt-3 text-[12.5px] text-zinc-400">
                <span>{t("crm.agentRouting.overviewEmpty")}</span>
              </p>
            ) : (
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {agents.map((agent) => {
                  const cfg = agent.crmConfig ?? {
                    mode: "notify_manager" as const,
                    pipelineId: null,
                    stageId: null,
                    qualifiedStageId: null,
                    dedupeOpenDeal: true,
                  };
                  const pipe =
                    (cfg.pipelineId ? pipelines.find((p) => p.id === cfg.pipelineId) : null) ??
                    pipelines.find((p) => p.isDefault) ??
                    pipelines[0] ??
                    null;
                  const stage =
                    (cfg.stageId ? pipe?.stages.find((s) => s.id === cfg.stageId) : null) ??
                    pipe?.stages.find((s) => s.stageType === "active") ??
                    pipe?.stages[0] ??
                    null;
                  const qualStage =
                    cfg.mode === "two_stage" && cfg.qualifiedStageId
                      ? pipe?.stages.find((s) => s.id === cfg.qualifiedStageId) ?? null
                      : null;

                  const badgeLabel =
                    cfg.mode === "off"
                      ? t("crm.agentRouting.badgeOff")
                      : cfg.mode === "first_message"
                        ? t("crm.agentRouting.badgeFirstMessage")
                        : cfg.mode === "two_stage"
                          ? t("crm.agentRouting.badgeTwoStage")
                          : t("crm.agentRouting.badgeNotifyManager");
                  const badgeTone =
                    cfg.mode === "off"
                      ? "bg-zinc-100 text-zinc-500"
                      : cfg.mode === "two_stage"
                        ? "bg-violet-50 text-violet-700"
                        : cfg.mode === "first_message"
                          ? "bg-sky-50 text-sky-700"
                          : "bg-amber-50 text-amber-700";

                  return (
                    <div
                      key={agent.id}
                      className="flex flex-col gap-1 rounded-xl border border-zinc-200/80 bg-zinc-50/50 px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[12.5px] font-medium text-zinc-900">
                          {agent.name}
                          <span className="ml-1.5 text-[10.5px] font-normal text-zinc-400">
                            {agent.agentType === "voice"
                              ? t("crm.agentRouting.agentTypeVoice")
                              : t("crm.agentRouting.agentTypeText")}
                          </span>
                        </span>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${badgeTone}`}>
                          {badgeLabel}
                        </span>
                      </div>
                      {cfg.mode !== "off" ? (
                        <p className="truncate text-[11.5px] text-zinc-500">
                          <span>
                            {pipe?.name ?? "—"} → {stage?.name ?? "—"}
                            {qualStage ? ` → ${qualStage.name}` : ""}
                          </span>
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Переопределения по каналам */}
          <div className="space-y-3">
            <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 text-[12.5px] text-zinc-600">
              <p className="font-semibold text-zinc-900">
                <span>{t("crm.agentRouting.overridesTitle")}</span>
              </p>
              <p className="mt-1">
                <span>{t("crm.agentRouting.overridesHint")}</span>
              </p>
            </div>

          {canManageSettings ? (
            <form
              onSubmit={(e) => void handleCreateChannelRule(e)}
              className="grid gap-2 rounded-xl border border-zinc-200 bg-white p-3.5 sm:grid-cols-[1fr_1fr_1fr_1fr_auto]"
            >
              <select
                value={newRuleProvider}
                onChange={(e) => setNewRuleProvider(e.target.value as CrmChannelProvider)}
                className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
              >
                {CHANNEL_PROVIDER_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                value={newRuleAgentId}
                onChange={(e) => setNewRuleAgentId(e.target.value)}
                className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
              >
                <option value="">Все агенты канала</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>

              <select
                value={newRulePipelineId}
                onChange={(e) => {
                  const pid = e.target.value;
                  setNewRulePipelineId(pid);
                  const nextPipe = pipelines.find((p) => p.id === pid);
                  setNewRuleStageId(nextPipe?.stages[0]?.id ?? "");
                }}
                className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
              >
                {pipelines.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <select
                value={newRuleStageId}
                onChange={(e) => setNewRuleStageId(e.target.value)}
                className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
              >
                {(ruleTargetPipeline?.stages ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>

              <button
                type="submit"
                disabled={creatingRule}
                className="inline-flex h-9 items-center justify-center gap-1 rounded-xl bg-[#cf0234] px-3.5 text-[12.5px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Правило</span>
              </button>
            </form>
          ) : null}

          <div className="space-y-2">
            {rules.length === 0 ? (
              <p className="rounded-xl border border-dashed border-zinc-200 px-4 py-6 text-center text-[13px] text-zinc-500">
                <span>Правил для каналов пока нет.</span>
              </p>
            ) : (
              rules.map((rule) => {
                const providerLabel =
                  CHANNEL_PROVIDER_OPTIONS.find((p) => p.id === rule.provider)?.label ?? rule.provider;
                const pipe = pipelines.find((p) => p.id === rule.pipelineId);
                const stage = pipe?.stages.find((s) => s.id === rule.stageId);
                return (
                  <div
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-zinc-900">
                        <span>
                          {providerLabel}
                          {rule.agentName ? ` · ${rule.agentName}` : " · Все агенты"}
                        </span>
                      </p>
                      <p className="text-[12px] text-zinc-500">
                        <span>
                          → {pipe?.name ?? "Воронка"} / {stage?.name ?? "Этап"}
                        </span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-1.5 text-[12px] text-zinc-600">
                        <input
                          type="checkbox"
                          disabled={!canManageSettings}
                          checked={rule.dedupeOpenDeal}
                          onChange={(e) =>
                            void handleToggleChannelRule(rule.id, {
                              dedupeOpenDeal: e.target.checked,
                            })
                          }
                          className="h-3.5 w-3.5 accent-[#cf0234]"
                        />
                        <span>Не дублировать открытую сделку</span>
                      </label>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={rule.isActive}
                        disabled={!canManageSettings}
                        onClick={() =>
                          void handleToggleChannelRule(rule.id, { isActive: !rule.isActive })
                        }
                        className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                          rule.isActive ? "bg-[#cf0234]" : "bg-zinc-300"
                        } disabled:opacity-50`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            rule.isActive ? "translate-x-5" : "translate-x-0.5"
                          }`}
                        />
                      </button>

                      {canManageSettings ? (
                        <button
                          type="button"
                          onClick={() => void handleDeleteChannelRule(rule.id)}
                          aria-label="Удалить правило"
                          className="grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-[#cf0234]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
          </div>
        </div>
      ) : null}

      {/* 3. REST API v1 */}
      {section === "api" ? (
        <div className="space-y-4">
          {revealedKey ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12.5px] font-semibold text-emerald-950">
                  <span>API-ключ создан. Сохраните его сейчас — повторно он показан не будет:</span>
                </p>
                <CopyButton value={revealedKey} />
              </div>
              <code className="mt-2 block break-all rounded-lg bg-white px-2.5 py-1.5 text-[12px] text-zinc-900">
                {revealedKey}
              </code>
            </div>
          ) : null}

          {canManageSettings ? (
            <form onSubmit={(e) => void handleCreateApiKey(e)} className="flex gap-2">
              <input
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="Название ключа (напр. 1С / Make / Мобильное приложение)"
                className="h-9 flex-1 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] outline-none focus:border-zinc-400"
              />
              <button
                type="submit"
                disabled={creatingKey || !newKeyName.trim()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#cf0234] px-4 text-[13px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Создать ключ</span>
              </button>
            </form>
          ) : null}

          <div className="space-y-2">
            {apiKeys.length === 0 ? (
              <p className="rounded-xl border border-dashed border-zinc-200 px-4 py-5 text-center text-[13px] text-zinc-500">
                <span>Активных REST API-ключей пока нет.</span>
              </p>
            ) : (
              apiKeys.map((k) => (
                <div
                  key={k.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5"
                >
                  <div>
                    <p className="text-[13px] font-medium text-zinc-900">
                      <span>{k.name}</span>
                    </p>
                    <p className="text-[12px] text-zinc-500">
                      <code>{k.keyPrefix}…</code>
                      <span>
                        {" · "}
                        {k.lastUsedAt
                          ? `Использован ${new Date(k.lastUsedAt).toLocaleString("ru-RU")}`
                          : "Ещё не использовался"}
                      </span>
                    </p>
                  </div>
                  {canManageSettings ? (
                    <button
                      type="button"
                      onClick={() => void handleDeleteApiKey(k.id)}
                      className="rounded-lg border border-zinc-200 px-2.5 py-1 text-[12px] text-zinc-600 hover:border-red-200 hover:text-[#cf0234]"
                    >
                      <span>Отозвать</span>
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>

          <div className="rounded-xl border border-zinc-200 bg-white">
            <button
              type="button"
              onClick={() => setShowCurl((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[12.5px] font-medium text-zinc-800"
            >
              <span className="inline-flex items-center gap-1.5">
                <Code2 className="h-3.5 w-3.5 text-zinc-500" />
                <span>Быстрый старт API (curl)</span>
              </span>
              <span className="text-[11.5px] text-zinc-500">{showCurl ? "Скрыть" : "Показать"}</span>
            </button>
            {showCurl ? (
              <div className="border-t border-zinc-200/80 bg-zinc-50 p-3.5">
                <pre className="overflow-x-auto text-[11.5px] leading-relaxed text-zinc-800">
                  {`curl -X POST "${origin}/api/v1/crm/leads" \\
  -H "Authorization: Bearer stk_live_ВАШ_КЛЮЧ" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Алексей",
    "phone": "+79991234567",
    "email": "alex@company.ru",
    "title": "Заявка с сайта",
    "amount": 1500,
    "currency": "USD",
    "note": "Интересует интеграция"
  }'`}
                </pre>
              </div>
            ) : null}
          </div>

          <MakeLeadAdsGuide
            origin={origin}
            apiKey={revealedKey}
            pipelines={pipelines}
            selectedPipelineId={makePipelineId}
            selectedStageId={makeStageId}
            onSelectStage={(pid, sid) => {
              setMakePipelineId(pid);
              setMakeStageId(sid);
            }}
            open={showMakeGuide}
            onToggle={() => setShowMakeGuide((v) => !v)}
            t={t}
          />
        </div>
      ) : null}

      {/* 4. Исходящие Webhooks */}
      {section === "webhooks" ? (
        <div className="space-y-4">
          {canManageSettings ? (
            <form
              onSubmit={(e) => void handleCreateWebhook(e)}
              className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5"
            >
              <div className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
                <input
                  value={newHookName}
                  onChange={(e) => setNewHookName(e.target.value)}
                  placeholder="Название (напр. Make / n8n)"
                  className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] outline-none"
                />
                <input
                  value={newHookUrl}
                  onChange={(e) => setNewHookUrl(e.target.value)}
                  placeholder="https://hook.eu1.make.com/..."
                  className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] outline-none"
                />
                <button
                  type="submit"
                  disabled={creatingHook || !newHookName.trim() || !newHookUrl.trim()}
                  className="inline-flex h-9 items-center justify-center gap-1 rounded-xl bg-[#cf0234] px-3.5 text-[13px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Добавить</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-3">
                {CRM_WEBHOOK_EVENTS.map((ev) => {
                  const checked = newHookEvents.includes(ev);
                  return (
                    <label key={ev} className="flex items-center gap-1.5 text-[12px] text-zinc-700">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setNewHookEvents((prev) => [...prev, ev]);
                          } else {
                            setNewHookEvents((prev) => prev.filter((item) => item !== ev));
                          }
                        }}
                        className="h-3.5 w-3.5 accent-[#cf0234]"
                      />
                      <span>{WEBHOOK_EVENT_LABELS[ev]}</span>
                    </label>
                  );
                })}
              </div>
            </form>
          ) : null}

          <div className="space-y-2.5">
            {webhooks.length === 0 ? (
              <p className="rounded-xl border border-dashed border-zinc-200 px-4 py-6 text-center text-[13px] text-zinc-500">
                <span>Исходящие вебхуки не настроены.</span>
              </p>
            ) : (
              webhooks.map((hook) => {
                const deliveries = deliveriesByHook[hook.id] ?? [];
                const isOpen = openDeliveriesHookId === hook.id;
                return (
                  <div key={hook.id} className="rounded-xl border border-zinc-200 bg-white p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-semibold text-zinc-950">
                          <span>{hook.name}</span>
                        </p>
                        <p className="truncate text-[12px] text-zinc-500">{hook.targetUrl}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                          <span>Подпись HMAC: </span>
                          <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-zinc-800">
                            {hook.secret.slice(0, 14)}…
                          </code>
                          <CopyButton value={hook.secret} label="Секрет" />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {canManageSettings ? (
                          <button
                            type="button"
                            disabled={testingHookId === hook.id}
                            onClick={() => void handleTestWebhook(hook.id)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                          >
                            {testingHookId === hook.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Send className="h-3 w-3" />
                            )}
                            <span>Отправить тест</span>
                          </button>
                        ) : null}

                        <button
                          type="button"
                          onClick={() => void handleToggleDeliveries(hook.id)}
                          className="h-8 rounded-lg border border-zinc-200 px-2.5 text-[12px] text-zinc-600 hover:bg-zinc-50"
                        >
                          <span>{isOpen ? "Скрыть лог" : "Журнал"}</span>
                        </button>

                        {canManageSettings ? (
                          <button
                            type="button"
                            aria-label="Удалить вебхук"
                            onClick={() => void handleDeleteWebhook(hook.id)}
                            className="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-[#cf0234]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {isOpen ? (
                      <div className="mt-3 space-y-1 border-t border-zinc-100 pt-2.5">
                        {deliveries.length === 0 ? (
                          <p className="text-[12px] text-zinc-400">
                            <span>Доставок пока не было.</span>
                          </p>
                        ) : (
                          deliveries.map((d) => (
                            <div
                              key={d.id || d.createdAt}
                              className="flex items-center justify-between text-[11.5px]"
                            >
                              <span className="font-mono text-zinc-700">{d.eventType}</span>
                              <span className={d.ok ? "text-emerald-700" : "text-[#cf0234]"}>
                                {d.ok
                                  ? `${d.statusCode ?? 200} OK · ${d.durationMs ?? 0}ms`
                                  : d.errorMessage || `HTTP ${d.statusCode ?? 0}`}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}

      {/* 5. Телефония (SIP / АТС) */}
      {section === "telephony" ? (
        <TelephonyTab
          pipelines={pipelines}
          teamMembers={teamMembers}
          canManageSettings={canManageSettings}
          onTelephonyChanged={onTelephonyChanged}
        />
      ) : null}

      {/* 6. Meta Conversions API (CRM и ИИ-агенты) */}
      {section === "meta_capi" ? (
        <CrmMetaCapiSection canManageSettings={canManageSettings} />
      ) : null}

      {error ? <p className="text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}
    </div>
  );
}

function SourceDetailsPanel({
  origin,
  source,
  pipelines,
  dealFields,
  canManageSettings,
  originsDraft,
  onOriginsDraftChange,
  checkingSample,
  saving,
  onCheckSample,
  onUpdate,
  onDelete,
}: {
  origin: string;
  source: CrmInboundSource;
  pipelines: CrmPipeline[];
  dealFields: CrmFieldDefinition[];
  canManageSettings: boolean;
  originsDraft: string;
  onOriginsDraftChange: (v: string) => void;
  checkingSample: boolean;
  saving: boolean;
  onCheckSample: () => void;
  onUpdate: (
    patch: Partial<{
      pipelineId: string;
      stageId: string;
      allowedOrigins: string[];
      fieldMapping: CrmFieldMapping;
      isActive: boolean;
      regenerateToken: boolean;
    }>,
  ) => void;
  onDelete: () => void;
}) {
  const [mappingDraft, setMappingDraft] = useState<CrmFieldMapping>(source.fieldMapping);

  const pipe = pipelines.find((p) => p.id === source.pipelineId) ?? pipelines[0];
  const snippetTag = `<script src="${origin}/api/crm/collect/script.js?token=${source.publicToken}" async></script>`;
  const inboundUrl = `${origin}/api/crm/inbound/${source.publicToken}`;
  const sampleEntries = Object.entries(source.lastSamplePayload ?? {});

  const crmTargetOptions: Array<{ value: string; label: string }> = [
    { value: "", label: "— Авто / не сопоставлять —" },
    { value: "name", label: "Имя клиента" },
    { value: "phone", label: "Телефон" },
    { value: "email", label: "Email" },
    { value: "company", label: "Компания" },
    { value: "title", label: "Название сделки" },
    { value: "amount", label: "Бюджет" },
    { value: "note", label: "Заметка / Комментарий" },
    ...dealFields.map((f) => ({
      value: `custom:${f.fieldKey}`,
      label: `Поле: ${f.label}`,
    })),
  ];

  function currentTargetForPayloadKey(payloadKey: string): string {
    if (mappingDraft.name === payloadKey) return "name";
    if (mappingDraft.phone === payloadKey) return "phone";
    if (mappingDraft.email === payloadKey) return "email";
    if (mappingDraft.company === payloadKey) return "company";
    if (mappingDraft.title === payloadKey) return "title";
    if (mappingDraft.amount === payloadKey) return "amount";
    if (mappingDraft.note === payloadKey) return "note";
    const customEntry = Object.entries(mappingDraft.customFields ?? {}).find(
      ([, sk]) => sk === payloadKey,
    );
    return customEntry ? `custom:${customEntry[0]}` : "";
  }

  function assignPayloadKey(payloadKey: string, target: string) {
    const next: CrmFieldMapping = {
      ...mappingDraft,
      customFields: { ...(mappingDraft.customFields ?? {}) },
    };
    // Remove previous bindings to payloadKey
    for (const std of ["name", "phone", "email", "company", "title", "amount", "note"] as const) {
      if (next[std] === payloadKey) delete next[std];
    }
    if (next.customFields) {
      for (const [fk, sk] of Object.entries(next.customFields)) {
        if (sk === payloadKey) delete next.customFields[fk];
      }
    }
    if (target.startsWith("custom:")) {
      const fk = target.slice("custom:".length);
      if (fk) {
        next.customFields = { ...(next.customFields ?? {}), [fk]: payloadKey };
      }
    } else if (
      target === "name" ||
      target === "phone" ||
      target === "email" ||
      target === "company" ||
      target === "title" ||
      target === "amount" ||
      target === "note"
    ) {
      next[target] = payloadKey;
    }
    setMappingDraft(next);
  }

  return (
    <div className="space-y-4 rounded-xl border border-zinc-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-[14px] font-semibold text-zinc-950">
            <span>{source.name}</span>
          </h4>
          <p className="text-[11.5px] text-zinc-500">
            <span>
              {source.lastLeadAt
                ? `Последняя заявка: ${new Date(source.lastLeadAt).toLocaleString("ru-RU")}`
                : "Заявок пока не поступало"}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!canManageSettings}
            onClick={() => onUpdate({ isActive: !source.isActive })}
            className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium ${
              source.isActive
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-zinc-200 bg-zinc-50 text-zinc-600"
            }`}
          >
            <span>{source.isActive ? "Активен" : "Выключен"}</span>
          </button>
          {canManageSettings ? (
            <button
              type="button"
              onClick={onDelete}
              className="grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-[#cf0234]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Инструкция и код подключения */}
      <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-zinc-700">
            {source.kind === "js_snippet"
              ? "Вставьте эту строку перед </body> на сайте:"
              : "Укажите этот URL вебхука в настройках формы:"}
          </span>
          <div className="flex items-center gap-1.5">
            <CopyButton value={source.kind === "js_snippet" ? snippetTag : inboundUrl} />
            {canManageSettings ? (
              <button
                type="button"
                title="Перегенерировать токен"
                onClick={() => onUpdate({ regenerateToken: true })}
                className="grid h-7 w-7 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-500 hover:text-zinc-900"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            ) : null}
          </div>
        </div>
        <code className="block break-all rounded-lg bg-white px-2.5 py-2 text-[11.5px] text-zinc-900">
          {source.kind === "js_snippet" ? snippetTag : inboundUrl}
        </code>
      </div>

      {/* Воронка и этап */}
      <div className="grid gap-2.5 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-zinc-400">
            <span>Воронка</span>
          </label>
          <select
            disabled={!canManageSettings}
            value={source.pipelineId}
            onChange={(e) => {
              const pid = e.target.value;
              const target = pipelines.find((p) => p.id === pid);
              const firstStage =
                target?.stages.find((s) => s.stageType === "active") ?? target?.stages[0];
              if (firstStage) onUpdate({ pipelineId: pid, stageId: firstStage.id });
            }}
            className="h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
          >
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-zinc-400">
            <span>Этап</span>
          </label>
          <select
            disabled={!canManageSettings}
            value={source.stageId}
            onChange={(e) => onUpdate({ stageId: e.target.value })}
            className="h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
          >
            {(pipe?.stages ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {source.kind === "js_snippet" ? (
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-zinc-400">
              <span>Разрешённые домены (опционально, через запятую)</span>
            </label>
            <input
              disabled={!canManageSettings}
              value={originsDraft}
              onChange={(e) => onOriginsDraftChange(e.target.value)}
              placeholder="mysite.ru, landing.example.com"
              className="h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
            />
          </div>
          {canManageSettings ? (
            <button
              type="button"
              onClick={() =>
                onUpdate({
                  allowedOrigins: originsDraft
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              className="h-8 rounded-lg border border-zinc-200 px-3 text-[12px] font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <span>Сохранить домены</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Режим «Поймать тестовую заявку» + маппинг полей */}
      <div className="space-y-2.5 border-t border-zinc-100 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[12.5px] font-semibold text-zinc-900">
              <span>Поля тестовой заявки и маппинг</span>
            </p>
            <p className="text-[11px] text-zinc-500">
              <span>Отправьте 1 тестовую форму с сайта и нажмите «Проверить».</span>
            </p>
          </div>
          <button
            type="button"
            disabled={checkingSample}
            onClick={onCheckSample}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-[12px] font-medium text-zinc-800 hover:bg-zinc-50"
          >
            {checkingSample ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            <span>Проверить тестовую заявку</span>
          </button>
        </div>

        {sampleEntries.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-200 px-3 py-3 text-[12px] text-zinc-400">
            <span>Тестовый payload ещё не пойман.</span>
          </p>
        ) : (
          <div className="space-y-1.5">
            {sampleEntries.slice(0, 20).map(([payloadKey, val]) => (
              <div
                key={payloadKey}
                className="grid items-center gap-2 rounded-lg border border-zinc-100 bg-zinc-50/60 px-2.5 py-1.5 sm:grid-cols-[1fr_1fr]"
              >
                <div className="min-w-0">
                  <p className="truncate font-mono text-[11.5px] font-medium text-zinc-800">
                    {payloadKey}
                  </p>
                  <p className="truncate text-[11px] text-zinc-500">{String(val ?? "")}</p>
                </div>
                <select
                  disabled={!canManageSettings}
                  value={currentTargetForPayloadKey(payloadKey)}
                  onChange={(e) => assignPayloadKey(payloadKey, e.target.value)}
                  className="h-8 rounded-lg border border-zinc-200 bg-white px-2 text-[12px] outline-none"
                >
                  {crmTargetOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}

            {canManageSettings ? (
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => onUpdate({ fieldMapping: mappingDraft })}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-zinc-900 px-3 text-[12px] font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  <span>Сохранить маппинг</span>
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function MakeLeadAdsGuide({
  origin,
  apiKey,
  pipelines,
  selectedPipelineId,
  selectedStageId,
  onSelectStage,
  open,
  onToggle,
  t,
}: {
  origin: string;
  apiKey: string | null;
  pipelines: CrmPipeline[];
  selectedPipelineId: string;
  selectedStageId: string;
  onSelectStage: (pipelineId: string, stageId: string) => void;
  open: boolean;
  onToggle: () => void;
  t: ReturnType<typeof useI18n>["t"];
}) {
  const endpointUrl = `${origin || "https://www.strikeplatform.io"}/api/v1/crm/leads`;
  const displayKey = apiKey || "stk_live_YOUR_API_KEY";
  const authHeader = `Authorization: Bearer ${displayKey}`;

  const sampleJson = useMemo(() => {
    const payload: Record<string, unknown> = {
      external_id: "{{leadgen_id}}",
      name: "{{full_name}}",
      phone: "{{phone_number}}",
      email: "{{email}}",
      address: "{{city}}, {{region}}",
      source: "facebook_lead_ads",
      form_name: "Lead Form SK",
      campaign_name: "{{campaign_name}}",
      ad_name: "{{ad_name}}",
      utm_source: "facebook",
      utm_medium: "paid_social",
      utm_campaign: "{{campaign_name}}",
      ...(selectedPipelineId ? { pipeline_id: selectedPipelineId } : {}),
      ...(selectedStageId ? { stage_id: selectedStageId } : {}),
      details: {
        typ_prac: "{{typ_prac}}",
        plocha_m2: "{{plocha_m2}}",
        termin_realizacie: "{{termin}}",
      },
    };
    return JSON.stringify(payload, null, 2);
  }, [selectedPipelineId, selectedStageId]);

  return (
    <div className="rounded-xl border border-blue-200/80 bg-white">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-[12.5px] font-semibold text-zinc-900"
      >
        <span className="inline-flex items-center gap-2">
          <span className="rounded-md bg-blue-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-blue-700">
            Make.com
          </span>
          <span>{t("crm.makeGuide.title")}</span>
        </span>
        <span className="text-[11.5px] font-medium text-zinc-500">
          {open ? t("crm.makeGuide.hide") : t("crm.makeGuide.show")}
        </span>
      </button>

      {open ? (
        <div className="space-y-4 border-t border-blue-100 bg-blue-50/20 p-4 text-[12.5px]">
          <p className="text-zinc-600">{t("crm.makeGuide.subtitle")}</p>

          {/* Endpoint + Method */}
          <div className="space-y-1.5">
            <p className="text-[11.5px] font-semibold uppercase tracking-wide text-zinc-500">
              {t("crm.makeGuide.endpointLabel")}
            </p>
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5">
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700">
                POST
              </span>
              <code className="min-w-0 flex-1 break-all text-[12px] text-zinc-900">
                {endpointUrl}
              </code>
              <CopyButton value={endpointUrl} label={t("crm.makeGuide.copyUrl")} />
            </div>
          </div>

          {/* Headers */}
          <div className="space-y-1.5">
            <p className="text-[11.5px] font-semibold uppercase tracking-wide text-zinc-500">
              {t("crm.makeGuide.headersLabel")}
            </p>
            <div className="space-y-1.5 rounded-lg border border-zinc-200 bg-white p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="break-all text-[11.5px] text-zinc-900">
                  {authHeader}
                </code>
                <CopyButton value={authHeader} label={t("crm.makeGuide.copyHeader")} />
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-zinc-100 pt-1.5">
                <code className="text-[11.5px] text-zinc-700">
                  Content-Type: application/json
                </code>
              </div>
            </div>
            {!apiKey ? (
              <p className="text-[11.5px] text-zinc-500">
                {t("crm.makeGuide.authHeaderNote")}
              </p>
            ) : null}
          </div>

          {/* Pipelines & Stages ID reference */}
          {pipelines.length > 0 ? (
            <div className="space-y-2">
              <p className="text-[11.5px] font-semibold uppercase tracking-wide text-zinc-500">
                {t("crm.makeGuide.pipelinesLabel")}
              </p>
              <div className="space-y-2">
                {pipelines.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-lg border border-zinc-200 bg-white p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-semibold text-zinc-900">
                          {p.name}
                        </span>
                        {p.isDefault ? (
                          <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
                            {t("crm.makeGuide.defaultBadge")}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <code className="hidden text-[11px] text-zinc-500 sm:inline">
                          {p.id}
                        </code>
                        <CopyButton value={p.id} label={t("crm.makeGuide.copyId")} />
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {p.stages.map((s) => {
                        const isSelected =
                          selectedPipelineId === p.id && selectedStageId === s.id;
                        return (
                          <div
                            key={s.id}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11.5px] transition-colors ${
                              isSelected
                                ? "border-blue-500 bg-blue-50 text-blue-900"
                                : "border-zinc-200 bg-zinc-50/70 text-zinc-700"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onSelectStage(p.id, s.id)}
                              className="inline-flex items-center gap-1.5 font-medium"
                            >
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: s.color }}
                              />
                              <span>{s.name}</span>
                            </button>
                            <button
                              type="button"
                              title={t("crm.makeGuide.copyId")}
                              onClick={() => void navigator.clipboard.writeText(s.id)}
                              className="text-zinc-400 hover:text-zinc-900"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[11.5px] text-zinc-500">
                {t("crm.makeGuide.pipelineHint")}
              </p>
            </div>
          ) : null}

          {/* Ready JSON body */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11.5px] font-semibold uppercase tracking-wide text-zinc-500">
                {t("crm.makeGuide.jsonLabel")}
              </p>
              <CopyButton value={sampleJson} label={t("crm.makeGuide.copyJson")} />
            </div>
            <pre className="overflow-x-auto rounded-lg border border-zinc-200 bg-zinc-950 p-3 text-[11.5px] leading-relaxed text-zinc-100">
              {sampleJson}
            </pre>
            <div className="space-y-1 text-[11.5px] text-zinc-500">
              <p>{t("crm.makeGuide.dedupHint")}</p>
              <p>{t("crm.makeGuide.detailsHint")}</p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
