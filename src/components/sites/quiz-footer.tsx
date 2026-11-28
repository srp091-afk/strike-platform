"use client";

import { useEffect, useState } from "react";

import { StudioToggle } from "@/components/sites/studio-controls";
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
  const place = floating ? (embedded ? "absolute bottom-2 right-3 z-30 sm:bottom-3 sm:right-4" : "fixed bottom-2 right-3 z-30 sm:bottom-3 sm:right-4") : "";
  return (
    <a
      href={STRIKE_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={`${place} inline-flex items-center rounded-full px-2.5 py-1 text-[11px] backdrop-blur-md opacity-65 transition hover:opacity-100`}
      style={floating ? { background: tone.veil, color: tone.fg, border: `1px solid ${tone.veilLine}` } : { color: tone.fg }}
    >
      <span>Powered by <span className="font-semibold tracking-tight">STRIKE</span></span>
    </a>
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
  return <ClientFooter footer={footer} theme={theme} />;
}

function ClientFooter({ footer, theme }: { footer: QuizFooterConfig; theme: ThemeConfig }) {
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
      <footer style={{ background: tone.bg, color: tone.fg, borderTop: `1px solid ${tone.line}` }}>
        <div className="mx-auto max-w-5xl px-6 py-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              {footer.companyName?.trim() ? <p className="text-sm font-medium"><span>{footer.companyName}</span></p> : null}
              {footer.legalDetails?.trim() ? <p className="text-[12px] opacity-65"><span>{footer.legalDetails}</span></p> : null}
              {footer.contactInfo?.trim() ? <p className="text-[12px] opacity-65"><span>{footer.contactInfo}</span></p> : null}
            </div>
            {links.length > 0 ? (
              <nav className="flex flex-wrap gap-x-4 gap-y-2 sm:max-w-[50%] sm:justify-end" aria-label="Документы">
                {links.map((item) => {
                  const href = item.mode === "url" ? safeUrl(item.url ?? "") : "";
                  if (item.mode === "url") {
                    if (!href) return <span key={item.id} className="text-[12px] opacity-50"><span>{item.label}</span></span>;
                    return (
                      <a key={item.id} href={href} target="_blank" rel="noopener noreferrer" className="text-[12px] opacity-75 transition hover:opacity-100" style={{ color: tone.fg }}>
                        <span>{item.label}</span>
                      </a>
                    );
                  }
                  return (
                    <button key={item.id} type="button" className="text-[12px] opacity-75 transition hover:opacity-100" style={{ color: tone.fg }} onClick={() => setOpen(item)}>
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            ) : null}
          </div>
          {footer.disclaimer?.trim() ? <p className="mt-3 text-[11px] opacity-50"><span>{footer.disclaimer}</span></p> : null}
          <div className="mt-4 flex justify-end border-t pt-4" style={{ borderColor: tone.line }}>
            <PoweredByStrikeBadge preset={theme.preset} />
          </div>
        </div>
      </footer>
      {open ? <DocModal link={open} tone={tone} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function DocModal({ link, tone, onClose }: { link: QuizFooterLink; tone: Tone; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center px-4" style={{ background: "rgba(0,0,0,0.45)" }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={link.label} className="max-h-[min(70vh,560px)] w-full max-w-lg overflow-y-auto rounded-2xl px-6 py-5" style={{ background: tone.bg, color: tone.fg }} onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-base font-medium"><span>{link.label}</span></h2>
          <button type="button" className="text-[12px] opacity-65 transition hover:opacity-100" onClick={onClose}><span>Закрыть</span></button>
        </div>
        <p className="mt-4 whitespace-pre-wrap text-sm leading-6 opacity-80"><span>{link.content?.trim() || "Текст документа пока не добавлен."}</span></p>
      </div>
    </div>
  );
}

const field = "h-11 w-full rounded-xl border border-[#e4e4e7] bg-[#fff] px-3 text-sm text-[#09090b] outline-none";
const area = "min-h-20 w-full rounded-xl border border-[#e4e4e7] bg-[#fff] px-3 py-2 text-sm text-[#09090b] outline-none";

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
    <section className="grid gap-3 rounded-xl border border-[#e4e4e7] p-3">
      <p className="text-sm font-medium text-[#09090b]"><span>Подвал сайта (Футер)</span></p>
      <StudioToggle label="Показывать подвал на сайте" checked={current.enabled} onChange={setEnabled} />
      {current.enabled ? (
        <div className="grid gap-3">
          <label className="grid gap-1 text-xs text-[#52525b]">
            <span>Компания / Юрлицо</span>
            <input className={field} value={current.companyName ?? ""} placeholder="ООО «Стоматология Улыбка»" onChange={(event) => patch({ companyName: event.target.value })} />
          </label>
          <label className="grid gap-1 text-xs text-[#52525b]">
            <span>Реквизиты (ИНН, ОГРН, рег. номер, лицензия)</span>
            <textarea className={area} value={current.legalDetails ?? ""} onChange={(event) => patch({ legalDetails: event.target.value })} />
          </label>
          <label className="grid gap-1 text-xs text-[#52525b]">
            <span>Адрес и контакты</span>
            <textarea className={area} value={current.contactInfo ?? ""} onChange={(event) => patch({ contactInfo: event.target.value })} />
          </label>
          <label className="grid gap-1 text-xs text-[#52525b]">
            <span>Дисклеймер</span>
            <textarea className={area} value={current.disclaimer ?? ""} placeholder="Необязательно" onChange={(event) => patch({ disclaimer: event.target.value })} />
          </label>
          <div className="grid gap-2">
            <p className="text-xs text-[#52525b]"><span>Документы и ссылки</span></p>
            {current.links.map((item) => (
              <div key={item.id} className="grid gap-2 rounded-xl border border-[#e4e4e7] p-3">
                <input className={field} aria-label="Название документа" value={item.label} onChange={(event) => updateLink(item.id, { label: event.target.value })} />
                <div className="inline-flex w-fit rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
                  {([{ id: "url", label: "Ссылка (URL)" }, { id: "modal", label: "Текст в окне" }] as const).map((mode) => (
                    <button key={mode.id} type="button" className={`rounded-md px-2 py-1 ${item.mode === mode.id ? "bg-[#fff] font-medium text-[#09090b]" : "text-[#71717a]"}`} onClick={() => updateLink(item.id, { mode: mode.id })}>
                      <span>{mode.label}</span>
                    </button>
                  ))}
                </div>
                {item.mode === "url" ? (
                  <input className={field} aria-label="URL документа" placeholder="https://" value={item.url ?? ""} onChange={(event) => updateLink(item.id, { url: event.target.value })} />
                ) : (
                  <textarea className={area} aria-label="Текст документа" placeholder="Текст документа" value={item.content ?? ""} onChange={(event) => updateLink(item.id, { content: event.target.value })} />
                )}
                <button type="button" className="text-left text-xs text-[#cf0234]" onClick={() => patch({ links: current.links.filter((link) => link.id !== item.id) })}><span>Удалить</span></button>
              </div>
            ))}
            <button type="button" className="text-left text-sm text-[#cf0234]" onClick={() => patch({ links: [...current.links, footerLink()] })}><span>+ Добавить документ</span></button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
