"use client";

import {
  Briefcase,
  Building2,
  Car,
  Check,
  Copy,
  Filter,
  GraduationCap,
  Loader2,
  MessageSquare,
  MessageSquareHeart,
  Mic,
  ShoppingBag,
  Sparkles,
  Stethoscope,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { saveAgentDirect } from "@/app/agents/actions";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { activeAccountHeader } from "@/lib/active-account";
import { DEFAULT_ACTIVE_CHANNELS, DEFAULT_CHANNEL_DELAYS } from "@/lib/agent-models";
import { AGENT_TEMPLATES, type AgentTemplate, type AgentTemplateIcon } from "@/lib/agent-templates";
import { lockBodyScroll } from "@/lib/scroll-lock";
import {
  buildVoiceTemplateCreatePayload,
  VOICE_AGENT_TEMPLATES,
  type VoiceAgentTemplate,
  type VoiceTemplateIcon,
} from "@/lib/voice/templates";

const TEXT_ICONS: Record<AgentTemplateIcon, LucideIcon> = {
  Building2,
  Filter,
  Stethoscope,
  ShoppingBag,
  MessageSquareHeart,
};

const VOICE_ICONS: Record<VoiceTemplateIcon, LucideIcon> = {
  Sparkles,
  Briefcase,
  Stethoscope,
  Building2,
  Car,
  GraduationCap,
};

type TemplateTab = "text" | "voice";

type PreviewTarget =
  | { kind: "text"; template: AgentTemplate }
  | { kind: "voice"; template: VoiceAgentTemplate };

export function AgentTemplatesDialog({
  initialTab = "text",
  onClose,
  onCreated,
}: {
  initialTab?: TemplateTab;
  onClose: () => void;
  onCreated: (agentId: string, agentType: TemplateTab) => void;
}) {
  const [activeTab, setActiveTab] = useState<TemplateTab>(initialTab);
  const [creatingId, setCreatingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const busy = creatingId !== null;

  useEffect(() => lockBodyScroll(), []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || busy) return;
      if (preview) setPreview(null);
      else onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [busy, onClose, preview]);

  async function createFromTextTemplate(template: AgentTemplate) {
    if (busy) return;
    setCreatingId(template.id);
    try {
      const result = await saveAgentDirect(templateFormData(template));
      if (!result.ok || !result.agentId) {
        toast.error(result.error || "Не удалось создать агента из шаблона.");
        return;
      }
      toast.success("Агент создан из шаблона. Замените данные в [квадратных скобках] на данные вашего бизнеса");
      onCreated(result.agentId, "text");
    } catch {
      toast.error("Не удалось создать агента из шаблона.");
    } finally {
      setCreatingId(null);
    }
  }

  async function createFromVoiceTemplate(template: VoiceAgentTemplate) {
    if (busy) return;
    setCreatingId(template.id);
    try {
      const headers = new Headers({ "Content-Type": "application/json" });
      const accountId = activeAccountHeader();
      if (accountId) headers.set("x-account-id", accountId);

      const response = await fetch("/api/voice/agents", {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify(buildVoiceTemplateCreatePayload(template)),
      });
      const data = (await response.json().catch(() => null)) as { agent?: { id: string }; error?: string } | null;
      if (!response.ok || !data?.agent?.id) {
        toast.error(data?.error || "Не удалось создать голосового агента из шаблона.");
        return;
      }
      const hasPlaceholders = template.systemPrompt.includes("[") || template.greeting.includes("[");
      toast.success(
        template.demoPreset?.enabled && !hasPlaceholders
          ? "Демо-агент создан и готов к показу! Откройте вкладку «Виджет и установка», чтобы скопировать публичную демо-ссылку."
          : "Голосовой агент создан из шаблона. Замените данные в [квадратных скобках] на данные вашего бизнеса",
      );
      onCreated(data.agent.id, "voice");
    } catch {
      toast.error("Не удалось создать голосового агента из шаблона.");
    } finally {
      setCreatingId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[75] grid place-items-center bg-black/70 p-4"
      onMouseDown={() => {
        if (!busy && !preview) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-templates-title"
        className="flex max-h-[min(46rem,calc(100dvh-2rem))] w-full max-w-[920px] flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-sm"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400">Маркетплейс</p>
            <h2 id="agent-templates-title" className="font-heading text-lg font-semibold text-white">
              Библиотека шаблонов
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <div
              role="tablist"
              aria-label="Тип шаблонов"
              className="inline-flex items-center gap-1 rounded-xl border border-gray-200 bg-neutral-100/80 p-1"
            >
              {(
                [
                  { id: "text", label: "Текстовые", count: AGENT_TEMPLATES.length, Icon: MessageSquare },
                  { id: "voice", label: "Голосовые", count: VOICE_AGENT_TEMPLATES.length, Icon: Mic },
                ] as const
              ).map(({ id, label, count, Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={busy}
                    onClick={() => setActiveTab(id)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-all ${
                      active
                        ? "bg-[#ffffff] text-gray-900 shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                        : "text-gray-600 hover:text-gray-900"
                    }`}
                  >
                    <Icon className="size-3.5" />
                    <span>{label}</span>
                    <span
                      className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[10.5px] font-semibold tabular-nums ${
                        active ? "bg-neutral-200/70 text-gray-700" : "bg-neutral-200/60 text-gray-600"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={busy}>
              Закрыть
            </Button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {activeTab === "text" ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {AGENT_TEMPLATES.map((template) => {
                const Icon = TEXT_ICONS[template.icon];
                const creating = creatingId === template.id;
                return (
                  <article
                    key={template.id}
                    className="flex flex-col gap-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-sm"
                  >
                    <div className="flex items-center gap-3">
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-zinc-800 bg-black text-zinc-200">
                        <Icon className="size-5" strokeWidth={1.75} />
                      </span>
                      <span className="rounded-full border border-zinc-800 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                        {template.category}
                      </span>
                    </div>
                    <div className="grid gap-2">
                      <h3 className="font-heading text-lg font-semibold text-white">{template.name}</h3>
                      <p className="text-sm leading-6 text-zinc-400">{template.description}</p>
                    </div>
                    <div className="mt-auto flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => setPreview({ kind: "text", template })}
                      >
                        Промпт
                      </Button>
                      <Button type="button" disabled={busy} onClick={() => void createFromTextTemplate(template)}>
                        {creating ? <Loader2 className="size-4 animate-spin" /> : null}
                        {creating ? "Создаём..." : "Создать в 1 клик"}
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {VOICE_AGENT_TEMPLATES.map((template) => {
                const Icon = VOICE_ICONS[template.icon];
                const creating = creatingId === template.id;
                return (
                  <article
                    key={template.id}
                    className="flex flex-col gap-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-sm"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-zinc-800 bg-black text-zinc-200">
                        <Icon className="size-5" strokeWidth={1.75} />
                      </span>
                      <span className="rounded-full border border-zinc-800 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                        {template.category}
                      </span>
                      <span className="ml-auto rounded-full border border-rose-500/30 bg-rose-50/90 px-2.5 py-1 text-[10px] font-semibold text-[#D10A38]">
                        Стиль: {template.recommendedStyleLabel}
                      </span>
                    </div>
                    <div className="grid gap-2">
                      <h3 className="font-heading text-lg font-semibold text-white">{template.title}</h3>
                      <p className="text-sm leading-6 text-zinc-400">{template.description}</p>
                    </div>
                    <div className="mt-auto flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => setPreview({ kind: "voice", template })}
                      >
                        Промпт
                      </Button>
                      <Button type="button" disabled={busy} onClick={() => void createFromVoiceTemplate(template)}>
                        {creating ? <Loader2 className="size-4 animate-spin" /> : null}
                        {creating ? "Создаём..." : "Создать в 1 клик"}
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {preview ? (
        <TemplatePreview
          preview={preview}
          creating={creatingId === preview.template.id}
          disabled={busy}
          onClose={() => setPreview(null)}
          onCreate={() =>
            preview.kind === "voice"
              ? void createFromVoiceTemplate(preview.template)
              : void createFromTextTemplate(preview.template)
          }
        />
      ) : null}
    </div>
  );
}

function TemplatePreview({
  preview,
  creating,
  disabled,
  onClose,
  onCreate,
}: {
  preview: PreviewTarget;
  creating: boolean;
  disabled: boolean;
  onClose: () => void;
  onCreate: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const title = preview.kind === "voice" ? preview.template.title : preview.template.name;
  const promptText = preview.kind === "voice" ? preview.template.systemPrompt : preview.template.instructions;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(promptText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      toast.success("Промпт скопирован");
    } catch {
      toast.error("Не удалось скопировать текст");
    }
  }

  return (
    <div
      className="fixed inset-0 z-[85] grid place-items-center bg-black/70 p-4"
      onMouseDown={() => {
        if (!disabled) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="template-preview-title"
        className="flex max-h-[min(42rem,calc(100dvh-2rem))] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-sm"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-5 py-4">
          <div className="min-w-0">
            <h2 id="template-preview-title" className="font-heading text-lg font-semibold text-white">
              {title}
            </h2>
            {preview.kind === "voice" ? (
              <p className="mt-0.5 text-xs text-zinc-400">
                Голос {preview.template.voicePreset.voice_name} · {preview.template.voicePreset.tts_model} · Стиль{" "}
                {preview.template.recommendedStyleLabel} · Пауза{" "}
                {(preview.template.behaviorPreset.silence_timeout_ms / 1000).toFixed(1)} сек
                {preview.template.behaviorPreset.backchanneling.enabled ? " · Поддакивание вкл." : ""}
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()} disabled={disabled}>
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "Скопировано" : "Копировать"}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={disabled}>
              Закрыть
            </Button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {preview.kind === "voice" ? (
            <div className="mb-4 rounded-xl border border-zinc-800 bg-black p-3.5">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400">Приветствие при звонке</p>
              <p className="mt-1 text-sm leading-6 text-white">{preview.template.greeting}</p>
            </div>
          ) : null}
          <pre className="whitespace-pre-wrap font-sans text-sm leading-6 text-zinc-300">{promptText}</pre>
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-zinc-800 px-5 py-3.5">
          <Button type="button" disabled={disabled} onClick={onCreate}>
            {creating ? <Loader2 className="size-4 animate-spin" /> : null}
            {creating ? "Создаём..." : "Создать агента по шаблону"}
          </Button>
        </footer>
      </div>
    </div>
  );
}

function templateFormData(template: AgentTemplate) {
  const data = new FormData();
  data.set("name", template.name);
  data.set("model", template.model);
  data.set("temperature", "0.7");
  data.set("system_prompt", template.instructions);
  data.set("active_channels", JSON.stringify(DEFAULT_ACTIVE_CHANNELS));
  data.set("channel_delays", JSON.stringify(DEFAULT_CHANNEL_DELAYS));
  data.set("human_handoff_duration", "1_hour");
  data.set("telegram_chat_id", "");
  data.set("notify_email_enabled", "false");
  data.set("notify_email_address", "");
  data.set("limit_agent_messages", "0");
  data.set("limit_client_messages", "0");
  data.set("limit_total_messages", "0");
  data.set("split_messages", template.splitMessages ? "true" : "false");
  data.set("followup_enabled", "false");
  data.set("followup_interval_hours", "24");
  data.set("followup_max_count", "2");
  data.set("followup_template", "");
  data.set("wa_instance_id", "");
  data.set("wa_api_token", "");
  data.set("wa_phone_number", "");
  return data;
}
