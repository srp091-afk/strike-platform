"use client";

import { Loader2, Plus, Trash2, Zap } from "lucide-react";
import { useEffect, useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import { CRM_TASK_TYPES, type CrmTaskType } from "@/lib/crm/phase3-types";
import {
  MAX_STAGE_TRIGGERS_PER_STAGE,
  type CrmOutgoingWebhook,
  type CrmStageTrigger,
  type CrmTriggerActionType,
} from "@/lib/crm/phase4-types";
import type { CrmPipeline } from "@/lib/crm/types";

const TASK_TYPE_LABELS: Record<CrmTaskType, string> = {
  call: "Позвонить",
  meeting: "Встреча",
  proposal: "Подготовить КП",
  follow_up: "Follow-up",
  other: "Другое",
};

type Props = {
  pipelines: CrmPipeline[];
  activePipelineId: string;
  canManageSettings: boolean;
};

export function TriggersTab({ pipelines, activePipelineId, canManageSettings }: Props) {
  const [pipelineId, setPipelineId] = useState(
    pipelines.find((p) => p.id === activePipelineId)?.id ?? pipelines[0]?.id ?? "",
  );
  const [triggers, setTriggers] = useState<CrmStageTrigger[]>([]);
  const [webhooks, setWebhooks] = useState<CrmOutgoingWebhook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Quick add state per stage
  const [addingStageId, setAddingStageId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<CrmTriggerActionType>("create_task");
  const [taskType, setTaskType] = useState<CrmTaskType>("follow_up");
  const [titleTemplate, setTitleTemplate] = useState("Уточнить обратную связь по {{deal_title}}");
  const [dueOffsetHours, setDueOffsetHours] = useState(24);
  const [webhookId, setWebhookId] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      crmFetch<{ triggers: CrmStageTrigger[] }>(
        `/api/crm/triggers${pipelineId ? `?pipelineId=${encodeURIComponent(pipelineId)}` : ""}`,
      ),
      crmFetch<{ webhooks: CrmOutgoingWebhook[] }>("/api/crm/integrations/webhooks"),
    ])
      .then(([trigRes, hookRes]) => {
        if (cancelled) return;
        setTriggers(trigRes.triggers);
        setWebhooks(hookRes.webhooks);
        if (!webhookId && hookRes.webhooks[0]) {
          setWebhookId(hookRes.webhooks[0].id);
        }
        setError("");
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Не удалось загрузить триггеры.");
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [pipelineId, webhookId]);

  const currentPipeline = pipelines.find((p) => p.id === pipelineId) ?? pipelines[0] ?? null;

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
          actionType,
          config,
          isActive: true,
        }),
      });
      setTriggers((prev) => [...prev, res.trigger]);
      setAddingStageId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать триггер.");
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
      setTriggers((prev) => prev.map((t) => (t.id === trigger.id ? res.trigger : t)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось обновить триггер.");
    }
  }

  async function handleDeleteTrigger(triggerId: string) {
    if (!canManageSettings) return;
    setError("");
    try {
      await crmFetch(`/api/crm/triggers/${triggerId}`, { method: "DELETE" });
      setTriggers((prev) => prev.filter((t) => t.id !== triggerId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить триггер.");
    }
  }

  function describeTrigger(trigger: CrmStageTrigger): string {
    if (trigger.actionType === "create_task") {
      const hours = trigger.config.dueOffsetHours ?? 24;
      const delay = hours === 0 ? "сразу" : `через ${hours} ч`;
      return `Создать задачу «${trigger.config.titleTemplate || "Задача"}» (${delay})`;
    }
    if (trigger.actionType === "notify") {
      return `Уведомление: «${trigger.config.titleTemplate || "Переход этапа"}»`;
    }
    const hookName =
      webhooks.find((w) => w.id === trigger.config.webhookId)?.name ?? "Webhook";
    return `Запустить Webhook: ${hookName}`;
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 text-[13px] text-zinc-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Загружаем триггеры этапов…</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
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

        <p className="text-[11.5px] text-zinc-500">
          <span>
            Доступны шаблоны: <code>{"{{deal_title}}"}</code>, <code>{"{{contact_name}}"}</code>,{" "}
            <code>{"{{stage_name}}"}</code>
          </span>
        </p>
      </div>

      {currentPipeline ? (
        <div className="space-y-3">
          {currentPipeline.stages.map((stage) => {
            const stageTriggers = triggers.filter((t) => t.stageId === stage.id);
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
                          `Связаться по {{deal_title}} (${stage.name})`,
                        );
                        setDueOffsetHours(24);
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Добавить правило</span>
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
                              aria-label="Удалить триггер"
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
                            setTitleTemplate(
                              `Сделка «{{deal_title}}» перешла на этап {{stage_name}}`,
                            );
                          } else if (nextType === "create_task") {
                            setTitleTemplate(`Уточнить статус по {{deal_title}}`);
                          }
                        }}
                        className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                      >
                        <option value="create_task">Создать задачу</option>
                        <option value="notify">Отправить уведомление (колокольчик)</option>
                        <option value="webhook">Вызвать исходящий Webhook</option>
                      </select>

                      {actionType === "create_task" ? (
                        <>
                          <select
                            value={taskType}
                            onChange={(e) => setTaskType(e.target.value as CrmTaskType)}
                            className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                          >
                            {CRM_TASK_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {TASK_TYPE_LABELS[t]}
                              </option>
                            ))}
                          </select>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[12px] text-zinc-500">Через</span>
                            <input
                              type="number"
                              min={0}
                              max={2160}
                              value={dueOffsetHours}
                              onChange={(e) => setDueOffsetHours(Number(e.target.value) || 0)}
                              className="h-8 w-16 rounded-lg border border-zinc-200 bg-white px-2 text-[12.5px] outline-none"
                            />
                            <span className="text-[12px] text-zinc-500">ч</span>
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
                        <option value="">Выберите исходящий вебхук…</option>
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
                        placeholder="Текст задачи или уведомления"
                        className="h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
                      />
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAddingStageId(null)}
                        className="h-8 px-2.5 text-[12px] text-zinc-500"
                      >
                        <span>Отмена</span>
                      </button>
                      <button
                        type="button"
                        disabled={saving || (actionType === "webhook" && !webhookId)}
                        onClick={() => void handleCreateTrigger(stage.id)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#cf0234] px-3 text-[12px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-50"
                      >
                        {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                        <span>Сохранить правило</span>
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {error ? <p className="text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}
    </div>
  );
}
