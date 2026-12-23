"use client";

import {
  CheckCircle2,
  Loader2,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  XCircle,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import { CRM_TASK_TYPES, type CrmTaskType } from "@/lib/crm/phase3-types";
import {
  MAX_STAGE_TRIGGERS_PER_STAGE,
  type CrmOutgoingWebhook,
  type CrmStageTrigger,
  type CrmTriggerActionType,
  type CrmWhatsAppAgentOption,
  type WhatsAppGreetingMode,
} from "@/lib/crm/phase4-types";
import {
  DEFAULT_WA_DELAY_MAX_SEC,
  DEFAULT_WA_DELAY_MIN_SEC,
  DEFAULT_WA_TEMPLATE_VARIANT,
  MAX_TEMPLATE_VARIANTS,
  parseAddressKeywords,
} from "@/lib/crm/whatsapp-lead-automation";
import type { CrmPipeline } from "@/lib/crm/types";
import { useI18n } from "@/lib/i18n/locale-provider";

const TEMPLATE_VARIABLES = [
  "{{name}}",
  "{{address}}",
  "{{deal_title}}",
  "{{form_name}}",
  "{{form_summary}}",
] as const;

const SOURCE_FILTER_OPTIONS = [
  "facebook_lead_ads",
  "meta_lead_ads",
  "webhook",
  "quiz",
  "site",
  "manual",
] as const;

type Props = {
  pipelines: CrmPipeline[];
  activePipelineId: string;
  canManageSettings: boolean;
};

type WaRuleDraft = {
  editingId: string | null;
  pipelineId: string;
  stageId: string;
  sourceFilter: string;
  addressKeywordsText: string;
  agentId: string;
  greetingMode: WhatsAppGreetingMode;
  aiStylePrompt: string;
  templateVariants: string[];
  delayMinSec: number;
  delayMaxSec: number;
  skipIfExistingChat: boolean;
  createFallbackTask: boolean;
};

function createEmptyWaDraft(defaultAgentId = ""): WaRuleDraft {
  return {
    editingId: null,
    pipelineId: "",
    stageId: "",
    sourceFilter: "",
    addressKeywordsText: "",
    agentId: defaultAgentId,
    greetingMode: "ai",
    aiStylePrompt: "",
    templateVariants: [DEFAULT_WA_TEMPLATE_VARIANT],
    delayMinSec: DEFAULT_WA_DELAY_MIN_SEC,
    delayMaxSec: DEFAULT_WA_DELAY_MAX_SEC,
    skipIfExistingChat: true,
    createFallbackTask: true,
  };
}

function draftFromTrigger(trigger: CrmStageTrigger): WaRuleDraft {
  const cfg = trigger.config;
  return {
    editingId: trigger.id,
    pipelineId: trigger.pipelineId ?? "",
    stageId: trigger.stageId ?? "",
    sourceFilter: cfg.sourceFilter ?? "",
    addressKeywordsText: (cfg.addressKeywords ?? []).join(", "),
    agentId: cfg.agentId ?? "",
    greetingMode: cfg.greetingMode === "template" ? "template" : "ai",
    aiStylePrompt: cfg.aiStylePrompt ?? "",
    templateVariants:
      cfg.templateVariants && cfg.templateVariants.length > 0
        ? [...cfg.templateVariants]
        : [DEFAULT_WA_TEMPLATE_VARIANT],
    delayMinSec:
      typeof cfg.delayMinSec === "number" ? cfg.delayMinSec : DEFAULT_WA_DELAY_MIN_SEC,
    delayMaxSec:
      typeof cfg.delayMaxSec === "number" ? cfg.delayMaxSec : DEFAULT_WA_DELAY_MAX_SEC,
    skipIfExistingChat: cfg.skipIfExistingChat !== false,
    createFallbackTask: cfg.createFallbackTask !== false,
  };
}

export function TriggersTab({ pipelines, activePipelineId, canManageSettings }: Props) {
  const { t } = useI18n();
  const [pipelineId, setPipelineId] = useState(
    pipelines.find((p) => p.id === activePipelineId)?.id ?? pipelines[0]?.id ?? "",
  );
  const [triggers, setTriggers] = useState<CrmStageTrigger[]>([]);
  const [webhooks, setWebhooks] = useState<CrmOutgoingWebhook[]>([]);
  const [waAgents, setWaAgents] = useState<CrmWhatsAppAgentOption[]>([]);
  const [refreshingAgents, setRefreshingAgents] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // WhatsApp auto-greeting editor state
  const [waFormOpen, setWaFormOpen] = useState(false);
  const [waDraft, setWaDraft] = useState<WaRuleDraft>(() => createEmptyWaDraft());
  const [savingWaRule, setSavingWaRule] = useState(false);

  // Test send mini-panel state
  const [testTargetKey, setTestTargetKey] = useState<string | null>(null);
  const [testConfig, setTestConfig] = useState<{
    agentId: string;
    greetingMode: WhatsAppGreetingMode;
    aiStylePrompt: string;
    templateVariants: string[];
  } | null>(null);
  const [testPhone, setTestPhone] = useState("");
  const [testName, setTestName] = useState("Ján Novák");
  const [testAddress, setTestAddress] = useState("Bratislava");
  const [testDetails, setTestDetails] = useState("");
  const [testingSend, setTestingSend] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    phone?: string;
    message?: string;
    error?: string;
  } | null>(null);

  // Stage quick add state
  const [addingStageId, setAddingStageId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<CrmTriggerActionType>("create_task");
  const [taskType, setTaskType] = useState<CrmTaskType>("follow_up");
  const [titleTemplate, setTitleTemplate] = useState("Уточнить обратную связь по {{deal_title}}");
  const [dueOffsetHours, setDueOffsetHours] = useState(24);
  const [webhookId, setWebhookId] = useState("");
  const [saving, setSaving] = useState(false);

  const taskTypeLabel = useCallback(
    (type: CrmTaskType): string => {
      switch (type) {
        case "call":
          return t("crm.waAutomation.taskCall");
        case "meeting":
          return t("crm.waAutomation.taskMeeting");
        case "proposal":
          return t("crm.waAutomation.taskProposal");
        case "follow_up":
          return t("crm.waAutomation.taskFollowUp");
        case "other":
        default:
          return t("crm.waAutomation.taskOther");
      }
    },
    [t],
  );

  const loadWaAgents = useCallback(async () => {
    setRefreshingAgents(true);
    try {
      const res = await crmFetch<{ agents: CrmWhatsAppAgentOption[] }>(
        "/api/crm/triggers/whatsapp-agents",
      );
      setWaAgents(res.agents);
    } catch {
      // keep previous list if transient failure
    } finally {
      setRefreshingAgents(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      crmFetch<{ triggers: CrmStageTrigger[] }>(
        `/api/crm/triggers?includeDealCreated=1${pipelineId ? `&pipelineId=${encodeURIComponent(pipelineId)}` : ""}`,
      ),
      crmFetch<{ webhooks: CrmOutgoingWebhook[] }>("/api/crm/integrations/webhooks"),
      crmFetch<{ agents: CrmWhatsAppAgentOption[] }>("/api/crm/triggers/whatsapp-agents").catch(
        () => ({ agents: [] as CrmWhatsAppAgentOption[] }),
      ),
    ])
      .then(([trigRes, hookRes, agentRes]) => {
        if (cancelled) return;
        setTriggers(trigRes.triggers);
        setWebhooks(hookRes.webhooks);
        setWaAgents(agentRes.agents);
        if (!webhookId && hookRes.webhooks[0]) {
          setWebhookId(hookRes.webhooks[0].id);
        }
        setError("");
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : t("crm.waAutomation.errLoadAgents"));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [pipelineId, webhookId, t]);

  const currentPipeline = pipelines.find((p) => p.id === pipelineId) ?? pipelines[0] ?? null;
  const waRules = triggers.filter((trig) => trig.actionType === "send_whatsapp_greeting");
  const draftPipeline = pipelines.find((p) => p.id === waDraft.pipelineId) ?? null;

  async function handleSaveWaRule(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageSettings || savingWaRule) return;
    if (!waDraft.agentId) {
      setError(t("crm.waAutomation.errSelectAgent"));
      return;
    }

    setError("");
    setSavingWaRule(true);
    try {
      const cleanVariants = waDraft.templateVariants
        .map((v) => v.trim())
        .filter(Boolean)
        .slice(0, MAX_TEMPLATE_VARIANTS);
      const minSec = Math.max(0, Math.min(600, Math.round(waDraft.delayMinSec)));
      const maxSec = Math.max(minSec, Math.min(600, Math.round(waDraft.delayMaxSec)));

      const config = {
        agentId: waDraft.agentId,
        greetingMode: waDraft.greetingMode,
        aiStylePrompt: waDraft.aiStylePrompt.trim(),
        templateVariants:
          cleanVariants.length > 0 ? cleanVariants : [DEFAULT_WA_TEMPLATE_VARIANT],
        delayMinSec: minSec,
        delayMaxSec: maxSec,
        skipIfExistingChat: waDraft.skipIfExistingChat,
        createFallbackTask: waDraft.createFallbackTask,
        sourceFilter: waDraft.sourceFilter.trim() || null,
        addressKeywords: parseAddressKeywords(waDraft.addressKeywordsText),
      };

      if (waDraft.editingId) {
        const res = await crmFetch<{ trigger: CrmStageTrigger }>(
          `/api/crm/triggers/${waDraft.editingId}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              pipelineId: waDraft.pipelineId || null,
              stageId: waDraft.stageId || null,
              config,
            }),
          },
        );
        setTriggers((prev) =>
          prev.map((item) => (item.id === res.trigger.id ? res.trigger : item)),
        );
      } else {
        const res = await crmFetch<{ trigger: CrmStageTrigger }>("/api/crm/triggers", {
          method: "POST",
          body: JSON.stringify({
            pipelineId: waDraft.pipelineId || null,
            stageId: waDraft.stageId || null,
            triggerEvent: "deal_created",
            actionType: "send_whatsapp_greeting",
            config,
            isActive: true,
          }),
        });
        setTriggers((prev) => [...prev, res.trigger]);
      }

      setWaFormOpen(false);
      setWaDraft(createEmptyWaDraft(waAgents[0]?.id ?? ""));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.waAutomation.errSaveRule"));
    } finally {
      setSavingWaRule(false);
    }
  }

  function openTestPanel(
    key: string,
    cfg: {
      agentId: string;
      greetingMode: WhatsAppGreetingMode;
      aiStylePrompt: string;
      templateVariants: string[];
    },
  ) {
    if (testTargetKey === key) {
      setTestTargetKey(null);
      setTestConfig(null);
      setTestResult(null);
      return;
    }
    setTestTargetKey(key);
    setTestConfig(cfg);
    setTestResult(null);
  }

  async function handleRunTestSend(e: React.FormEvent) {
    e.preventDefault();
    if (!testConfig || testingSend || !testPhone.trim()) return;
    if (!testConfig.agentId) {
      setTestResult({ ok: false, error: t("crm.waAutomation.errSelectAgent") });
      return;
    }
    setTestingSend(true);
    setTestResult(null);
    try {
      const res = await crmFetch<{
        ok: boolean;
        phone?: string;
        message?: string;
        error?: string;
      }>("/api/crm/triggers/test-whatsapp", {
        method: "POST",
        body: JSON.stringify({
          agentId: testConfig.agentId,
          phone: testPhone.trim(),
          name: testName.trim() || null,
          address: testAddress.trim() || null,
          details: testDetails.trim() || undefined,
          greetingMode: testConfig.greetingMode,
          aiStylePrompt: testConfig.aiStylePrompt,
          templateVariants: testConfig.templateVariants,
        }),
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : t("crm.waAutomation.errTestSend"),
      });
    } finally {
      setTestingSend(false);
    }
  }

  async function handleCreateTrigger(stageId: string) {
    if (!canManageSettings || saving || !currentPipeline) return;
    setError("");
    setSaving(true);
    try {
      const config =
        actionType === "create_task"
          ? { taskType, titleTemplate, dueOffsetHours }
          : actionType === "notify"
            ? { titleTemplate }
            : { webhookId };

      const res = await crmFetch<{ trigger: CrmStageTrigger }>("/api/crm/triggers", {
        method: "POST",
        body: JSON.stringify({
          pipelineId: currentPipeline.id,
          stageId,
          triggerEvent: "stage_entered",
          actionType,
          config,
          isActive: true,
        }),
      });
      setTriggers((prev) => [...prev, res.trigger]);
      setAddingStageId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.waAutomation.errSaveRule"));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleTrigger(trigger: CrmStageTrigger) {
    if (!canManageSettings) return;
    setError("");
    try {
      const res = await crmFetch<{ trigger: CrmStageTrigger }>(
        `/api/crm/triggers/${trigger.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ isActive: !trigger.isActive }),
        },
      );
      setTriggers((prev) => prev.map((item) => (item.id === trigger.id ? res.trigger : item)));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.waAutomation.errSaveRule"));
    }
  }

  async function handleDeleteTrigger(triggerId: string) {
    if (!canManageSettings) return;
    setError("");
    try {
      await crmFetch(`/api/crm/triggers/${triggerId}`, { method: "DELETE" });
      setTriggers((prev) => prev.filter((item) => item.id !== triggerId));
      if (testTargetKey === triggerId) {
        setTestTargetKey(null);
        setTestConfig(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.waAutomation.errDeleteRule"));
    }
  }

  function describeTrigger(trigger: CrmStageTrigger): string {
    if (trigger.actionType === "create_task") {
      const hours = trigger.config.dueOffsetHours ?? 24;
      const delay =
        hours === 0
          ? t("crm.waAutomation.delayImmediate")
          : t("crm.waAutomation.delayHours", { hours });
      return t("crm.waAutomation.descCreateTask", {
        title: trigger.config.titleTemplate || "Task",
        delay,
      });
    }
    if (trigger.actionType === "notify") {
      return t("crm.waAutomation.descNotify", {
        title: trigger.config.titleTemplate || "Stage changed",
      });
    }
    const hookName =
      webhooks.find((w) => w.id === trigger.config.webhookId)?.name ?? "Webhook";
    return t("crm.waAutomation.descWebhook", { name: hookName });
  }

  function sourceOptionLabel(id: string): string {
    return t(`crm.sources.${id}` as "crm.sources.webhook");
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 text-[13px] text-zinc-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>{t("crm.waAutomation.loading")}</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* ------------------------------------------------------------------ */}
      {/* 1. Deal Created: Automated WhatsApp (QR) Greeting                  */}
      {/* ------------------------------------------------------------------ */}
      <section className="space-y-3 rounded-2xl border border-zinc-200 bg-zinc-50/40 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <MessageCircle className="h-4 w-4 shrink-0 text-emerald-600" />
              <h3 className="text-[14px] font-semibold text-zinc-950">
                <span>{t("crm.waAutomation.sectionTitle")}</span>
              </h3>
            </div>
            <p className="mt-1 text-[12px] text-zinc-500">
              <span>{t("crm.waAutomation.sectionSubtitle")}</span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadWaAgents()}
              disabled={refreshingAgents}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12px] font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingAgents ? "animate-spin" : ""}`} />
              <span>{t("crm.waAutomation.refreshStatus")}</span>
            </button>

            {canManageSettings && !waFormOpen ? (
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setWaDraft(createEmptyWaDraft(waAgents[0]?.id ?? ""));
                  setWaFormOpen(true);
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#cf0234] px-3 text-[12px] font-medium text-white hover:bg-[#b5022d]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t("crm.waAutomation.addRule")}</span>
              </button>
            ) : null}
          </div>
        </div>

        {waAgents.length === 0 ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-[12px] text-amber-900">
            <span>{t("crm.waAutomation.noAgentsWarning")}</span>
          </div>
        ) : null}

        {/* List of existing WhatsApp auto-greeting rules */}
        {waRules.length === 0 && !waFormOpen ? (
          <p className="rounded-xl border border-dashed border-zinc-200 bg-white px-4 py-5 text-center text-[12.5px] text-zinc-500">
            <span>{t("crm.waAutomation.empty")}</span>
          </p>
        ) : null}

        {waRules.length > 0 ? (
          <div className="space-y-2.5">
            {waRules.map((rule) => {
              const cfg = rule.config;
              const agent = waAgents.find((a) => a.id === cfg.agentId);
              const pipeName = rule.pipelineId
                ? pipelines.find((p) => p.id === rule.pipelineId)?.name ?? null
                : null;
              const stageName =
                rule.pipelineId && rule.stageId
                  ? pipelines
                      .find((p) => p.id === rule.pipelineId)
                      ?.stages.find((s) => s.id === rule.stageId)?.name ?? null
                  : null;
              const delayMin = cfg.delayMinSec ?? DEFAULT_WA_DELAY_MIN_SEC;
              const delayMax = cfg.delayMaxSec ?? DEFAULT_WA_DELAY_MAX_SEC;
              const isTestOpen = testTargetKey === rule.id;

              return (
                <div
                  key={rule.id}
                  className="rounded-xl border border-zinc-200 bg-white p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13.5px] font-semibold text-zinc-950">
                          {agent?.name ?? t("crm.waAutomation.agentLabel")}
                        </span>
                        {agent ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              agent.connected
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-amber-50 text-amber-800"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                agent.connected ? "bg-emerald-500" : "bg-amber-500"
                              }`}
                            />
                            <span>
                              {agent.connected
                                ? t("crm.waAutomation.statusConnected")
                                : t("crm.waAutomation.statusOffline")}
                            </span>
                            {agent.isQr ? (
                              <span className="ml-0.5 opacity-75">
                                {t("crm.waAutomation.statusQrBadge")}
                              </span>
                            ) : null}
                          </span>
                        ) : null}
                        <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700">
                          {cfg.greetingMode === "template" ? (
                            t("crm.waAutomation.summaryModeTemplate", {
                              count: cfg.templateVariants?.length || 1,
                            })
                          ) : (
                            <>
                              <Sparkles className="h-3 w-3 text-[#cf0234]" />
                              <span>{t("crm.waAutomation.summaryModeAi")}</span>
                            </>
                          )}
                        </span>
                        <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-600">
                          {t("crm.waAutomation.summaryDelay", { min: delayMin, max: delayMax })}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5 text-[11.5px] text-zinc-600">
                        <span className="rounded-md bg-zinc-50 px-2 py-0.5 ring-1 ring-zinc-200/80">
                          {pipeName ?? t("crm.waAutomation.allPipelines")}
                          {stageName ? ` / ${stageName}` : ""}
                        </span>
                        {cfg.sourceFilter ? (
                          <span className="rounded-md bg-blue-50 px-2 py-0.5 text-blue-700">
                            {t("crm.waAutomation.summarySource", {
                              source: sourceOptionLabel(cfg.sourceFilter),
                            })}
                          </span>
                        ) : null}
                        {cfg.addressKeywords && cfg.addressKeywords.length > 0 ? (
                          <span className="rounded-md bg-violet-50 px-2 py-0.5 text-violet-700">
                            {t("crm.waAutomation.summaryRegion", {
                              keywords: cfg.addressKeywords.join(", "),
                            })}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {canManageSettings ? (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              openTestPanel(rule.id, {
                                agentId: cfg.agentId ?? "",
                                greetingMode:
                                  cfg.greetingMode === "template" ? "template" : "ai",
                                aiStylePrompt: cfg.aiStylePrompt ?? "",
                                templateVariants:
                                  cfg.templateVariants && cfg.templateVariants.length > 0
                                    ? cfg.templateVariants
                                    : [DEFAULT_WA_TEMPLATE_VARIANT],
                              })
                            }
                            className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors ${
                              isTestOpen
                                ? "border-emerald-600 bg-emerald-600 text-white"
                                : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                            }`}
                          >
                            <Send className="h-3 w-3" />
                            <span>{t("crm.waAutomation.testButton")}</span>
                          </button>

                          <button
                            type="button"
                            aria-label={t("crm.waAutomation.editRule")}
                            onClick={() => {
                              setWaDraft(draftFromTrigger(rule));
                              setWaFormOpen(true);
                            }}
                            className="grid h-7 w-7 place-items-center rounded-lg border border-zinc-200 text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : null}

                      <button
                        type="button"
                        role="switch"
                        aria-checked={rule.isActive}
                        disabled={!canManageSettings}
                        onClick={() => void handleToggleTrigger(rule)}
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
                          aria-label={t("crm.waAutomation.deleteRule")}
                          onClick={() => void handleDeleteTrigger(rule.id)}
                          className="grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-[#cf0234]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {isTestOpen ? (
                    <TestSendPanel
                      phone={testPhone}
                      name={testName}
                      address={testAddress}
                      details={testDetails}
                      sending={testingSend}
                      result={testResult}
                      onPhoneChange={setTestPhone}
                      onNameChange={setTestName}
                      onAddressChange={setTestAddress}
                      onDetailsChange={setTestDetails}
                      onSubmit={(ev) => void handleRunTestSend(ev)}
                      t={t}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {/* Add / Edit WhatsApp Greeting Rule Form */}
        {waFormOpen && canManageSettings ? (
          <form
            onSubmit={(e) => void handleSaveWaRule(e)}
            className="space-y-4 rounded-xl border border-zinc-200 bg-white p-4"
          >
            {/* Optional filters */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-[11.5px] font-medium text-zinc-600">
                  {t("crm.waAutomation.filterPipeline")}
                </label>
                <select
                  value={waDraft.pipelineId}
                  onChange={(e) =>
                    setWaDraft((prev) => ({
                      ...prev,
                      pipelineId: e.target.value,
                      stageId: "",
                    }))
                  }
                  className="mt-1 h-9 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                >
                  <option value="">{t("crm.waAutomation.allPipelines")}</option>
                  {pipelines.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11.5px] font-medium text-zinc-600">
                  {t("crm.waAutomation.filterStage")}
                </label>
                <select
                  value={waDraft.stageId}
                  disabled={!waDraft.pipelineId}
                  onChange={(e) =>
                    setWaDraft((prev) => ({ ...prev, stageId: e.target.value }))
                  }
                  className="mt-1 h-9 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none disabled:bg-zinc-50 disabled:text-zinc-400"
                >
                  <option value="">{t("crm.waAutomation.allStages")}</option>
                  {(draftPipeline?.stages ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11.5px] font-medium text-zinc-600">
                  {t("crm.waAutomation.filterSource")}
                </label>
                <select
                  value={waDraft.sourceFilter}
                  onChange={(e) =>
                    setWaDraft((prev) => ({ ...prev, sourceFilter: e.target.value }))
                  }
                  className="mt-1 h-9 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                >
                  <option value="">{t("crm.waAutomation.allSources")}</option>
                  {SOURCE_FILTER_OPTIONS.map((src) => (
                    <option key={src} value={src}>
                      {sourceOptionLabel(src)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11.5px] font-medium text-zinc-600">
                  {t("crm.waAutomation.filterAddress")}
                </label>
                <input
                  value={waDraft.addressKeywordsText}
                  onChange={(e) =>
                    setWaDraft((prev) => ({
                      ...prev,
                      addressKeywordsText: e.target.value,
                    }))
                  }
                  placeholder={t("crm.waAutomation.filterAddressPlaceholder")}
                  className="mt-1 h-9 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                />
              </div>
            </div>

            {/* Agent picker */}
            <div>
              <label className="block text-[11.5px] font-medium text-zinc-600">
                {t("crm.waAutomation.agentLabel")}
              </label>
              <select
                value={waDraft.agentId}
                onChange={(e) =>
                  setWaDraft((prev) => ({ ...prev, agentId: e.target.value }))
                }
                className="mt-1 h-9 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
              >
                <option value="">{t("crm.waAutomation.selectAgentPlaceholder")}</option>
                {waAgents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.waPhoneNumber ? ` (+${a.waPhoneNumber})` : ""}
                    {` — ${a.connected ? t("crm.waAutomation.statusConnected") : t("crm.waAutomation.statusOffline")}`}
                  </option>
                ))}
              </select>
            </div>

            {/* Greeting mode */}
            <div className="space-y-2.5">
              <p className="text-[11.5px] font-medium text-zinc-600">
                {t("crm.waAutomation.modeLabel")}
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() =>
                    setWaDraft((prev) => ({ ...prev, greetingMode: "ai" }))
                  }
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    waDraft.greetingMode === "ai"
                      ? "border-[#cf0234] bg-rose-50/40"
                      : "border-zinc-200 bg-white hover:bg-zinc-50"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-[#cf0234]" />
                    <span className="text-[12.5px] font-semibold text-zinc-950">
                      {t("crm.waAutomation.modeAi")}
                    </span>
                    <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                      {t("crm.waAutomation.modeAiBadge")}
                    </span>
                  </div>
                  <p className="mt-1 text-[11.5px] leading-snug text-zinc-500">
                    {t("crm.waAutomation.modeAiHint")}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setWaDraft((prev) => ({ ...prev, greetingMode: "template" }))
                  }
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    waDraft.greetingMode === "template"
                      ? "border-[#cf0234] bg-rose-50/40"
                      : "border-zinc-200 bg-white hover:bg-zinc-50"
                  }`}
                >
                  <span className="text-[12.5px] font-semibold text-zinc-950">
                    {t("crm.waAutomation.modeTemplate")}
                  </span>
                  <p className="mt-1 text-[11.5px] leading-snug text-zinc-500">
                    {t("crm.waAutomation.modeTemplateHint")}
                  </p>
                </button>
              </div>

              {waDraft.greetingMode === "ai" ? (
                <div>
                  <label className="block text-[11.5px] font-medium text-zinc-600">
                    {t("crm.waAutomation.modeAiStyleLabel")}
                  </label>
                  <textarea
                    rows={2}
                    value={waDraft.aiStylePrompt}
                    onChange={(e) =>
                      setWaDraft((prev) => ({
                        ...prev,
                        aiStylePrompt: e.target.value,
                      }))
                    }
                    placeholder={t("crm.waAutomation.modeAiStylePlaceholder")}
                    className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-[12.5px] outline-none"
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {TEMPLATE_VARIABLES.map((v) => (
                      <code
                        key={v}
                        className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-700"
                      >
                        {v}
                      </code>
                    ))}
                  </div>
                  {waDraft.templateVariants.map((variant, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <textarea
                        rows={2}
                        value={variant}
                        placeholder={t("crm.waAutomation.variantLabel", {
                          index: idx + 1,
                        })}
                        onChange={(e) =>
                          setWaDraft((prev) => ({
                            ...prev,
                            templateVariants: prev.templateVariants.map((item, i) =>
                              i === idx ? e.target.value : item,
                            ),
                          }))
                        }
                        className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-[12.5px] outline-none"
                      />
                      {waDraft.templateVariants.length > 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setWaDraft((prev) => ({
                              ...prev,
                              templateVariants: prev.templateVariants.filter(
                                (_, i) => i !== idx,
                              ),
                            }))
                          }
                          className="mt-1 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-[#cf0234]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  ))}
                  {waDraft.templateVariants.length < MAX_TEMPLATE_VARIANTS ? (
                    <button
                      type="button"
                      onClick={() =>
                        setWaDraft((prev) => ({
                          ...prev,
                          templateVariants: [...prev.templateVariants, ""],
                        }))
                      }
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-dashed border-zinc-300 px-2.5 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50"
                    >
                      <Plus className="h-3 w-3" />
                      <span>{t("crm.waAutomation.addVariant")}</span>
                    </button>
                  ) : null}
                </div>
              )}
            </div>

            {/* Anti-ban delay & safety checkboxes */}
            <div className="space-y-2.5 rounded-xl bg-zinc-50/80 p-3">
              <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-zinc-700">
                <span className="font-medium">{t("crm.waAutomation.delayLabel")}:</span>
                <span>{t("crm.waAutomation.delayFrom")}</span>
                <input
                  type="number"
                  min={0}
                  max={600}
                  value={waDraft.delayMinSec}
                  onChange={(e) =>
                    setWaDraft((prev) => ({
                      ...prev,
                      delayMinSec: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="h-8 w-16 rounded-lg border border-zinc-200 bg-white px-2 text-center text-[12.5px] outline-none"
                />
                <span>{t("crm.waAutomation.delayTo")}</span>
                <input
                  type="number"
                  min={0}
                  max={600}
                  value={waDraft.delayMaxSec}
                  onChange={(e) =>
                    setWaDraft((prev) => ({
                      ...prev,
                      delayMaxSec: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="h-8 w-16 rounded-lg border border-zinc-200 bg-white px-2 text-center text-[12.5px] outline-none"
                />
                <span className="text-[12px] text-zinc-500">
                  {t("crm.waAutomation.delayUnit")}
                </span>
              </div>

              <label className="flex items-start gap-2 text-[12.5px] text-zinc-700">
                <input
                  type="checkbox"
                  checked={waDraft.skipIfExistingChat}
                  onChange={(e) =>
                    setWaDraft((prev) => ({
                      ...prev,
                      skipIfExistingChat: e.target.checked,
                    }))
                  }
                  className="mt-0.5 h-3.5 w-3.5 accent-[#cf0234]"
                />
                <span>{t("crm.waAutomation.skipExistingLabel")}</span>
              </label>

              <label className="flex items-start gap-2 text-[12.5px] text-zinc-700">
                <input
                  type="checkbox"
                  checked={waDraft.createFallbackTask}
                  onChange={(e) =>
                    setWaDraft((prev) => ({
                      ...prev,
                      createFallbackTask: e.target.checked,
                    }))
                  }
                  className="mt-0.5 h-3.5 w-3.5 accent-[#cf0234]"
                />
                <span>{t("crm.waAutomation.fallbackTaskLabel")}</span>
              </label>
            </div>

            {testTargetKey === "draft" ? (
              <TestSendPanel
                phone={testPhone}
                name={testName}
                address={testAddress}
                details={testDetails}
                sending={testingSend}
                result={testResult}
                onPhoneChange={setTestPhone}
                onNameChange={setTestName}
                onAddressChange={setTestAddress}
                onDetailsChange={setTestDetails}
                onSubmit={(ev) => void handleRunTestSend(ev)}
                t={t}
              />
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={!waDraft.agentId}
                onClick={() =>
                  openTestPanel("draft", {
                    agentId: waDraft.agentId,
                    greetingMode: waDraft.greetingMode,
                    aiStylePrompt: waDraft.aiStylePrompt,
                    templateVariants: waDraft.templateVariants,
                  })
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-[12px] font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{t("crm.waAutomation.testButton")}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setWaFormOpen(false);
                    if (testTargetKey === "draft") {
                      setTestTargetKey(null);
                      setTestConfig(null);
                    }
                  }}
                  className="h-8 px-2.5 text-[12px] text-zinc-500"
                >
                  <span>{t("crm.waAutomation.cancel")}</span>
                </button>
                <button
                  type="submit"
                  disabled={savingWaRule || !waDraft.agentId}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#cf0234] px-3.5 text-[12px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-50"
                >
                  {savingWaRule ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  <span>{t("crm.waAutomation.saveRule")}</span>
                </button>
              </div>
            </div>
          </form>
        ) : null}
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 2. Existing Stage Triggers                                         */}
      {/* ------------------------------------------------------------------ */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-[14px] font-semibold text-zinc-950">
            <span>{t("crm.waAutomation.stageTriggersTitle")}</span>
          </h3>
          <p className="text-[11.5px] text-zinc-500">
            <span>
              {t("crm.waAutomation.stageTriggersHint")}{" "}
              <code>{"{{deal_title}}"}</code>, <code>{"{{contact_name}}"}</code>,{" "}
              <code>{"{{stage_name}}"}</code>
            </span>
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {pipelines.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setLoading(true);
                setPipelineId(p.id);
              }}
              className={`rounded-xl border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                pipelineId === p.id
                  ? "border-zinc-900 bg-zinc-900 text-white"
                  : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <span>{p.name}</span>
            </button>
          ))}
        </div>

        {currentPipeline ? (
          <div className="space-y-3">
            {currentPipeline.stages.map((stage) => {
              const stageTriggers = triggers.filter(
                (trig) =>
                  trig.stageId === stage.id &&
                  trig.actionType !== "send_whatsapp_greeting",
              );
              const canAddMore =
                canManageSettings && stageTriggers.length < MAX_STAGE_TRIGGERS_PER_STAGE;
              const isAdding = addingStageId === stage.id;

              return (
                <div
                  key={stage.id}
                  className="rounded-xl border border-zinc-200 bg-white p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: stage.color }}
                      />
                      <h4 className="text-[13.5px] font-semibold text-zinc-950">
                        <span>{stage.name}</span>
                      </h4>
                      <span className="text-[11.5px] text-zinc-400">
                        {stageTriggers.length}/{MAX_STAGE_TRIGGERS_PER_STAGE}
                      </span>
                    </div>

                    {canAddMore && !isAdding ? (
                      <button
                        type="button"
                        onClick={() => {
                          setAddingStageId(stage.id);
                          setActionType("create_task");
                          setTitleTemplate(
                            `{{deal_title}} (${stage.name})`,
                          );
                          setDueOffsetHours(24);
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{t("crm.waAutomation.addStageRule")}</span>
                      </button>
                    ) : null}
                  </div>

                  {stageTriggers.length > 0 ? (
                    <div className="mt-2.5 space-y-1.5">
                      {stageTriggers.map((trig) => (
                        <div
                          key={trig.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-zinc-100 bg-zinc-50/70 px-3 py-2"
                        >
                          <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-zinc-800">
                            <Zap className="h-3.5 w-3.5 shrink-0 text-[#cf0234]" />
                            <span className="truncate">{describeTrigger(trig)}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={trig.isActive}
                              disabled={!canManageSettings}
                              onClick={() => void handleToggleTrigger(trig)}
                              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                                trig.isActive ? "bg-[#cf0234]" : "bg-zinc-300"
                              } disabled:opacity-50`}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                                  trig.isActive ? "translate-x-5" : "translate-x-0.5"
                                }`}
                              />
                            </button>
                            {canManageSettings ? (
                              <button
                                type="button"
                                aria-label={t("crm.waAutomation.deleteRule")}
                                onClick={() => void handleDeleteTrigger(trig.id)}
                                className="grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-[#cf0234]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {isAdding ? (
                    <div className="mt-3 space-y-2.5 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                      <div className="flex flex-wrap gap-2">
                        <select
                          value={actionType}
                          onChange={(e) => {
                            const nextType = e.target.value as CrmTriggerActionType;
                            setActionType(nextType);
                            if (nextType === "notify") {
                              setTitleTemplate(`{{deal_title}} → {{stage_name}}`);
                            } else if (nextType === "create_task") {
                              setTitleTemplate(`{{deal_title}}`);
                            }
                          }}
                          className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                        >
                          <option value="create_task">
                            {t("crm.waAutomation.actionCreateTask")}
                          </option>
                          <option value="notify">
                            {t("crm.waAutomation.actionNotify")}
                          </option>
                          <option value="webhook">
                            {t("crm.waAutomation.actionWebhook")}
                          </option>
                        </select>

                        {actionType === "create_task" ? (
                          <>
                            <select
                              value={taskType}
                              onChange={(e) => setTaskType(e.target.value as CrmTaskType)}
                              className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                            >
                              {CRM_TASK_TYPES.map((typeItem) => (
                                <option key={typeItem} value={typeItem}>
                                  {taskTypeLabel(typeItem)}
                                </option>
                              ))}
                            </select>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[12px] text-zinc-500">
                                {t("crm.waAutomation.inHoursPrefix")}
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={2160}
                                value={dueOffsetHours}
                                onChange={(e) =>
                                  setDueOffsetHours(Number(e.target.value) || 0)
                                }
                                className="h-8 w-16 rounded-lg border border-zinc-200 bg-white px-2 text-[12.5px] outline-none"
                              />
                              <span className="text-[12px] text-zinc-500">
                                {t("crm.waAutomation.inHoursSuffix")}
                              </span>
                            </div>
                          </>
                        ) : null}
                      </div>

                      {actionType === "webhook" ? (
                        <select
                          value={webhookId}
                          onChange={(e) => setWebhookId(e.target.value)}
                          className="h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                        >
                          <option value="">
                            {t("crm.waAutomation.selectWebhookPlaceholder")}
                          </option>
                          {webhooks.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name} ({w.targetUrl})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          value={titleTemplate}
                          onChange={(e) => setTitleTemplate(e.target.value)}
                          placeholder={t("crm.waAutomation.taskTextPlaceholder")}
                          className="h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                        />
                      )}

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setAddingStageId(null)}
                          className="h-8 px-2.5 text-[12px] text-zinc-500"
                        >
                          <span>{t("crm.waAutomation.cancel")}</span>
                        </button>
                        <button
                          type="button"
                          disabled={saving || (actionType === "webhook" && !webhookId)}
                          onClick={() => void handleCreateTrigger(stage.id)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#cf0234] px-3 text-[12px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-50"
                        >
                          {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                          <span>{t("crm.waAutomation.saveRule")}</span>
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </section>

      {error ? <p className="text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}
    </div>
  );
}

function TestSendPanel({
  phone,
  name,
  address,
  details,
  sending,
  result,
  onPhoneChange,
  onNameChange,
  onAddressChange,
  onDetailsChange,
  onSubmit,
  t,
}: {
  phone: string;
  name: string;
  address: string;
  details: string;
  sending: boolean;
  result: { ok: boolean; phone?: string; message?: string; error?: string } | null;
  onPhoneChange: (val: string) => void;
  onNameChange: (val: string) => void;
  onAddressChange: (val: string) => void;
  onDetailsChange: (val: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  t: ReturnType<typeof useI18n>["t"];
}) {
  return (
    <div className="mt-3 space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
      <div>
        <p className="text-[12.5px] font-semibold text-zinc-900">
          {t("crm.waAutomation.testTitle")}
        </p>
        <p className="text-[11.5px] text-zinc-500">
          {t("crm.waAutomation.testSubtitle")}
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <input
          value={phone}
          onChange={(e) => onPhoneChange(e.target.value)}
          placeholder={t("crm.waAutomation.testPhonePlaceholder")}
          aria-label={t("crm.waAutomation.testPhoneLabel")}
          className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
        />
        <input
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder={t("crm.waAutomation.testNameLabel")}
          className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
        />
        <input
          value={address}
          onChange={(e) => onAddressChange(e.target.value)}
          placeholder={t("crm.waAutomation.testAddressLabel")}
          className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
        />
      </div>

      <textarea
        rows={2}
        value={details}
        onChange={(e) => onDetailsChange(e.target.value)}
        placeholder={t("crm.waAutomation.testDetailsPlaceholder")}
        aria-label={t("crm.waAutomation.testDetailsLabel")}
        className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[12px] outline-none"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={(e) => onSubmit(e)}
          disabled={sending || !phone.trim()}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-[12px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {sending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
          <span>
            {sending
              ? t("crm.waAutomation.testSending")
              : t("crm.waAutomation.testSend")}
          </span>
        </button>

        {result ? (
          result.ok ? (
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                {t("crm.waAutomation.testSuccess", {
                  phone: result.phone ?? phone,
                })}
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#cf0234]">
              <XCircle className="h-3.5 w-3.5 shrink-0" />
              <span>
                {t("crm.waAutomation.testErrorPrefix", {
                  error: result.error ?? "",
                })}
              </span>
            </span>
          )
        ) : null}
      </div>

      {result?.ok && result.message ? (
        <div className="rounded-lg border border-emerald-200 bg-white px-3 py-2 text-[12px] whitespace-pre-wrap text-zinc-800">
          {result.message}
        </div>
      ) : null}
    </div>
  );
}
