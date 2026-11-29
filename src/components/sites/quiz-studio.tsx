"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { BarChart3, Check, Copy, ExternalLink, Globe, ImagePlus, Loader2, Monitor, PanelLeft, PanelRight, Play, Search, Smartphone, Sparkles, Trash2, Zap } from "lucide-react";

import { AccentField, LogoField } from "@/components/sites/design-fields";
import { FooterSettings } from "@/components/sites/quiz-footer";
import { QuizRunner } from "@/components/sites/quiz-runner";
import { DeliveryFields, StartInspector } from "@/components/sites/start-inspector";
import { ResultInspector } from "@/components/sites/result-inspector";
import { ConsultantSettings, HelperInspector } from "@/components/sites/consultant-inspector";
import { listSubmissions, saveQuiz } from "@/app/funnels/site-actions";
import { normalizeCustomDomain, normalizeSubdomain } from "@/lib/sites/domains";
import { copyText, getPublicSiteDisplayUrl, getPublicSiteUrl } from "@/lib/sites/public-url";
import { DEFAULT_CALC_STEPS, DEFAULT_CALC_TITLE, emptyFooter, newStep, stepAllowsMultiple, type AnalyticsConfig, type CalcDuration, type QuizSchema, type SeoConfig, type ThemeConfig, type ThemePreset } from "@/lib/sites/quiz-schema";
import { stripMarkers } from "@/lib/sites/quiz-polish";
import { IconSwitch, StudioSelect, StudioToggle } from "@/components/sites/studio-controls";
import { THEME_LABEL } from "@/lib/sites/theme";

type StudioSite = {
  id: string;
  title: string;
  subdomain: string | null;
  customDomain: string | null;
  status: "draft" | "published" | "paused";
  leads: number;
  draft: QuizSchema;
  theme: ThemeConfig;
  analytics: AnalyticsConfig;
  seo: SeoConfig;
  agentId: string | null;
};

type Panel = "flow" | "design" | "settings";
type Screen = "start" | "lead" | "thanks" | string;

const field = "h-11 w-full rounded-xl border border-[#e4e4e7] bg-[#fff] px-3 text-sm text-[#09090b] outline-none";
const LEFT_KEY = "strike_studio_left_panel";
const RIGHT_KEY = "strike_studio_right_panel";

export function QuizStudio({ site, agents, openLeads = false }: { site: StudioSite; agents: { id: string; name: string }[]; openLeads?: boolean }) {
  const [title, setTitle] = useState(stripMarkers(site.title));
  const [draft, setDraft] = useState(site.draft);
  const [theme, setTheme] = useState(site.theme);
  const [analytics, setAnalytics] = useState(site.analytics);
  const [seo, setSeo] = useState(site.seo);
  const [agentId, setAgentId] = useState(site.agentId ?? "");
  const [subdomain, setSubdomain] = useState(site.subdomain ?? "");
  const [customDomain, setCustomDomain] = useState(site.customDomain ?? "");
  const [domainNote, setDomainNote] = useState("");
  const [panel, setPanel] = useState<Panel>("flow");
  const [screen, setScreen] = useState<Screen>("start");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [walk, setWalk] = useState(false);
  const [leadsOpen, setLeadsOpen] = useState(openLeads);
  const [saved, setSaved] = useState(true);
  const [status, setStatus] = useState(site.status);
  const [publishing, setPublishing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [toast, setToast] = useState<{ href: string } | null>(null);
  const [leads, setLeads] = useState<Awaited<ReturnType<typeof listSubmissions>>>([]);
  const [testOpen, setTestOpen] = useState(false);
  const [testVars, setTestVars] = useState<Record<string, number>>({});
  const [calcPreview, setCalcPreview] = useState(0);
  const snapshot = useMemo(() => JSON.stringify({ title, draft, theme, analytics, seo, agentId, subdomain, customDomain }), [title, draft, theme, analytics, seo, agentId, subdomain, customDomain]);
  const [baseline, setBaseline] = useState(snapshot);
  const chain = useRef(Promise.resolve());
  const patch = { title, subdomain, customDomain, theme, draft, analytics, seo, agentId: agentId || null };

  function enqueue(task: () => Promise<void>) {
    const run = chain.current.then(task, task);
    chain.current = run.then(() => undefined, () => undefined);
    return run;
  }

  useEffect(() => {
    if (!openLeads) return;
    void listSubmissions(site.id).then(setLeads);
  }, [openLeads, site.id]);

  useEffect(() => {
    if (window.localStorage.getItem(LEFT_KEY) === "false") setLeftOpen(false);
    if (window.localStorage.getItem(RIGHT_KEY) === "false") setRightOpen(false);
  }, []);

  useEffect(() => {
    setSaved(false);
    const timer = window.setTimeout(() => {
      void enqueue(async () => {
        const result = await saveQuiz(site.id, patch);
        setSaved(result.ok);
        if (!result.ok && result.error) setErrorText(result.error);
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [snapshot, site.id, title, subdomain, customDomain, theme, draft, analytics, seo, agentId]);

  const step = draft.steps.find((item) => item.id === screen) ?? null;
  const liveHost = normalizeSubdomain(subdomain);
  const hostLabel = !subdomain.trim() ? "strikeplatform.io/s/имя" : liveHost.ok ? getPublicSiteDisplayUrl(liveHost.slug) : liveHost.reason;
  const publicUrl = liveHost.ok ? getPublicSiteUrl(liveHost.slug) : "";
  const unpublished = status !== "published" || snapshot !== baseline;
  const publishLabel = publishing ? "Публикуем…" : status === "published" && !unpublished ? "Опубликовано ✓" : status === "published" ? "Опубликовать изменения" : "Опубликовать";

  async function copyLink(slug: string) {
    const url = getPublicSiteUrl(slug);
    const ok = await copyText(url);
    if (!ok) {
      setErrorText("Не удалось скопировать ссылку.");
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  async function publish() {
    if (publishing || !liveHost.ok) {
      if (!liveHost.ok) setErrorText(liveHost.reason || "Сначала задайте адрес сайта.");
      return;
    }
    setPublishing(true);
    setErrorText("");
    setToast(null);
    try {
      await enqueue(async () => {
        const savedResult = await saveQuiz(site.id, patch);
        setSaved(savedResult.ok);
        if (!savedResult.ok) throw new Error(savedResult.error ?? "Не удалось сохранить черновик.");
        const response = await fetch(`/api/sites/${site.id}/publish`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(patch),
        });
        const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; publicUrl?: string; subdomain?: string } | null;
        if (!response.ok || !body?.ok) {
          throw new Error(body?.error || `Не удалось опубликовать (${response.status}).`);
        }
        setStatus("published");
        setBaseline(snapshot);
        setToast({ href: body.publicUrl || getPublicSiteUrl(body.subdomain || liveHost.slug) });
        window.setTimeout(() => setToast(null), 6000);
      });
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "Не удалось опубликовать.");
    } finally {
      setPublishing(false);
    }
  }

  function togglePanel(side: "left" | "right") {
    const key = side === "left" ? LEFT_KEY : RIGHT_KEY;
    const setOpen = side === "left" ? setLeftOpen : setRightOpen;
    setOpen((value) => {
      const next = !value;
      window.localStorage.setItem(key, String(next));
      return next;
    });
  }

  function updateStep(next: QuizSchema["steps"][number]) {
    setDraft((current) => ({ ...current, steps: current.steps.map((item) => (item.id === next.id ? next : item)) }));
  }

  const showLeft = leftOpen && panel !== "settings";
  const showRight = rightOpen && panel !== "settings";
  const showTest = screen === "lead" && draft.resultPreview.enabled && !walk;
  const settings = (
    <Settings
      siteId={site.id}
      subdomain={subdomain}
      customDomain={customDomain}
      agents={agents}
      agentId={agentId}
      analytics={analytics}
      seo={seo}
      domainNote={domainNote}
      onSubdomain={setSubdomain}
      onDomain={setCustomDomain}
      onAgent={setAgentId}
      onAnalytics={setAnalytics}
      onSeo={setSeo}
      onCheck={() => void checkDomain(site.id, setDomainNote)}
      copied={copied}
      onCopy={(slug) => void copyLink(slug)}
      footer={draft.footer ?? emptyFooter()}
      onFooter={(footer) => setDraft((current) => ({ ...current, footer }))}
    />
  );

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-[#fafafa] text-[#09090b]">
      <header className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-[#e4e4e7] bg-[#fff] px-3">
        <div className="flex min-w-0 shrink-0 items-center gap-2">
          <Link href="/funnels" className="shrink-0 whitespace-nowrap text-[13px] text-[#52525b]"><span>← Сайты</span></Link>
          <input value={title} onChange={(event) => setTitle(event.target.value)} className="h-8 w-[180px] max-w-[180px] truncate bg-transparent text-sm font-semibold text-[#09090b] outline-none" />
          <button type="button" title="Скрыть / показать левую панель" aria-pressed={leftOpen} className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${leftOpen ? "bg-[#f4f4f5] text-[#18181b]" : "text-[#71717a]"}`} onClick={() => togglePanel("left")}>
            <PanelLeft className="h-4 w-4" />
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="inline-flex items-center rounded-lg bg-[#f4f4f5] p-0.5" role="tablist" aria-label="Режим студии">
            {(["flow", "design", "settings"] as Panel[]).map((item) => (
              <button key={item} type="button" role="tab" aria-selected={panel === item} className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[12px] ${panel === item ? "bg-[#fff] font-semibold text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-[#71717a]"}`} onClick={() => setPanel(item)}>
                <span>{item === "flow" ? "Сценарий" : item === "design" ? "Дизайн" : "Настройки"}</span>
              </button>
            ))}
          </div>
          <span className="h-4 w-px bg-[#e4e4e7]" aria-hidden />
          <div className="inline-flex items-center rounded-lg bg-[#f4f4f5] p-0.5">
            <button type="button" aria-label="Desktop" className={`grid h-7 w-8 place-items-center rounded-md ${device === "desktop" ? "bg-[#fff] text-[#09090b]" : "text-[#71717a]"}`} onClick={() => setDevice("desktop")}>
              <Monitor className="h-3.5 w-3.5" />
            </button>
            <button type="button" aria-label="Mobile" className={`grid h-7 w-8 place-items-center rounded-md ${device === "mobile" ? "bg-[#fff] text-[#09090b]" : "text-[#71717a]"}`} onClick={() => setDevice("mobile")}>
              <Smartphone className="h-3.5 w-3.5" />
            </button>
          </div>
          {showTest ? (
            <div className="relative">
              <button type="button" className="inline-flex h-8 items-center whitespace-nowrap rounded-lg px-2 text-[12px] text-[#52525b] hover:bg-[#f4f4f5]" onClick={() => setTestOpen((value) => !value)}>
                <span>Тест цифр</span>
              </button>
              {testOpen ? <TestDigits draft={draft} values={testVars} onChange={setTestVars} /> : null}
            </div>
          ) : null}
          <button type="button" className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[12px] font-medium text-[#52525b] hover:bg-[#f4f4f5]" onClick={() => setWalk((value) => !value)}>
            <Play className="h-3.5 w-3.5" />
            <span>{walk ? "Редактирование" : "Пройти как клиент"}</span>
          </button>
        </div>
        <div className="flex min-w-0 items-center justify-end gap-2">
          <div className="flex h-8 min-w-0 max-w-[168px] items-center rounded-full border border-[#e4e4e7] bg-[#fff] pl-2.5">
            {liveHost.ok ? (
              <a href={publicUrl} target="_blank" rel="noopener noreferrer" title={status === "draft" ? "Сначала нажмите «Опубликовать»" : hostLabel} className="inline-flex min-w-0 flex-1 items-center gap-1 text-[11px] text-[#09090b]">
                <span className="truncate">{hostLabel}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            ) : (
              <button type="button" className="min-w-0 truncate text-left text-[11px] text-[#71717a]" onClick={() => setPanel("settings")}>
                <span className="truncate">{hostLabel}</span>
              </button>
            )}
            <span className="mx-1 h-3.5 w-px shrink-0 bg-[#e4e4e7]" aria-hidden />
            <button type="button" title="Скопировать ссылку" aria-label="Скопировать ссылку" disabled={!liveHost.ok} className="grid h-8 w-7 shrink-0 place-items-center text-[#52525b] disabled:text-[#d4d4d8]" onClick={() => { if (liveHost.ok) void copyLink(liveHost.slug); }}>
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
          <button type="button" className="shrink-0 whitespace-nowrap text-[12px] text-[#52525b]" onClick={() => { setLeadsOpen(true); void listSubmissions(site.id).then(setLeads); }}>
            <span>{`Заявки (${site.leads})`}</span>
          </button>
          <span className="shrink-0 whitespace-nowrap text-[11px] text-[#a1a1aa]"><span>{saved ? "Сохранено" : "Сохраняем…"}</span></span>
          <button type="button" disabled={publishing} className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[12px] font-semibold disabled:opacity-70 ${unpublished ? "bg-[#cf0234] text-[#fff]" : "border border-[#e4e4e7] bg-[#fff] text-[#09090b]"}`} onClick={() => void publish()}>
            {publishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{publishLabel}</span>
          </button>
          <button type="button" title="Скрыть / показать инспектор" aria-pressed={rightOpen} className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${rightOpen ? "bg-[#f4f4f5] text-[#18181b]" : "text-[#71717a]"}`} onClick={() => togglePanel("right")}>
            <PanelRight className="h-4 w-4" />
          </button>
        </div>
      </header>
      {errorText ? <p className="shrink-0 border-b border-[#fecaca] bg-[#fef2f2] px-4 py-2 text-sm text-[#b91c1c]"><span>{errorText}</span></p> : null}
      {toast ? (
        <div className="fixed right-4 top-4 z-[90] flex items-center gap-3 rounded-xl border border-[#e4e4e7] bg-[#fff] px-4 py-3 text-sm text-[#09090b] shadow-[0_12px_32px_-16px_rgba(0,0,0,0.25)]">
          <span>Сайт опубликован</span>
          <a href={toast.href} target="_blank" rel="noopener noreferrer" className="font-medium text-[#cf0234]"><span>Открыть ↗</span></a>
        </div>
      ) : null}
      {leadsOpen ? (
        <Leads rows={leads} onClose={() => setLeadsOpen(false)} />
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className={`studio-ink flex h-full min-w-0 shrink-0 flex-col overflow-hidden border-r bg-white transition-[width,border-color] duration-200 ease-out ${showLeft ? "w-[280px] border-zinc-200" : "w-0 border-transparent"}`}>
            <div className="flex h-full w-[280px] flex-col overflow-hidden">
            <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-3">
              {panel === "flow" ? (
                <div className="grid gap-1.5">
                  <FlowButton active={screen === "start"} label="Старт" onClick={() => setScreen("start")} />
                  {draft.steps.map((item, index) => (
                    <div key={item.id} className="flex min-w-0 gap-1">
                      <FlowButton active={screen === item.id} label={`${String(index + 1).padStart(2, "0")} ${item.title}`} onClick={() => setScreen(item.id)} />
                      <button type="button" className="text-xs text-[#71717a]" onClick={() => move(index, -1)}><span>↑</span></button>
                      <button type="button" className="text-xs text-[#71717a]" onClick={() => move(index, 1)}><span>↓</span></button>
                    </div>
                  ))}
                  <button type="button" className="px-3 py-2 text-left text-sm text-[#cf0234]" onClick={() => { const created = newStep(draft.steps.length); setDraft({ ...draft, steps: [...draft.steps, created] }); setScreen(created.id); }}>
                    <span>+ Добавить вопрос</span>
                  </button>
                  <FlowButton active={screen === "lead"} label="Контакт" onClick={() => setScreen("lead")} />
                  <FlowButton active={screen === "thanks"} label="Спасибо" onClick={() => setScreen("thanks")} />
                </div>
              ) : null}
              {panel === "design" ? <Design theme={theme} consultant={draft.consultant} siteId={site.id} onChange={setTheme} onConsultant={(consultant) => setDraft((current) => ({ ...current, consultant }))} /> : null}
            </div>
            </div>
          </aside>
          {panel === "settings" ? (
            <main className="studio-ink min-h-0 min-w-0 flex-1 overflow-y-auto bg-zinc-50/70">
              {settings}
            </main>
          ) : (
            <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-4">
              <div className={`mx-auto flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-xl border border-[#e4e4e7]/80 bg-[#fff] shadow-sm ${device === "mobile" ? "max-w-[390px]" : ""}`}>
                <div className="min-h-0 flex-1">
                  <QuizRunner schema={draft} theme={theme} siteId={site.id} siteTitle={title} live={false} screen={walk ? undefined : screen} compact={device === "mobile"} embedded previewOverrides={testVars} calcPreview={screen === "lead" && !walk ? calcPreview : 0} />
                </div>
              </div>
            </main>
          )}
          {showRight ? (
            <aside className="w-[320px] shrink-0 overflow-y-auto border-l border-[#e4e4e7] bg-[#fff] p-4">
              {screen === "start" ? <StartInspector siteId={site.id} title={title} preset={theme.preset} draft={draft} onChange={setDraft} /> : null}
              {step ? <StepInspector siteId={site.id} title={title} preset={theme.preset} nicheHint={stripMarkers(draft.startScreen.headline)} accentColor={theme.accentColor} step={step} steps={draft.steps} consultant={draft.consultant} calculatorOpen={draft.resultPreview.enabled} onChange={updateStep} onConsultant={(consultant) => setDraft((current) => ({ ...current, consultant }))} onDelete={() => { setDraft((current) => ({ ...current, steps: current.steps.filter((item) => item.id !== step.id) })); setScreen("start"); }} /> : null}
              {screen === "lead" ? <LeadInspector siteId={site.id} title={title} draft={draft} onChange={setDraft} onPreview={() => setCalcPreview((value) => value + 1)} /> : null}
              {screen === "thanks" ? <ThanksInspector draft={draft} onChange={setDraft} /> : null}
            </aside>
          ) : null}
        </div>
      )}
    </div>
  );

  function move(index: number, delta: number) {
    const next = index + delta;
    if (next < 0 || next >= draft.steps.length) return;
    const steps = [...draft.steps];
    const [item] = steps.splice(index, 1);
    if (!item) return;
    steps.splice(next, 0, item);
    setDraft({ ...draft, steps: steps.map((entry, order) => ({ ...entry, order })) });
  }
}

function FlowButton({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`min-w-0 flex-1 truncate rounded-xl px-3 py-2 text-left text-sm ${active ? "bg-[#f4f4f5] font-medium" : "hover:bg-[#fafafa]"}`}>
      <span>{label}</span>
    </button>
  );
}

const designField = "h-9 w-full rounded-lg border border-zinc-200 bg-white px-3.5 text-[12.5px] text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-zinc-400 focus:ring-1 focus:ring-zinc-900/5";
const designLabel = "mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-500";

function Design({ theme, consultant, siteId, onChange, onConsultant }: { theme: ThemeConfig; consultant: QuizSchema["consultant"]; siteId: string; onChange: (theme: ThemeConfig) => void; onConsultant: (consultant: QuizSchema["consultant"]) => void }) {
  return (
    <div className="grid gap-3">
      {(Object.keys(THEME_LABEL) as Array<keyof typeof THEME_LABEL>).map((preset) => (
        <button key={preset} type="button" className={`rounded-lg border px-3 py-2 text-left text-[13px] font-medium transition ${theme.preset === preset ? "border-zinc-900 bg-zinc-50 text-zinc-950" : "border-zinc-200 text-zinc-700 hover:border-zinc-300"}`} onClick={() => onChange({ ...theme, preset })}>
          <span>{THEME_LABEL[preset]}</span>
        </button>
      ))}
      <AccentField value={theme.accentColor} onChange={(accentColor) => onChange({ ...theme, accentColor })} />
      <label>
        <span className={designLabel}>Скругление</span>
        <input className={designField} type="number" min={0} max={28} value={theme.borderRadius} onChange={(event) => onChange({ ...theme, borderRadius: Number(event.target.value) })} />
      </label>
      <LogoField siteId={siteId} url={theme.logoUrl} onChange={(logoUrl) => onChange({ ...theme, logoUrl })} />
      <ConsultantSettings siteId={siteId} consultant={consultant} onChange={onConsultant} />
    </div>
  );
}

function Settings(props: {
  siteId: string;
  subdomain: string;
  customDomain: string;
  agents: { id: string; name: string }[];
  agentId: string;
  analytics: AnalyticsConfig;
  seo: SeoConfig;
  domainNote: string;
  footer: QuizSchema["footer"];
  onFooter: (footer: QuizSchema["footer"]) => void;
  onSubdomain: (value: string) => void;
  onDomain: (value: string) => void;
  onAgent: (value: string) => void;
  onAnalytics: (value: AnalyticsConfig) => void;
  onSeo: (value: SeoConfig) => void;
  onCheck: () => void;
  copied: boolean;
  onCopy: (slug: string) => void;
}) {
  const check = normalizeSubdomain(props.subdomain);
  const domain = normalizeCustomDomain(props.customDomain);
  const openUrl = check.ok ? getPublicSiteUrl(check.slug) : "";
  return (
    <div className="mx-auto w-full max-w-[740px] space-y-5 px-6 py-8 pb-20">
      <header>
        <h2 className="text-[20px] font-semibold tracking-tight text-zinc-950"><span>Настройки сайта</span></h2>
        <p className="mt-1 text-[13px] text-zinc-500"><span>Домен, обработка заявок, аналитика, SEO и юридический подвал</span></p>
      </header>

      <SettingsCard icon={Globe} title="Адрес и домен" hint="Публичный адрес квиза и подключение своего домена">
        <label>
          <span className={labelClass}>Адрес сайта (субдомен)</span>
          <div className="flex items-center gap-2">
            <div className="flex h-10 min-w-0 flex-1 items-center overflow-hidden rounded-xl border border-zinc-200 bg-white">
              <span className="shrink-0 border-r border-zinc-100 bg-zinc-50 px-3 text-[12.5px] text-zinc-400">strikeplatform.io/s/</span>
              <input className="studio-plain h-full min-w-0 flex-1 bg-transparent px-3 text-[13.5px] text-zinc-900 outline-none" value={props.subdomain} onChange={(event) => props.onSubdomain(event.target.value)} />
            </div>
            <button type="button" aria-label="Копировать" disabled={!check.ok} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 disabled:opacity-40" onClick={() => { if (check.ok) props.onCopy(check.slug); }}>
              {props.copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            </button>
            {openUrl ? (
              <a aria-label="Открыть" href={openUrl} target="_blank" rel="noopener noreferrer" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900">
                <ExternalLink className="h-4 w-4" />
              </a>
            ) : (
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-zinc-200 bg-white text-zinc-300">
                <ExternalLink className="h-4 w-4" />
              </span>
            )}
          </div>
          {check.ok ? null : <p className="mt-1.5 text-[12px] text-[#b91c1c]"><span>{check.reason}</span></p>}
        </label>
        <label className="mt-4 block">
          <span className={labelClass}>Свой домен</span>
          <input className={inputClass} value={props.customDomain} placeholder="myagency.com" onChange={(event) => props.onDomain(event.target.value)} />
          <p className="mt-1.5 text-[11px] leading-snug text-zinc-400"><span>Подключите свой домен через CNAME-запись в DNS.</span></p>
          {props.customDomain ? (
            <div className="mt-2 text-[12px] leading-5 text-zinc-500">
              <p><span>CNAME → cname.vercel-dns.com · A → 76.76.21.21</span></p>
              <button type="button" className="mt-1 font-medium text-zinc-700" onClick={props.onCheck}><span>Проверить DNS</span></button>
              {props.domainNote ? <p className="mt-1"><span>{props.domainNote}</span></p> : null}
              {domain.ok ? null : <p className="text-[#b91c1c]"><span>{domain.reason}</span></p>}
            </div>
          ) : null}
        </label>
      </SettingsCard>

      <SettingsCard icon={Zap} title="Заявки и интеграции" hint="Куда уходит заявка и кто продолжает диалог">
        <label className="block">
          <span className={labelClass}>AI-агент</span>
          <StudioSelect ariaLabel="AI-агент" value={props.agentId} onChange={props.onAgent} options={[{ value: "", label: "Не привязан" }, ...props.agents.map((agent) => ({ value: agent.id, label: agent.name }))]} />
          <p className="mt-1.5 text-[11px] leading-snug text-zinc-400"><span>Выбранный агент автоматически подхватит диалог с новой заявкой.</span></p>
        </label>
        <div className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-zinc-100 bg-zinc-50/80 px-3.5 py-3">
          <div className="min-w-0">
            <p className="text-[13.5px] font-medium text-zinc-900"><span>Создавать лид в лидогенерации</span></p>
            <p className="mt-0.5 text-[12px] text-zinc-500"><span>Сохранять ответы квиза и контакт в разделе «Лидогенерация»</span></p>
          </div>
          <IconSwitch checked={props.analytics.syncLeads} label="Создавать лид в лидогенерации" onChange={(syncLeads) => props.onAnalytics({ ...props.analytics, syncLeads })} />
        </div>
        <label className="mt-4 block">
          <span className={labelClass}>WhatsApp</span>
          <input className={inputClass} value={props.analytics.whatsapp} placeholder="+7 999 000-00-00" onChange={(event) => props.onAnalytics({ ...props.analytics, whatsapp: event.target.value })} />
          <p className="mt-1.5 text-[11px] leading-snug text-zinc-400"><span>Номер для переадресации клиента и приёма заявок.</span></p>
        </label>
      </SettingsCard>

      <SettingsCard icon={BarChart3} title="Аналитика и пиксели" hint="Счётчики на опубликованной странице">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label>
            <span className={labelClass}>Meta Pixel ID</span>
            <input className={inputClass} value={props.analytics.metaPixelId} placeholder="123456789012345" onChange={(event) => props.onAnalytics({ ...props.analytics, metaPixelId: event.target.value })} />
          </label>
          <label>
            <span className={labelClass}>Google Analytics (GA4)</span>
            <input className={inputClass} value={props.analytics.ga4Id} placeholder="G-XXXXXXXXXX" onChange={(event) => props.onAnalytics({ ...props.analytics, ga4Id: event.target.value })} />
          </label>
          <label>
            <span className={labelClass}>Яндекс.Метрика</span>
            <input className={inputClass} value={props.analytics.yandexMetrikaId} placeholder="98765432" onChange={(event) => props.onAnalytics({ ...props.analytics, yandexMetrikaId: event.target.value })} />
          </label>
        </div>
      </SettingsCard>

      <SettingsCard icon={Search} title="SEO и превью ссылок" hint="Заголовок и описание в поиске и при отправке ссылки">
        <label className="block">
          <span className="mb-1.5 flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-zinc-700">SEO-заголовок (Title)</span>
            <span className="text-[11px] tabular-nums text-zinc-400">{props.seo.title.length} / 60</span>
          </span>
          <input className={inputClass} value={props.seo.title} onChange={(event) => props.onSeo({ ...props.seo, title: event.target.value })} />
        </label>
        <label className="mt-4 block">
          <span className="mb-1.5 flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-zinc-700">SEO-описание (Description)</span>
            <span className="text-[11px] tabular-nums text-zinc-400">{props.seo.description.length} / 160</span>
          </span>
          <textarea className={`${areaClass} h-20`} value={props.seo.description} onChange={(event) => props.onSeo({ ...props.seo, description: event.target.value })} />
        </label>
      </SettingsCard>

      <FooterSettings footer={props.footer} onChange={props.onFooter} />
    </div>
  );
}

const labelClass = "mb-1.5 block text-[12.5px] font-medium text-zinc-700";
const inputClass = "h-10 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-[13.5px] text-zinc-900 outline-none placeholder:text-zinc-400";
const areaClass = "w-full resize-none rounded-xl border border-zinc-200 bg-white p-3 text-[13.5px] text-zinc-900 outline-none placeholder:text-zinc-400";

function SettingsCard({
  icon: Icon,
  title,
  hint,
  children,
}: {
  icon: typeof Globe;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
      <div className="mb-5 flex items-start gap-3 border-b border-zinc-100 pb-4">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700">
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-zinc-900"><span>{title}</span></h3>
          <p className="mt-0.5 text-[12.5px] text-zinc-500"><span>{hint}</span></p>
        </div>
      </div>
      {children}
    </section>
  );
}

type StepFormat = "list" | "cards" | "slider" | "text" | "file" | "date";

function stepFormat(step: QuizSchema["steps"][number]): StepFormat {
  if (step.type === "image_cards") return "cards";
  if (step.type === "range_slider") return "slider";
  if (step.type === "text_input") return "text";
  if (step.type === "file") return "file";
  if (step.type === "date") return "date";
  return "list";
}

function StepInspector({ siteId, title, preset, nicheHint, accentColor, step, steps, consultant, calculatorOpen, onChange, onConsultant, onDelete }: { siteId: string; title: string; preset: ThemePreset; nicheHint: string; accentColor: string; step: QuizSchema["steps"][number]; steps: QuizSchema["steps"]; consultant: QuizSchema["consultant"]; calculatorOpen: boolean; onChange: (step: QuizSchema["steps"][number]) => void; onConsultant: (consultant: QuizSchema["consultant"]) => void; onDelete: () => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const stepRef = useRef(step);
  stepRef.current = step;
  const format = stepFormat(step);
  const multiple = stepAllowsMultiple(step);
  const choice = format === "cards" || format === "list";
  const missingPhotos = step.options.filter((option) => !option.imageUrl.trim());
  function setFormat(next: StepFormat) {
    const type: QuizSchema["steps"][number]["type"] = next === "list"
      ? (multiple ? "multi_choice" : "single_choice")
      : next === "cards" ? "image_cards"
      : next === "slider" ? "range_slider"
      : next === "text" ? "text_input"
      : next === "file" ? "file"
      : "date";
    const rest: QuizSchema["steps"][number] = { ...step, type };
    if (rest.type === "image_cards" && multiple) rest.allowMultiple = true;
    else delete rest.allowMultiple;
    const wasAttachment = step.type === "file" || step.type === "date";
    const nowAttachment = type === "file" || type === "date";
    if (!wasAttachment && nowAttachment) rest.required = false;
    if (wasAttachment && !nowAttachment) rest.required = true;
    onChange(rest);
  }
  async function generatePhoto(option: QuizSchema["steps"][number]["options"][number], index: number) {
    if (!option.label.trim() || batch) return;
    setBusy(`ai:${option.id}`);
    setError("");
    try {
      const url = await requestOptionImage({ siteId, siteTitle: title, nicheHint, questionTitle: step.title, optionLabel: option.label, theme: preset });
      const current = stepRef.current;
      onChange({ ...current, options: current.options.map((item, itemIndex) => itemIndex === index ? { ...item, imageUrl: url } : item) });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сгенерировать фото.");
    } finally {
      setBusy("");
    }
  }
  async function generateEmpty() {
    const current = stepRef.current;
    const queue = current.options.map((option, index) => ({ option, index })).filter((item) => !item.option.imageUrl.trim() && item.option.label.trim());
    if (queue.length === 0) {
      setError("Сначала введите название варианта");
      return;
    }
    setError("");
    let options = current.options;
    for (let index = 0; index < queue.length; index += 1) {
      const item = queue[index]!;
      setBatch({ done: index + 1, total: queue.length });
      try {
        const url = await requestOptionImage({ siteId, siteTitle: title, nicheHint, questionTitle: stepRef.current.title, optionLabel: item.option.label, theme: preset });
        options = options.map((option, optionIndex) => optionIndex === item.index ? { ...option, imageUrl: url } : option);
        onChange({ ...stepRef.current, options });
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Не удалось сгенерировать фото.");
        break;
      }
    }
    setBatch(null);
  }
  function setMultiple(value: boolean) {
    if (step.type === "image_cards") {
      const rest: QuizSchema["steps"][number] = { ...step };
      if (value) rest.allowMultiple = true;
      else delete rest.allowMultiple;
      onChange(rest);
      return;
    }
    const rest: QuizSchema["steps"][number] = { ...step, type: value ? "multi_choice" : "single_choice" };
    delete rest.allowMultiple;
    onChange(rest);
  }
  function patchOptions(options: QuizSchema["steps"][number]["options"]) {
    onChange({ ...step, options });
  }
  return (
    <div className="grid gap-3">
      <p className="text-sm font-semibold"><span>Вопрос</span></p>
      <div className="grid gap-1.5">
        <p className="text-[11px] font-medium text-[#52525b]"><span>Формат</span></p>
        <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
          {([["list", "Список"], ["cards", "Карточки"], ["slider", "Ползунок"], ["text", "Текст"], ["file", "Файл"], ["date", "Дата"]] as const).map(([id, label]) => (
            <button key={id} type="button" className={`rounded-md px-1 py-1.5 ${format === id ? "bg-[#fff] font-medium text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.04)]" : "text-[#71717a]"}`} onClick={() => setFormat(id)}>
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>
      {choice ? <StudioToggle label="Несколько вариантов" checked={multiple} onChange={setMultiple} /> : null}
      {format === "slider" ? (
        <SliderColorField
          value={step.sliderColor}
          accent={accentColor}
          onChange={(sliderColor) => onChange({ ...step, sliderColor })}
          onReset={() => {
            const rest = { ...step };
            delete rest.sliderColor;
            onChange(rest);
          }}
        />
      ) : null}
      {format === "file" ? (
        <>
          <Text label="Подпись в зоне загрузки" value={step.fileHint ?? ""} placeholder="Например: Прикрепите план помещения, смету или фото" onChange={(fileHint) => {
            if (!fileHint.trim()) {
              const rest = { ...step };
              delete rest.fileHint;
              onChange(rest);
              return;
            }
            onChange({ ...step, fileHint });
          }} />
          <div className="grid gap-1 text-xs text-[#52525b]">
            <span>Разрешённые файлы</span>
            <StudioSelect ariaLabel="Разрешённые файлы" value={step.fileAccept ?? "any"} onChange={(next) => {
              if (next === "images" || next === "documents") onChange({ ...step, fileAccept: next });
              else {
                const rest = { ...step };
                delete rest.fileAccept;
                onChange(rest);
              }
            }} options={[{ value: "any", label: "Любые документы и фото" }, { value: "images", label: "Только фото" }, { value: "documents", label: "Только PDF и документы" }]} />
          </div>
          <StudioToggle label="Обязательный шаг" checked={step.required} onChange={(required) => onChange({ ...step, required })} />
          <div className="grid gap-1 text-xs text-[#52525b]">
            <span>Дальше</span>
            <StudioSelect ariaLabel="Следующий шаг" value={step.options[0]?.nextStepId ?? ""} onChange={(next) => {
              onChange({ ...step, options: step.options.map((item, index) => index === 0 ? { ...item, nextStepId: next || null } : item) });
            }} options={[{ value: "", label: "Дальше по порядку" }, ...steps.filter((item) => item.id !== step.id).map((item) => ({ value: item.id, label: item.title }))]} />
          </div>
        </>
      ) : null}
      {format === "date" ? (
        <>
          <div className="grid gap-1.5">
            <p className="text-[11px] font-medium text-[#52525b]"><span>Режим</span></p>
            <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
              {([["single", "Одна дата"], ["range", "Период"]] as const).map(([id, label]) => (
                <button key={id} type="button" className={`rounded-md px-1 py-1.5 ${(step.dateMode ?? "single") === id ? "bg-[#fff] font-medium text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.04)]" : "text-[#71717a]"}`} onClick={() => {
                  if (id === "range") onChange({ ...step, dateMode: "range" });
                  else {
                    const rest = { ...step };
                    delete rest.dateMode;
                    onChange(rest);
                  }
                }}>
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
          <StudioToggle label="Только будущие даты" checked={step.dateMinToday !== false} onChange={(dateMinToday) => {
            if (dateMinToday) {
              const rest = { ...step };
              delete rest.dateMinToday;
              onChange(rest);
              return;
            }
            onChange({ ...step, dateMinToday: false });
          }} />
          <StudioToggle label="Обязательный шаг" checked={step.required} onChange={(required) => onChange({ ...step, required })} />
        </>
      ) : null}
      <Text label="Вопрос" value={step.title} onChange={(title) => onChange({ ...step, title })} />
      <Text label="Пояснение" value={step.subtitle} onChange={(subtitle) => onChange({ ...step, subtitle })} />
      {error ? <p className="text-xs text-[#cf0234]"><span>{error}</span></p> : null}
      {format === "cards" ? (
        <button type="button" disabled={missingPhotos.length === 0 || batch !== null} className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#e4e4e7] bg-[#fafafa] text-[13px] font-medium text-[#09090b] disabled:cursor-default disabled:opacity-40" onClick={() => void generateEmpty()}>
          {batch ? <Loader2 className="animate-spin" size={13} /> : <Sparkles size={13} />}
          <span>{batch ? `Генерируем ${batch.done} из ${batch.total}…` : "Сгенерировать все фото"}</span>
        </button>
      ) : null}
      {choice ? step.options.map((option, index) => (
        <div key={option.id} className="grid gap-2 rounded-xl border border-[#e4e4e7] p-3">
          <input className={field} aria-label="Название варианта" value={option.label} onChange={(event) => {
            patchOptions(step.options.map((item, itemIndex) => itemIndex === index ? { ...item, label: event.target.value } : item));
          }} />
          {format === "cards" ? (
            <OptionImage
              siteId={siteId}
              option={option}
              busy={busy === option.id}
              generating={busy === `ai:${option.id}`}
              locked={batch !== null}
              onBusy={(value) => setBusy(value ? option.id : "")}
              onGenerate={() => void generatePhoto(option, index)}
              onError={setError}
              onChange={(imageUrl) => patchOptions(step.options.map((item, itemIndex) => itemIndex === index ? { ...item, imageUrl } : item))}
            />
          ) : null}
          {choice ? (
            <label className="grid gap-1 text-xs text-[#52525b]">
              <span>Значение / вес</span>
              <input className={field} inputMode="decimal" value={option.numericValue ?? ""} placeholder="6000000" onChange={(event) => {
                const raw = event.target.value.trim();
                const numericValue = raw === "" ? undefined : Number(raw.replace(",", "."));
                patchOptions(step.options.map((item, itemIndex) => {
                  if (itemIndex !== index) return item;
                  if (numericValue === undefined || !Number.isFinite(numericValue)) {
                    const rest = { ...item };
                    delete rest.numericValue;
                    return rest;
                  }
                  return { ...item, numericValue };
                }));
              }} />
            </label>
          ) : null}
          <StudioSelect ariaLabel="Следующий шаг" value={option.nextStepId ?? ""} onChange={(next) => {
            patchOptions(step.options.map((item, itemIndex) => itemIndex === index ? { ...item, nextStepId: next || null } : item));
          }} options={[{ value: "", label: "Дальше по порядку" }, ...steps.filter((item) => item.id !== step.id).map((item) => ({ value: item.id, label: item.title }))]} />
        </div>
      )) : null}
      <details key={`${step.id}-${calculatorOpen ? "on" : "off"}`} className="rounded-xl border border-[#e4e4e7] p-3" open={calculatorOpen || undefined}>
        <summary className="cursor-pointer text-sm"><span>Для калькулятора</span></summary>
        <div className="mt-3 grid gap-2">
          <Text label="Ключ переменной" value={step.variableKey ?? ""} onChange={(variableKey) => onChange({ ...step, variableKey: variableKey.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 32) })} />
          <p className="text-[11px] text-[#71717a]"><span>Например budget, area, ad_spend. Этот ключ подставляется в формулы.</span></p>
          <label className="grid gap-1 text-xs text-[#52525b]">
            <span>Значение по умолчанию</span>
            <input className={field} inputMode="decimal" value={step.defaultNumericValue ?? ""} onChange={(event) => {
              const raw = event.target.value.trim();
              if (!raw) {
                const rest = { ...step };
                delete rest.defaultNumericValue;
                onChange(rest);
                return;
              }
              const parsed = Number(raw.replace(",", "."));
              if (Number.isFinite(parsed)) onChange({ ...step, defaultNumericValue: parsed });
            }} />
          </label>
        </div>
      </details>
      <HelperInspector siteId={siteId} title={title} step={step} consultant={consultant} onChange={onChange} onConsultant={onConsultant} />
      {steps.length > 1 ? <button type="button" className="text-left text-sm text-[#cf0234]" onClick={onDelete}><span>Удалить вопрос</span></button> : null}
    </div>
  );
}

const SLIDER_SWATCHES = ["#cf0234", "#e11d48", "#2563eb", "#059669", "#0d9488", "#d97706", "#7c3aed", "#18181b"];

function hexColor(raw: string) {
  const value = raw.trim();
  const withHash = value.startsWith("#") ? value : value ? `#${value}` : "";
  if (/^#[0-9a-fA-F]{6}$/.test(withHash)) return withHash.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(withHash)) {
    const [r, g, b] = withHash.slice(1).split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

function SliderColorField({ value, accent, onChange, onReset }: { value?: string; accent: string; onChange: (hex: string) => void; onReset: () => void }) {
  const accentHex = hexColor(accent) ?? "#cf0234";
  const custom = hexColor(value ?? "");
  const parsed = custom ?? accentHex;
  const [draft, setDraft] = useState(parsed);
  useEffect(() => setDraft(parsed), [parsed]);
  const swatches = [accentHex, ...SLIDER_SWATCHES.filter((hex) => hex !== accentHex)];
  function apply(next: string) {
    const hex = hexColor(next);
    if (!hex) return;
    setDraft(hex);
    if (hex === accentHex) onReset();
    else onChange(hex);
  }
  return (
    <div className="studio-ink">
      <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Цвет шкалы</span>
      <div className="flex h-9 items-center gap-2.5 rounded-lg border border-zinc-200 bg-white px-2.5">
        <label className="relative h-6 w-6 shrink-0 cursor-pointer overflow-hidden rounded-md border border-black/10" title="Выбрать цвет">
          <span className="absolute inset-0" style={{ backgroundColor: parsed }} aria-hidden />
          <input type="color" value={parsed} aria-label="Палитра шкалы" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" onChange={(event) => apply(event.target.value)} />
        </label>
        <input
          value={draft}
          spellCheck={false}
          aria-label="HEX шкалы"
          className="studio-plain h-full min-w-0 flex-1 bg-transparent font-mono text-[13px] uppercase text-zinc-900 outline-none"
          onChange={(event) => {
            setDraft(event.target.value);
            const hex = hexColor(event.target.value);
            if (!hex) return;
            if (hex === accentHex) onReset();
            else onChange(hex);
          }}
          onBlur={() => setDraft(parsed)}
        />
      </div>
      <div className="mt-2 grid grid-cols-8 gap-1.5">
        {swatches.map((hex) => (
          <button key={hex} type="button" aria-label={hex} title={hex === accentHex ? "Акцент сайта" : hex} className={`aspect-square w-full rounded-md border border-black/10 ${parsed === hex ? "ring-2 ring-zinc-900 ring-offset-1" : ""}`} style={{ backgroundColor: hex }} onClick={() => apply(hex)} />
        ))}
      </div>
      {custom ? (
        <button type="button" className="mt-2 text-left text-[12px] font-medium text-zinc-500 hover:text-zinc-900" onClick={onReset}>
          <span>Как акцент сайта</span>
        </button>
      ) : null}
    </div>
  );
}

function OptionImage({
  siteId,
  option,
  busy,
  generating,
  locked,
  onBusy,
  onGenerate,
  onError,
  onChange,
}: {
  siteId: string;
  option: QuizSchema["steps"][number]["options"][number];
  busy: boolean;
  generating: boolean;
  locked: boolean;
  onBusy: (value: boolean) => void;
  onGenerate: () => void;
  onError: (value: string) => void;
  onChange: (imageUrl: string) => void;
}) {
  const image = option.imageUrl.trim();
  const named = option.label.trim().length > 0;
  const pending = busy || generating || locked;
  return (
    <div className="grid gap-2">
      {image ? <img src={image} alt="" className="h-16 w-full rounded-lg object-cover" /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1.5 text-xs text-[#09090b]">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
          <span>{busy ? "Загрузка" : image ? "Заменить" : "Загрузить"}</span>
          <input className="hidden" type="file" accept="image/*" disabled={pending} onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            void uploadOptionImage(siteId, file, onBusy, onError, onChange);
          }} />
        </label>
        <button
          type="button"
          disabled={pending || !named}
          title={named ? (image ? "Перегенерировать ИИ" : "Сгенерировать фото") : "Сначала введите название варианта"}
          className="inline-flex items-center gap-1 rounded-lg border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1.5 text-xs text-[#09090b] disabled:cursor-default disabled:opacity-40"
          onClick={onGenerate}
        >
          {generating ? <Loader2 className="animate-spin" size={13} /> : <Sparkles size={13} />}
          <span>ИИ</span>
        </button>
        {image ? (
          <button type="button" className="inline-flex items-center gap-1 text-xs text-[#71717a]" onClick={() => onChange("")}>
            <Trash2 className="h-3.5 w-3.5" />
            <span>Убрать</span>
          </button>
        ) : null}
      </div>
      <input className={field} aria-label="URL картинки" placeholder="URL картинки" value={option.imageUrl} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

async function requestOptionImage(input: { siteId: string; siteTitle: string; nicheHint: string; questionTitle: string; optionLabel: string; theme: ThemePreset }) {
  const response = await fetch("/api/sites/generate-option-image", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const payload = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!response.ok || !payload?.url) throw new Error(payload?.error || "Не удалось сгенерировать фото.");
  return payload.url;
}

async function uploadOptionImage(siteId: string, file: File, onBusy: (value: boolean) => void, onError: (value: string) => void, onChange: (imageUrl: string) => void) {
  onBusy(true);
  onError("");
  const body = new FormData();
  body.set("file", file);
  body.set("siteId", siteId);
  body.set("kind", "option_image");
  const response = await fetch("/api/sites/upload-asset", { method: "POST", body });
  const payload = (await response.json()) as { url?: string; error?: string };
  onBusy(false);
  if (!response.ok || !payload.url) {
    onError(payload.error || "Не удалось загрузить картинку.");
    return;
  }
  onChange(payload.url);
}

function LeadInspector({ siteId, title, draft, onChange, onPreview }: { siteId: string; title: string; draft: QuizSchema; onChange: (draft: QuizSchema) => void; onPreview: () => void }) {
  const lead = draft.leadScreen;
  const calc = draft.calculatingScreen;
  const calcOpen = calc?.enabled ? calc : null;
  const calcSteps = calc?.steps?.length ? calc.steps : [...DEFAULT_CALC_STEPS];
  function patch(next: Partial<QuizSchema["leadScreen"]>) {
    onChange({ ...draft, leadScreen: { ...lead, ...next } });
  }
  function setCalc(next: NonNullable<QuizSchema["calculatingScreen"]>) {
    onChange({ ...draft, calculatingScreen: next });
  }
  return (
    <div className="grid gap-3">
      <p className="text-sm font-semibold"><span>Контакт</span></p>
      <Text label="Заголовок" value={lead.headline} onChange={(headline) => patch({ headline })} />
      <Area label="Подзаголовок" value={lead.subheadline} placeholder="Например: Менеджер напишет с конкретным следующим шагом." onChange={(subheadline) => patch({ subheadline })} />
      <Text label="Кнопка" value={lead.ctaText} onChange={(ctaText) => patch({ ctaText })} />
      <Area label="Текст согласия (под кнопкой)" value={lead.privacyText} placeholder="Нажимая кнопку, вы соглашаетесь на обработку контакта." hint="Оставьте пустым, чтобы скрыть" onChange={(privacyText) => patch({ privacyText })} />
      <div className="grid gap-2 rounded-xl border border-[#e4e4e7] p-3">
        <p className="text-xs font-medium text-[#52525b]"><span>Поля формы контакта</span></p>
        <StudioToggle label="Имя" checked={lead.askName} onChange={(askName) => patch({ askName })} />
        {lead.askName ? <StudioToggle label="Имя обязательно" checked={lead.nameRequired} onChange={(nameRequired) => patch({ nameRequired })} /> : null}
        <StudioToggle label="Телефон" checked={lead.askPhone} onChange={(askPhone) => patch({ askPhone })} />
        {lead.askPhone ? <StudioToggle label="Телефон обязательно" checked={lead.phoneRequired} onChange={(phoneRequired) => patch({ phoneRequired })} /> : null}
        <StudioToggle label="Email" checked={lead.askEmail} onChange={(askEmail) => patch({ askEmail })} />
        {lead.askEmail ? <StudioToggle label="Email обязательно" checked={lead.emailRequired} onChange={(emailRequired) => patch({ emailRequired })} /> : null}
        <StudioToggle label="Выбор мессенджера (WhatsApp / Telegram / Звонок)" checked={lead.askMessenger} onChange={(askMessenger) => patch({ askMessenger })} />
      </div>
      <div className="grid gap-3 rounded-xl border border-[#e4e4e7] p-3">
        <StudioToggle label="Предзагрузка (расчёт)" checked={calc?.enabled === true} onChange={(enabled) => setCalc({
          enabled,
          title: calc?.title?.trim() ? calc.title : DEFAULT_CALC_TITLE,
          steps: calcSteps,
          durationMs: calc?.durationMs === 1500 || calc?.durationMs === 4000 ? calc.durationMs : 2500,
        })} />
        {calcOpen ? (
          <>
            <Text label="Заголовок" value={calcOpen.title ?? DEFAULT_CALC_TITLE} onChange={(nextTitle) => setCalc({ enabled: true, title: nextTitle, steps: calcSteps, durationMs: calcOpen.durationMs ?? 2500 })} />
            <div className="grid gap-2">
              <p className="text-xs text-[#52525b]"><span>Этапы расчёта</span></p>
              {calcSteps.map((step, index) => (
                <div key={index} className="flex items-center gap-2">
                  <input className={field} value={step} aria-label={`Этап ${index + 1}`} onChange={(event) => {
                    const steps = calcSteps.map((item, itemIndex) => itemIndex === index ? event.target.value : item);
                    setCalc({ enabled: true, title: calcOpen.title, steps, durationMs: calcOpen.durationMs ?? 2500 });
                  }} />
                  {calcSteps.length > 2 ? (
                    <button type="button" aria-label="Удалить этап" className="text-[#71717a]" onClick={() => setCalc({ enabled: true, title: calcOpen.title, steps: calcSteps.filter((_, itemIndex) => itemIndex !== index), durationMs: calcOpen.durationMs ?? 2500 })}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              ))}
              {calcSteps.length < 4 ? (
                <button type="button" className="text-left text-xs text-[#cf0234]" onClick={() => setCalc({ enabled: true, title: calcOpen.title, steps: [...calcSteps, ""], durationMs: calcOpen.durationMs ?? 2500 })}>
                  <span>+ Добавить этап</span>
                </button>
              ) : null}
            </div>
            <div className="grid gap-1.5">
              <p className="text-[11px] font-medium text-[#52525b]"><span>Длительность</span></p>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
                {([[1500, "1.5 сек"], [2500, "2.5 сек"], [4000, "4 сек"]] as const).map(([ms, label]) => (
                  <button key={ms} type="button" className={`rounded-md px-1 py-1.5 ${(calcOpen.durationMs ?? 2500) === ms ? "bg-[#fff] font-medium text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.04)]" : "text-[#71717a]"}`} onClick={() => setCalc({ enabled: true, title: calcOpen.title, steps: calcSteps, durationMs: ms })}>
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
            <button type="button" className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#e4e4e7] bg-[#fafafa] text-[13px] font-medium text-[#09090b]" onClick={onPreview}>
              <Play size={13} />
              <span>Просмотреть анимацию</span>
            </button>
          </>
        ) : null}
      </div>
      <ResultInspector siteId={siteId} title={title} draft={draft} onChange={onChange} />
    </div>
  );
}

function ThanksInspector({ draft, onChange }: { draft: QuizSchema; onChange: (draft: QuizSchema) => void }) {
  const thanks = draft.thankYouScreen;
  return (
    <div className="grid gap-3">
      <p className="text-sm font-semibold"><span>Спасибо</span></p>
      <Text label="Заголовок" value={thanks.headline} onChange={(headline) => onChange({ ...draft, thankYouScreen: { ...thanks, headline } })} />
      <Text label="Текст" value={thanks.subheadline} onChange={(subheadline) => onChange({ ...draft, thankYouScreen: { ...thanks, subheadline } })} />
      <DeliveryFields gifts={draft.giftsConfig} onChange={(next) => onChange({ ...draft, giftsConfig: { ...draft.giftsConfig, ...next } })} />
    </div>
  );
}

function Area({ label, value, placeholder, hint, onChange }: { label: string; value: string; placeholder?: string; hint?: string; onChange: (value: string) => void }) {
  return (
    <label className="grid gap-1 text-xs text-[#52525b]">
      <span>{label}</span>
      <textarea rows={2} className="w-full resize-none rounded-xl border border-[#e4e4e7] bg-[#fff] px-3 py-2 text-sm text-[#09090b] outline-none placeholder:text-[#a1a1aa]" placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} />
      {hint ? <span className="text-[11px] text-[#71717a]">{hint}</span> : null}
    </label>
  );
}

function Text({ label, value, placeholder, onChange }: { label: string; value: string; placeholder?: string; onChange: (value: string) => void }) {
  return (
    <label className="grid gap-1 text-xs text-[#52525b]">
      <span>{label}</span>
      <input className={field} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function Leads({ rows, onClose }: { rows: Awaited<ReturnType<typeof listSubmissions>>; onClose: () => void }) {
  return (
    <div className="min-h-0 flex-1 overflow-auto p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-semibold"><span>Заявки</span></h2>
        <div className="flex gap-3">
          <button type="button" className="text-sm text-[#cf0234]" onClick={() => downloadCsv(rows)}><span>CSV</span></button>
          <button type="button" className="text-sm" onClick={onClose}><span>Закрыть</span></button>
        </div>
      </div>
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-[#71717a]"><tr><th className="py-2">Имя</th><th>Телефон</th><th>Ответы</th><th>Дата</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={String(row.id)} className="border-t border-[#e4e4e7]">
              <td className="py-3"><span>{String(row.contact_name ?? "")}</span></td>
              <td><span>{String(row.contact_phone ?? "")}</span></td>
              <td className="max-w-md">
                <AnswerSummary value={row.answers} />
                <CalculatedResult value={row.calculated_result} />
              </td>
              <td><span>{String(row.created_at ?? "").slice(0, 16).replace("T", " ")}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 ? <p className="mt-6 text-sm text-[#71717a]"><span>Заявок пока нет.</span></p> : null}
    </div>
  );
}

function summarize(value: unknown) {
  if (!Array.isArray(value)) return "";
  return value.map((item) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const url = typeof row.fileUrl === "string" ? row.fileUrl : "";
    const answer = String(row.answer ?? "");
    return `${String(row.question ?? "")}: ${answer}${url && !answer.includes(url) ? ` ${url}` : ""}`;
  }).join(" · ");
}

function AnswerSummary({ value }: { value: unknown }) {
  if (!Array.isArray(value)) return null;
  return (
    <span>
      {value.map((item, index) => {
        const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
        const url = typeof row.fileUrl === "string" && /^https:\/\//.test(row.fileUrl) ? row.fileUrl : "";
        const name = typeof row.fileName === "string" && row.fileName.trim() ? row.fileName : String(row.answer ?? "Файл");
        return (
          <span key={index}>
            {index > 0 ? " · " : ""}
            <span>{`${String(row.question ?? "")}: `}</span>
            {url ? <a className="underline" href={url} target="_blank" rel="noreferrer">{name}</a> : <span>{String(row.answer ?? "")}</span>}
          </span>
        );
      })}
    </span>
  );
}

function CalculatedResult({ value }: { value: unknown }) {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!record || record.enabled === false) return null;
  const kpis = Array.isArray(record.kpis) ? record.kpis : [];
  const table = record.table && typeof record.table === "object" ? (record.table as { rows?: Array<{ cells?: Array<{ text?: string }> }> }) : null;
  const rows = table?.rows ?? [];
  if (kpis.length === 0 && rows.length === 0 && !record.headline) return null;
  return (
    <details className="mt-2 rounded-lg bg-[#fafafa] px-2 py-1">
      <summary className="cursor-pointer text-xs text-[#52525b]"><span>Рассчитанный результат</span></summary>
      {record.headline ? <p className="mt-1 text-xs"><span>{String(record.headline)}</span></p> : null}
      {kpis.map((item, index) => {
        const kpi = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
        return <p key={index} className="text-xs text-[#3f3f46]"><span>{`${String(kpi.label ?? "")}: ${String(kpi.text ?? "")}`}</span></p>;
      })}
      {rows.map((row, index) => (
        <p key={index} className="text-xs text-[#3f3f46]"><span>{(row.cells ?? []).map((cell) => cell.text ?? "").join(" · ")}</span></p>
      ))}
    </details>
  );
}

function TestDigits({ draft, values, onChange }: { draft: QuizSchema; values: Record<string, number>; onChange: (values: Record<string, number>) => void }) {
  const keys = [...new Set([...draft.steps.map((step) => step.variableKey).filter((item): item is string => Boolean(item)), ...Object.keys(draft.resultPreview.sampleDefaults ?? {})])];
  return (
    <div className="absolute right-0 z-20 mt-2 w-64 rounded-xl border border-[#e4e4e7] bg-[#fff] p-3 text-left shadow-lg">
      <p className="mb-2 text-xs font-medium text-[#09090b]"><span>Тестовые значения</span></p>
      {keys.length === 0 ? <p className="text-[11px] text-[#71717a]"><span>Добавьте ключ переменной в вопросе.</span></p> : null}
      {keys.map((key) => (
        <label key={key} className="mt-2 grid gap-1 text-[11px] text-[#52525b]">
          <span>{key}</span>
          <input className={field} inputMode="decimal" value={values[key] ?? draft.resultPreview.sampleDefaults?.[key] ?? ""} onChange={(event) => {
            const parsed = Number(event.target.value.replace(/\s/g, "").replace(",", "."));
            const next = { ...values };
            if (!Number.isFinite(parsed)) delete next[key];
            else next[key] = parsed;
            onChange(next);
          }} />
        </label>
      ))}
    </div>
  );
}

function downloadCsv(rows: Awaited<ReturnType<typeof listSubmissions>>) {
  const lines = ["name,phone,email,answers,created_at", ...rows.map((row) => [row.contact_name, row.contact_phone, row.contact_email, summarize(row.answers), row.created_at].map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "quiz-leads.csv";
  link.click();
  URL.revokeObjectURL(url);
}

async function checkDomain(id: string, setNote: (value: string) => void) {
  const response = await fetch(`/api/sites/${id}/verify-domain`, { method: "POST" });
  const body = (await response.json()) as { detail?: string };
  setNote(body.detail ?? "");
}
