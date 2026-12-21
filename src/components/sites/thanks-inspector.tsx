"use client";

import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Plus, X } from "lucide-react";

import { DeliveryFields } from "@/components/sites/start-inspector";
import { StudioToggle } from "@/components/sites/studio-controls";
import { ThankYouIcon } from "@/components/sites/thank-you-icon";
import { normalizeSiteLanguage } from "@/lib/sites/i18n";
import type { QuizSchema } from "@/lib/sites/quiz-schema";
import {
  DEFAULT_AUTO_REDIRECT_DELAY_SEC,
  MAX_AUTO_REDIRECT_DELAY_SEC,
  MAX_THANK_YOU_ACTIONS,
  MAX_THANK_YOU_NEXT_STEPS,
  MAX_THANK_YOU_SOCIAL_LINKS,
  MIN_AUTO_REDIRECT_DELAY_SEC,
  THANK_YOU_ACTION_ICON_OPTIONS,
  clampAutoRedirectDelay,
  createActionPreset,
  createSocialLink,
  getThankYouStrings,
  shouldShowDeliveryFields,
  type ThankYouAction,
  type ThankYouActionIconKey,
  type ThankYouActionType,
  type ThankYouSocialLink,
  type ThankYouSocialNetwork,
} from "@/lib/sites/thank-you";

type Thanks = QuizSchema["thankYouScreen"];

const field = "h-10 w-full min-w-0 max-w-full rounded-xl border border-[#e4e4e7] bg-[#fff] px-3 text-sm text-[#09090b] outline-none placeholder:text-[#a1a1aa]";
const area = "w-full min-w-0 max-w-full resize-none rounded-xl border border-[#e4e4e7] bg-[#fff] px-3 py-2 text-sm text-[#09090b] outline-none placeholder:text-[#a1a1aa]";
const richArea = "w-full min-w-0 max-w-full resize-y rounded-xl border border-[#e4e4e7] bg-[#fff] px-3 py-2 text-sm text-[#09090b] outline-none placeholder:text-[#a1a1aa]";
const chip = "inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#e4e4e7] bg-[#fff] px-2 py-1 text-[11px] font-medium text-[#3f3f46] transition hover:bg-[#fafafa] disabled:cursor-not-allowed disabled:opacity-40";

const PRESETS: { type: ThankYouActionType; label: string }[] = [
  { type: "whatsapp", label: "WhatsApp" },
  { type: "telegram", label: "Telegram" },
  { type: "instagram", label: "Instagram" },
  { type: "website", label: "Портфолио" },
  { type: "custom", label: "Своя кнопка" },
];

const SOCIALS: { network: ThankYouSocialNetwork; label: string; placeholder: string }[] = [
  { network: "instagram", label: "Instagram", placeholder: "@handle или ссылка" },
  { network: "facebook", label: "Facebook", placeholder: "Ссылка на страницу" },
  { network: "tiktok", label: "TikTok", placeholder: "@handle или ссылка" },
  { network: "youtube", label: "YouTube", placeholder: "@канал или ссылка" },
  { network: "website", label: "Сайт", placeholder: "https://" },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-2.5 border-t border-[#f0f0f2] pt-3">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#a1a1aa]"><span>{title}</span></p>
      {children}
    </div>
  );
}

function Labeled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1 text-xs text-[#52525b]">
      <span>{label}</span>
      {children}
      {hint ? <span className="text-[11px] text-[#71717a]">{hint}</span> : null}
    </label>
  );
}

export function ThanksInspector({
  draft,
  onChange,
  onOpenDesign,
}: {
  draft: QuizSchema;
  onChange: (draft: QuizSchema) => void;
  onOpenDesign?: () => void;
}) {
  const thanks = draft.thankYouScreen;
  const language = normalizeSiteLanguage(draft.language);
  const strings = getThankYouStrings(language);
  const actions = thanks.actions ?? [];
  const steps = thanks.nextSteps ?? [];
  const socials = thanks.socialLinks ?? [];
  const alignment = thanks.alignment === "center" ? "center" : "left";
  const expertReady = draft.consultant.enabled && Boolean(draft.consultant.name.trim() || draft.consultant.role.trim());

  function patch(next: Partial<Thanks>) {
    onChange({ ...draft, thankYouScreen: { ...thanks, ...next } });
  }
  function patchAction(id: string, next: Partial<ThankYouAction>) {
    patch({ actions: actions.map((item) => (item.id === id ? { ...item, ...next } : item)) });
  }
  function moveAction(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= actions.length) return;
    const next = [...actions];
    [next[index], next[target]] = [next[target]!, next[index]!];
    patch({ actions: next });
  }
  function addSocial(network: ThankYouSocialNetwork) {
    if (socials.length >= MAX_THANK_YOU_SOCIAL_LINKS) return;
    patch({ socialLinks: [...socials, createSocialLink(network)] });
  }
  function patchSocial(id: string, url: string) {
    patch({ socialLinks: socials.map((item) => (item.id === id ? { ...item, url } : item)) });
  }

  return (
    <div className="grid min-w-0 gap-3">
      <p className="text-sm font-semibold"><span>Спасибо</span></p>
      <Labeled label="Заголовок">
        <input className={field} value={thanks.headline} onChange={(event) => patch({ headline: event.target.value })} />
      </Labeled>
      <Labeled label="Текст" hint="Enter — перенос, - или ✓ — список, **текст** — жирный">
        <textarea rows={3} className={richArea} value={thanks.subheadline} onChange={(event) => patch({ subheadline: event.target.value })} />
      </Labeled>
      <div className="grid gap-1">
        <p className="text-xs text-[#52525b]"><span>Выравнивание</span></p>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
          {([["center", "По центру"], ["left", "По левому краю"]] as const).map(([value, label]) => (
            <button key={value} type="button" className={`rounded-md px-1 py-1.5 ${alignment === value ? "bg-[#fff] font-medium text-[#09090b]" : "text-[#71717a]"}`} onClick={() => patch({ alignment: value })}>
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>
      <StudioToggle label="Индикатор успеха" checked={thanks.showSuccessBadge === true} onChange={(showSuccessBadge) => patch({ showSuccessBadge })} />
      {shouldShowDeliveryFields(draft.giftsConfig) ? (
        <DeliveryFields gifts={draft.giftsConfig} onChange={(next) => onChange({ ...draft, giftsConfig: { ...draft.giftsConfig, ...next } })} />
      ) : null}

      <Section title="Кнопки действий">
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((preset) => (
            <button key={preset.type} type="button" className={chip} disabled={actions.length >= MAX_THANK_YOU_ACTIONS} onClick={() => patch({ actions: [...actions, createActionPreset(preset.type, actions.length === 0)] })}>
              <Plus className="h-3 w-3" />
              <span>{preset.label}</span>
            </button>
          ))}
        </div>
        {actions.map((item, index) => (
          <div key={item.id} className="grid min-w-0 gap-2 rounded-xl border border-[#e4e4e7] p-3">
            <div className="flex items-center gap-1.5">
              <IconPicker value={item.icon ?? "none"} onChange={(icon) => patchAction(item.id, { icon })} />
              <input className={`${field} flex-1`} placeholder="Текст кнопки" value={item.label} onChange={(event) => patchAction(item.id, { label: event.target.value })} />
              <button type="button" aria-label="Выше" disabled={index === 0} className={chip} onClick={() => moveAction(index, -1)}><ArrowUp className="h-3 w-3" /></button>
              <button type="button" aria-label="Ниже" disabled={index === actions.length - 1} className={chip} onClick={() => moveAction(index, 1)}><ArrowDown className="h-3 w-3" /></button>
              <button type="button" aria-label="Удалить" className={chip} onClick={() => patch({ actions: actions.filter((entry) => entry.id !== item.id) })}><X className="h-3 w-3" /></button>
            </div>
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
              {([["primary", "Основная"], ["secondary", "Вторичная"]] as const).map(([value, label]) => (
                <button key={value} type="button" className={`rounded-md px-1 py-1.5 ${item.style === value ? "bg-[#fff] font-medium text-[#09090b]" : "text-[#71717a]"}`} onClick={() => patchAction(item.id, { style: value })}>
                  <span>{label}</span>
                </button>
              ))}
            </div>
            {item.type === "whatsapp" ? (
              <>
                <Labeled label="Номер WhatsApp (или ссылка)">
                  <input className={field} placeholder="+7 900 000-00-00" value={item.whatsappPhone ?? ""} onChange={(event) => patchAction(item.id, { whatsappPhone: event.target.value })} />
                </Labeled>
                <Labeled label="Предзаполненное сообщение" hint="Клиент откроет чат с готовым текстом — удобно для AI-агента">
                  <textarea rows={2} className={area} maxLength={300} placeholder="Здравствуйте! Я только что оставил заявку." value={item.whatsappMessage ?? ""} onChange={(event) => patchAction(item.id, { whatsappMessage: event.target.value })} />
                </Labeled>
              </>
            ) : item.type === "telegram" ? (
              <Labeled label="@username или ссылка">
                <input className={field} placeholder="@username" value={item.telegramUsername ?? ""} onChange={(event) => patchAction(item.id, { telegramUsername: event.target.value })} />
              </Labeled>
            ) : item.type === "instagram" ? (
              <Labeled label="@username или ссылка">
                <input className={field} placeholder="@username" value={item.url ?? ""} onChange={(event) => patchAction(item.id, { url: event.target.value })} />
              </Labeled>
            ) : (
              <Labeled label="Ссылка (URL)">
                <input className={field} placeholder="https://" value={item.url ?? ""} onChange={(event) => patchAction(item.id, { url: event.target.value })} />
              </Labeled>
            )}
          </div>
        ))}
      </Section>

      <Section title="Что будет дальше">
        <StudioToggle label="Подсказывать выбранный канал" checked={thanks.channelHintEnabled === true} onChange={(channelHintEnabled) => patch({ channelHintEnabled })} />
        {thanks.channelHintEnabled ? (
          <Labeled label="Шаблон подсказки" hint="Используйте {channel} — подставится выбранный клиентом канал">
            <input className={field} placeholder={strings.channelHintTemplate} value={thanks.channelHintTemplate ?? ""} onChange={(event) => patch({ channelHintTemplate: event.target.value })} />
          </Labeled>
        ) : null}
        <StudioToggle
          label="Шаги после заявки"
          checked={thanks.nextStepsEnabled === true}
          onChange={(nextStepsEnabled) => patch({ nextStepsEnabled, ...(nextStepsEnabled && steps.length === 0 ? { nextSteps: [...strings.defaultNextSteps] } : {}) })}
        />
        {thanks.nextStepsEnabled ? (
          <>
            <input className={field} placeholder={strings.nextStepsDefaultTitle} value={thanks.nextStepsTitle ?? ""} onChange={(event) => patch({ nextStepsTitle: event.target.value })} />
            {steps.map((step, index) => (
              <div key={index} className="flex items-center gap-1.5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#f4f4f5] text-[11px] font-medium text-[#52525b]">{index + 1}</span>
                <input className={`${field} flex-1`} value={step} onChange={(event) => patch({ nextSteps: steps.map((entry, i) => (i === index ? event.target.value : entry)) })} />
                <button type="button" aria-label="Удалить шаг" className={chip} onClick={() => patch({ nextSteps: steps.filter((_, i) => i !== index) })}><X className="h-3 w-3" /></button>
              </div>
            ))}
            {steps.length < MAX_THANK_YOU_NEXT_STEPS ? (
              <button type="button" className={`${chip} w-fit`} onClick={() => patch({ nextSteps: [...steps, ""] })}>
                <Plus className="h-3 w-3" />
                <span>Добавить шаг</span>
              </button>
            ) : null}
          </>
        ) : null}
      </Section>

      <Section title="Эксперт">
        <StudioToggle label="Показать эксперта" checked={thanks.showExpert === true} onChange={(showExpert) => patch({ showExpert })} />
        {thanks.showExpert ? (
          <>
            <Labeled label="Реплика эксперта">
              <textarea rows={2} className={area} maxLength={280} value={thanks.expertMessage ?? ""} onChange={(event) => patch({ expertMessage: event.target.value })} />
            </Labeled>
            {expertReady ? (
              <p className="text-[11px] text-[#71717a]"><span>Профиль: {draft.consultant.name || draft.consultant.role}</span></p>
            ) : (
              <p className="text-[11px] text-[#71717a]">
                <span>Эксперт ещё не заполнен. </span>
                {onOpenDesign ? (
                  <button type="button" className="cursor-pointer font-medium text-[#cf0234] hover:underline" onClick={onOpenDesign}><span>Настроить в «Дизайне»</span></button>
                ) : null}
              </p>
            )}
          </>
        ) : null}
      </Section>

      <Section title="Соцсети">
        <StudioToggle label="Показать соцсети" checked={thanks.socialLinksEnabled === true} onChange={(socialLinksEnabled) => patch({ socialLinksEnabled })} />
        {thanks.socialLinksEnabled ? (
          <>
            <input className={field} placeholder={strings.socialDefaultTitle} value={thanks.socialLinksTitle ?? ""} onChange={(event) => patch({ socialLinksTitle: event.target.value })} />
            <div className="flex flex-wrap gap-1.5">
              {SOCIALS.map((item) => (
                <button key={item.network} type="button" className={chip} disabled={socials.length >= MAX_THANK_YOU_SOCIAL_LINKS} onClick={() => addSocial(item.network)}>
                  <Plus className="h-3 w-3" />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
            {socials.map((link: ThankYouSocialLink) => {
              const meta = SOCIALS.find((item) => item.network === link.network);
              return (
                <div key={link.id} className="flex items-center gap-1.5">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[#e4e4e7] text-[#18181b]"><ThankYouIcon icon={link.network === "website" ? "globe" : (link.network as ThankYouActionIconKey)} size={14} /></span>
                  <input className={`${field} flex-1`} placeholder={meta?.placeholder ?? "https://"} value={link.url} onChange={(event) => patchSocial(link.id, event.target.value)} />
                  <button type="button" aria-label="Удалить" className={chip} onClick={() => patch({ socialLinks: socials.filter((item) => item.id !== link.id) })}><X className="h-3 w-3" /></button>
                </div>
              );
            })}
          </>
        ) : null}
      </Section>

      <Section title="Автопереход (редирект)">
        <StudioToggle label="Авторедирект после заявки" checked={thanks.autoRedirectEnabled === true} onChange={(autoRedirectEnabled) => patch({ autoRedirectEnabled })} />
        {thanks.autoRedirectEnabled ? (
          <>
            <Labeled label="Ссылка (URL)">
              <input className={field} placeholder="https://" value={thanks.autoRedirectUrl ?? ""} onChange={(event) => patch({ autoRedirectUrl: event.target.value })} />
            </Labeled>
            <Labeled label={`Задержка, сек (${MIN_AUTO_REDIRECT_DELAY_SEC}–${MAX_AUTO_REDIRECT_DELAY_SEC})`}>
              <input type="number" className={field} min={MIN_AUTO_REDIRECT_DELAY_SEC} max={MAX_AUTO_REDIRECT_DELAY_SEC} value={thanks.autoRedirectDelaySec ?? DEFAULT_AUTO_REDIRECT_DELAY_SEC} onChange={(event) => patch({ autoRedirectDelaySec: clampAutoRedirectDelay(event.target.value) })} />
            </Labeled>
            <p className="text-[11px] text-[#71717a]"><span>Срабатывает только на опубликованном сайте</span></p>
          </>
        ) : null}
      </Section>
    </div>
  );
}

function IconPicker({ value, onChange }: { value: ThankYouActionIconKey; onChange: (icon: ThankYouActionIconKey) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative shrink-0">
      <button type="button" aria-label="Выбрать иконку" aria-expanded={open} className="flex h-10 w-12 cursor-pointer items-center justify-center gap-0.5 rounded-xl border border-[#e4e4e7] bg-[#fff] text-[#18181b]" onClick={() => setOpen((prev) => !prev)}>
        {value === "none" ? <span className="text-[10px] text-[#a1a1aa]">—</span> : <ThankYouIcon icon={value} size={16} />}
        <ChevronDown className="h-3 w-3 text-[#a1a1aa]" />
      </button>
      {open ? (
        <div className="absolute left-0 top-11 z-20 grid w-[196px] grid-cols-4 gap-1 rounded-xl border border-[#e4e4e7] bg-[#fff] p-1.5 shadow-[0_14px_32px_-12px_rgba(0,0,0,0.22)]">
          {THANK_YOU_ACTION_ICON_OPTIONS.map((entry) => (
            <button key={entry.key} type="button" title={entry.label} aria-label={entry.label} className={`grid h-9 cursor-pointer place-items-center rounded-lg text-[#18181b] hover:bg-[#f4f4f5] ${value === entry.key ? "bg-[#f4f4f5]" : ""}`} onClick={() => { onChange(entry.key); setOpen(false); }}>
              {entry.key === "none" ? <span className="text-[10px] text-[#a1a1aa]">—</span> : <ThankYouIcon icon={entry.key} size={16} />}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
