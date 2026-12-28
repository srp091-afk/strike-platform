"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Clock,
  Copy,
  Loader2,
  Pause,
  Play,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  Zap,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { EmailMessagePreview } from "@/components/leads/email/email-message-preview";
import { EmailSequenceEnrollmentsDrawer } from "@/components/leads/email/email-sequence-enrollments-drawer";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  renderEmailMessage,
  type EmailSenderPublicRecord,
  type EmailTemplateMode,
} from "@/lib/leads/email-marketing";
import {
  SEQUENCE_TIMEZONES,
  type EmailSequenceCrmPipelineOption,
  type EmailSequenceRecord,
  type EmailSequenceSiteOption,
  type EmailSequenceStepRecord,
  type EmailSequenceTriggerType,
  type SequenceDelayUnit,
} from "@/lib/leads/email-sequences";
import { cn } from "@/lib/utils";

const fieldClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2 text-[13px] text-neutral-900 outline-none transition-colors placeholder:text-neutral-400 hover:border-gray-300 focus:border-strike";

type DraftStep = Omit<EmailSequenceStepRecord, "id" | "sequence_id"> & {
  id: string | null;
  localKey: string;
};

function makeLocalStep(position: number, overrides?: Partial<DraftStep>): DraftStep {
  return {
    id: null,
    localKey: crypto.randomUUID(),
    position,
    delay_value: position === 0 ? 0 : 1,
    delay_unit: "days",
    subject: "",
    preheader: "",
    template_mode: "minimal",
    body_text: "",
    design_config: { accentColor: "#cf0234" },
    sent_count: 0,
    delivered_count: 0,
    opened_count: 0,
    clicked_count: 0,
    bounced_count: 0,
    failed_count: 0,
    waiting_count: 0,
    ...overrides,
  };
}

function pct(num: number, den: number): number {
  if (den <= 0) return 0;
  return Math.round((num / den) * 100);
}

export function EmailSequenceEditor({
  initial,
  senders,
  sites,
  crmPipelines,
  onBack,
  onSaved,
}: {
  initial: EmailSequenceRecord;
  senders: EmailSenderPublicRecord[];
  sites: EmailSequenceSiteOption[];
  crmPipelines: EmailSequenceCrmPipelineOption[];
  onBack: () => void;
  onSaved: (updated: EmailSequenceRecord) => void;
}) {
  const { dict } = useI18n();
  const s = dict.leadsEmail.sequences;
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const imgInputRef = useRef<HTMLInputElement | null>(null);

  const [status, setStatus] = useState(initial.status);
  const [name, setName] = useState(initial.name);
  const [senderId, setSenderId] = useState(initial.sender_id ?? "");
  const [triggerType, setTriggerType] = useState<EmailSequenceTriggerType>(initial.trigger_type);
  const [triggerConfig, setTriggerConfig] = useState(initial.trigger_config);
  const [stopConfig, setStopConfig] = useState(initial.stop_config);
  const [sendWindow, setSendWindow] = useState(initial.send_window);
  const [allowReentry, setAllowReentry] = useState(initial.allow_reentry);

  const [steps, setSteps] = useState<DraftStep[]>(() =>
    initial.steps.length > 0
      ? initial.steps.map((st, idx) => ({ ...st, position: idx, localKey: st.id || crypto.randomUUID() }))
      : [makeLocalStep(0)],
  );
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");
  const [enrollmentsOpen, setEnrollmentsOpen] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [sendingTest, setSendingTest] = useState(false);

  const safeIdx = Math.min(Math.max(0, selectedIndex), Math.max(0, steps.length - 1));
  const currentStep = steps[safeIdx] ?? steps[0];
  const selectedSender = senders.find((snd) => snd.id === senderId) ?? null;

  const selectedPipeline = useMemo(
    () => crmPipelines.find((p) => p.id === triggerConfig.pipelineId) ?? crmPipelines[0] ?? null,
    [crmPipelines, triggerConfig.pipelineId],
  );

  const renderedPreview = useMemo(
    () =>
      renderEmailMessage({
        templateMode: currentStep?.template_mode ?? "minimal",
        subject: currentStep?.subject || s.stepEmptySubject,
        preheader: currentStep?.preheader,
        bodyText: currentStep?.body_text || "Начните вводить текст письма...",
        designConfig: currentStep?.design_config,
        contact: {
          email: "alex@company.com",
          first_name: "Александр",
          last_name: "Иванов",
          company: "Acme Corp",
          site_name: sites.find((site) => site.id === triggerConfig.landingId)?.title ?? "Демо-сайт",
        },
        unsubscribeUrl: "#unsubscribe-preview",
      }),
    [currentStep, s.stepEmptySubject, sites, triggerConfig.landingId],
  );

  function markDirty() {
    setIsDirty(true);
  }

  function updateStep(index: number, patch: Partial<DraftStep>) {
    setSteps((prev) => prev.map((st, i) => (i === index ? { ...st, ...patch } : st)));
    markDirty();
  }

  function addStep() {
    const nextIdx = steps.length;
    setSteps((prev) => [...prev, makeLocalStep(nextIdx, { delay_value: nextIdx === 0 ? 0 : 1, delay_unit: "days" })]);
    setSelectedIndex(nextIdx);
    markDirty();
  }

  function duplicateStep(index: number) {
    const src = steps[index];
    if (!src) return;
    const copy = makeLocalStep(index + 1, {
      delay_value: src.delay_value,
      delay_unit: src.delay_unit,
      subject: src.subject,
      preheader: src.preheader,
      template_mode: src.template_mode,
      body_text: src.body_text,
      design_config: { ...src.design_config },
    });
    const next = [...steps];
    next.splice(index + 1, 0, copy);
    setSteps(next.map((st, i) => ({ ...st, position: i })));
    setSelectedIndex(index + 1);
    markDirty();
  }

  function removeStep(index: number) {
    if (steps.length <= 1) return;
    const next = steps.filter((_, i) => i !== index).map((st, i) => ({ ...st, position: i }));
    setSteps(next);
    setSelectedIndex(Math.max(0, Math.min(safeIdx, next.length - 1)));
    markDirty();
  }

  function moveStep(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    const tmp = next[index];
    next[index] = next[target];
    next[target] = tmp;
    setSteps(next.map((st, i) => ({ ...st, position: i })));
    setSelectedIndex(target);
    markDirty();
  }

  function formatDelayLabel(step: DraftStep): string {
    if (step.delay_value <= 0) return s.delayImmediate;
    if (step.delay_unit === "minutes") return s.delayMinutes.replace("{n}", String(step.delay_value));
    if (step.delay_unit === "hours") return s.delayHours.replace("{n}", String(step.delay_value));
    return s.delayDays.replace("{n}", String(step.delay_value));
  }

  function insertVar(token: string) {
    if (!currentStep) return;
    const el = bodyRef.current;
    if (!el) {
      updateStep(safeIdx, { body_text: `${currentStep.body_text}${token}` });
      return;
    }
    const start = el.selectionStart ?? currentStep.body_text.length;
    const end = el.selectionEnd ?? currentStep.body_text.length;
    const next = `${currentStep.body_text.slice(0, start)}${token}${currentStep.body_text.slice(end)}`;
    updateStep(safeIdx, { body_text: next });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  async function handleImageUpload(file: File) {
    if (!currentStep) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/media-library/upload", { method: "POST", body: form });
      const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !json.url) {
        toast.error(json.error ?? "Не удалось загрузить изображение.");
        return;
      }
      updateStep(safeIdx, { design_config: { ...currentStep.design_config, imageUrl: json.url } });
    } finally {
      setUploading(false);
    }
  }

  async function saveChanges(silent = false): Promise<EmailSequenceRecord | null> {
    setSaving(true);
    try {
      const res = await fetch(`/api/leads/email/sequences/${initial.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || "Новая цепочка",
          sender_id: senderId || null,
          trigger_type: triggerType,
          trigger_config: triggerConfig,
          stop_config: stopConfig,
          send_window: sendWindow,
          allow_reentry: allowReentry,
          steps: steps.map((st, idx) => ({
            id: st.id,
            position: idx,
            delay_value: st.delay_value,
            delay_unit: st.delay_unit,
            subject: st.subject,
            preheader: st.preheader,
            template_mode: st.template_mode,
            body_text: st.body_text,
            design_config: st.design_config,
          })),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { sequence?: EmailSequenceRecord; error?: string };
      if (!res.ok || !json.sequence) {
        toast.error(json.error ?? "Не удалось сохранить цепочку.");
        return null;
      }
      setSteps(
        json.sequence.steps.map((st, idx) => ({
          ...st,
          position: idx,
          localKey: st.id || crypto.randomUUID(),
        })),
      );
      setIsDirty(false);
      onSaved(json.sequence);
      if (!silent) toast.success(s.savedToast);
      return json.sequence;
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus() {
    if (togglingStatus) return;
    setTogglingStatus(true);
    try {
      if (isDirty) {
        const saved = await saveChanges(true);
        if (!saved) return;
      }
      const nextStatus = status === "active" ? "paused" : "active";
      const res = await fetch(`/api/leads/email/sequences/${initial.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = (await res.json().catch(() => ({}))) as { sequence?: EmailSequenceRecord; error?: string };
      if (!res.ok || !json.sequence) {
        toast.error(json.error ?? "Не удалось изменить статус.");
        return;
      }
      setStatus(json.sequence.status);
      onSaved(json.sequence);
      toast.success(s.statusUpdatedToast);
    } finally {
      setTogglingStatus(false);
    }
  }

  async function handleSendTestStep() {
    if (!currentStep) return;
    setSendingTest(true);
    try {
      const res = await fetch(`/api/leads/email/sequences/${initial.id}/test-step`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toEmail: testEmail.trim(),
          stepIndex: safeIdx,
          stepOverride: {
            subject: currentStep.subject,
            preheader: currentStep.preheader,
            template_mode: currentStep.template_mode,
            body_text: currentStep.body_text,
            design_config: currentStep.design_config,
          },
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось отправить тест.");
        return;
      }
      toast.success(s.testSentToast);
      setTestOpen(false);
    } finally {
      setSendingTest(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Sticky header bar */}
      <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-[#ffffff]/95 px-4 py-3 shadow-[0_2px_8px_rgba(16,24,40,0.06)] backdrop-blur-xs">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-600 hover:bg-neutral-50"
          >
            <ArrowLeft className="size-3.5" />
            {s.back}
          </button>
          <input
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              markDirty();
            }}
            placeholder={s.namePlaceholder}
            className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-[16px] font-semibold text-neutral-900 outline-none hover:border-gray-200 focus:border-strike"
          />
          <span
            className={cn(
              "hidden shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium sm:inline-flex",
              status === "active"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : status === "paused"
                  ? "border-amber-200 bg-amber-50 text-amber-800"
                  : "border-gray-200 bg-neutral-100 text-neutral-600",
            )}
          >
            {s.statuses[status]}
          </span>
          {isDirty ? (
            <span className="hidden text-[11px] font-medium text-amber-700 md:inline">
              {s.unsaved}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setEnrollmentsOpen(true)}
            className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700"
          >
            <Users className="mr-1.5 size-3.5" />
            {s.participants} ({initial.active_count ?? 0})
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={togglingStatus}
            onClick={() => void handleToggleStatus()}
            className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700"
          >
            {togglingStatus ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            ) : status === "active" ? (
              <Pause className="mr-1.5 size-3.5" />
            ) : (
              <Play className="mr-1.5 size-3.5" />
            )}
            {status === "active" ? s.pause : s.activate}
          </Button>
          <Button
            type="button"
            disabled={saving}
            onClick={() => void saveChanges()}
            className="h-9 rounded-xl border border-strike bg-strike px-4 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
          >
            {saving ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
            {saving ? s.saving : s.save}
          </Button>
        </div>
      </div>

      {/* Main 2-column layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Vertical Timeline */}
        <div className="space-y-0 lg:col-span-5">
          {/* Trigger Card */}
          <div className="rounded-2xl border border-gray-200 bg-[#ffffff] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex items-center gap-2">
              <div className="flex size-7 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600">
                <Zap className="size-3.5" />
              </div>
              <p className="text-[12.5px] font-semibold text-neutral-900">{s.triggerCardTitle}</p>
            </div>
            <div className="mt-3 space-y-2.5">
              <select
                value={triggerType}
                onChange={(e) => {
                  setTriggerType(e.target.value as EmailSequenceTriggerType);
                  markDirty();
                }}
                className={fieldClass}
              >
                <option value="site_form">{s.triggers.site_form}</option>
                <option value="crm_stage_changed">{s.triggers.crm_stage_changed}</option>
                <option value="tag_added">{s.triggers.tag_added}</option>
                <option value="new_contact">{s.triggers.new_contact}</option>
                <option value="manual">{s.triggers.manual}</option>
              </select>

              {triggerType === "site_form" ? (
                <select
                  value={triggerConfig.landingId ?? ""}
                  onChange={(e) => {
                    setTriggerConfig({ ...triggerConfig, landingId: e.target.value || null });
                    markDirty();
                  }}
                  className={fieldClass}
                >
                  <option value="">{s.anySite}</option>
                  {sites.map((site) => (
                    <option key={site.id} value={site.id}>
                      {site.title} ({site.kind})
                    </option>
                  ))}
                </select>
              ) : null}

              {triggerType === "crm_stage_changed" ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <select
                    value={triggerConfig.pipelineId ?? ""}
                    onChange={(e) => {
                      setTriggerConfig({ ...triggerConfig, pipelineId: e.target.value || null, stageId: null });
                      markDirty();
                    }}
                    className={fieldClass}
                  >
                    <option value="">{s.pipelineLabel}...</option>
                    {crmPipelines.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  <select
                    value={triggerConfig.stageId ?? ""}
                    onChange={(e) => {
                      setTriggerConfig({
                        ...triggerConfig,
                        pipelineId: selectedPipeline?.id ?? triggerConfig.pipelineId ?? null,
                        stageId: e.target.value || null,
                      });
                      markDirty();
                    }}
                    className={fieldClass}
                  >
                    <option value="">{s.stageLabel}...</option>
                    {(selectedPipeline?.stages ?? []).map((st) => (
                      <option key={st.id} value={st.id}>{st.name}</option>
                    ))}
                  </select>
                </div>
              ) : null}

              {triggerType === "tag_added" ? (
                <input
                  type="text"
                  value={triggerConfig.tag ?? ""}
                  onChange={(e) => {
                    setTriggerConfig({ ...triggerConfig, tag: e.target.value });
                    markDirty();
                  }}
                  placeholder={s.tagPlaceholder}
                  className={fieldClass}
                />
              ) : null}

              <p className="text-[11.5px] leading-relaxed text-neutral-500">
                {s.triggerHints[triggerType]}
              </p>
            </div>
          </div>

          {/* Steps connected with vertical line */}
          {steps.map((step, idx) => {
            const isSelected = idx === safeIdx;
            return (
              <div key={step.localKey} className="flex flex-col items-center">
                <div className="flex flex-col items-center py-1">
                  <div className="h-3 w-px bg-gray-300" />
                  <span className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-neutral-50 px-2.5 py-0.5 text-[11px] font-medium text-neutral-600">
                    <Clock className="size-3" />
                    {formatDelayLabel(step)}
                  </span>
                  <div className="h-3 w-px bg-gray-300" />
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedIndex(idx)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") setSelectedIndex(idx);
                  }}
                  className={cn(
                    "w-full cursor-pointer rounded-2xl border p-4 text-left transition-all",
                    isSelected
                      ? "border-rose-500 bg-rose-50/40 shadow-[0_1px_4px_rgba(207,2,52,0.08)]"
                      : "border-gray-200 bg-[#ffffff] hover:border-gray-300",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11.5px] font-semibold uppercase tracking-wide text-neutral-500">
                          {s.stepLabel.replace("{n}", String(idx + 1))}
                        </span>
                        <span className="rounded-md border border-gray-200 bg-[#ffffff] px-1.5 py-0.5 text-[10px] font-medium text-neutral-600">
                          {step.template_mode === "branded" ? s.stepFormatBranded : s.stepFormatMinimal}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-[13.5px] font-semibold text-neutral-900">
                        {step.subject.trim() || s.stepEmptySubject}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <button type="button" disabled={idx === 0} onClick={() => moveStep(idx, -1)} className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-30" aria-label="Up">
                        <ArrowUp className="size-3.5" />
                      </button>
                      <button type="button" disabled={idx === steps.length - 1} onClick={() => moveStep(idx, 1)} className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-30" aria-label="Down">
                        <ArrowDown className="size-3.5" />
                      </button>
                      <button type="button" onClick={() => duplicateStep(idx)} className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700" aria-label="Duplicate">
                        <Copy className="size-3.5" />
                      </button>
                      <button type="button" disabled={steps.length <= 1} onClick={() => removeStep(idx)} className="rounded p-1 text-neutral-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30" aria-label="Delete">
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] tabular-nums text-neutral-500">
                    <span>{s.stepStatSent.replace("{count}", String(step.sent_count))}</span>
                    <span>{s.stepStatOpens.replace("{pct}", String(pct(step.opened_count, step.sent_count)))}</span>
                    <span>{s.stepStatClicks.replace("{pct}", String(pct(step.clicked_count, step.sent_count)))}</span>
                    <span>{s.stepStatWaiting.replace("{count}", String(step.waiting_count ?? 0))}</span>
                  </div>
                </div>
              </div>
            );
          })}

          <div className="flex flex-col items-center py-2">
            <div className="h-3 w-px bg-gray-300" />
            <Button
              type="button"
              variant="outline"
              onClick={addStep}
              className="mt-1 h-9 rounded-xl border-dashed border-gray-300 bg-[#ffffff] px-4 text-xs font-medium text-neutral-700 hover:border-neutral-400 hover:bg-neutral-50"
            >
              <Plus className="mr-1.5 size-3.5" />
              {s.addStep}
            </Button>
            <div className="mt-1 h-3 w-px bg-gray-300" />
          </div>

          {/* Sender & Stop Rules Card */}
          <div className="space-y-3.5 rounded-2xl border border-gray-200 bg-[#ffffff] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex items-center gap-2">
              <div className="flex size-7 items-center justify-center rounded-lg border border-gray-200 bg-neutral-50 text-neutral-700">
                <ShieldCheck className="size-3.5" />
              </div>
              <p className="text-[12.5px] font-semibold text-neutral-900">{s.rulesCardTitle}</p>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                {s.senderLabel}
              </label>
              <select
                value={senderId}
                onChange={(e) => {
                  setSenderId(e.target.value);
                  markDirty();
                }}
                className={fieldClass}
              >
                <option value="">{s.senderNone}</option>
                {senders.map((snd) => (
                  <option key={snd.id} value={snd.id}>
                    {snd.name} &lt;{snd.from_email}&gt; · {snd.kind === "smtp" ? "SMTP" : "API"} · {snd.daily_limit}/d
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-[12.5px] text-neutral-700">{s.stopWonLost}</span>
              <Switch
                checked={stopConfig.stopOnCrmWonLost}
                onCheckedChange={(checked) => {
                  setStopConfig({ ...stopConfig, stopOnCrmWonLost: checked });
                  markDirty();
                }}
              />
            </div>

            <div className="space-y-2 border-t border-gray-100 pt-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[12.5px] text-neutral-700">{s.sendWindowToggle}</span>
                <Switch
                  checked={sendWindow.enabled}
                  onCheckedChange={(checked) => {
                    setSendWindow({ ...sendWindow, enabled: checked });
                    markDirty();
                  }}
                />
              </div>
              {sendWindow.enabled ? (
                <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-3">
                  <select
                    value={sendWindow.startHour}
                    onChange={(e) => {
                      setSendWindow({ ...sendWindow, startHour: Number(e.target.value) });
                      markDirty();
                    }}
                    className={fieldClass}
                  >
                    {Array.from({ length: 23 }, (_, h) => (
                      <option key={h} value={h}>{s.sendWindowFrom} {String(h).padStart(2, "0")}:00</option>
                    ))}
                  </select>
                  <select
                    value={sendWindow.endHour}
                    onChange={(e) => {
                      setSendWindow({ ...sendWindow, endHour: Number(e.target.value) });
                      markDirty();
                    }}
                    className={fieldClass}
                  >
                    {Array.from({ length: 23 }, (_, idx) => idx + 1).map((h) => (
                      <option key={h} value={h}>{s.sendWindowTo} {String(h).padStart(2, "0")}:00</option>
                    ))}
                  </select>
                  <select
                    value={sendWindow.timezone}
                    onChange={(e) => {
                      setSendWindow({ ...sendWindow, timezone: e.target.value });
                      markDirty();
                    }}
                    className={cn(fieldClass, "col-span-2 sm:col-span-1")}
                  >
                    {SEQUENCE_TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>{tz}</option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-gray-100 pt-3">
              <span className="text-[12.5px] text-neutral-700">{s.allowReentry}</span>
              <Switch
                checked={allowReentry}
                onCheckedChange={(checked) => {
                  setAllowReentry(checked);
                  markDirty();
                }}
              />
            </div>
          </div>
        </div>

        {/* Right: Sticky Step Editor + Live Preview */}
        {currentStep ? (
          <div className="space-y-4 lg:col-span-7">
            <div className="sticky top-[74px] space-y-4">
              <div className="space-y-3.5 rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[15px] font-semibold text-neutral-900">
                    {s.stepLabel.replace("{n}", String(safeIdx + 1))}
                  </h3>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setTestOpen(true)}
                    className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700"
                  >
                    <Send className="mr-1.5 size-3" />
                    {s.sendTestStep}
                  </Button>
                </div>

                {/* Delay */}
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                    {s.delayLabel}
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      value={currentStep.delay_value}
                      onChange={(e) => updateStep(safeIdx, { delay_value: Math.max(0, Number(e.target.value) || 0) })}
                      className={cn(fieldClass, "w-24")}
                    />
                    <select
                      value={currentStep.delay_unit}
                      onChange={(e) => updateStep(safeIdx, { delay_unit: e.target.value as SequenceDelayUnit })}
                      className={cn(fieldClass, "w-32")}
                    >
                      <option value="minutes">{s.delayUnits.minutes}</option>
                      <option value="hours">{s.delayUnits.hours}</option>
                      <option value="days">{s.delayUnits.days}</option>
                    </select>
                    <div className="flex flex-wrap gap-1">
                      {(
                        [
                          [s.presetNow, 0, "days"],
                          [s.preset1h, 1, "hours"],
                          [s.preset1d, 1, "days"],
                          [s.preset2d, 2, "days"],
                          [s.preset3d, 3, "days"],
                        ] as const
                      ).map(([label, val, unit]) => (
                        <button
                          key={label}
                          type="button"
                          onClick={() => updateStep(safeIdx, { delay_value: val, delay_unit: unit })}
                          className="h-8 rounded-lg border border-gray-200 bg-neutral-50 px-2.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                      {dict.leadsEmail.editor.subjectLabel}
                    </label>
                    <input
                      type="text"
                      value={currentStep.subject}
                      onChange={(e) => updateStep(safeIdx, { subject: e.target.value })}
                      placeholder={dict.leadsEmail.editor.subjectPlaceholder}
                      className={fieldClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                      {dict.leadsEmail.editor.preheaderLabel}
                    </label>
                    <input
                      type="text"
                      value={currentStep.preheader}
                      onChange={(e) => updateStep(safeIdx, { preheader: e.target.value })}
                      placeholder={dict.leadsEmail.editor.preheaderPlaceholder}
                      className={fieldClass}
                    />
                  </div>
                </div>

                {/* Format toggle */}
                <div className="inline-flex rounded-xl border border-gray-200 bg-neutral-100/80 p-1">
                  {(
                    [
                      ["minimal", dict.leadsEmail.editor.modeMinimal],
                      ["branded", dict.leadsEmail.editor.modeBranded],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => updateStep(safeIdx, { template_mode: mode as EmailTemplateMode })}
                      className={cn(
                        "h-8 rounded-lg px-3 text-xs font-medium",
                        currentStep.template_mode === mode
                          ? "bg-[#ffffff] text-neutral-900 shadow-xs"
                          : "text-neutral-600",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {currentStep.template_mode === "branded" ? (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <input
                      type="text"
                      value={currentStep.design_config.headline ?? ""}
                      onChange={(e) => updateStep(safeIdx, { design_config: { ...currentStep.design_config, headline: e.target.value } })}
                      placeholder={dict.leadsEmail.editor.designHeadlineLabel}
                      className={cn(fieldClass, "sm:col-span-2")}
                    />
                    <input
                      type="url"
                      value={currentStep.design_config.logoUrl ?? ""}
                      onChange={(e) => updateStep(safeIdx, { design_config: { ...currentStep.design_config, logoUrl: e.target.value } })}
                      placeholder={dict.leadsEmail.editor.designLogoLabel}
                      className={fieldClass}
                    />
                    <div className="flex items-center gap-1.5">
                      <input
                        type="url"
                        value={currentStep.design_config.imageUrl ?? ""}
                        onChange={(e) => updateStep(safeIdx, { design_config: { ...currentStep.design_config, imageUrl: e.target.value } })}
                        placeholder={dict.leadsEmail.editor.designImageLabel}
                        className={fieldClass}
                      />
                      <input
                        ref={imgInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleImageUpload(f);
                          e.target.value = "";
                        }}
                      />
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        disabled={uploading}
                        onClick={() => imgInputRef.current?.click()}
                        className="size-9 shrink-0 border-gray-200 bg-[#ffffff]"
                      >
                        {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
                      </Button>
                    </div>
                    <input
                      type="text"
                      value={currentStep.design_config.ctaText ?? ""}
                      onChange={(e) => updateStep(safeIdx, { design_config: { ...currentStep.design_config, ctaText: e.target.value } })}
                      placeholder={dict.leadsEmail.editor.designCtaTextLabel}
                      className={fieldClass}
                    />
                    <input
                      type="url"
                      value={currentStep.design_config.ctaUrl ?? ""}
                      onChange={(e) => updateStep(safeIdx, { design_config: { ...currentStep.design_config, ctaUrl: e.target.value } })}
                      placeholder={dict.leadsEmail.editor.designCtaUrlLabel}
                      className={fieldClass}
                    />
                  </div>
                ) : null}

                <textarea
                  ref={bodyRef}
                  rows={6}
                  value={currentStep.body_text}
                  onChange={(e) => updateStep(safeIdx, { body_text: e.target.value })}
                  placeholder={dict.leadsEmail.editor.bodyPlaceholder}
                  className={cn(fieldClass, "resize-y leading-6")}
                />

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11.5px] text-neutral-500">{dict.leadsEmail.editor.varsPrefix}</span>
                  {[
                    [dict.leadsEmail.editor.varFirstName, "{{first_name}}"],
                    [dict.leadsEmail.editor.varName, "{{name}}"],
                    [dict.leadsEmail.editor.varCompany, "{{company}}"],
                    [dict.leadsEmail.editor.varEmail, "{{email}}"],
                    [s.varSiteName, "{{site_name}}"],
                  ].map(([label, token]) => (
                    <button
                      key={token}
                      type="button"
                      onClick={() => insertVar(token)}
                      className="rounded-lg border border-gray-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <EmailMessagePreview
                device={previewDevice}
                onDeviceChange={setPreviewDevice}
                fromLabel={selectedSender ? `${selectedSender.name} <${selectedSender.from_email}>` : "sender@domain.com"}
                subject={renderedPreview.subject}
                html={renderedPreview.html}
                heightClass="h-[380px]"
              />
            </div>
          </div>
        ) : null}
      </div>

      {enrollmentsOpen ? (
        <EmailSequenceEnrollmentsDrawer
          sequenceId={initial.id}
          sequenceName={name || initial.name}
          onClose={() => setEnrollmentsOpen(false)}
          onChanged={() => void saveChanges(true)}
        />
      ) : null}

      {testOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl">
            <h3 className="text-[17px] font-semibold text-neutral-900">{s.testStepModalTitle}</h3>
            <input
              type="email"
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              placeholder="you@domain.com"
              className={fieldClass}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setTestOpen(false)} className="border-gray-200 bg-[#ffffff] text-neutral-700">
                {dict.leadsEmail.editor.cancel}
              </Button>
              <Button
                type="button"
                disabled={sendingTest}
                onClick={() => void handleSendTestStep()}
                className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              >
                {sendingTest ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {dict.leadsEmail.editor.testSendAction}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
