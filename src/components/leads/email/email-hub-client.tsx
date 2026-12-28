"use client";

import { AlertTriangle, Clock, GitBranch, Mail, ShieldCheck, Zap } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

import { LeadsHubShell } from "@/components/leads/leads-hub-shell";
import { EmailBroadcastEditor } from "@/components/leads/email/email-broadcast-editor";
import { EmailBroadcastsTab } from "@/components/leads/email/email-broadcasts-tab";
import { EmailContactsTab } from "@/components/leads/email/email-contacts-tab";
import { EmailSendersTab } from "@/components/leads/email/email-senders-tab";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { EmailBroadcastRecord, EmailSenderPublicRecord } from "@/lib/leads/email-marketing";
import { jsonFetcher, useClientReady } from "@/lib/swr";
import { cn } from "@/lib/utils";

type EmailSubTab = "broadcasts" | "contacts" | "senders" | "sequences";

export function EmailHubClient() {
  const { dict } = useI18n();
  const ready = useClientReady();
  const [subTab, setSubTab] = useState<EmailSubTab>("broadcasts");
  const [editing, setEditing] = useState<EmailBroadcastRecord | "new" | null>(null);

  const { data: sendersData, mutate: mutateSenders } = useSWR<{
    senders: EmailSenderPublicRecord[];
    migrationPending: boolean;
  }>("/api/leads/email/senders", jsonFetcher, { revalidateOnFocus: false });

  const { data: contactsData, mutate: mutateContacts } = useSWR<{
    counts: { active: number; total: number };
    migrationPending: boolean;
  }>("/api/leads/email/contacts?limit=1", jsonFetcher, { revalidateOnFocus: false });

  const senders = ready ? (sendersData?.senders ?? []) : [];
  const activeSenderExists = senders.some((s) => s.status === "active");
  const activeContacts = ready ? (contactsData?.counts.active ?? 0) : 0;
  const migrationPending = Boolean(sendersData?.migrationPending || contactsData?.migrationPending);

  return (
    <LeadsHubShell
      activeModule="email"
      subtitle={dict.leadsEmail.subtitle}
      action={
        subTab === "broadcasts" && !editing && !migrationPending ? (
          <Button
            type="button"
            onClick={() => setEditing("new")}
            className="h-10 shrink-0 rounded-xl border border-strike bg-strike px-4 font-sans text-[13px] font-semibold tracking-normal text-[#ffffff] shadow-[0_1px_2px_rgba(207,2,52,0.22)] hover:border-[#b5022d] hover:bg-[#b5022d]"
          >
            {dict.leadsEmail.broadcasts.newButton}
          </Button>
        ) : undefined
      }
    >
      <div className="mt-6 space-y-5">
        {migrationPending ? (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">{dict.leadsEmail.migrationBannerTitle}</p>
              <p className="mt-0.5 text-[13px] text-amber-800">{dict.leadsEmail.migrationBannerText}</p>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" className="inline-flex w-fit items-center gap-1 overflow-x-auto rounded-xl border border-gray-200 bg-neutral-100/80 p-1">
            {(
              [
                ["broadcasts", dict.leadsEmail.subTabs.broadcasts],
                ["contacts", dict.leadsEmail.subTabs.contacts],
                ["senders", dict.leadsEmail.subTabs.senders],
                ["sequences", dict.leadsEmail.subTabs.sequences],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={subTab === key}
                onClick={() => {
                  setSubTab(key);
                  if (key !== "broadcasts") setEditing(null);
                }}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-all",
                  subTab === key
                    ? "bg-[#ffffff] text-neutral-900 shadow-[0_1px_2px_rgba(16,24,40,0.06)]"
                    : "text-neutral-600 hover:text-neutral-900",
                )}
              >
                <span>{label}</span>
                {key === "contacts" && activeContacts > 0 ? (
                  <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-neutral-200/70 px-1.5 text-[10.5px] font-semibold tabular-nums text-neutral-700">
                    {activeContacts}
                  </span>
                ) : null}
                {key === "senders" ? (
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      activeSenderExists ? "bg-emerald-500" : "bg-amber-500",
                    )}
                    aria-hidden="true"
                  />
                ) : null}
                {key === "sequences" ? (
                  <span className="rounded-md bg-neutral-200/70 px-1.5 py-0.5 text-[9.5px] font-medium uppercase leading-none text-neutral-600">
                    {dict.leadsHub.soonBadge}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>

        {subTab === "broadcasts" && !activeSenderExists && !migrationPending && !editing ? (
          <div className="flex flex-col gap-3 rounded-2xl border border-gray-200 bg-[#ffffff] p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-neutral-50 text-neutral-700">
                <Mail className="size-4" />
              </div>
              <div>
                <p className="text-[13.5px] font-semibold text-neutral-900">{dict.leadsEmail.noSenderBannerTitle}</p>
                <p className="mt-0.5 text-xs text-neutral-500">{dict.leadsEmail.noSenderBannerDesc}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSubTab("senders")}
              className="h-9 shrink-0 rounded-xl border-gray-200 bg-[#ffffff] px-3.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50"
            >
              {dict.leadsEmail.noSenderBannerCta}
            </Button>
          </div>
        ) : null}

        {subTab === "broadcasts" ? (
          editing ? (
            <EmailBroadcastEditor
              senders={senders}
              initial={editing === "new" ? null : editing}
              onBack={() => setEditing(null)}
              onSaved={() => void mutateSenders()}
            />
          ) : (
            <EmailBroadcastsTab onCreate={() => setEditing("new")} onOpen={(bc) => setEditing(bc)} />
          )
        ) : null}

        {subTab === "contacts" ? <EmailContactsTab onChanged={() => void mutateContacts()} /> : null}

        {subTab === "senders" ? <EmailSendersTab onChanged={() => void mutateSenders()} /> : null}

        {subTab === "sequences" ? (
          <section className="rounded-2xl border border-gray-200 bg-[#ffffff] p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-8">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex size-11 items-center justify-center rounded-xl border border-gray-200 bg-neutral-50 text-neutral-800">
                <GitBranch className="size-5" strokeWidth={1.75} />
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-neutral-50 px-2.5 py-1 text-[11px] font-medium text-neutral-600">
                <span className="size-1.5 rounded-full bg-[#cf0234]/75" />
                {dict.leadsEmail.sequencesPreview.badge}
              </span>
            </div>
            <h2 className="mt-4 font-sans text-[20px] font-semibold text-neutral-900">
              {dict.leadsEmail.sequencesPreview.title}
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-neutral-500">
              {dict.leadsEmail.sequencesPreview.description}
            </p>
            <div className="mt-6 grid grid-cols-1 gap-3.5 md:grid-cols-3">
              {[
                { icon: Zap, title: dict.leadsEmail.sequencesPreview.f1Title, desc: dict.leadsEmail.sequencesPreview.f1Desc },
                { icon: Clock, title: dict.leadsEmail.sequencesPreview.f2Title, desc: dict.leadsEmail.sequencesPreview.f2Desc },
                { icon: ShieldCheck, title: dict.leadsEmail.sequencesPreview.f3Title, desc: dict.leadsEmail.sequencesPreview.f3Desc },
              ].map((f) => {
                const Icon = f.icon;
                return (
                  <div key={f.title} className="rounded-xl border border-gray-200/90 bg-neutral-50/50 p-4 sm:p-5">
                    <div className="flex size-8 items-center justify-center rounded-lg border border-gray-200/80 bg-[#ffffff] text-neutral-700">
                      <Icon className="size-4" strokeWidth={1.75} />
                    </div>
                    <h3 className="mt-3 text-[14px] font-semibold text-neutral-900">{f.title}</h3>
                    <p className="mt-1.5 text-[13px] leading-5 text-neutral-500">{f.desc}</p>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}
      </div>
    </LeadsHubShell>
  );
}
