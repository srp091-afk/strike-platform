"use client";

import { useEffect, useState } from "react";
import { FileText, Trash2 } from "lucide-react";

import { IconSwitch } from "@/components/sites/studio-controls";
import { emptyFooter, footerLink, type QuizFooterConfig, type QuizFooterLink, type QuizSchema, type ThemeConfig, type ThemePreset } from "@/lib/sites/quiz-schema";

const STRIKE_URL = "https://strikeplatform.io?utm_source=powered_by";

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
}: {
  preset: ThemePreset;
  floating?: boolean;
  embedded?: boolean;
}) {
  const tone = toneOf(preset);
  const dark = preset === "dark_premium";
  const link = (
    <a
      href={STRIKE_URL}
      target="_blank"
      rel="noopener noreferrer"
      data-tone={dark ? "dark" : "light"}
      className={`strike-badge pointer-events-auto relative inline-flex max-w-full items-center overflow-hidden whitespace-nowrap rounded-full border border-solid px-2.5 py-1 text-[11px] backdrop-blur-md opacity-80 transition-all hover:opacity-100 ${dark ? "border-white/15 hover:border-white/25" : "border-black/10 hover:border-black/15"}`}
      style={{ background: tone.veil, color: tone.fg }}
    >
      <span className="relative z-[1]">Powered by <span className="font-semibold tracking-tight">STRIKE</span></span>
    </a>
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
}: {
  schema: QuizSchema;
  theme: ThemeConfig;
  phase: "start" | "step" | "lead" | "thanks";
  embedded?: boolean;
}) {
  const footer = schema.footer ?? emptyFooter();
  const badgePreset = framePreset(theme, schema, phase);
  if (!footer.enabled) return <PoweredByStrikeBadge preset={badgePreset} floating embedded={embedded} />;
  return <ClientFooter footer={footer} theme={theme} embedded={embedded} />;
}

function ClientFooter({ footer, theme, embedded }: { footer: QuizFooterConfig; theme: ThemeConfig; embedded: boolean }) {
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
              <nav className="flex w-full flex-col items-start @min-[640px]/quiz:max-w-[50%] @min-[640px]/quiz:flex-row @min-[640px]/quiz:flex-wrap @min-[640px]/quiz:justify-end" aria-label="Документы">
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
          <div className="flex w-full justify-center border-t pt-4" style={{ borderColor: tone.line }}>
            <PoweredByStrikeBadge preset={theme.preset} />
          </div>
        </div>
      </footer>
      {open ? <DocModal link={open} tone={tone} embedded={embedded} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function DocModal({ link, tone, embedded, onClose }: { link: QuizFooterLink; tone: Tone; embedded: boolean; onClose: () => void }) {
  void embedded;
  return (
    <div className="fixed inset-0 z-50 flex items-end p-0 @min-[640px]/quiz:items-center @min-[640px]/quiz:p-4" style={{ background: "rgba(0,0,0,0.45)" }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={link.label} className="flex h-[100svh] w-full flex-col overflow-hidden @min-[640px]/quiz:mx-auto @min-[640px]/quiz:h-auto @min-[640px]/quiz:max-h-[min(70vh,560px)] @min-[640px]/quiz:max-w-lg @min-[640px]/quiz:rounded-2xl" style={{ background: tone.bg, color: tone.fg }} onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 px-5 pb-2 pt-4">
          <h2 className="break-words pt-2 text-base font-medium"><span>{link.label}</span></h2>
          <button type="button" aria-label="Закрыть" className="grid h-10 w-10 shrink-0 place-items-center text-xl leading-none opacity-70 transition hover:opacity-100" onClick={onClose}><span>×</span></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <p className="whitespace-pre-wrap text-sm leading-6 opacity-80"><span>{link.content?.trim() || "Текст документа пока не добавлен."}</span></p>
        </div>
      </div>
    </div>
  );
}

const field = "h-10 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-[13.5px] text-zinc-900 outline-none placeholder:text-zinc-400";
const area = "w-full resize-none rounded-xl border border-zinc-200 bg-white p-3 text-[13.5px] text-zinc-900 outline-none placeholder:text-zinc-400";

export function FooterSettings({ footer, onChange }: { footer: QuizFooterConfig; onChange: (footer: QuizFooterConfig) => void }) {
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
  }
  function updateLink(id: string, next: Partial<QuizFooterLink>) {
    patch({ links: current.links.map((item) => (item.id === id ? { ...item, ...next } : item)) });
  }
  return (
    <section className="rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
      <div className={`flex items-start justify-between gap-4 ${current.enabled ? "mb-5 border-b border-zinc-100 pb-4" : ""}`}>
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700">
            <FileText className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-zinc-900"><span>Подвал сайта (Футер)</span></h3>
            <p className="mt-0.5 text-[12.5px] text-zinc-500"><span>Реквизиты и документы внизу опубликованного сайта</span></p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-1">
          <span className="text-[12px] text-zinc-500">Показывать на сайте</span>
          <IconSwitch checked={current.enabled} label="Показывать на сайте" onChange={setEnabled} />
        </div>
      </div>
      {current.enabled ? (
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label>
              <span className="mb-1.5 block text-[12.5px] font-medium text-zinc-700">Компания / Юрлицо</span>
              <input className={field} value={current.companyName ?? ""} placeholder="ООО «Стоматология Улыбка»" onChange={(event) => patch({ companyName: event.target.value })} />
            </label>
            <label>
              <span className="mb-1.5 block text-[12.5px] font-medium text-zinc-700">Адрес и контакты</span>
              <input className={field} value={current.contactInfo ?? ""} onChange={(event) => patch({ contactInfo: event.target.value })} />
            </label>
          </div>
          <label>
            <span className="mb-1.5 block text-[12.5px] font-medium text-zinc-700">Реквизиты (ИНН, ОГРН, рег. номер, лицензия)</span>
            <textarea className={`${area} h-20`} value={current.legalDetails ?? ""} onChange={(event) => patch({ legalDetails: event.target.value })} />
          </label>
          <label>
            <span className="mb-1.5 block text-[12.5px] font-medium text-zinc-700">Дисклеймер</span>
            <textarea className={`${area} h-16`} value={current.disclaimer ?? ""} placeholder="Необязательно" onChange={(event) => patch({ disclaimer: event.target.value })} />
          </label>
          <div className="grid gap-2">
            <p className="text-[12.5px] font-medium text-zinc-700"><span>Документы и ссылки</span></p>
            {current.links.map((item) => (
              <div key={item.id} className="relative rounded-xl border border-zinc-200/80 bg-zinc-50/50 p-4">
                <button type="button" aria-label="Удалить документ" className="absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:bg-white hover:text-zinc-700" onClick={() => patch({ links: current.links.filter((link) => link.id !== item.id) })}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <div className="grid gap-2 pr-8">
                  <input className={field} aria-label="Название документа" value={item.label} onChange={(event) => updateLink(item.id, { label: event.target.value })} />
                  <div className="inline-flex w-fit rounded-lg bg-zinc-100 p-0.5 text-[11px]">
                    {([{ id: "url", label: "Ссылка (URL)" }, { id: "modal", label: "Текст в окне" }] as const).map((mode) => (
                      <button key={mode.id} type="button" className={`rounded-md px-2 py-1 ${item.mode === mode.id ? "bg-white font-medium text-zinc-900" : "text-zinc-500"}`} onClick={() => updateLink(item.id, { mode: mode.id })}>
                        <span>{mode.label}</span>
                      </button>
                    ))}
                  </div>
                  {item.mode === "url" ? (
                    <input className={field} aria-label="URL документа" placeholder="https://" value={item.url ?? ""} onChange={(event) => updateLink(item.id, { url: event.target.value })} />
                  ) : (
                    <textarea className={`${area} h-20`} aria-label="Текст документа" placeholder="Текст документа" value={item.content ?? ""} onChange={(event) => updateLink(item.id, { content: event.target.value })} />
                  )}
                </div>
              </div>
            ))}
            <button type="button" className="w-full rounded-xl border border-dashed border-zinc-300 py-2.5 text-[13px] font-medium text-zinc-700 hover:border-zinc-400" onClick={() => patch({ links: [...current.links, footerLink()] })}>
              <span>+ Добавить документ</span>
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
