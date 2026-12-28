"use client";

import {
  ArrowLeft,
  CalendarClock,
  Loader2,
  Monitor,
  Send,
  Smartphone,
  Upload,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import {
  normalizeEmailTags,
  renderEmailMessage,
  validateEmailBroadcastContent,
  type EmailAudienceFilter,
  type EmailBroadcastRecord,
  type EmailDesignConfig,
  type EmailSenderPublicRecord,
  type EmailTemplateMode,
} from "@/lib/leads/email-marketing";
import { cn } from "@/lib/utils";

const fieldClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3.5 py-2 text-sm text-neutral-900 outline-none placeholder:text-neutral-400 hover:border-gray-300 focus:border-strike disabled:bg-neutral-50 disabled:text-neutral-500";

function toDateTimeLocal(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function EmailBroadcastEditor({
  senders,
  initial,
  onBack,
  onSaved,
}: {
  senders: EmailSenderPublicRecord[];
  initial: EmailBroadcastRecord | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  const { dict } = useI18n();
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const imgInputRef = useRef<HTMLInputElement | null>(null);

  const defaultSender = senders.find((s) => s.is_default && s.status === "active") ?? senders.find((s) => s.status === "active") ?? senders[0];
  const [broadcastId, setBroadcastId] = useState<string | null>(initial?.id ?? null);
  const [status, setStatus] = useState<EmailBroadcastRecord["status"]>(initial?.status ?? "draft");
  const [name, setName] = useState(initial?.name ?? "");
  const [senderId, setSenderId] = useState(initial?.sender_id ?? defaultSender?.id ?? "");
  const [subject, setSubject] = useState(initial?.subject ?? "");
  const [preheader, setPreheader] = useState(initial?.preheader ?? "");
  const [templateMode, setTemplateMode] = useState<EmailTemplateMode>(initial?.template_mode ?? "minimal");
  const [bodyText, setBodyText] = useState(initial?.body_text ?? "");
  const [design, setDesign] = useState<EmailDesignConfig>(initial?.design_config ?? { accentColor: "#cf0234" });

  const [audienceMode, setAudienceMode] = useState<EmailAudienceFilter["mode"]>(initial?.audience_filter.mode ?? "all");
  const [tagsInput, setTagsInput] = useState((initial?.audience_filter.tags ?? []).join(", "));
  const [sourceFilter, setSourceFilter] = useState<string>(initial?.audience_filter.source ?? "csv");
  const [scheduleMode, setScheduleMode] = useState<"now" | "scheduled">(initial?.scheduled_at ? "scheduled" : "now");
  const [scheduledLocal, setScheduledLocal] = useState(toDateTimeLocal(initial?.scheduled_at ?? null));
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");

  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [launching, setLaunching] = useState(false);

  const isLocked = status === "sending" || status === "completed";
  const selectedSender = senders.find((s) => s.id === senderId) ?? null;

  const audienceFilter: EmailAudienceFilter = useMemo(() => {
    if (audienceMode === "tags") return { mode: "tags", tags: normalizeEmailTags(tagsInput) };
    if (audienceMode === "source") {
      return { mode: "source", source: sourceFilter as EmailAudienceFilter["source"] };
    }
    return { mode: "all" };
  }, [audienceMode, tagsInput, sourceFilter]);

  const [audienceStats, setAudienceStats] = useState({ count: 0, excludedCount: 0 });
  useEffect(() => {
    let active = true;
    const t = window.setTimeout(async () => {
      try {
        const res = await fetch("/api/leads/email/audience-preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ audienceFilter }),
        });
        if (!res.ok || !active) return;
        const json = (await res.json()) as { count: number; excludedCount: number };
        if (active) setAudienceStats(json);
      } catch {
        // Ignore transient preview error
      }
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [audienceFilter]);

  const renderedPreview = useMemo(
    () =>
      renderEmailMessage({
        templateMode,
        subject: subject || "Тема письма",
        preheader,
        bodyText: bodyText || "Начните вводить текст письма, чтобы увидеть предпросмотр...",
        designConfig: design,
        contact: {
          email: "alex@company.com",
          first_name: "Александр",
          last_name: "Иванов",
          company: "Acme Corp",
        },
        unsubscribeUrl: "#unsubscribe-preview",
      }),
    [templateMode, subject, preheader, bodyText, design],
  );

  function insertVar(token: string) {
    const el = bodyRef.current;
    if (!el || isLocked) {
      setBodyText((p) => `${p}${token}`);
      return;
    }
    const start = el.selectionStart ?? bodyText.length;
    const end = el.selectionEnd ?? bodyText.length;
    setBodyText(`${bodyText.slice(0, start)}${token}${bodyText.slice(end)}`);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  async function handleImageUpload(file: File) {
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
      setDesign((prev) => ({ ...prev, imageUrl: json.url }));
    } finally {
      setUploading(false);
    }
  }

  async function saveDraftInternal(): Promise<EmailBroadcastRecord | null> {
    const url = broadcastId ? `/api/leads/email/broadcasts/${broadcastId}` : "/api/leads/email/broadcasts";
    const res = await fetch(url, {
      method: broadcastId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sender_id: senderId || null,
        name: name.trim() || "Новая рассылка",
        subject,
        preheader,
        template_mode: templateMode,
        body_text: bodyText,
        design_config: design,
        audience_filter: audienceFilter,
        scheduled_at: scheduleMode === "scheduled" && scheduledLocal ? new Date(scheduledLocal).toISOString() : null,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { broadcast?: EmailBroadcastRecord; error?: string };
    if (!res.ok || !json.broadcast) {
      toast.error(json.error ?? "Не удалось сохранить черновик.");
      return null;
    }
    setBroadcastId(json.broadcast.id);
    setStatus(json.broadcast.status);
    onSaved();
    return json.broadcast;
  }

  async function handleSaveDraft() {
    if (isLocked || saving) return;
    setSaving(true);
    try {
      const saved = await saveDraftInternal();
      if (saved) toast.success(dict.leadsEmail.editor.savedToast);
    } finally {
      setSaving(false);
    }
  }

  async function handleSendTest() {
    setSendingTest(true);
    try {
      const saved = isLocked && broadcastId ? ({ id: broadcastId } as EmailBroadcastRecord) : await saveDraftInternal();
      if (!saved) return;
      const res = await fetch(`/api/leads/email/broadcasts/${saved.id}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toEmail: testEmail.trim() }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось отправить тест.");
        return;
      }
      toast.success(dict.leadsEmail.editor.testSentToast);
      setTestOpen(false);
    } finally {
      setSendingTest(false);
    }
  }

  function requestLaunch() {
    if (!senderId) {
      toast.error("Выберите отправителя.");
      return;
    }
    const check = validateEmailBroadcastContent({ subject, body_text: bodyText, template_mode: templateMode, design_config: design });
    if (!check.ok) {
      toast.error(check.error);
      return;
    }
    setConfirmOpen(true);
  }

  async function confirmLaunch() {
    setLaunching(true);
    try {
      const saved = await saveDraftInternal();
      if (!saved) return;
      const res = await fetch(`/api/leads/email/broadcasts/${saved.id}/launch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scheduledAt: scheduleMode === "scheduled" && scheduledLocal ? new Date(scheduledLocal).toISOString() : undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { total?: number; error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось запустить рассылку.");
        return;
      }
      toast.success(
        (scheduleMode === "scheduled" ? dict.leadsEmail.editor.scheduledToast : dict.leadsEmail.editor.launchedToast).replace(
          "{count}",
          String(json.total ?? audienceStats.count),
        ),
      );
      setConfirmOpen(false);
      onSaved();
      onBack();
    } finally {
      setLaunching(false);
    }
  }

  const smtpOverQuota =
    selectedSender && selectedSender.kind === "smtp" && audienceStats.count > selectedSender.remaining_today;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-neutral-600 hover:bg-neutral-50"
          >
            <ArrowLeft className="size-3.5" />
            {dict.leadsEmail.editor.back}
          </button>
          <h2 className="font-sans text-[18px] font-semibold text-neutral-900">
            {broadcastId ? dict.leadsEmail.editor.editTitle : dict.leadsEmail.editor.newTitle}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setTestOpen(true)}
            className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700"
          >
            {dict.leadsEmail.editor.sendTest}
          </Button>
          {!isLocked ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => void handleSaveDraft()}
                className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-neutral-700"
              >
                {saving ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {saving ? dict.leadsEmail.editor.saving : dict.leadsEmail.editor.saveDraft}
              </Button>
              <Button
                type="button"
                onClick={requestLaunch}
                className="h-9 rounded-xl border border-strike bg-strike px-4 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              >
                <Send className="mr-1.5 size-3.5" />
                {dict.leadsEmail.editor.launchButton}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {isLocked ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[13px] text-amber-800">
          {dict.leadsEmail.editor.lockedNote}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: editor */}
        <div className="space-y-4 lg:col-span-6">
          <div className="space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {dict.leadsEmail.editor.nameLabel}
              </label>
              <input type="text" disabled={isLocked} value={name} onChange={(e) => setName(e.target.value)} placeholder={dict.leadsEmail.editor.namePlaceholder} className={cn(fieldClass, "mt-1.5")} />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {dict.leadsEmail.editor.senderLabel}
              </label>
              <select disabled={isLocked} value={senderId} onChange={(e) => setSenderId(e.target.value)} className={cn(fieldClass, "mt-1.5")}>
                <option value="">{dict.leadsEmail.editor.senderPlaceholder}</option>
                {senders.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} &lt;{s.from_email}&gt; · {s.kind === "smtp" ? "SMTP" : "API"} ·{" "}
                    {dict.leadsEmail.editor.senderRemaining.replace("{count}", String(s.remaining_today))}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {dict.leadsEmail.editor.subjectLabel}
              </label>
              <input type="text" disabled={isLocked} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={dict.leadsEmail.editor.subjectPlaceholder} className={cn(fieldClass, "mt-1.5")} />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {dict.leadsEmail.editor.preheaderLabel}
              </label>
              <input type="text" disabled={isLocked} value={preheader} onChange={(e) => setPreheader(e.target.value)} placeholder={dict.leadsEmail.editor.preheaderPlaceholder} className={cn(fieldClass, "mt-1.5")} />
            </div>
          </div>

          {/* Audience */}
          <div className="space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{dict.leadsEmail.editor.audienceTitle}</p>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-medium tabular-nums text-emerald-700">
                <Users className="size-3.5" />
                {dict.leadsEmail.editor.audienceCount.replace("{count}", String(audienceStats.count))}
                {audienceStats.excludedCount > 0
                  ? ` · ${dict.leadsEmail.editor.audienceExcluded.replace("{count}", String(audienceStats.excludedCount))}`
                  : ""}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["all", dict.leadsEmail.editor.audienceModes.all],
                  ["tags", dict.leadsEmail.editor.audienceModes.tags],
                  ["source", dict.leadsEmail.editor.audienceModes.source],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  disabled={isLocked}
                  onClick={() => setAudienceMode(m)}
                  className={cn(
                    "h-8 rounded-full border px-3 text-xs font-medium",
                    audienceMode === m
                      ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                      : "border-gray-200 bg-[#ffffff] text-neutral-600",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {audienceMode === "tags" ? (
              <input type="text" disabled={isLocked} value={tagsInput} onChange={(e) => setTagsInput(e.target.value)} placeholder="vip, quiz" className={fieldClass} />
            ) : null}
            {audienceMode === "source" ? (
              <select disabled={isLocked} value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className={fieldClass}>
                <option value="csv">CSV / XLSX</option>
                <option value="crm_sync">CRM</option>
                <option value="manual">Manual</option>
                <option value="site_form">Site / Quiz</option>
                <option value="backfill">Backfill</option>
              </select>
            ) : null}
          </div>

          {/* Format & Body */}
          <div className="space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{dict.leadsEmail.editor.modeLabel}</p>
            <div className="inline-flex rounded-xl border border-gray-200 bg-neutral-100/80 p-1">
              <button
                type="button"
                disabled={isLocked}
                onClick={() => setTemplateMode("minimal")}
                className={cn(
                  "h-8 rounded-lg px-3 text-xs font-medium",
                  templateMode === "minimal" ? "bg-[#ffffff] text-neutral-900 shadow-xs" : "text-neutral-600",
                )}
              >
                {dict.leadsEmail.editor.modeMinimal}
              </button>
              <button
                type="button"
                disabled={isLocked}
                onClick={() => setTemplateMode("branded")}
                className={cn(
                  "h-8 rounded-lg px-3 text-xs font-medium",
                  templateMode === "branded" ? "bg-[#ffffff] text-neutral-900 shadow-xs" : "text-neutral-600",
                )}
              >
                {dict.leadsEmail.editor.modeBranded}
              </button>
            </div>

            {templateMode === "branded" ? (
              <div className="grid gap-2.5 sm:grid-cols-2">
                <input type="text" disabled={isLocked} value={design.headline ?? ""} onChange={(e) => setDesign({ ...design, headline: e.target.value })} placeholder={dict.leadsEmail.editor.designHeadlineLabel} className={cn(fieldClass, "sm:col-span-2")} />
                <input type="url" disabled={isLocked} value={design.logoUrl ?? ""} onChange={(e) => setDesign({ ...design, logoUrl: e.target.value })} placeholder={dict.leadsEmail.editor.designLogoLabel} className={fieldClass} />
                <div className="flex items-center gap-1.5">
                  <input type="url" disabled={isLocked} value={design.imageUrl ?? ""} onChange={(e) => setDesign({ ...design, imageUrl: e.target.value })} placeholder={dict.leadsEmail.editor.designImageLabel} className={fieldClass} />
                  <input ref={imgInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleImageUpload(f); e.target.value = ""; }} />
                  <Button type="button" size="icon" variant="outline" disabled={uploading || isLocked} onClick={() => imgInputRef.current?.click()} className="size-9 shrink-0 border-gray-200 bg-[#ffffff]">
                    {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
                  </Button>
                </div>
                <input type="text" disabled={isLocked} value={design.ctaText ?? ""} onChange={(e) => setDesign({ ...design, ctaText: e.target.value })} placeholder={dict.leadsEmail.editor.designCtaTextLabel} className={fieldClass} />
                <input type="url" disabled={isLocked} value={design.ctaUrl ?? ""} onChange={(e) => setDesign({ ...design, ctaUrl: e.target.value })} placeholder={dict.leadsEmail.editor.designCtaUrlLabel} className={fieldClass} />
                <div className="flex items-center gap-2">
                  <span className="text-xs text-neutral-500">{dict.leadsEmail.editor.designAccentLabel}</span>
                  <input type="color" disabled={isLocked} value={design.accentColor ?? "#cf0234"} onChange={(e) => setDesign({ ...design, accentColor: e.target.value })} className="h-8 w-10 cursor-pointer rounded border border-gray-200" />
                </div>
                <input type="text" disabled={isLocked} value={design.footerText ?? ""} onChange={(e) => setDesign({ ...design, footerText: e.target.value })} placeholder={dict.leadsEmail.editor.designFooterLabel} className={fieldClass} />
              </div>
            ) : null}

            <textarea ref={bodyRef} rows={7} disabled={isLocked} value={bodyText} onChange={(e) => setBodyText(e.target.value)} placeholder={dict.leadsEmail.editor.bodyPlaceholder} className={cn(fieldClass, "resize-y leading-6")} />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11.5px] text-neutral-500">{dict.leadsEmail.editor.varsPrefix}</span>
              {[
                [dict.leadsEmail.editor.varFirstName, "{{first_name}}"],
                [dict.leadsEmail.editor.varName, "{{name}}"],
                [dict.leadsEmail.editor.varCompany, "{{company}}"],
                [dict.leadsEmail.editor.varEmail, "{{email}}"],
              ].map(([label, token]) => (
                <button key={token} type="button" disabled={isLocked} onClick={() => insertVar(token)} className="rounded-lg border border-gray-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100">
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Schedule */}
          <div className="space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{dict.leadsEmail.editor.scheduleLabel}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={isLocked} onClick={() => setScheduleMode("now")} className={cn("inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium", scheduleMode === "now" ? "border-neutral-900 bg-neutral-900 text-[#ffffff]" : "border-gray-200 bg-[#ffffff] text-neutral-600")}>
                <Send className="size-3" />
                {dict.leadsEmail.editor.launchNow}
              </button>
              <button type="button" disabled={isLocked} onClick={() => setScheduleMode("scheduled")} className={cn("inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium", scheduleMode === "scheduled" ? "border-neutral-900 bg-neutral-900 text-[#ffffff]" : "border-gray-200 bg-[#ffffff] text-neutral-600")}>
                <CalendarClock className="size-3" />
                {dict.leadsEmail.editor.launchScheduled}
              </button>
            </div>
            {scheduleMode === "scheduled" ? (
              <input type="datetime-local" disabled={isLocked} value={scheduledLocal} onChange={(e) => setScheduledLocal(e.target.value)} className={cn(fieldClass, "max-w-xs")} />
            ) : null}
          </div>
        </div>

        {/* Right: sandboxed Desktop / Mobile iframe preview */}
        <div className="lg:col-span-6">
          <div className="sticky top-6 rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{dict.leadsEmail.editor.previewTitle}</p>
              <div className="inline-flex rounded-lg border border-gray-200 bg-neutral-100 p-0.5">
                <button type="button" onClick={() => setPreviewDevice("desktop")} className={cn("inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium", previewDevice === "desktop" ? "bg-[#ffffff] text-neutral-900 shadow-xs" : "text-neutral-500")}>
                  <Monitor className="size-3.5" />
                  {dict.leadsEmail.editor.previewDesktop}
                </button>
                <button type="button" onClick={() => setPreviewDevice("mobile")} className={cn("inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium", previewDevice === "mobile" ? "bg-[#ffffff] text-neutral-900 shadow-xs" : "text-neutral-500")}>
                  <Smartphone className="size-3.5" />
                  {dict.leadsEmail.editor.previewMobile}
                </button>
              </div>
            </div>

            <div className={cn("mx-auto mt-4 overflow-hidden rounded-xl border border-gray-200 bg-[#ffffff]", previewDevice === "mobile" ? "max-w-[375px]" : "w-full")}>
              <div className="space-y-1 border-b border-gray-200 bg-neutral-50 px-4 py-2.5 text-xs">
                <p className="truncate text-neutral-600">
                  <span className="font-semibold text-neutral-800">{dict.leadsEmail.editor.previewFrom}</span>{" "}
                  {selectedSender ? `${selectedSender.name} <${selectedSender.from_email}>` : "sender@domain.com"}
                </p>
                <p className="truncate text-neutral-900">
                  <span className="font-semibold">{dict.leadsEmail.editor.previewSubject}</span> {renderedPreview.subject}
                </p>
              </div>
              <iframe
                title="Email preview"
                sandbox=""
                srcDoc={renderedPreview.html}
                className="h-[520px] w-full border-0 bg-[#ffffff]"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Test modal */}
      {testOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl">
            <h3 className="text-[17px] font-semibold text-neutral-900">{dict.leadsEmail.editor.testModalTitle}</h3>
            <input type="email" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="you@domain.com" className={fieldClass} />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setTestOpen(false)} className="border-gray-200 bg-[#ffffff] text-neutral-700">{dict.leadsEmail.editor.cancel}</Button>
              <Button type="button" disabled={sendingTest} onClick={() => void handleSendTest()} className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]">
                {sendingTest ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {dict.leadsEmail.editor.testSendAction}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Launch confirm modal */}
      {confirmOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl">
            <h3 className="text-[17px] font-semibold text-neutral-900">{dict.leadsEmail.editor.confirmTitle}</h3>
            <p className="text-[13.5px] leading-6 text-neutral-600">
              {dict.leadsEmail.editor.confirmDesc
                .replace("{count}", String(audienceStats.count))
                .replace("{sender}", selectedSender?.from_email ?? "")}
            </p>
            {smtpOverQuota && selectedSender ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {dict.leadsEmail.editor.confirmSmtpLimitWarning
                  .replace("{count}", String(audienceStats.count))
                  .replace("{remaining}", String(selectedSender.remaining_today))}
              </p>
            ) : null}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)} className="border-gray-200 bg-[#ffffff] text-neutral-700">{dict.leadsEmail.editor.cancel}</Button>
              <Button type="button" disabled={launching} onClick={() => void confirmLaunch()} className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]">
                {launching ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {dict.leadsEmail.editor.confirmAction}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
