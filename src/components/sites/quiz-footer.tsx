"use client";

import { useEffect, useState } from "react";
import { FileText, Trash2 } from "lucide-react";

import { StrikePoweredBadge } from "@/components/shared/strike-powered-badge";
import {
  SettingsAccordionRow,
  SettingsIcon,
  SettingsStatusPill,
  settingsInputClass,
  settingsLabelClass,
  settingsTextareaClass,
} from "@/components/sites/settings-accordion";
import { buildStrikeBadgeHref } from "@/lib/billing/sites-plans";
import { getSiteDictionary, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import { emptyFooter, footerLink, type QuizFooterConfig, type QuizFooterLink, type QuizSchema, type ThemeConfig, type ThemePreset } from "@/lib/sites/quiz-schema";

type Tone = { bg: string; fg: string; line: string; veil: string; veilLine: string };

function toneOf(preset: ThemePreset): Tone {
  if (preset === "dark_premium") {
    return { bg: "#09090B", fg: "#F4F4F5", line: "rgba(255,255,255,0.10)", veil: "rgba(9,9,11,0.55)", veilLine: "rgba(255,255,255,0.14)" };
  }
  if (preset === "editorial_warm") {
    return { bg: "#F5F2EB", fg: "#1C1917", line: "#e7e5e4", veil: "rgba(245,242,235,0.78)", veilLine: "rgba(28,25,23,0.10)" };
  }
  return { bg: "#FAFAFA", fg: "#09090B", line: "#e4e4e7", veil: "rgba(255,255,255,0.78)", veilLine: "rgba(9,9,11,0.08)" };
}

function framePreset(theme: ThemeConfig, schema: QuizSchema, phase: "start" | "step" | "lead" | "thanks"): ThemePreset {
  if (phase !== "start") return theme.preset;
  const mode = schema.startScreen.heroContrastMode;
  if (mode === "dark") return "dark_premium";
  if (mode === "light") return theme.preset === "editorial_warm" ? "editorial_warm" : "light_minimal";
  return theme.preset;
}

function safeUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withProtocol);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.toString();
  } catch {
    return "";
  }
}

export function PoweredByStrikeBadge({
  preset,
  floating = false,
  embedded = false,
  siteSlug,
}: {
  preset: ThemePreset;
  floating?: boolean;
  embedded?: boolean;
  siteSlug?: string | null;
}) {
  const tone = toneOf(preset);
  const dark = preset === "dark_premium";
  const link = (
    <StrikePoweredBadge
      theme={dark ? "dark" : "light"}
      href={buildStrikeBadgeHref(siteSlug)}
      background={tone.veil}
      color={tone.fg}
    />
  );
  if (!floating) return link;
  const dock = embedded
    ? "pointer-events-none absolute inset-x-0 bottom-3.5 z-30 overflow-x-clip px-4"
    : "pointer-events-none fixed inset-x-0 z-30 overflow-x-clip px-4 bottom-[max(0.875rem,env(safe-area-inset-bottom))]";
  return (
    <div className={dock}>
      <div className="relative left-1/2 w-max max-w-full -translate-x-1/2">{link}</div>
    </div>
  );
}

export function QuizSiteFooter({
  schema,
  theme,
  phase,
  embedded = false,
  hideBadge = false,
  siteSlug,
}: {
  schema: QuizSchema;
  theme: ThemeConfig;
  phase: "start" | "step" | "lead" | "thanks";
  embedded?: boolean;
  hideBadge?: boolean;
  siteSlug?: string | null;
}) {
  const footer = schema.footer ?? emptyFooter();
  const badgePreset = framePreset(theme, schema, phase);
  if (!footer.enabled) {
    if (hideBadge) return null;
    if (phase === "start") {
      return <PoweredByStrikeBadge preset={badgePreset} floating embedded={embedded} siteSlug={siteSlug} />;
    }
    return (
      <div className="mt-auto flex w-full shrink-0 justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-6">
        <PoweredByStrikeBadge preset={badgePreset} siteSlug={siteSlug} />
      </div>
    );
  }
  return <ClientFooter footer={footer} theme={theme} embedded={embedded} hideBadge={hideBadge} siteSlug={siteSlug} language={normalizeSiteLanguage(schema.language)} />;
}

function ClientFooter({
  footer,
  theme,
  embedded,
  hideBadge,
  siteSlug,
  language,
}: {
  footer: QuizFooterConfig;
  theme: ThemeConfig;
  embedded: boolean;
  hideBadge: boolean;
  siteSlug?: string | null;
  language: SiteLanguage;
}) {
  const dict = getSiteDictionary(language);
  const tone = toneOf(theme.preset);
  const [open, setOpen] = useState<QuizFooterLink | null>(null);
  const links = (footer.links ?? []).filter((item) => item.label.trim());
  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <footer className="static" style={{ background: tone.bg, color: tone.fg, borderTop: `1px solid ${tone.line}` }}>
        <div className="flex flex-col items-start gap-4 px-5 py-7 pb-[calc(1.75rem+env(safe-area-inset-bottom))] @min-[640px]/quiz:mx-auto @min-[640px]/quiz:max-w-5xl @min-[640px]/quiz:px-6 @min-[640px]/quiz:py-6">
          <div className="flex w-full flex-col items-start gap-4 @min-[640px]/quiz:flex-row @min-[640px]/quiz:justify-between">
            <div className="min-w-0">
              {footer.companyName?.trim() ? <p className="break-words text-sm font-medium"><span>{footer.companyName}</span></p> : null}
              {footer.legalDetails?.trim() ? <p className="break-words text-[12px] opacity-65"><span>{footer.legalDetails}</span></p> : null}
              {footer.contactInfo?.trim() ? <p className="break-words text-[12px] opacity-65"><span>{footer.contactInfo}</span></p> : null}
            </div>
            {footer.disclaimer?.trim() ? <p className="break-words text-[11px] leading-5 opacity-50 @min-[640px]/quiz:hidden"><span>{footer.disclaimer}</span></p> : null}
            {links.length > 0 ? (
              <nav className="flex w-full flex-col items-start @min-[640px]/quiz:max-w-[50%] @min-[640px]/quiz:flex-row @min-[640px]/quiz:flex-wrap @min-[640px]/quiz:justify-end" aria-label={dict.footerDocumentsAria}>
                {links.map((item) => {
                  const href = item.mode === "url" ? safeUrl(item.url ?? "") : "";
                  const linkClass = "inline-flex min-h-9 items-center text-[12px] opacity-75 transition hover:opacity-100";
                  if (item.mode === "url") {
                    if (!href) return <span key={item.id} className="inline-flex min-h-9 items-center text-[12px] opacity-50"><span>{item.label}</span></span>;
                    return (
                      <a key={item.id} href={href} target="_blank" rel="noopener noreferrer" className={linkClass} style={{ color: tone.fg }}>
                        <span>{item.label}</span>
                      </a>
                    );
                  }
                  return (
                    <button key={item.id} type="button" className={linkClass} style={{ color: tone.fg }} onClick={() => setOpen(item)}>
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            ) : null}
          </div>
          {footer.disclaimer?.trim() ? <p className="hidden break-words text-[11px] leading-5 opacity-50 @min-[640px]/quiz:block"><span>{footer.disclaimer}</span></p> : null}
          {!hideBadge ? (
            <div className="flex w-full justify-center border-t pt-4" style={{ borderColor: tone.line }}>
              <PoweredByStrikeBadge preset={theme.preset} siteSlug={siteSlug} />
            </div>
          ) : null}
        </div>
      </footer>
      {open ? <DocModal link={open} tone={tone} embedded={embedded} language={language} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function DocModal({ link, tone, embedded, language, onClose }: { link: QuizFooterLink; tone: Tone; embedded: boolean; language: SiteLanguage; onClose: () => void }) {
  void embedded;
  const dict = getSiteDictionary(language);
  return (
    <div className="fixed inset-0 z-50 flex items-end p-0 @min-[640px]/quiz:items-center @min-[640px]/quiz:p-4" style={{ background: "rgba(0,0,0,0.45)" }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={link.label} className="flex h-[100svh] w-full flex-col overflow-hidden @min-[640px]/quiz:mx-auto @min-[640px]/quiz:h-auto @min-[640px]/quiz:max-h-[min(70vh,560px)] @min-[640px]/quiz:max-w-lg @min-[640px]/quiz:rounded-2xl" style={{ background: tone.bg, color: tone.fg }} onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 px-5 pb-2 pt-4">
          <h2 className="break-words pt-2 text-base font-medium"><span>{link.label}</span></h2>
          <button type="button" aria-label={dict.closeAria} className="grid h-10 w-10 shrink-0 place-items-center text-xl leading-none opacity-70 transition hover:opacity-100" onClick={onClose}><span>×</span></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <p className="whitespace-pre-wrap text-sm leading-6 opacity-80"><span>{link.content?.trim() || dict.footerDocumentEmpty}</span></p>
        </div>
      </div>
    </div>
  );
}

export function FooterSettings({ footer, onChange }: { footer: QuizFooterConfig; onChange: (footer: QuizFooterConfig) => void }) {
  const [open, setOpen] = useState(false);
  const current = { ...emptyFooter(), ...footer, links: footer.links ?? [] };

  function patch(next: Partial<QuizFooterConfig>) {
    onChange({ ...current, ...next });
  }

  function setEnabled(enabled: boolean) {
    if (!enabled) {
      patch({ enabled: false });
      return;
    }
    const links = current.links.length > 0 ? current.links : [footerLink("Политика конфиденциальности"), footerLink("Пользовательское соглашение")];
    patch({ enabled: true, links });
    if (!current.companyName?.trim() && !current.contactInfo?.trim() && !current.legalDetails?.trim()) {
      setOpen(true);
    }
  }

  function updateLink(id: string, next: Partial<QuizFooterLink>) {
    patch({ links: current.links.map((item) => (item.id === id ? { ...item, ...next } : item)) });
  }

  return (
    <SettingsAccordionRow
      icon={
        <SettingsIcon tone="bg-neutral-100 text-neutral-600">
          <FileText className="h-4 w-4" aria-hidden />
        </SettingsIcon>
      }
      title="Подвал сайта (Футер)"
      description="Реквизиты и документы внизу опубликованного сайта"
      open={open}
      onToggleOpen={() => setOpen((value) => !value)}
      badge={<SettingsStatusPill label={current.enabled ? "Включено" : "Выключено"} active={current.enabled} />}
      switchControl={{
        checked: current.enabled,
        label: "Показывать подвал на сайте",
        onChange: setEnabled,
      }}
    >
      <div className="grid gap-4">
        {!current.enabled ? (
          <p className="rounded-xl border border-neutral-200/80 bg-white px-3 py-2 text-xs text-neutral-500">
            <span>Подвал сейчас скрыт на сайте. Заполните реквизиты и включите тумблер справа в шапке строки, чтобы показать его посетителям.</span>
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className={settingsLabelClass}>Компания / Юрлицо</span>
            <input className={settingsInputClass} value={current.companyName ?? ""} placeholder="ООО «Стоматология Улыбка»" onChange={(event) => patch({ companyName: event.target.value })} />
          </label>
          <label>
            <span className={settingsLabelClass}>Адрес и контакты</span>
            <input className={settingsInputClass} value={current.contactInfo ?? ""} onChange={(event) => patch({ contactInfo: event.target.value })} />
          </label>
        </div>
        <label>
          <span className={settingsLabelClass}>Реквизиты (ИНН, ОГРН, рег. номер, лицензия)</span>
          <textarea className={`${settingsTextareaClass} h-20`} value={current.legalDetails ?? ""} onChange={(event) => patch({ legalDetails: event.target.value })} />
        </label>
        <label>
          <span className={settingsLabelClass}>Дисклеймер</span>
          <textarea className={`${settingsTextareaClass} h-16`} value={current.disclaimer ?? ""} placeholder="Необязательно" onChange={(event) => patch({ disclaimer: event.target.value })} />
        </label>
        <div className="grid gap-2">
          <p className={settingsLabelClass}><span>Документы и ссылки</span></p>
          {current.links.map((item) => (
            <div key={item.id} className="relative rounded-xl border border-neutral-200/80 bg-white p-4">
              <button type="button" aria-label="Удалить документ" className="absolute right-3 top-3 grid h-7 w-7 cursor-pointer place-items-center rounded-lg text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700" onClick={() => patch({ links: current.links.filter((link) => link.id !== item.id) })}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              <div className="grid gap-2 pr-8">
                <input className={settingsInputClass} aria-label="Название документа" value={item.label} onChange={(event) => updateLink(item.id, { label: event.target.value })} />
                <div className="inline-flex w-fit rounded-lg bg-neutral-100 p-0.5 text-[11px]">
                  {([{ id: "url", label: "Ссылка (URL)" }, { id: "modal", label: "Текст в окне" }] as const).map((mode) => (
                    <button key={mode.id} type="button" className={`cursor-pointer rounded-md px-2 py-1 ${item.mode === mode.id ? "bg-white font-medium text-neutral-900 shadow-2xs" : "text-neutral-500"}`} onClick={() => updateLink(item.id, { mode: mode.id })}>
                      <span>{mode.label}</span>
                    </button>
                  ))}
                </div>
                {item.mode === "url" ? (
                  <input className={settingsInputClass} aria-label="URL документа" placeholder="https://" value={item.url ?? ""} onChange={(event) => updateLink(item.id, { url: event.target.value })} />
                ) : (
                  <textarea className={`${settingsTextareaClass} h-20`} aria-label="Текст документа" placeholder="Текст документа" value={item.content ?? ""} onChange={(event) => updateLink(item.id, { content: event.target.value })} />
                )}
              </div>
            </div>
          ))}
          <button type="button" className="w-full cursor-pointer rounded-xl border border-dashed border-neutral-300 bg-white py-2.5 text-[13px] font-medium text-neutral-700 transition-colors hover:border-neutral-400 hover:bg-neutral-50" onClick={() => patch({ links: [...current.links, footerLink()] })}>
            <span>+ Добавить документ</span>
          </button>
        </div>
      </div>
    </SettingsAccordionRow>
  );
}
