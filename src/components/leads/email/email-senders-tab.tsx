"use client";

import { Check, ChevronDown, Copy, Globe, Loader2, Mail, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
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

const fieldClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2 text-[13px] text-neutral-900 outline-none placeholder:text-neutral-400 hover:border-gray-300 focus:border-strike";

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

  const [addDomainOpen, setAddDomainOpen] = useState(false);
  const [domainInput, setDomainInput] = useState("");
  const [savingDomain, setSavingDomain] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [expandedDomainId, setExpandedDomainId] = useState<string | null>(null);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);

  const [domainSenderTarget, setDomainSenderTarget] = useState<EmailDomainRecord | null>(null);
  const [dsName, setDsName] = useState("");
  const [dsLocalPart, setDsLocalPart] = useState("hello");
  const [dsReplyTo, setDsReplyTo] = useState("");
  const [savingDs, setSavingDs] = useState(false);

  const [smtpOpen, setSmtpOpen] = useState(false);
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
        toast.error(json.error ?? "Не удалось подключиться к SMTP.");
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
        toast.error(json.error ?? "Не удалось сохранить SMTP.");
        return;
      }
      setSmtpOpen(false);
      setSmtpName("");
      setSmtpFrom("");
      setSmtpReplyTo("");
      setSmtpHost("");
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

  return (
    <div className="space-y-5">
      {/* Domains section */}
      <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="font-sans text-[16px] font-semibold text-neutral-900">
              {dict.leadsEmail.senders.domainsTitle}
            </h2>
            <p className="mt-1 max-w-2xl text-[13px] leading-5 text-neutral-500">
              {dict.leadsEmail.senders.domainsSubtitle}
            </p>
            {!gatewayConfigured ? (
              <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {dict.leadsEmail.senders.gatewayMissingNote}
              </p>
            ) : null}
          </div>
          {gatewayConfigured ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setAddDomainOpen((v) => !v)}
              className="h-9 shrink-0 rounded-xl border-gray-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-800 hover:bg-neutral-50"
            >
              {dict.leadsEmail.senders.addDomainButton}
            </Button>
          ) : null}
        </div>

        {addDomainOpen ? (
          <form onSubmit={(e) => void handleAddDomain(e)} className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-neutral-50/70 p-3.5">
            <input
              type="text"
              required
              value={domainInput}
              onChange={(e) => setDomainInput(e.target.value)}
              placeholder={dict.leadsEmail.senders.domainPlaceholder}
              className={cn(fieldClass, "min-w-[220px] flex-1")}
            />
            <Button
              type="submit"
              disabled={savingDomain}
              className="h-9 rounded-xl border border-strike bg-strike px-4 text-xs font-semibold text-[#ffffff] hover:border-[#b5022d] hover:bg-[#b5022d]"
            >
              {savingDomain ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
              {dict.leadsEmail.senders.addDomainSave}
            </Button>
          </form>
        ) : null}

        {domains.length === 0 ? (
          <p className="mt-4 text-[13px] text-neutral-500">{dict.leadsEmail.senders.emptyDomains}</p>
        ) : (
          <div className="mt-4 space-y-3">
            {domains.map((dom) => {
              const expanded = expandedDomainId === dom.id || dom.status !== "verified";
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
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-neutral-50/50 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Globe className="size-4 text-neutral-500" aria-hidden="true" />
                      <span className="font-mono text-[13.5px] font-semibold text-neutral-900">{dom.domain}</span>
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
                        className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs text-neutral-700"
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
                        className="h-8 rounded-lg border-gray-200 bg-[#ffffff] px-2.5 text-xs text-neutral-700"
                      >
                        {dict.leadsEmail.senders.addSenderOnDomain}
                      </Button>
                      <button
                        type="button"
                        onClick={() => setExpandedDomainId(expanded ? null : dom.id)}
                        className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500"
                      >
                        <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDomain(dom.id)}
                        className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>

                  {expanded && Array.isArray(dom.dns_records) && dom.dns_records.length > 0 ? (
                    <div className="overflow-x-auto border-t border-gray-200 px-4 py-3">
                      <table className="w-full min-w-[600px] text-left text-xs">
                        <thead>
                          <tr className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
                            <th className="py-1.5 pr-3">{dict.leadsEmail.senders.dnsType}</th>
                            <th className="py-1.5 pr-3">{dict.leadsEmail.senders.dnsName}</th>
                            <th className="py-1.5 pr-3">{dict.leadsEmail.senders.dnsValue}</th>
                            <th className="py-1.5 text-right" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200/70">
                          {dom.dns_records.map((rec, idx) => (
                            <tr key={idx}>
                              <td className="py-2 pr-3 font-mono font-semibold text-neutral-800">{rec.type}</td>
                              <td className="py-2 pr-3 font-mono text-neutral-700">
                                <button
                                  type="button"
                                  onClick={() => copyValue(rec.name)}
                                  className="inline-flex items-center gap-1 hover:text-strike"
                                >
                                  <span className="max-w-[200px] truncate">{rec.name}</span>
                                  {copiedValue === rec.name ? (
                                    <Check className="size-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="size-3 text-neutral-400" />
                                  )}
                                </button>
                              </td>
                              <td className="py-2 pr-3 font-mono text-neutral-600">
                                <span className="block max-w-[340px] truncate" title={rec.value}>
                                  {rec.value}
                                </span>
                              </td>
                              <td className="py-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => copyValue(rec.value)}
                                  className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-[#ffffff] px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50"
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
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Connected Senders section */}
      <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-sans text-[16px] font-semibold text-neutral-900">
            {dict.leadsEmail.senders.sendersTitle}
          </h2>
          <Button
            type="button"
            variant="outline"
            onClick={() => setSmtpOpen(true)}
            className="h-9 rounded-xl border-gray-200 bg-[#ffffff] px-3.5 text-[13px] font-medium text-neutral-800 hover:bg-neutral-50"
          >
            {dict.leadsEmail.senders.addSmtpButton}
          </Button>
        </div>

        {senders.length === 0 ? (
          <p className="mt-4 text-[13px] text-neutral-500">{dict.leadsEmail.senders.emptySenders}</p>
        ) : (
          <div className="mt-4 divide-y divide-gray-200/80 rounded-xl border border-gray-200">
            {senders.map((sender) => (
              <div
                key={sender.id}
                className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Mail className="size-4 shrink-0 text-neutral-400" aria-hidden="true" />
                    <span className="text-[14px] font-semibold text-neutral-900">{sender.name}</span>
                    <span className="rounded-full border border-gray-200 bg-neutral-50 px-2 py-0.5 text-[10.5px] font-medium text-neutral-600">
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
                  <p className="mt-1 text-xs text-neutral-500">
                    <span className="font-mono text-neutral-700">{sender.from_email}</span>
                    {sender.reply_to ? ` · Reply-To: ${sender.reply_to}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs tabular-nums text-neutral-500">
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
                      className="h-7 rounded-lg border-gray-200 bg-[#ffffff] px-2 text-[11px] text-neutral-700"
                    >
                      {dict.leadsEmail.senders.makeDefault}
                    </Button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void handleDeleteSender(sender.id)}
                    className="grid size-8 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-neutral-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Add domain sender modal */}
      {domainSenderTarget ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <form
            onSubmit={(e) => void handleAddDomainSender(e)}
            className="w-full max-w-md space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl"
          >
            <h3 className="text-[17px] font-semibold text-neutral-900">
              {dict.leadsEmail.senders.domainSenderModalTitle.replace("{domain}", domainSenderTarget.domain)}
            </h3>
            <div>
              <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.senders.smtpNameLabel}</label>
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
              <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.senders.smtpFromLabel}</label>
              <div className="mt-1 flex items-center">
                <input
                  type="text"
                  required
                  value={dsLocalPart}
                  onChange={(e) => setDsLocalPart(e.target.value)}
                  className={cn(fieldClass, "rounded-r-none")}
                />
                <span className="inline-flex h-[38px] items-center rounded-r-xl border border-l-0 border-gray-200 bg-neutral-50 px-3 font-mono text-xs text-neutral-600">
                  @{domainSenderTarget.domain}
                </span>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.senders.smtpReplyToLabel}</label>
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
                className="border-gray-200 bg-[#ffffff] text-neutral-700"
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

      {/* Connect SMTP modal */}
      {smtpOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[#000000]/40 p-4 backdrop-blur-xs">
          <form
            onSubmit={(e) => void handleSaveSmtp(e)}
            className="w-full max-w-lg space-y-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-xl"
          >
            <h3 className="text-[17px] font-semibold text-neutral-900">{dict.leadsEmail.senders.smtpModalTitle}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.senders.smtpNameLabel}</label>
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
                <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.senders.smtpFromLabel}</label>
                <input
                  type="email"
                  required
                  value={smtpFrom}
                  onChange={(e) => setSmtpFrom(e.target.value)}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.senders.smtpHostLabel}</label>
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
                <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.senders.smtpPortLabel}</label>
                <input
                  type="number"
                  required
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(e.target.value)}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.senders.smtpUserLabel}</label>
                <input
                  type="text"
                  required
                  value={smtpUser}
                  onChange={(e) => setSmtpUser(e.target.value)}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.senders.smtpPassLabel}</label>
                <input
                  type="password"
                  required
                  value={smtpPass}
                  onChange={(e) => setSmtpPass(e.target.value)}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.senders.smtpReplyToLabel}</label>
                <input
                  type="email"
                  value={smtpReplyTo}
                  onChange={(e) => setSmtpReplyTo(e.target.value)}
                  className={cn(fieldClass, "mt-1")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600">{dict.leadsEmail.senders.smtpLimitLabel}</label>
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

            <div className="flex items-center justify-between pt-1">
              <span className="text-xs text-neutral-600">{dict.leadsEmail.senders.smtpSecureLabel}</span>
              <Switch checked={smtpSecure} onCheckedChange={setSmtpSecure} />
            </div>

            <div className="flex flex-wrap justify-between gap-2 pt-3">
              <Button
                type="button"
                variant="outline"
                disabled={testingSmtp || savingSmtp}
                onClick={() => void handleTestSmtp()}
                className="border-gray-200 bg-[#ffffff] text-neutral-700"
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
                  onClick={() => setSmtpOpen(false)}
                  className="border-gray-200 bg-[#ffffff] text-neutral-700"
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
