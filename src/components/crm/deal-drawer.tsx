"use client";

import {
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  Mail,
  MessageCircle,
  Phone,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { crmFetch, sourceAppearance } from "@/components/crm/crm-api";
import { CRM_CURRENCIES, type CrmContact, type CrmDeal, type CrmPipeline, type CrmStage } from "@/lib/crm/types";

type DealDrawerProps = {
  deal: CrmDeal;
  pipeline: CrmPipeline;
  onClose: () => void;
  onSaveDeal: (
    dealId: string,
    patch: Record<string, unknown>,
    optimistic?: (deal: CrmDeal) => CrmDeal,
  ) => Promise<CrmDeal | null>;
  onMoveDeal: (deal: CrmDeal, targetStage: CrmStage) => void;
  onDeleteDeal: (dealId: string) => Promise<void>;
  onContactUpdated: (contact: CrmContact) => void;
};

export function DealDrawer({
  deal,
  pipeline,
  onClose,
  onSaveDeal,
  onMoveDeal,
  onDeleteDeal,
  onContactUpdated,
}: DealDrawerProps) {
  const [title, setTitle] = useState(deal.title);
  const [amount, setAmount] = useState(deal.amount > 0 ? String(deal.amount) : "");
  const [currency, setCurrency] = useState(deal.currency);
  const [notes, setNotes] = useState(deal.notes ?? "");
  const [noteState, setNoteState] = useState("");
  const [tagDraft, setTagDraft] = useState("");
  const [attributionOpen, setAttributionOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);

  const [contactName, setContactName] = useState(deal.contact?.name ?? "");
  const [contactPhone, setContactPhone] = useState(deal.contact?.phone ?? "");
  const [contactEmail, setContactEmail] = useState(deal.contact?.email ?? "");
  const [contactCompany, setContactCompany] = useState(deal.contact?.company ?? "");
  const [contactSaving, setContactSaving] = useState(false);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const activeStages = pipeline.stages.filter((s) => s.stageType === "active");
  const wonStage = pipeline.stages.find((s) => s.stageType === "won") ?? null;
  const lostStage = pipeline.stages.find((s) => s.stageType === "lost") ?? null;
  const currentStage = pipeline.stages.find((s) => s.id === deal.stageId) ?? null;

  const digits = (contactPhone || "").replace(/\D/g, "");
  const tgHandle = deal.contact?.telegramHandle?.replace(/^@/, "");
  const telegramUrl = tgHandle
    ? `https://t.me/${tgHandle}`
    : digits
      ? `https://t.me/+${digits}`
      : "";

  const src = sourceAppearance(deal.source);
  const utmEntries = Object.entries(deal.utm).filter(([, value]) => Boolean(value));
  const answerItems = deal.answers.items ?? [];
  const extractedEntries = Object.entries(deal.answers.extractedData ?? {});

  async function commitContactField(patch: {
    name?: string;
    phone?: string | null;
    email?: string | null;
    company?: string | null;
  }) {
    if (contactSaving) return;
    setContactSaving(true);
    try {
      if (deal.contactId) {
        const res = await crmFetch<{ contact: CrmContact }>(`/api/crm/contacts/${deal.contactId}`, {
          method: "PATCH",
          body: JSON.stringify(patch),
        });
        onContactUpdated(res.contact);
      } else {
        const payload = {
          name: contactName.trim() || contactPhone.trim() || contactEmail.trim() || "Без имени",
          phone: contactPhone.trim() || null,
          email: contactEmail.trim() || null,
          company: contactCompany.trim() || null,
        };
        if (!payload.phone && !payload.email && !contactName.trim() && !payload.company) return;
        const created = await crmFetch<{ contact: CrmContact }>("/api/crm/contacts", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        await onSaveDeal(
          deal.id,
          { contactId: created.contact.id },
          (current) => ({ ...current, contactId: created.contact.id, contact: created.contact }),
        );
      }
    } finally {
      setContactSaving(false);
    }
  }

  function addTag() {
    const clean = tagDraft.trim().slice(0, 40);
    if (!clean) return;
    if (deal.tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setTagDraft("");
      return;
    }
    const nextTags = [...deal.tags, clean].slice(0, 20);
    setTagDraft("");
    void onSaveDeal(deal.id, { tags: nextTags }, (item) => ({ ...item, tags: nextTags }));
  }

  function removeTag(tag: string) {
    const nextTags = deal.tags.filter((t) => t !== tag);
    void onSaveDeal(deal.id, { tags: nextTags }, (item) => ({ ...item, tags: nextTags }));
  }

  return (
    <div className="fixed inset-0 z-[80] flex justify-end">
      <button
        type="button"
        aria-label="Закрыть карточку сделки"
        className="absolute inset-0 bg-zinc-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside className="studio-ink relative flex h-full w-full max-w-[820px] flex-col overflow-hidden bg-white text-zinc-950 shadow-2xl">
        {/* Шапка карточки */}
        <header className="flex items-start justify-between gap-4 border-b border-zinc-200/80 px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${src.tone}`}
              >
                <span>{src.label}</span>
              </span>
              {deal.sourceLabel ? (
                <span className="text-[12px] text-zinc-500">{deal.sourceLabel}</span>
              ) : null}
              {currentStage?.stageType === "won" ? (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                  <span>Успешно</span>
                </span>
              ) : null}
              {currentStage?.stageType === "lost" ? (
                <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-[#cf0234]">
                  <span>{deal.lostReason ? `Отказ: ${deal.lostReason}` : "Отказ"}</span>
                </span>
              ) : null}
            </div>

            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => {
                const clean = title.trim();
                if (!clean || clean === deal.title) {
                  setTitle(deal.title);
                  return;
                }
                void onSaveDeal(deal.id, { title: clean }, (item) => ({ ...item, title: clean }));
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") (event.target as HTMLInputElement).blur();
              }}
              className="mt-1.5 w-full rounded-lg border border-transparent px-1.5 py-1 -mx-1.5 text-[20px] font-semibold tracking-tight text-zinc-950 outline-none transition-colors hover:border-zinc-200 focus:border-zinc-300"
            />
          </div>

          <button
            type="button"
            aria-label="Закрыть"
            onClick={onClose}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Прогресс-бар этапов воронки */}
        <div className="border-b border-zinc-200/80 bg-zinc-50/70 px-5 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {activeStages.map((stage) => {
              const isCurrent = deal.stageId === stage.id;
              return (
                <button
                  key={stage.id}
                  type="button"
                  onClick={() => {
                    if (stage.id !== deal.stageId) onMoveDeal(deal, stage);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-all ${
                    isCurrent
                      ? "border-zinc-900 bg-zinc-900 text-white shadow-xs"
                      : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: stage.color }}
                  />
                  <span>{stage.name}</span>
                </button>
              );
            })}

            {wonStage ? (
              <button
                type="button"
                onClick={() => {
                  if (wonStage.id !== deal.stageId) onMoveDeal(deal, wonStage);
                }}
                className={`ml-auto inline-flex items-center rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                  deal.stageId === wonStage.id
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                }`}
              >
                <span>{wonStage.name}</span>
              </button>
            ) : null}

            {lostStage ? (
              <button
                type="button"
                onClick={() => {
                  if (lostStage.id !== deal.stageId) onMoveDeal(deal, lostStage);
                }}
                className={`inline-flex items-center rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                  deal.stageId === lostStage.id
                    ? "border-[#cf0234] bg-[#cf0234] text-white"
                    : "border-rose-200 bg-rose-50 text-[#cf0234] hover:bg-rose-100"
                }`}
              >
                <span>{lostStage.name}</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Двухколоночный контент */}
        <div className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[340px_1fr]">
          {/* Левая колонка: структура сделки и контакт */}
          <div className="space-y-5 border-b border-zinc-200/80 p-5 lg:border-b-0 lg:border-r">
            {/* Бюджет и валюта */}
            <section>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <span>Бюджет</span>
              </p>
              <div className="mt-2 flex items-center gap-2">
                <input
                  value={amount}
                  inputMode="decimal"
                  placeholder="0"
                  onChange={(event) => setAmount(event.target.value)}
                  onBlur={() => {
                    const parsed = amount.trim()
                      ? Number(amount.replace(/\s+/g, "").replace(",", "."))
                      : 0;
                    const nextAmount = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
                    if (nextAmount === deal.amount) return;
                    void onSaveDeal(deal.id, { amount: nextAmount }, (item) => ({
                      ...item,
                      amount: nextAmount,
                    }));
                  }}
                  className="h-9 flex-1 rounded-xl border border-zinc-200 bg-white px-3 text-[14px] font-semibold text-zinc-950 outline-none"
                />
                <select
                  aria-label="Валюта"
                  value={currency}
                  onChange={(event) => {
                    const next = event.target.value;
                    setCurrency(next);
                    void onSaveDeal(deal.id, { currency: next }, (item) => ({
                      ...item,
                      currency: next,
                    }));
                  }}
                  className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[13px] font-medium text-zinc-900 outline-none"
                >
                  {CRM_CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </div>
            </section>

            {/* Контакт */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  <span>Контакт</span>
                </p>
                {contactSaving ? (
                  <span className="text-[11px] text-zinc-400">Сохранение…</span>
                ) : null}
              </div>

              <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50/50 p-3">
                <input
                  value={contactName}
                  placeholder="Имя клиента"
                  onChange={(event) => setContactName(event.target.value)}
                  onBlur={() => {
                    if (contactName.trim() !== (deal.contact?.name ?? "")) {
                      void commitContactField({ name: contactName.trim() });
                    }
                  }}
                  className="h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[13px] font-medium text-zinc-950 outline-none"
                />
                <label className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5">
                  <Phone className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <input
                    value={contactPhone}
                    placeholder="Телефон"
                    onChange={(event) => setContactPhone(event.target.value)}
                    onBlur={() => {
                      if (contactPhone.trim() !== (deal.contact?.phone ?? "")) {
                        void commitContactField({ phone: contactPhone.trim() || null });
                      }
                    }}
                    className="h-8 w-full border-0 bg-transparent text-[13px] text-zinc-900 outline-none"
                  />
                </label>
                <label className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5">
                  <Mail className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <input
                    value={contactEmail}
                    placeholder="Email"
                    onChange={(event) => setContactEmail(event.target.value)}
                    onBlur={() => {
                      if (contactEmail.trim() !== (deal.contact?.email ?? "")) {
                        void commitContactField({ email: contactEmail.trim() || null });
                      }
                    }}
                    className="h-8 w-full border-0 bg-transparent text-[13px] text-zinc-900 outline-none"
                  />
                </label>
                <label className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5">
                  <Building2 className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <input
                    value={contactCompany}
                    placeholder="Компания"
                    onChange={(event) => setContactCompany(event.target.value)}
                    onBlur={() => {
                      if (contactCompany.trim() !== (deal.contact?.company ?? "")) {
                        void commitContactField({ company: contactCompany.trim() || null });
                      }
                    }}
                    className="h-8 w-full border-0 bg-transparent text-[13px] text-zinc-900 outline-none"
                  />
                </label>
              </div>

              {(digits || telegramUrl || contactPhone) ? (
                <div className="flex flex-wrap gap-1.5">
                  {digits ? (
                    <a
                      href={`https://wa.me/${digits}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#25D366] px-2.5 text-[12px] font-medium text-white"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span>WhatsApp</span>
                    </a>
                  ) : null}
                  {telegramUrl ? (
                    <a
                      href={telegramUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#229ED9] px-2.5 text-[12px] font-medium text-white"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span>Telegram</span>
                    </a>
                  ) : null}
                  {contactPhone ? (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(contactPhone).then(() => {
                          setCopiedPhone(true);
                          window.setTimeout(() => setCopiedPhone(false), 1600);
                        });
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12px] font-medium text-zinc-700 hover:bg-zinc-50"
                    >
                      {copiedPhone ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedPhone ? "Скопировано" : "Копия"}</span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </section>

            {/* Теги */}
            <section>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <span>Теги</span>
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {deal.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[12px] text-zinc-800"
                  >
                    <span>{tag}</span>
                    <button
                      type="button"
                      onClick={() => removeTag(tag)}
                      className="text-zinc-400 hover:text-[#cf0234]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="mt-2 flex gap-1.5">
                <input
                  value={tagDraft}
                  placeholder="Добавить тег…"
                  onChange={(event) => setTagDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addTag();
                    }
                  }}
                  className="h-8 flex-1 rounded-lg border border-zinc-200 px-2.5 text-[12.5px] outline-none"
                />
                <button
                  type="button"
                  onClick={addTag}
                  className="grid h-8 w-8 place-items-center rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </section>

            {/* Сворачиваемая атрибуция */}
            <section className="rounded-xl border border-zinc-200/80">
              <button
                type="button"
                onClick={() => setAttributionOpen((prev) => !prev)}
                className="flex w-full items-center justify-between px-3 py-2.5 text-left text-[12.5px] font-medium text-zinc-800"
              >
                <span>Источник и UTM</span>
                {attributionOpen ? (
                  <ChevronUp className="h-4 w-4 text-zinc-400" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-zinc-400" />
                )}
              </button>
              {attributionOpen ? (
                <div className="space-y-1.5 border-t border-zinc-100 px-3 py-2.5 text-[12px] text-zinc-600">
                  <p>
                    <span className="text-zinc-400">Источник: </span>
                    <span>
                      {deal.answers.siteId ? (
                        <Link
                          href={`/funnels/${deal.answers.siteId}`}
                          className="font-medium text-zinc-900 underline-offset-2 hover:underline"
                        >
                          {deal.sourceLabel || src.label}
                        </Link>
                      ) : (
                        deal.sourceLabel || src.label
                      )}
                    </span>
                  </p>
                  {deal.answers.bonusTitle ? (
                    <p>
                      <span className="text-zinc-400">Бонус: </span>
                      <span>{deal.answers.bonusTitle}</span>
                    </p>
                  ) : null}
                  {deal.answers.pageUrl ? (
                    <p className="truncate">
                      <span className="text-zinc-400">Страница: </span>
                      <span>{deal.answers.pageUrl}</span>
                    </p>
                  ) : null}
                  {utmEntries.map(([key, value]) => (
                    <p key={key}>
                      <span className="text-zinc-400">{key}: </span>
                      <span>{value}</span>
                    </p>
                  ))}
                  {utmEntries.length === 0 && !deal.answers.pageUrl && !deal.answers.bonusTitle ? (
                    <p className="text-zinc-400">UTM-метки отсутствуют.</p>
                  ) : null}
                </div>
              ) : null}
            </section>

            {/* Удаление сделки */}
            <div className="pt-2">
              {confirmDelete ? (
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void onDeleteDeal(deal.id)}
                    className="rounded-lg bg-[#cf0234] px-3 py-1.5 text-[12.5px] font-medium text-white"
                  >
                    <span>Подтвердить удаление</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="text-[12.5px] text-zinc-500"
                  >
                    <span>Отмена</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 text-[12.5px] text-zinc-400 hover:text-[#cf0234]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Удалить сделку</span>
                </button>
              )}
            </div>
          </div>

          {/* Правая колонка: контекст, заметки и задел под таймлайн Фазы 2 */}
          <div className="space-y-6 p-5">
            {(answerItems.length > 0 || extractedEntries.length > 0 || deal.answers.resultText || deal.answers.eventReason) ? (
              <section>
                <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
                  <span>Данные формы / агента</span>
                </h3>
                <div className="mt-3 space-y-3 rounded-2xl border border-zinc-200/80 bg-zinc-50/50 p-4">
                  {deal.answers.eventReason ? (
                    <div>
                      <p className="text-[11.5px] text-zinc-400">Причина передачи</p>
                      <p className="mt-0.5 text-[14px] font-medium text-zinc-950">
                        <span>{deal.answers.eventReason}</span>
                      </p>
                    </div>
                  ) : null}

                  {deal.answers.resultText ? (
                    <div>
                      <p className="text-[11.5px] text-zinc-400">Итог расчёта</p>
                      <p className="mt-0.5 whitespace-pre-wrap text-[13.5px] text-zinc-800">
                        <span>{deal.answers.resultText}</span>
                      </p>
                    </div>
                  ) : null}

                  {answerItems.map((item, idx) => (
                    <div key={`${item.questionId}-${idx}`}>
                      <p className="text-[11.5px] text-zinc-400">
                        <span>{item.questionTitle || "Вопрос"}</span>
                      </p>
                      <p className="mt-0.5 text-[14px] text-zinc-950">
                        <span>{item.answerText || "—"}</span>
                      </p>
                      {item.fileUrl ? (
                        <a
                          href={item.fileUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1.5 inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#cf0234]"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>{item.fileName || "Открыть файл"}</span>
                        </a>
                      ) : null}
                    </div>
                  ))}

                  {answerItems.length === 0 &&
                    extractedEntries.map(([key, value]) => (
                      <div key={key}>
                        <p className="text-[11.5px] text-zinc-400">{key}</p>
                        <p className="mt-0.5 text-[14px] text-zinc-950">{value}</p>
                      </div>
                    ))}
                </div>
              </section>
            ) : null}

            <section>
              <div className="flex items-center justify-between">
                <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
                  <span>Заметка менеджера</span>
                </h3>
                {noteState ? (
                  <span className="text-[11.5px] text-zinc-500">{noteState}</span>
                ) : null}
              </div>
              <textarea
                value={notes}
                rows={6}
                placeholder="Зафиксируйте договорённости, бюджет или детали по клиенту…"
                onChange={(event) => setNotes(event.target.value)}
                onBlur={() => {
                  const normalized = notes.trim();
                  if (normalized === (deal.notes ?? "")) return;
                  setNoteState("Сохраняем…");
                  void onSaveDeal(
                    deal.id,
                    { notes: normalized || null },
                    (item) => ({ ...item, notes: normalized || null }),
                  ).then((saved) => setNoteState(saved ? "Сохранено ✓" : "Ошибка"));
                }}
                className="mt-2 w-full resize-y rounded-2xl border border-zinc-200 bg-white p-3.5 text-[13.5px] leading-relaxed text-zinc-950 outline-none"
              />
            </section>

            {/* Контейнер активности / истории (задел под Фазу 2) */}
            <section>
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
                <span>История и события</span>
              </h3>
              <div className="mt-3 space-y-2.5 rounded-2xl border border-zinc-200/80 bg-zinc-50/40 p-4 text-[12.5px] text-zinc-600">
                <div className="flex items-center justify-between">
                  <span>Сделка создана</span>
                  <span className="text-zinc-400">
                    {new Date(deal.createdAt).toLocaleString("ru-RU")}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Последнее обновление</span>
                  <span className="text-zinc-400">
                    {new Date(deal.updatedAt).toLocaleString("ru-RU")}
                  </span>
                </div>
                {deal.closedAt ? (
                  <div className="flex items-center justify-between">
                    <span>Дата закрытия</span>
                    <span className="text-zinc-400">
                      {new Date(deal.closedAt).toLocaleString("ru-RU")}
                    </span>
                  </div>
                ) : null}
                {deal.lostReason ? (
                  <div className="flex items-center justify-between text-[#cf0234]">
                    <span>Причина отказа</span>
                    <span className="font-medium">{deal.lostReason}</span>
                  </div>
                ) : null}
              </div>
            </section>
          </div>
        </div>
      </aside>
    </div>
  );
}
