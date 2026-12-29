"use client";

import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  EyeOff,
  ListChecks,
  MessageSquarePlus,
  Phone,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";

import { useI18n } from "@/lib/i18n/locale-provider";
import {
  META_LEAD_FORM_CONTACT_FIELDS,
  META_LEAD_FORM_LOCALES,
  type MetaLeadFormContactField,
  type MetaLeadFormCustomQuestion,
  type MetaLeadFormLocale,
  type MetaLeadFormThankYouButtonType,
  type NormalizedMetaLeadFormConfig,
} from "@/lib/meta/ads-utils";
import { cn } from "@/lib/utils";

type BuilderTab = "intro" | "questions" | "contacts" | "thank_you";

const LOCALE_LABELS: Record<MetaLeadFormLocale, string> = {
  RU_RU: "Русский (RU)",
  EN_US: "English (US)",
  SK_SK: "Slovenčina (SK)",
  CS_CZ: "Čeština (CZ)",
  DE_DE: "Deutsch (DE)",
  IT_IT: "Italiano (IT)",
  PL_PL: "Polski (PL)",
  ES_ES: "Español (ES)",
  UK_UA: "Українська (UA)",
};

const fieldClass =
  "h-10 w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-[13px] text-gray-900 outline-none placeholder:text-gray-400 hover:border-gray-300 focus:border-strike";
const textareaClass =
  "w-full rounded-xl border border-gray-200 bg-[#ffffff] px-3 py-2 text-[13px] text-gray-900 outline-none placeholder:text-gray-400 hover:border-gray-300 focus:border-strike";

function isValidUrlClient(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function isValidPhoneClient(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^\+?[0-9][0-9\s\-()]{5,20}$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 6 && digits.length <= 15;
}

export function MetaAdsLeadFormBuilder({
  value,
  privacyPolicyUrl,
  onChange,
  onPrivacyPolicyUrlChange,
  pageName,
  defaultPrivacyPolicyUrl,
}: {
  value: NormalizedMetaLeadFormConfig;
  privacyPolicyUrl: string;
  onChange: (next: NormalizedMetaLeadFormConfig) => void;
  onPrivacyPolicyUrlChange: (url: string) => void;
  pageName?: string | null;
  defaultPrivacyPolicyUrl?: string;
}) {
  const { dict } = useI18n();
  const lf = dict.leadsMetaAds.leadFormBuilder;

  const [activeTab, setActiveTab] = useState<BuilderTab>("intro");

  const update = (patch: Partial<NormalizedMetaLeadFormConfig>) => {
    onChange({ ...value, ...patch });
  };

  // Warning dots per tab
  const questionsHasWarning = value.customQuestions.some(
    (q) =>
      !q.label.trim() ||
      (q.type === "multiple_choice" && q.options.filter((o) => o.trim()).length < 2),
  );
  const contactsHasWarning =
    value.contactFields.length === 0 || !isValidUrlClient(privacyPolicyUrl);
  const thankYouHasWarning =
    value.thankYouButtonType === "CALL_BUSINESS"
      ? !isValidPhoneClient(value.thankYouPhone)
      : Boolean(value.thankYouWebsiteUrl.trim()) && !isValidUrlClient(value.thankYouWebsiteUrl);

  const tabs: Array<{ id: BuilderTab; label: string; warn: boolean }> = [
    { id: "intro", label: lf.tabIntro, warn: false },
    { id: "questions", label: lf.tabQuestions, warn: questionsHasWarning },
    { id: "contacts", label: lf.tabContacts, warn: contactsHasWarning },
    { id: "thank_you", label: lf.tabThankYou, warn: thankYouHasWarning },
  ];

  // Intro bullets handlers
  const handleBulletChange = (idx: number, text: string) => {
    const next = [...value.introBullets];
    next[idx] = text;
    update({ introBullets: next });
  };
  const handleAddBullet = () => {
    if (value.introBullets.length >= 5) return;
    update({ introBullets: [...value.introBullets, ""] });
  };
  const handleRemoveBullet = (idx: number) => {
    update({ introBullets: value.introBullets.filter((_, i) => i !== idx) });
  };

  // Custom questions handlers
  const handleAddQuestion = (type: "multiple_choice" | "short_answer") => {
    if (value.customQuestions.length >= 15) return;
    const newQ: MetaLeadFormCustomQuestion = {
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      label: "",
      options: type === "multiple_choice" ? ["", ""] : [],
    };
    update({ customQuestions: [...value.customQuestions, newQ] });
  };

  const handleUpdateQuestion = (idx: number, patch: Partial<MetaLeadFormCustomQuestion>) => {
    const next = value.customQuestions.map((q, i) => (i === idx ? { ...q, ...patch } : q));
    update({ customQuestions: next });
  };

  const handleMoveQuestion = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= value.customQuestions.length) return;
    const next = [...value.customQuestions];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved!);
    update({ customQuestions: next });
  };

  const handleRemoveQuestion = (idx: number) => {
    update({ customQuestions: value.customQuestions.filter((_, i) => i !== idx) });
  };

  const handleOptionChange = (qIdx: number, optIdx: number, text: string) => {
    const q = value.customQuestions[qIdx];
    if (!q) return;
    const opts = [...q.options];
    opts[optIdx] = text;
    handleUpdateQuestion(qIdx, { options: opts });
  };

  const handleAddOption = (qIdx: number) => {
    const q = value.customQuestions[qIdx];
    if (!q || q.options.length >= 10) return;
    handleUpdateQuestion(qIdx, { options: [...q.options, ""] });
  };

  const handleRemoveOption = (qIdx: number, optIdx: number) => {
    const q = value.customQuestions[qIdx];
    if (!q) return;
    handleUpdateQuestion(qIdx, { options: q.options.filter((_, i) => i !== optIdx) });
  };

  const toggleContactField = (field: MetaLeadFormContactField) => {
    const exists = value.contactFields.includes(field);
    const next = exists
      ? value.contactFields.filter((f) => f !== field)
      : [...value.contactFields, field];
    update({ contactFields: next });
  };

  const contactFieldLabel = (field: MetaLeadFormContactField): string => {
    switch (field) {
      case "FULL_NAME":
        return lf.fieldFullName;
      case "PHONE":
        return lf.fieldPhone;
      case "EMAIL":
        return lf.fieldEmail;
      case "CITY":
        return lf.fieldCity;
      case "COMPANY_NAME":
        return lf.fieldCompany;
    }
  };

  const displayPageName = pageName?.trim() || lf.previewDefaultPage;
  const pageInitial = displayPageName.charAt(0).toUpperCase() || "S";
  const previewBullets = value.introBullets.map((b) => b.trim()).filter(Boolean);
  const previewButtonDefault =
    value.thankYouButtonType === "CALL_BUSINESS"
      ? lf.thankYouActionCall
      : value.thankYouButtonType === "DOWNLOAD"
        ? lf.thankYouActionDownload
        : lf.thankYouActionWebsite;

  return (
    <div className="rounded-2xl border border-gray-200 bg-neutral-50/60 p-4 sm:p-5">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
        {/* LEFT COLUMN: 4-tab editor */}
        <div className="min-w-0 space-y-4">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "border-gray-900 bg-gray-900 text-[#ffffff]"
                      : "border-gray-200 bg-[#ffffff] text-gray-700 hover:border-gray-300 hover:bg-neutral-50",
                  )}
                >
                  <span>{tab.label}</span>
                  {tab.warn ? (
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        active ? "bg-amber-300" : "bg-amber-500",
                      )}
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="rounded-2xl border border-gray-200 bg-[#ffffff] p-4">
            {/* TAB 1: INTRO */}
            {activeTab === "intro" ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-neutral-50/70 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-gray-900">{lf.showIntroLabel}</p>
                    <p className="text-[11.5px] text-gray-500">{lf.showIntroHint}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={value.showIntro}
                    onClick={() => update({ showIntro: !value.showIntro })}
                    className={cn(
                      "relative h-6 w-11 shrink-0 rounded-full transition-colors",
                      value.showIntro ? "bg-emerald-600" : "bg-gray-300",
                    )}
                  >
                    <span
                      className={cn(
                        "absolute top-0.5 left-0.5 size-5 rounded-full bg-[#ffffff] shadow transition-transform",
                        value.showIntro ? "translate-x-5" : "translate-x-0",
                      )}
                    />
                  </button>
                </div>

                {value.showIntro ? (
                  <>
                    <div>
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-gray-700">
                          {lf.introHeadlineLabel}
                        </label>
                        <span className="text-[11px] tabular-nums text-gray-400">
                          {value.headline.length}/60
                        </span>
                      </div>
                      <input
                        type="text"
                        maxLength={60}
                        value={value.headline}
                        onChange={(e) => update({ headline: e.target.value })}
                        placeholder={lf.introHeadlinePlaceholder}
                        className={fieldClass}
                      />
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                        {lf.introStyleLabel}
                      </label>
                      <div className="grid grid-cols-2 gap-1 rounded-xl border border-gray-200 bg-neutral-100 p-1">
                        {(
                          [
                            { id: "LIST_STYLE" as const, label: lf.introStyleList },
                            { id: "PARAGRAPH_STYLE" as const, label: lf.introStyleParagraph },
                          ]
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => update({ introStyle: opt.id })}
                            className={cn(
                              "rounded-lg px-3 py-1.5 text-xs font-medium transition-all",
                              value.introStyle === opt.id
                                ? "bg-[#ffffff] text-gray-900 shadow-xs"
                                : "text-gray-600 hover:text-gray-900",
                            )}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {value.introStyle === "LIST_STYLE" ? (
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-gray-700">
                          {lf.introBulletsLabel}
                        </label>
                        {value.introBullets.map((bullet, idx) => (
                          <div key={idx} className="flex items-center gap-2">
                            <input
                              type="text"
                              value={bullet}
                              placeholder={lf.introBulletPlaceholder}
                              onChange={(e) => handleBulletChange(idx, e.target.value)}
                              className={fieldClass}
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveBullet(idx)}
                              aria-label={lf.removeItem}
                              className="grid size-10 shrink-0 place-items-center rounded-xl border border-gray-200 bg-[#ffffff] text-gray-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        ))}
                        {value.introBullets.length < 5 ? (
                          <button
                            type="button"
                            onClick={handleAddBullet}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-dashed border-gray-300 bg-neutral-50/70 px-3 text-xs font-medium text-gray-700 hover:border-gray-400 hover:bg-neutral-100"
                          >
                            <Plus className="size-3.5" />
                            <span>{lf.addBulletButton}</span>
                          </button>
                        ) : null}
                      </div>
                    ) : (
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                          {lf.introParagraphLabel}
                        </label>
                        <textarea
                          rows={4}
                          value={value.introParagraph}
                          onChange={(e) => update({ introParagraph: e.target.value })}
                          placeholder={lf.introParagraphPlaceholder}
                          className={textareaClass}
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex items-center gap-2.5 rounded-xl border border-dashed border-gray-200 bg-neutral-50/70 px-4 py-4 text-xs text-gray-500">
                    <EyeOff className="size-4 shrink-0 text-gray-400" />
                    <span>{lf.introHiddenNote}</span>
                  </div>
                )}
              </div>
            ) : null}

            {/* TAB 2: QUESTIONS */}
            {activeTab === "questions" ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={value.customQuestions.length >= 15}
                    onClick={() => handleAddQuestion("multiple_choice")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-gray-800 hover:border-gray-300 hover:bg-neutral-50 disabled:opacity-40"
                  >
                    <ListChecks className="size-3.5 text-gray-600" />
                    <span>{lf.addMultipleChoiceButton}</span>
                  </button>
                  <button
                    type="button"
                    disabled={value.customQuestions.length >= 15}
                    onClick={() => handleAddQuestion("short_answer")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-gray-200 bg-[#ffffff] px-3 text-xs font-medium text-gray-800 hover:border-gray-300 hover:bg-neutral-50 disabled:opacity-40"
                  >
                    <MessageSquarePlus className="size-3.5 text-gray-600" />
                    <span>{lf.addShortAnswerButton}</span>
                  </button>
                  <span className="ml-auto text-[11px] tabular-nums text-gray-400">
                    {value.customQuestions.length}/15
                  </span>
                </div>

                {value.customQuestions.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-gray-200 bg-neutral-50/70 px-4 py-6 text-center text-xs text-gray-500">
                    {lf.questionsEmptyNote}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {value.customQuestions.map((q, qIdx) => {
                      const nonEmptyOptions = q.options.filter((o) => o.trim()).length;
                      const optionsTooFew = q.type === "multiple_choice" && nonEmptyOptions < 2;
                      return (
                        <div
                          key={q.id}
                          className="rounded-xl border border-gray-200 bg-neutral-50/60 p-3.5"
                        >
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-[#ffffff] px-2.5 py-0.5 text-[11px] font-medium text-gray-700">
                              <span>#{qIdx + 1}</span>
                              <span>·</span>
                              <span>
                                {q.type === "multiple_choice"
                                  ? lf.questionTypeMultiple
                                  : lf.questionTypeShort}
                              </span>
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={qIdx === 0}
                                onClick={() => handleMoveQuestion(qIdx, -1)}
                                aria-label={lf.moveUp}
                                className="grid size-7 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-gray-500 hover:bg-neutral-50 hover:text-gray-900 disabled:opacity-35"
                              >
                                <ArrowUp className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={qIdx === value.customQuestions.length - 1}
                                onClick={() => handleMoveQuestion(qIdx, 1)}
                                aria-label={lf.moveDown}
                                className="grid size-7 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-gray-500 hover:bg-neutral-50 hover:text-gray-900 disabled:opacity-35"
                              >
                                <ArrowDown className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveQuestion(qIdx)}
                                aria-label={lf.removeItem}
                                className="grid size-7 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-gray-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </div>
                          </div>

                          <input
                            type="text"
                            maxLength={200}
                            value={q.label}
                            placeholder={lf.questionPlaceholder}
                            onChange={(e) => handleUpdateQuestion(qIdx, { label: e.target.value })}
                            className={fieldClass}
                          />

                          {q.type === "multiple_choice" ? (
                            <div className="mt-3 space-y-2 pl-2">
                              {q.options.map((opt, optIdx) => (
                                <div key={optIdx} className="flex items-center gap-2">
                                  <span className="size-3.5 shrink-0 rounded-full border border-gray-300 bg-[#ffffff]" />
                                  <input
                                    type="text"
                                    maxLength={100}
                                    value={opt}
                                    placeholder={lf.optionPlaceholder.replace(
                                      "{num}",
                                      String(optIdx + 1),
                                    )}
                                    onChange={(e) =>
                                      handleOptionChange(qIdx, optIdx, e.target.value)
                                    }
                                    className="h-9 w-full rounded-lg border border-gray-200 bg-[#ffffff] px-2.5 text-xs text-gray-900 outline-none placeholder:text-gray-400 focus:border-strike"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveOption(qIdx, optIdx)}
                                    aria-label={lf.removeItem}
                                    className="grid size-8 shrink-0 place-items-center rounded-lg border border-gray-200 bg-[#ffffff] text-gray-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                                  >
                                    <X className="size-3.5" />
                                  </button>
                                </div>
                              ))}
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                {q.options.length < 10 ? (
                                  <button
                                    type="button"
                                    onClick={() => handleAddOption(qIdx)}
                                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-dashed border-gray-300 bg-[#ffffff] px-2.5 text-[11.5px] font-medium text-gray-700 hover:border-gray-400"
                                  >
                                    <Plus className="size-3" />
                                    <span>{lf.addOptionButton}</span>
                                  </button>
                                ) : (
                                  <span />
                                )}
                                {optionsTooFew ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                                    <AlertCircle className="size-3" />
                                    {lf.minOptionsWarning}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}

            {/* TAB 3: CONTACTS & PRIVACY */}
            {activeTab === "contacts" ? (
              <div className="space-y-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-gray-700">
                      {lf.contactHeadlineLabel}
                    </label>
                    <span className="text-[11px] tabular-nums text-gray-400">
                      {value.contactHeadline.length}/60
                    </span>
                  </div>
                  <input
                    type="text"
                    maxLength={60}
                    value={value.contactHeadline}
                    onChange={(e) => update({ contactHeadline: e.target.value })}
                    placeholder={lf.contactHeadlinePlaceholder}
                    className={fieldClass}
                  />
                </div>

                <div>
                  <label className="mb-2 block text-xs font-semibold text-gray-700">
                    {lf.contactFieldsLabel}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {META_LEAD_FORM_CONTACT_FIELDS.map((field) => {
                      const active = value.contactFields.includes(field);
                      return (
                        <button
                          key={field}
                          type="button"
                          onClick={() => toggleContactField(field)}
                          className={cn(
                            "inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors",
                            active
                              ? "border-gray-900 bg-gray-900 text-[#ffffff]"
                              : "border-gray-200 bg-[#ffffff] text-gray-700 hover:border-gray-300 hover:bg-neutral-50",
                          )}
                        >
                          {active ? <Check className="size-3.5" strokeWidth={2.5} /> : null}
                          <span>{contactFieldLabel(field)}</span>
                        </button>
                      );
                    })}
                  </div>
                  {value.contactFields.length === 0 ? (
                    <p className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-medium text-amber-700">
                      <AlertCircle className="size-3.5" />
                      {lf.minContactsWarning}
                    </p>
                  ) : null}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                      {lf.localeLabel}
                    </label>
                    <select
                      value={value.locale}
                      onChange={(e) =>
                        update({ locale: e.target.value as MetaLeadFormLocale })
                      }
                      className={fieldClass}
                    >
                      {META_LEAD_FORM_LOCALES.map((loc) => (
                        <option key={loc} value={loc}>
                          {LOCALE_LABELS[loc]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                      {lf.privacyLinkTextLabel}
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={value.privacyPolicyText}
                      onChange={(e) => update({ privacyPolicyText: e.target.value })}
                      placeholder="Privacy Policy"
                      className={fieldClass}
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-gray-700">
                      {lf.privacyUrlLabel}
                    </label>
                    {defaultPrivacyPolicyUrl && privacyPolicyUrl !== defaultPrivacyPolicyUrl ? (
                      <button
                        type="button"
                        onClick={() => onPrivacyPolicyUrlChange(defaultPrivacyPolicyUrl)}
                        className="text-[11px] font-medium text-gray-600 underline decoration-gray-300 underline-offset-2 hover:text-gray-900"
                      >
                        {lf.useDefaultPrivacyButton}
                      </button>
                    ) : null}
                  </div>
                  <input
                    type="url"
                    value={privacyPolicyUrl}
                    onChange={(e) => onPrivacyPolicyUrlChange(e.target.value)}
                    placeholder="https://www.strikeplatform.io/privacy"
                    className={fieldClass}
                  />
                </div>
              </div>
            ) : null}

            {/* TAB 4: THANK YOU */}
            {activeTab === "thank_you" ? (
              <div className="space-y-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-gray-700">
                      {lf.thankYouTitleLabel}
                    </label>
                    <span className="text-[11px] tabular-nums text-gray-400">
                      {value.thankYouTitle.length}/60
                    </span>
                  </div>
                  <input
                    type="text"
                    maxLength={60}
                    value={value.thankYouTitle}
                    onChange={(e) => update({ thankYouTitle: e.target.value })}
                    placeholder={lf.thankYouTitlePlaceholder}
                    className={fieldClass}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                    {lf.thankYouBodyLabel}
                  </label>
                  <textarea
                    rows={3}
                    maxLength={300}
                    value={value.thankYouBody}
                    onChange={(e) => update({ thankYouBody: e.target.value })}
                    placeholder={lf.thankYouBodyPlaceholder}
                    className={textareaClass}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                      {lf.thankYouActionLabel}
                    </label>
                    <select
                      value={value.thankYouButtonType}
                      onChange={(e) =>
                        update({
                          thankYouButtonType: e.target.value as MetaLeadFormThankYouButtonType,
                        })
                      }
                      className={fieldClass}
                    >
                      <option value="VIEW_WEBSITE">{lf.thankYouActionWebsite}</option>
                      <option value="CALL_BUSINESS">{lf.thankYouActionCall}</option>
                      <option value="DOWNLOAD">{lf.thankYouActionDownload}</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                      {lf.thankYouButtonTextLabel}
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={value.thankYouButtonText}
                      onChange={(e) => update({ thankYouButtonText: e.target.value })}
                      placeholder={previewButtonDefault}
                      className={fieldClass}
                    />
                  </div>
                </div>

                {value.thankYouButtonType === "CALL_BUSINESS" ? (
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                      {lf.thankYouPhoneLabel}
                    </label>
                    <input
                      type="tel"
                      value={value.thankYouPhone}
                      onChange={(e) => update({ thankYouPhone: e.target.value })}
                      placeholder="+421900123456"
                      className={fieldClass}
                    />
                  </div>
                ) : (
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-gray-700">
                      {lf.thankYouWebsiteUrlLabel}
                    </label>
                    <input
                      type="url"
                      value={value.thankYouWebsiteUrl}
                      onChange={(e) => update({ thankYouWebsiteUrl: e.target.value })}
                      placeholder={privacyPolicyUrl || "https://example.com"}
                      className={fieldClass}
                    />
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>

        {/* RIGHT COLUMN: Live Phone Preview */}
        <div className="lg:sticky lg:top-4 lg:self-start">
          <div className="mx-auto max-w-[280px] rounded-[28px] border-[5px] border-gray-900 bg-neutral-100 p-2.5 shadow-md">
            <div className="mb-2 flex items-center justify-between px-2 pt-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                {lf.previewBadge}
              </span>
              <div className="flex items-center gap-1">
                {tabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    aria-label={tab.label}
                    className={cn(
                      "h-1.5 rounded-full transition-all",
                      activeTab === tab.id ? "w-4 bg-gray-900" : "w-1.5 bg-gray-300",
                    )}
                  />
                ))}
              </div>
            </div>

            <div className="flex min-h-[360px] flex-col rounded-[20px] border border-gray-200 bg-[#ffffff] p-4 shadow-xs">
              {/* Page header */}
              <div className="mb-3 flex items-center gap-2 border-b border-gray-100 pb-2.5">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-gray-900 text-xs font-bold text-[#ffffff]">
                  {pageInitial}
                </span>
                <span className="truncate text-xs font-semibold text-gray-900">
                  {displayPageName}
                </span>
              </div>

              {/* Screen 1: Intro */}
              {activeTab === "intro" ? (
                value.showIntro ? (
                  <div className="flex flex-1 flex-col">
                    <p className="text-[14px] font-bold leading-snug text-gray-900">
                      {value.headline || lf.introHeadlinePlaceholder}
                    </p>
                    {value.introStyle === "LIST_STYLE" ? (
                      <ul className="mt-3 space-y-2 text-[11.5px] leading-4 text-gray-700">
                        {(previewBullets.length > 0 ? previewBullets : [lf.introBulletPlaceholder]).map(
                          (item, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="mt-1 size-1.5 shrink-0 rounded-full bg-emerald-500" />
                              <span>{item}</span>
                            </li>
                          ),
                        )}
                      </ul>
                    ) : (
                      <p className="mt-3 whitespace-pre-line text-[11.5px] leading-4 text-gray-600">
                        {value.introParagraph || lf.introParagraphPlaceholder}
                      </p>
                    )}
                    <div className="mt-auto pt-4">
                      <div className="flex h-9 items-center justify-center rounded-xl bg-gray-900 text-xs font-semibold text-[#ffffff]">
                        {lf.previewNextButton}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-gray-400">
                    <EyeOff className="mb-2 size-6" />
                    <p>{lf.introHiddenNote}</p>
                  </div>
                )
              ) : null}

              {/* Screen 2: Questions */}
              {activeTab === "questions" ? (
                <div className="flex flex-1 flex-col">
                  {value.customQuestions.length === 0 ? (
                    <p className="my-auto text-center text-[11.5px] text-gray-400">
                      {lf.questionsEmptyNote}
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {value.customQuestions.slice(0, 3).map((q, idx) => (
                        <div key={q.id} className="space-y-1.5">
                          <p className="text-[11.5px] font-semibold text-gray-900">
                            {idx + 1}. {q.label || lf.questionPlaceholder}
                          </p>
                          {q.type === "multiple_choice" ? (
                            <div className="space-y-1">
                              {(q.options.length > 0 ? q.options : ["", ""]).slice(0, 4).map((opt, oi) => (
                                <div
                                  key={oi}
                                  className="flex items-center gap-2 rounded-lg border border-gray-200 bg-neutral-50/70 px-2.5 py-1.5 text-[11px] text-gray-700"
                                >
                                  <span className="size-3 shrink-0 rounded-full border border-gray-300 bg-[#ffffff]" />
                                  <span className="truncate">
                                    {opt.trim() || lf.optionPlaceholder.replace("{num}", String(oi + 1))}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="h-8 rounded-lg border border-gray-200 bg-neutral-50/70 px-2.5 py-1.5 text-[11px] text-gray-400">
                              {lf.questionTypeShort}
                            </div>
                          )}
                        </div>
                      ))}
                      {value.customQuestions.length > 3 ? (
                        <p className="text-center text-[10.5px] text-gray-400">
                          +{value.customQuestions.length - 3}
                        </p>
                      ) : null}
                    </div>
                  )}
                  <div className="mt-auto pt-4">
                    <div className="flex h-9 items-center justify-center rounded-xl bg-gray-900 text-xs font-semibold text-[#ffffff]">
                      {lf.previewNextButton}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Screen 3: Contacts */}
              {activeTab === "contacts" ? (
                <div className="flex flex-1 flex-col">
                  <p className="text-[13px] font-bold leading-snug text-gray-900">
                    {value.contactHeadline || lf.contactHeadlinePlaceholder}
                  </p>
                  <div className="mt-3 space-y-2">
                    {value.contactFields.map((field) => (
                      <div
                        key={field}
                        className="rounded-lg border border-gray-200 bg-neutral-50/60 px-2.5 py-2"
                      >
                        <p className="text-[10px] font-medium text-gray-400">
                          {contactFieldLabel(field)}
                        </p>
                        <div className="mt-1 h-2 w-24 rounded-full bg-gray-200" />
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 text-[10px] leading-4 text-gray-400">
                    {value.privacyPolicyText || "Privacy Policy"}
                  </p>
                  <div className="mt-auto pt-4">
                    <div className="flex h-9 items-center justify-center rounded-xl bg-gray-900 text-xs font-semibold text-[#ffffff]">
                      {lf.previewSubmitButton}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Screen 4: Thank You */}
              {activeTab === "thank_you" ? (
                <div className="flex flex-1 flex-col items-center justify-center text-center">
                  <span className="grid size-11 place-items-center rounded-full bg-emerald-50 text-emerald-600">
                    <CheckCircle2 className="size-6" />
                  </span>
                  <p className="mt-3 text-[14px] font-bold text-gray-900">
                    {value.thankYouTitle || lf.thankYouTitlePlaceholder}
                  </p>
                  <p className="mt-1.5 text-[11.5px] leading-4 text-gray-500">
                    {value.thankYouBody || lf.thankYouBodyPlaceholder}
                  </p>
                  <div className="mt-auto w-full pt-5">
                    <div className="flex h-9 items-center justify-center gap-1.5 rounded-xl bg-gray-900 px-3 text-xs font-semibold text-[#ffffff]">
                      {value.thankYouButtonType === "CALL_BUSINESS" ? (
                        <Phone className="size-3.5" />
                      ) : value.thankYouButtonType === "DOWNLOAD" ? (
                        <Download className="size-3.5" />
                      ) : (
                        <ExternalLink className="size-3.5" />
                      )}
                      <span className="truncate">
                        {value.thankYouButtonText || previewButtonDefault}
                      </span>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
