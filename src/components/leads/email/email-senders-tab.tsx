"use client";

import {
  Check,
  ChevronDown,
  Copy,
  Globe,
  Info,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { EmailDomainRecord, EmailSenderPublicRecord } from "@/lib/leads/email-marketing";
import { jsonFetcher } from "@/lib/swr";
import { cn } from "@/lib/utils";

type DomainsResponse = {
  domains: EmailDomainRecord[];
  gatewayConfigured: boolean;
  migrationPending: boolean;
};

type SendersResponse = {
  senders: EmailSenderPublicRecord[];
  migrationPending: boolean;
};

type SmtpPreset = "gmail" | "outlook" | "zoho" | "custom";

const fieldClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2 text-[13px] text-gray-900 outline-none placeholder:text-gray-400 hover:border-gray-300 focus:border-strike";

export function EmailSendersTab({ onChanged }: { onChanged: () => void }) {
  const { dict } = useI18n();
  const { data: domData, mutate: mutateDomains } = useSWR<DomainsResponse>(
    "/api/leads/email/domains",
    jsonFetcher,
    { revalidateOnFocus: false },
  );
  const { data: sendData, mutate: mutateSenders } = useSWR<SendersResponse>(
    "/api/leads/email/senders",
    jsonFetcher,
    { revalidateOnFocus: false },
  );

  const domains = domData?.domains ?? [];
  const senders = sendData?.senders ?? [];
  const gatewayConfigured = domData?.gatewayConfigured ?? true;
  const hasAnySetup = domains.length > 0 || senders.length > 0;

  const [chooserExpanded, setChooserExpanded] = useState(false);
  const [addDomainOpen, setAddDomainOpen] = useState(false);
  const [domainInput, setDomainInput] = useState("");
  const [savingDomain, setSavingDomain] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [expandedDomainId, setExpandedDomainId] = useState<string | null>(null);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [copiedGuideDomainId, setCopiedGuideDomainId] = useState<string | null>(null);

  const [domainSenderTarget, setDomainSenderTarget] = useState<EmailDomainRecord | null>(null);
  const [dsName, setDsName] = useState("");
  const [dsLocalPart, setDsLocalPart] = useState("hello");
  const [dsReplyTo, setDsReplyTo] = useState("");
  const [savingDs, setSavingDs] = useState(false);

  const [smtpOpen, setSmtpOpen] = useState(false);
  const [smtpPreset, setSmtpPreset] = useState<SmtpPreset>("custom");
  const [smtpName, setSmtpName] = useState("");
  const [smtpFrom, setSmtpFrom] = useState("");
  const [smtpReplyTo, setSmtpReplyTo] = useState("");
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("465");
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [smtpUser, setSmtpUser] = useState("");
  const [smtpPass, setSmtpPass] = useState("");
  const [smtpLimit, setSmtpLimit] = useState("100");
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [savingSmtp, setSavingSmtp] = useState(false);

  const showChooserCards = !hasAnySetup || chooserExpanded;
  const showGmailHint = smtpPreset === "gmail" || smtpHost.toLowerCase().includes("gmail");

  function applySmtpPreset(preset: SmtpPreset) {
    setSmtpPreset(preset);
    if (preset === "gmail") {
      setSmtpHost("smtp.gmail.com");
      setSmtpPort("465");
      setSmtpSecure(true);
      return;
    }
    if (preset === "outlook") {
      setSmtpHost("smtp.office365.com");
      setSmtpPort("587");
      setSmtpSecure(false);
      return;
    }
    if (preset === "zoho") {
      setSmtpHost("smtp.zoho.eu");
      setSmtpPort("465");
      setSmtpSecure(true);
      return;
    }
    setSmtpHost("");
    setSmtpPort("465");
    setSmtpSecure(true);
  }

  function openSmtpModal() {
    setSmtpOpen(true);
  }

  function closeSmtpModal() {
    setSmtpOpen(false);
    setSmtpPreset("custom");
  }

  async function handleAddDomain(e: React.FormEvent) {
    e.preventDefault();
    setSavingDomain(true);
    try {
      const res = await fetch("/api/leads/email/domains", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: domainInput.trim() }),
      });
      const json = (await res.json().catch(() => ({}))) as { domain?: EmailDomainRecord; error?: string };
      if (!res.ok || !json.domain) {
        toast.error(json.error ?? "Не удалось добавить домен.");
        return;
      }
      setDomainInput("");
      setAddDomainOpen(false);
      setExpandedDomainId(json.domain.id);
      toast.success(dict.leadsEmail.senders.domainAddedToast);
      await mutateDomains();
    } finally {
      setSavingDomain(false);
    }
  }

  async function handleVerifyDomain(id: string) {
    setVerifyingId(id);
    try {
      const res = await fetch(`/api/leads/email/domains/${id}/verify`, { method: "POST" });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Ошибка проверки DNS.");
        return;
      }
      toast.success(dict.leadsEmail.senders.domainVerifiedToast);
      await Promise.all([mutateDomains(), mutateSenders()]);
      onChanged();
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleDeleteDomain(id: string) {
    if (!window.confirm(dict.leadsEmail.senders.deleteConfirm)) return;
    await fetch(`/api/leads/email/domains/${id}`, { method: "DELETE" });
    await Promise.all([mutateDomains(), mutateSenders()]);
    onChanged();
  }

  async function handleAddDomainSender(e: React.FormEvent) {
    e.preventDefault();
    if (!domainSenderTarget) return;
    setSavingDs(true);
    try {
      const fromEmail = `${dsLocalPart.trim().replace(/@.*$/, "")}@${domainSenderTarget.domain}`;
      const res = await fetch("/api/leads/email/senders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "domain_api",
          domain_id: domainSenderTarget.id,
          name: dsName.trim(),
          from_email: fromEmail,
          reply_to: dsReplyTo.trim() || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось добавить отправителя.");
        return;
      }
      setDomainSenderTarget(null);
      setDsName("");
      setDsLocalPart("hello");
      setDsReplyTo("");
      toast.success(dict.leadsEmail.senders.senderSavedToast);
      await mutateSenders();
      onChanged();
    } finally {
      setSavingDs(false);
    }
  }

  async function handleTestSmtp() {
    setTestingSmtp(true);
    try {
      const res = await fetch("/api/leads/email/senders/test-smtp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          smtp_host: smtpHost,
          smtp_port: Number(smtpPort),
          smtp_secure: smtpSecure,
          smtp_user: smtpUser,
          smtp_pass: smtpPass,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast.error(json.error ?? "Не удалось подключиться к почтовому ящику.");
        return;
      }
      toast.success(dict.leadsEmail.senders.smtpTestOk);
    } finally {
      setTestingSmtp(false);
    }
  }

  async function handleSaveSmtp(e: React.FormEvent) {
    e.preventDefault();
    setSavingSmtp(true);
    try {
      const res = await fetch("/api/leads/email/senders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "smtp",
          name: smtpName.trim(),
          from_email: smtpFrom.trim(),
          reply_to: smtpReplyTo.trim() || undefined,
          smtp_host: smtpHost.trim(),
          smtp_port: Number(smtpPort),
          smtp_secure: smtpSecure,
          smtp_user: smtpUser.trim(),
          smtp_pass: smtpPass,
          daily_limit: Number(smtpLimit),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? "Не удалось подключить почтовый ящик.");
        return;
      }
      closeSmtpModal();
      setSmtpName("");
      setSmtpFrom("");
      setSmtpReplyTo("");
      setSmtpHost("");
      setSmtpPort("465");
      setSmtpSecure(true);
      setSmtpUser("");
      setSmtpPass("");
      toast.success(dict.leadsEmail.senders.senderSavedToast);
      await mutateSenders();
      onChanged();
    } finally {
      setSavingSmtp(false);
    }
  }

  async function handleMakeDefault(id: string) {
    await fetch(`/api/leads/email/senders/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_default: true }),
    });
    await mutateSenders();
    onChanged();
  }

  async function handleDeleteSender(id: string) {
    if (!window.confirm(dict.leadsEmail.senders.deleteConfirm)) return;
    await fetch(`/api/leads/email/senders/${id}`, { method: "DELETE" });
    await mutateSenders();
    onChanged();
  }

  function copyValue(val: string) {
    void navigator.clipboard?.writeText(val);
    setCopiedValue(val);
    toast.success(dict.leadsEmail.senders.dnsCopied);
    window.setTimeout(() => setCopiedValue((prev) => (prev === val ? null : prev)), 1500);
  }

  function copyDnsGuide(dom: EmailDomainRecord) {
    const records = Array.isArray(dom.dns_records) ? dom.dns_records : [];
    const lines = records.map((rec, idx) => {
      const priorityPart = rec.priority !== undefined ? ` | Priority: ${rec.priority}` : "";
      return `${idx + 1}. Type: ${rec.type} | Name: ${rec.name} | Value: ${rec.value}${priorityPart}`;
    });
    const text = [
      dict.leadsEmail.senders.dnsGuideHeader.replace("{domain}", dom.domain),
      "",
      ...lines,
      "",
      dict.leadsEmail.senders.dnsGuideFooter,
    ].join("\n");

    void navigator.clipboard?.writeText(text);
    setCopiedGuideDomainId(dom.id);
    toast.success(dict.leadsEmail.senders.dnsGuideCopiedToast);
    window.setTimeout(() => setCopiedGuideDomainId((prev) => (prev === dom.id ? null : prev)), 2000);
  }

  const smtpPresets: Array<{ id: SmtpPreset; label: string }> = [
    { id: "gmail", label: dict.leadsEmail.senders.smtpPresetGmail },
    { id: "outlook", label: dict.leadsEmail.senders.smtpPresetOutlook },
    { id: "zoho", label: dict.leadsEmail.senders.smtpPresetZoho },
    { id: "custom", label: dict.leadsEmail.senders.smtpPresetCustom },
  ];

  return (
    <div className="space-y-5">
      {/* Method chooser */}
      <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="font-sans text-[17px] font-semibold tracking-[-0.01em] text-gray-900">
              {dict.leadsEmail.senders.chooseTitle}
            </h2>
            <p className="mt-1 max-w-2xl text-[13px] leading-5 text-gray-500">
              {dict.leadsEmail.senders.chooseSubtitle}
            </p>
          </div>

          {hasAnySetup ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {gatewayConfigured ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAddDomainOpen((v) => !v)}
                  className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-gray-900 hover:bg-neutral-50"
                >
                  {dict.leadsEmail.senders.addDomainButton}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                onClick={openSmtpModal}
                className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-gray-900 hover:bg-neutral-50"
              >
                {dict.leadsEmail.senders.addSmtpButton}
              </Button>
              <button
                type="button"
                onClick={() => setChooserExpanded((v) => !v)}
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-gray-600 transition-colors hover:bg-neutral-50 hover:text-gray-900"
              >
                <span>
                  {chooserExpanded
                    ? dict.leadsEmail.senders.compareToggleHide
                    : dict.leadsEmail.senders.compareToggleShow}
                </span>
                <ChevronDown
                  className={cn("size-3.5 transition-transform", chooserExpanded && "rotate-180")}
                  aria-hidden="true"
                />
              </button>
            </div>
          ) : null}
        </div>

        {showChooserCards ? (
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Option 1: Website domain */}
            <article className="flex flex-col rounded-2xl border border-gray-200 bg-neutral-50/60 p-5 transition-colors hover:border-gray-300">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-gray-200 bg-[#ffffff] text-gray-800">
                    <Globe className="size-4" strokeWidth={1.85} aria-hidden="true" />
                  </span>
                  <h3 className="font-sans text-[15px] font-semibold text-gray-900">
                    {dict.leadsEmail.senders.domainCardTitle}
                  </h3>
                </div>
                <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  {dict.leadsEmail.senders.domainCardBadge}
                </span>
              </div>

              <div className="mt-4 space-y-3 text-[13px] leading-5">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                    {dict.leadsEmail.senders.cardWhoLabel}
                  </p>
                  <p className="mt-1 text-gray-700">{dict.leadsEmail.senders.domainCardWho}</p>
                </div>

                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                    {dict.leadsEmail.senders.cardBenefitsLabel}
                  </p>
                  <p className="mt-1 text-gray-700">{dict.leadsEmail.senders.domainCardBenefits}</p>
                </div>

                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                    {dict.leadsEmail.senders.cardStepsLabel}
                  </p>
                  <ol className="mt-1.5 space-y-1.5 text-gray-700">
                    {[
                      dict.leadsEmail.senders.domainCardStep1,
                      dict.leadsEmail.senders.domainCardStep2,
                      dict.leadsEmail.senders.domainCardStep3,
                    ].map((step, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-[#ffffff] text-[10px] font-semibold text-gray-700">
                          {idx + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>

                {!gatewayConfigured ? (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                    {dict.leadsEmail.senders.gatewayMissingNote}
                  </p>
                ) : null}
              </div>

              <div className="mt-auto pt-5">
                <Button
                  type="button"
                  disabled={!gatewayConfigured}
                  onClick={() => setAddDomainOpen(true)}
                  className="h-10 w-full rounded-xl border border-strike bg-strike px-4 text-[13px] font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d] disabled:opacity-50"
                >
                  {dict.leadsEmail.senders.addDomainButton}
                </Button>
              </div>
            </article>

            {/* Option 2: Regular work mailbox */}
            <article className="flex flex-col rounded-2xl border border-gray-200 bg-neutral-50/60 p-5 transition-colors hover:border-gray-300">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-gray-200 bg-[#ffffff] text-gray-800">
                    <Mail className="size-4" strokeWidth={1.85} aria-hidden="true" />
                  </span>
                  <h3 className="font-sans text-[15px] font-semibold text-gray-900">
                    {dict.leadsEmail.senders.mailboxCardTitle}
                  </h3>
                </div>
                <span className="inline-flex items-center rounded-full border border-gray-200 bg-[#ffffff] px-2.5 py-0.5 text-[11px] font-semibold text-gray-700">
                  {dict.leadsEmail.senders.mailboxCardBadge}
                </span>
              </div>

              <div className="mt-4 space-y-3 text-[13px] leading-5">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                    {dict.leadsEmail.senders.cardWhoLabel}
                  </p>
                  <p className="mt-1 text-gray-700">{dict.leadsEmail.senders.mailboxCardWho}</p>
                </div>

                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                    {dict.leadsEmail.senders.cardBenefitsLabel}
                  </p>
                  <p className="mt-1 text-gray-700">{dict.leadsEmail.senders.mailboxCardBenefits}</p>
                </div>

                <div className="rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2.5 text-xs leading-5 text-amber-900">
                  <p className="font-semibold text-amber-950">{dict.leadsEmail.senders.cardImportantLabel}</p>
                  <p className="mt-0.5">{dict.leadsEmail.senders.mailboxCardImportant}</p>
                </div>
              </div>

              <div className="mt-auto pt-5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={openSmtpModal}
                  className="h-10 w-full rounded-xl border-gray-200 bg-[#ffffff] px-4 text-[13px] font-semibold text-gray-900 hover:border-gray-300 hover:bg-neutral-50"
                >
                  {dict.leadsEmail.senders.addSmtpButton}
                </Button>
              </div>
            </article>
          </div>
        ) : null}
      </section>

      {/* Inline add domain form */}
      {addDomainOpen && gatewayConfigured ? (
        <form
          onSubmit={(e) => void handleAddDomain(e)}
          className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
        >
          <h3 className="font-sans text-[15px] font-semibold text-gray-900">
            {dict.leadsEmail.senders.addDomainFormTitle}
          </h3>
          <p className="mt-1 text-xs leading-5 text-gray-500">
            {dict.leadsEmail.senders.addDomainFormHint}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              type="text"
              required
              autoFocus
              value={domainInput}
              onChange={(e) => setDomainInput(e.target.value)}
              placeholder={dict.leadsEmail.senders.domainPlaceholder}
              className={cn(fieldClass, "min-w-[220px] flex-1")}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => setAddDomainOpen(false)}
              className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3.5 text-xs font-medium text-gray-700 hover:bg-neutral-50"
            >
              {dict.leadsEmail.senders.cancel}
            </Button>
            <Button
              type="submit"
              disabled={savingDomain}
              className="h-9 rounded-xl border border-strike bg-strike px-4 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
            >
              {savingDomain ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
              {dict.leadsEmail.senders.addDomainSave}
            </Button>
          </div>
        </form>
      ) : null}

      {/* Connected website domains */}
      {domains.length > 0 ? (
        <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div>
            <h2 className="font-sans text-[16px] font-semibold text-gray-900">
              {dict.leadsEmail.senders.domainsTitle}
            </h2>
            <p className="mt-1 max-w-2xl text-[13px] leading-5 text-gray-500">
              {dict.leadsEmail.senders.domainsSubtitle}
            </p>
          </div>

          <div className="mt-4 space-y-3">
            {domains.map((dom) => {
              const expanded = expandedDomainId === dom.id || dom.status !== "verified";
              const hasRecords = Array.isArray(dom.dns_records) && dom.dns_records.length > 0;
              const statusCls =
                dom.status === "verified"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : dom.status === "failed"
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : "border-amber-200 bg-amber-50 text-amber-800";
              const statusLabel =
                dom.status === "verified"
                  ? dict.leadsEmail.senders.domainStatusVerified
                  : dom.status === "failed"
                    ? dict.leadsEmail.senders.domainStatusFailed
                    : dict.leadsEmail.senders.domainStatusPending;

              return (
                <div key={dom.id} className="overflow-hidden rounded-xl border border-gray-200">
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-neutral-50/60 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Globe className="size-4 text-gray-500" aria-hidden="true" />
                      <span className="font-mono text-[13.5px] font-semibold text-gray-900">{dom.domain}</span>
                      <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium", statusCls)}>
                        {statusLabel}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={verifyingId === dom.id}
                        onClick={() => void handleVerifyDomain(dom.id)}
                        className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs text-gray-700 hover:bg-neutral-50"
                      >
                        {verifyingId === dom.id ? (
                          <Loader2 className="mr-1 size-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="mr-1 size-3.5" />
                        )}
                        {verifyingId === dom.id
                          ? dict.leadsEmail.senders.verifyingDns
                          : dict.leadsEmail.senders.verifyDns}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDomainSenderTarget(dom);
                          setDsName("");
                          setDsLocalPart("hello");
                        }}
                        className={cn(
                          "h-8 rounded-lg px-2.5 text-xs font-medium",
                          dom.status === "verified"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                            : "border-gray-200 bg-[#ffffff] text-gray-700 hover:bg-neutral-50",
                        )}
                      >
                        {dict.leadsEmail.senders.addSenderOnDomain}
                      </Button>
                      <button
                        type="button"
                        onClick={() => setExpandedDomainId(expanded ? null : dom.id)}
                        aria-label={dict.leadsEmail.senders.dnsRecordsToggle}
                        className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-gray-500 hover:bg-neutral-50 hover:text-gray-900"
                      >
                        <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDomain(dom.id)}
                        aria-label={dict.leadsEmail.senders.deleteConfirm}
                        className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-gray-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>

                  {expanded && hasRecords ? (
                    <div className="border-t border-gray-200 px-4 py-3">
                      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-gray-600">
                          {dict.leadsEmail.senders.dnsRecordsToggle}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => copyDnsGuide(dom)}
                          className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs font-medium text-gray-700 hover:bg-neutral-50"
                        >
                          {copiedGuideDomainId === dom.id ? (
                            <Check className="mr-1.5 size-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="mr-1.5 size-3.5 text-gray-500" />
                          )}
                          {dict.leadsEmail.senders.copyDnsGuideButton}
                        </Button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[600px] text-left text-xs">
                          <thead>
                            <tr className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                              <th className="py-1.5 pr-3">{dict.leadsEmail.senders.dnsType}</th>
                              <th className="py-1.5 pr-3">{dict.leadsEmail.senders.dnsName}</th>
                              <th className="py-1.5 pr-3">{dict.leadsEmail.senders.dnsValue}</th>
                              <th className="py-1.5 text-right" />
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-200/70">
                            {dom.dns_records.map((rec, idx) => (
                              <tr key={idx}>
                                <td className="py-2 pr-3 font-mono font-semibold text-gray-800">{rec.type}</td>
                                <td className="py-2 pr-3 font-mono text-gray-700">
                                  <button
                                    type="button"
                                    onClick={() => copyValue(rec.name)}
                                    className="inline-flex items-center gap-1 hover:text-strike"
                                  >
                                    <span className="max-w-[200px] truncate">{rec.name}</span>
                                    {copiedValue === rec.name ? (
                                      <Check className="size-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="size-3 text-gray-400" />
                                    )}
                                  </button>
                                </td>
                                <td className="py-2 pr-3 font-mono text-gray-600">
                                  <span className="block max-w-[340px] truncate" title={rec.value}>
                                    {rec.value}
                                  </span>
                                </td>
                                <td className="py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => copyValue(rec.value)}
                                    className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-[#ffffff] px-2 py-1 text-[11px] text-gray-700 hover:bg-neutral-50"
                                  >
                                    {copiedValue === rec.value ? (
                                      <Check className="size-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="size-3" />
                                    )}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Connected senders list */}
      {senders.length > 0 ? (
        <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <h2 className="font-sans text-[16px] font-semibold text-gray-900">
            {dict.leadsEmail.senders.sendersTitle}
          </h2>

          <div className="mt-4 divide-y divide-gray-200/80 rounded-xl border border-gray-200">
            {senders.map((sender) => (
              <div
                key={sender.id}
                className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Mail className="size-4 shrink-0 text-gray-400" aria-hidden="true" />
                    <span className="text-[14px] font-semibold text-gray-900">{sender.name}</span>
                    <span className="rounded-full border border-gray-200 bg-neutral-50 px-2 py-0.5 text-[10.5px] font-medium text-gray-600">
                      {sender.kind === "smtp"
                        ? dict.leadsEmail.senders.kindSmtp
                        : dict.leadsEmail.senders.kindDomainApi}
                    </span>
                    {sender.is_default ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700">
                        <ShieldCheck className="size-3" />
                        {dict.leadsEmail.senders.defaultBadge}
                      </span>
                    ) : null}
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[10.5px] font-medium",
                        sender.status === "active"
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : sender.status === "pending_verification"
                            ? "border-amber-200 bg-amber-50 text-amber-800"
                            : "border-rose-200 bg-rose-50 text-rose-700",
                      )}
                    >
                      {sender.status === "active"
                        ? dict.leadsEmail.senders.statusActive
                        : sender.status === "pending_verification"
                          ? dict.leadsEmail.senders.statusPending
                          : dict.leadsEmail.senders.statusError}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    <span className="font-mono text-gray-700">{sender.from_email}</span>
                    {sender.reply_to ? ` · Reply-To: ${sender.reply_to}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs tabular-nums text-gray-500">
                    {dict.leadsEmail.senders.dailyUsage
                      .replace("{sent}", String(sender.sent_today))
                      .replace("{limit}", String(sender.daily_limit))}
                  </span>
                  {!sender.is_default ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleMakeDefault(sender.id)}
                      className="h-7 rounded-lg border-gray-200 bg-[#ffffff] px-2 text-[11px] text-gray-700 hover:bg-neutral-50"
                    >
                      {dict.leadsEmail.senders.makeDefault}
                    </Button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void handleDeleteSender(sender.id)}
                    aria-label={dict.leadsEmail.senders.deleteConfirm}
                    className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-gray-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Add domain sender modal */}
      {domainSenderTarget ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <form
            onSubmit={(e) => void handleAddDomainSender(e)}
            className="w-full max-w-md space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl"
          >
            <h3 className="text-[17px] font-semibold text-gray-900">
              {dict.leadsEmail.senders.domainSenderModalTitle.replace("{domain}", domainSenderTarget.domain)}
            </h3>
            <div>
              <label className="block text-xs font-medium text-gray-600">{dict.leadsEmail.senders.smtpNameLabel}</label>
              <input
                type="text"
                required
                value={dsName}
                onChange={(e) => setDsName(e.target.value)}
                placeholder={dict.leadsEmail.senders.smtpNamePlaceholder}
                className={cn(fieldClass, "mt-1")}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600">{dict.leadsEmail.senders.smtpFromLabel}</label>
              <div className="mt-1 flex items-center">
                <input
                  type="text"
                  required
                  value={dsLocalPart}
                  onChange={(e) => setDsLocalPart(e.target.value)}
                  className={cn(fieldClass, "rounded-r-none")}
                />
                <span className="inline-flex h-[38px] items-center rounded-r-xl border border-l-0 border-gray-200 bg-neutral-50 px-3 font-mono text-xs text-gray-600">
                  @{domainSenderTarget.domain}
                </span>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600">{dict.leadsEmail.senders.smtpReplyToLabel}</label>
              <input
                type="email"
                value={dsReplyTo}
                onChange={(e) => setDsReplyTo(e.target.value)}
                className={cn(fieldClass, "mt-1")}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDomainSenderTarget(null)}
                className="border-gray-200 bg-[#ffffff] text-gray-700 hover:bg-neutral-50"
              >
                {dict.leadsEmail.senders.cancel}
              </Button>
              <Button
                type="submit"
                disabled={savingDs}
                className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
              >
                {savingDs ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {dict.leadsEmail.contacts.save}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Connect mailbox (SMTP) modal */}
      {smtpOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <form
            onSubmit={(e) => void handleSaveSmtp(e)}
            className="max-h-[90dvh] w-full max-w-lg space-y-3.5 overflow-y-auto rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl"
          >
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-[17px] font-semibold text-gray-900">
                  {dict.leadsEmail.senders.smtpModalTitle}
                </h3>
                <span className="rounded-md border border-gray-200 bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-gray-500">
                  SMTP
                </span>
              </div>
              <p className="mt-1 text-xs leading-5 text-gray-500">
                {dict.leadsEmail.senders.smtpModalSubtitle}
              </p>
            </div>

            {/* Quick provider presets */}
            <div>
              <p className="mb-1.5 text-xs font-medium text-gray-600">
                {dict.leadsEmail.senders.smtpProviderLabel}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {smtpPresets.map((preset) => {
                  const active = smtpPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applySmtpPreset(preset.id)}
                      className={cn(
                        "rounded-xl border px-3 py-2 text-left text-xs transition-colors",
                        active
                          ? "border-gray-900 bg-neutral-100 font-semibold text-gray-900"
                          : "border-gray-200 bg-[#ffffff] font-medium text-gray-600 hover:border-gray-300 hover:bg-neutral-50 hover:text-gray-900",
                      )}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {showGmailHint ? (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-5 text-amber-900">
                <Info className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>{dict.leadsEmail.senders.smtpGmailHint}</span>
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-gray-600">{dict.leadsEmail.senders.smtpNameLabel}</label>
                <input
                  type="text"
                  required
                  value={smtpName}
                  onChange={(e) => setSmtpName(e.target.value)}
                  placeholder={dict.leadsEmail.senders.smtpNamePlaceholder}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600">{dict.leadsEmail.senders.smtpFromLabel}</label>
                <input
                  type="email"
                  required
                  value={smtpFrom}
                  onChange={(e) => setSmtpFrom(e.target.value)}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600">{dict.leadsEmail.senders.smtpHostLabel}</label>
                <input
                  type="text"
                  required
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  placeholder="smtp.gmail.com"
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600">{dict.leadsEmail.senders.smtpPortLabel}</label>
                <input
                  type="number"
                  required
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(e.target.value)}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600">{dict.leadsEmail.senders.smtpUserLabel}</label>
                <input
                  type="text"
                  required
                  value={smtpUser}
                  onChange={(e) => setSmtpUser(e.target.value)}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600">{dict.leadsEmail.senders.smtpPassLabel}</label>
                <input
                  type="password"
                  required
                  value={smtpPass}
                  onChange={(e) => setSmtpPass(e.target.value)}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600">{dict.leadsEmail.senders.smtpReplyToLabel}</label>
                <input
                  type="email"
                  value={smtpReplyTo}
                  onChange={(e) => setSmtpReplyTo(e.target.value)}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600">{dict.leadsEmail.senders.smtpLimitLabel}</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={smtpLimit}
                  onChange={(e) => setSmtpLimit(e.target.value)}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-xs text-gray-600">{dict.leadsEmail.senders.smtpSecureLabel}</span>
              <Switch checked={smtpSecure} onCheckedChange={setSmtpSecure} />
            </div>

            <div className="flex flex-wrap justify-between gap-2 pt-3">
              <Button
                type="button"
                variant="outline"
                disabled={testingSmtp || savingSmtp}
                onClick={() => void handleTestSmtp()}
                className="border-gray-200 bg-[#ffffff] text-gray-700 hover:bg-neutral-50"
              >
                {testingSmtp ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                {testingSmtp
                  ? dict.leadsEmail.senders.smtpTesting
                  : dict.leadsEmail.senders.smtpTestButton}
              </Button>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeSmtpModal}
                  className="border-gray-200 bg-[#ffffff] text-gray-700 hover:bg-neutral-50"
                >
                  {dict.leadsEmail.senders.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={savingSmtp}
                  className="border border-strike bg-strike text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
                >
                  {savingSmtp ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                  {dict.leadsEmail.senders.smtpSaveButton}
                </Button>
              </div>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
