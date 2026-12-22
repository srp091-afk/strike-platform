"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowRightLeft, ArrowUpRight, BarChart3, Check, ChevronDown, Copy, FilePlus2, Globe, Inbox, Loader2, MoreHorizontal, Settings, Sparkles, Trash2 } from "lucide-react";

import { createManualLanding, createManualQuiz, deleteSite, duplicateSite } from "@/app/funnels/site-actions";
import { SITES_ONBOARDING_STORAGE_KEY } from "@/components/sites/sites-landing";
import { SitesUpgradeModal, type SitesUpgradePrompt } from "@/components/sites/sites-upgrade-modal";
import { TransferSiteModal } from "@/components/sites/transfer-site";
import { toast } from "@/components/ui/toaster";
import { resolveFreeSitesLeadLimit, type SitesPlanId } from "@/lib/billing/sites-plans";
import type { LandingListItem } from "@/lib/landing-types";
import { detectPromptLanguage, getSiteDictionary, getSiteLanguageConfig, getSiteLanguageOptions, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import { copyText, getPublicSiteDisplayUrl, getPublicSiteUrl } from "@/lib/sites/public-url";
import { stripMarkers } from "@/lib/sites/quiz-polish";
import type { SiteCardPreview } from "@/lib/sites/site-preview";
import type { ThemePreset } from "@/lib/sites/quiz-schema";
import { contrastInk } from "@/lib/sites/theme";

const SITE_FORMATS = [
  { id: "quiz", label: "Квиз-сайт", available: true },
  { id: "landing", label: "Лендинг", available: true },
  { id: "multipage", label: "Многостраничник", available: false },
  { id: "store", label: "Магазин", available: false },
  { id: "biohub", label: "Био-хаб", available: false },
] as const;

const THEMES: { id: ThemePreset; label: string; swatch: string }[] = [
  { id: "dark_premium", label: "Dark Premium", swatch: "bg-[#09090b]" },
  { id: "light_minimal", label: "Light Minimal", swatch: "border border-[#d4d4d8] bg-[#fff]" },
  { id: "editorial_warm", label: "Editorial Warm", swatch: "border border-[#D6CBB8] bg-[#EFE7DA]" },
];

const QUIZ_PRESETS = [
  { label: "Подбор недвижимости", prompt: "Квиз по подбору инвестиционной недвижимости (апартаменты и виллы): бюджет, цель покупки, формат, срок. С расчётом годовой доходности в превью результата и PDF-подборкой закрытых объектов в подарок." },
  { label: "Расчёт ремонта", prompt: "Квиз для расчёта стоимости ремонта под ключ: площадь, тип объекта, уровень отделки, сроки старта. С предварительной сметой по этапам в превью и чек-листом скрытых ошибок ремонта в подарок." },
  { label: "B2B аудит / КП", prompt: "Квиз для маркетингового агентства / B2B-аудита: текущий рекламный бюджет, ниша, канал продаж, цель по заявкам. С прогнозом лидов и CPL в превью и персональным планом роста в подарок." },
  { label: "Подбор авто", prompt: "Квиз по подбору и пригону авто под ключ: бюджет, тип кузова, приоритеты, сроки. С подборкой подходящих лотов и ориентиром цены в превью и чек-листом проверки авто в подарок." },
  { label: "Стоматология / Клиника", prompt: "Квиз для премиальной стоматологической клиники (имплантация и виниры): задача, количество единиц, желаемые сроки. С предварительным планом и вилкой стоимости в превью и сертификатом на 3D-диагностику в подарок." },
];

const LANDING_PRESETS = [
  { label: "Подбор недвижимости", prompt: "Лендинг по продаже инвестиционной недвижимости (апартаменты и виллы): оффер, доходность, география и перевод в чат. Структура: герой, цифры, объекты, возражения, призыв." },
  { label: "Расчёт ремонта", prompt: "Лендинг студии ремонта под ключ: площадь, уровень отделки, срок и вилка цены. Структура: герой, этапы, смета, гарантия, призыв в чат." },
  { label: "B2B аудит / КП", prompt: "Лендинг маркетингового агентства: аудит бюджета, прогноз лидов и CPL, план роста. Структура: герой, боль, метод, кейсы, призыв." },
  { label: "Подбор авто", prompt: "Лендинг подбора и пригона авто под ключ: бюджет, кузов, проверка лота и ориентир цены. Структура: герой, процесс, гарантии, призыв в чат." },
  { label: "Стоматология / Клиника", prompt: "Лендинг премиальной стоматологии (имплантация и виниры): задача, срок, вилка стоимости и 3D-диагностика. Структура: герой, услуги, врачи, призыв." },
];

const PLACEHOLDER = {
  quiz: "Опишите нишу, гео и оффер — например: квиз по подбору вилл на Бали с расчётом доходности от 12% годовых и PDF-каталогом в конце…",
  landing: "Опишите продукт, аудиторию и цель лендинга — соберём структуру, оффер и визуал под ключ…",
} as const;

const SURFACES = {
  dark_premium: { bg: "#0B0B0E", fg: "#F4F4F5", muted: "rgba(244,244,245,0.72)", veil: "rgba(11,11,14,0.78)", line: "rgba(255,255,255,0.08)" },
  light_minimal: { bg: "#FAFAFA", fg: "#18181B", muted: "rgba(24,24,27,0.62)", veil: "rgba(250,250,250,0.88)", line: "rgba(24,24,27,0.06)" },
  editorial_warm: { bg: "#F5F2EB", fg: "#1C1917", muted: "rgba(28,25,23,0.62)", veil: "rgba(245,242,235,0.88)", line: "rgba(28,25,23,0.08)" },
} as const;

export type SitesHubEntitlement = {
  plan: SitesPlanId;
  planName: string;
  maxSites: number;
  maxPublishedSites: number;
  leadLimit: number | null;
  totalSites: number;
  publishedSites: number;
  totalLeads: number;
  canTransferSite: boolean;
  canHideStrikeBadge: boolean;
  isAdmin?: boolean;
};

export function SitesHub({
  sites,
  entitlement,
  loadError,
  onSites,
}: {
  sites: LandingListItem[];
  entitlement?: SitesHubEntitlement;
  loadError: string | null;
  onSites?: (next: LandingListItem[]) => void;
}) {
  const router = useRouter();
  const field = useRef<HTMLTextAreaElement>(null);
  const [format, setFormat] = useState<(typeof SITE_FORMATS)[number]["id"]>("quiz");
  const [prompt, setPrompt] = useState("");
  const [preset, setPreset] = useState<ThemePreset>("dark_premium");
  const [language, setLanguage] = useState<SiteLanguage>("ru");
  const [languageManual, setLanguageManual] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [creatingBlank, setCreatingBlank] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [items, setItems] = useState(sites);
  const incoming = sites.map((site) => site.id).join("\n");
  const [seen, setSeen] = useState(incoming);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [openingKind, setOpeningKind] = useState<"editor" | "leads" | "settings" | "analytics" | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [target, setTarget] = useState<LandingListItem | null>(null);
  const [transferTarget, setTransferTarget] = useState<LandingListItem | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState<SitesUpgradePrompt | null>(null);
  const [deleting, setDeleting] = useState(false);
  const onboardingHandledRef = useRef(false);
  if (incoming !== seen) {
    setSeen(incoming);
    setItems(sites);
  }
  const isAdmin = Boolean(entitlement?.isAdmin);
  const activeFormat = !isAdmin && format === "landing" ? "quiz" : format;
  const presets = activeFormat === "landing" ? LANDING_PRESETS : QUIZ_PRESETS;
  const ready = SITE_FORMATS.filter((item) => item.id === "quiz" || (item.id === "landing" && isAdmin));
  const later = SITE_FORMATS.filter((item) => !ready.some((readyItem) => readyItem.id === item.id));
  const hasLandings = items.some((site) => site.siteType === "landing");
  const filterOptions: Array<[string, string]> = isAdmin || hasLandings
    ? [["all", "Все"], ["quiz", "Квизы"], ["landing", "Лендинги"]]
    : [["all", "Все"], ["quiz", "Квизы"]];
  const visible = useMemo(() => items.filter((site) => {
    if (filter === "quiz" && site.siteType !== "quiz") return false;
    if (filter === "landing" && site.siteType !== "landing") return false;
    const haystack = `${site.title} ${site.subdomain ?? ""} ${site.slug}`.toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  }), [items, filter, query]);
  const promptReady = prompt.trim().length >= 8;

  function commit(next: LandingListItem[]) {
    setItems(next);
    onSites?.(next);
    router.refresh();
  }

  function open(site: LandingListItem, kind: "editor" | "leads" | "settings" | "analytics") {
    setOpeningId(site.id);
    setOpeningKind(kind);
    const quiz = site.siteType === "quiz";
    if (!quiz) {
      router.push(`/funnels/builder?id=${site.id}`);
      return;
    }
    if (kind === "leads") {
      router.push(`/crm?siteId=${site.id}`);
      return;
    }
    if (kind === "settings") {
      router.push(`/funnels/${site.id}?tab=settings`);
      return;
    }
    if (kind === "analytics") {
      router.push(`/funnels/${site.id}?tab=analytics`);
      return;
    }
    router.push(`/funnels/${site.id}`);
  }

  function updatePrompt(nextValue: string) {
    setPrompt(nextValue);
    if (languageManual) return;
    if (!nextValue.trim()) {
      setLanguage("ru");
      return;
    }
    const detected = detectPromptLanguage(nextValue);
    if (detected) setLanguage(detected);
  }

  async function generate(overrideText?: string) {
    const text = (overrideText ?? prompt).trim();
    if (text.length < 8 || generating || creatingBlank || (activeFormat !== "quiz" && activeFormat !== "landing")) return;
    if (activeFormat === "landing") {
      setGenerating(true);
      router.push(
        `/funnels/builder?prompt=${encodeURIComponent(text)}&lang=${encodeURIComponent(language)}&preset=${encodeURIComponent(preset)}`,
      );
      return;
    }
    setGenerating(true);
    setError("");
    try {
      const response = await fetch("/api/sites/generate-quiz", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: text, preset, language }),
      });
      const body = (await response.json().catch(() => null)) as {
        id?: string;
        code?: string;
        error?: string;
        plan?: string;
        limit?: number;
        current?: number;
      } | null;
      if (!response.ok || !body?.id) {
        setGenerating(false);
        if (response.status === 403 && body?.code) {
          setUpgradePrompt({
            code: body.code,
            message: body.error || "Достигнут лимит сайтов на тарифе.",
            plan: body.plan,
            limit: body.limit,
            current: body.current,
          });
          return;
        }
        setError(body?.error ?? "Не удалось собрать квиз.");
        return;
      }
      router.push(`/funnels/${body.id}`);
    } catch {
      setGenerating(false);
      setError("Ошибка сети при генерации сайта.");
    }
  }

  useEffect(() => {
    if (onboardingHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    let incomingPrompt = params.get("prompt")?.trim() ?? "";
    let shouldAutostart = params.get("autostart") === "1";

    if (!incomingPrompt) {
      try {
        const raw = window.sessionStorage.getItem(SITES_ONBOARDING_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as { prompt?: unknown; ts?: unknown };
          const fresh = typeof parsed.ts === "number" && Date.now() - parsed.ts < 30 * 60 * 1000;
          if (fresh && typeof parsed.prompt === "string" && parsed.prompt.trim().length >= 8) {
            incomingPrompt = parsed.prompt.trim();
            shouldAutostart = true;
          }
        }
      } catch {
        // Ignore broken storage payload
      }
    }

    if (!incomingPrompt) return;
    onboardingHandledRef.current = true;
    try {
      window.sessionStorage.removeItem(SITES_ONBOARDING_STORAGE_KEY);
    } catch {
      // Ignore unavailable storage
    }

    if (params.has("prompt") || params.has("autostart") || params.has("ref") || params.has("from")) {
      window.history.replaceState(null, "", "/funnels");
    }

    const timer = window.setTimeout(() => {
      updatePrompt(incomingPrompt);
      if (shouldAutostart && incomingPrompt.length >= 8) {
        void generate(incomingPrompt);
      }
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function blank() {
    if (generating || creatingBlank || (activeFormat !== "quiz" && activeFormat !== "landing")) return;
    setCreatingBlank(true);
    setError("");
    try {
      const dict = getSiteDictionary(language);
      const result = activeFormat === "landing"
        ? await createManualLanding(dict.blankLandingTitle, preset, language)
        : await createManualQuiz(dict.blankQuizTitle, preset, language);
      if (!result.ok || !result.id) {
        setCreatingBlank(false);
        if (result.code === "SITE_LIMIT_REACHED") {
          setUpgradePrompt({
            code: result.code,
            message: result.error || "Достигнут лимит сайтов на тарифе.",
            plan: result.plan,
            limit: result.limit,
            current: result.current,
          });
          return;
        }
        setError(result.error || "Не удалось создать сайт.");
        return;
      }
      router.push(activeFormat === "landing" ? `/funnels/builder?id=${result.id}` : `/funnels/${result.id}`);
    } catch (cause) {
      setCreatingBlank(false);
      setError(cause instanceof Error ? cause.message : "Не удалось создать сайт.");
    }
  }

  async function duplicate(site: LandingListItem) {
    if (duplicatingId) return;
    setDuplicatingId(site.id);
    const result = await duplicateSite(site.id);
    setDuplicatingId(null);
    if (!result.ok || !result.site) {
      if (!result.ok && result.code) {
        setUpgradePrompt({
          code: result.code,
          message: result.error || "Достигнут лимит сайтов на тарифе.",
          plan: result.plan,
          limit: result.limit,
          current: result.current,
        });
        return;
      }
      toast.error(result.error || "Не удалось продублировать сайт.");
      return;
    }
    commit([result.site, ...items.filter((item) => item.id !== result.site.id)]);
    toast.success("Сайт продублирован");
  }

  async function confirmDelete() {
    if (!target || deleting) return;
    setDeleting(true);
    const result = await deleteSite(target.id);
    setDeleting(false);
    if (!result.ok) {
      toast.error(result.error || "Не удалось удалить сайт.");
      return;
    }
    commit(items.filter((item) => item.id !== target.id));
    setTarget(null);
    toast.success("Сайт удалён");
  }

  return (
    <div className="studio-ink mx-auto w-full max-w-6xl px-6 pb-16 pt-10 text-zinc-950">
      <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[32px] font-semibold leading-tight tracking-[-0.03em] text-zinc-950 sm:text-[36px]"><span>Что запускаем?</span></h1>
        {entitlement ? (
          <Link
            href="/dashboard/billing?tab=sites"
            className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-700 shadow-2xs transition hover:border-zinc-300 hover:text-zinc-950"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#cf0234]" />
            <span>
              {entitlement.plan === "free"
                ? (() => {
                    const freeLeadLimit = resolveFreeSitesLeadLimit(entitlement.leadLimit);
                    return `Free · Сайтов: ${entitlement.totalSites}/${entitlement.maxSites} · Бесплатных заявок: ${Math.min(freeLeadLimit, entitlement.totalLeads)}/${freeLeadLimit}`;
                  })()
                : `${entitlement.planName} · Сайтов: ${entitlement.totalSites}/${entitlement.maxSites} · Заявки: безлимит`}
            </span>
          </Link>
        ) : null}
      </div>
      <div className="mb-6 flex items-end gap-7 overflow-x-auto border-b border-zinc-200/80 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {ready.map((item) => {
          const active = activeFormat === item.id;
          return (
            <button key={item.id} type="button" className={`relative -mb-px shrink-0 cursor-pointer pb-3 text-[15px] font-medium tracking-[-0.01em] transition-colors ${active ? "text-zinc-950" : "text-zinc-500 hover:text-zinc-950"}`} onClick={() => setFormat(item.id)}>
              <span>{item.label}</span>
              {active ? <span className="absolute inset-x-0 bottom-0 h-[2px] bg-zinc-950" /> : null}
            </button>
          );
        })}
        <span className="mb-3.5 h-3.5 w-px shrink-0 bg-zinc-200" aria-hidden />
        {later.map((item) => (
          <button key={item.id} type="button" disabled aria-disabled="true" title="Раздел в разработке" className="inline-flex shrink-0 cursor-not-allowed select-none items-center gap-2 pb-3 text-[15px] font-medium tracking-[-0.01em] text-zinc-400 disabled:opacity-100">
            <span>{item.label}</span>
            <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.04em] text-zinc-400"><span>Скоро</span></span>
          </button>
        ))}
      </div>

      <form onSubmit={(event) => { event.preventDefault(); void generate(); }}>
        <div className="rounded-2xl border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03),0_12px_32px_-16px_rgba(0,0,0,0.08)] transition-all duration-200 focus-within:border-zinc-400 focus-within:shadow-[0_12px_36px_-14px_rgba(0,0,0,0.12)]">
          <textarea
            ref={field}
            value={prompt}
            placeholder={activeFormat === "landing" ? PLACEHOLDER.landing : PLACEHOLDER.quiz}
            className="studio-plain min-h-[132px] w-full resize-none border-0 bg-transparent px-6 pb-4 pt-6 text-[16px] leading-relaxed text-zinc-950 outline-none placeholder:text-zinc-400"
            onChange={(event) => updatePrompt(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                void generate();
              }
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-xl border border-zinc-200/60 bg-zinc-100/80 p-1" role="radiogroup" aria-label="Тема">
                {THEMES.map((item) => {
                  const selected = preset === item.id;
                  return (
                    <button key={item.id} type="button" role="radio" aria-checked={selected} className={`inline-flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-all duration-150 active:scale-[0.98] ${selected ? "bg-white text-zinc-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-zinc-500 hover:bg-zinc-50 hover:text-zinc-950"}`} onClick={() => setPreset(item.id)}>
                      <span className={`h-2.5 w-2.5 rounded-full ${item.swatch}`} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
              <LanguagePicker
                value={language}
                onChange={(next) => {
                  setLanguage(next);
                  setLanguageManual(true);
                }}
              />
            </div>
            <div className="flex items-center gap-2">
              <button type="button" className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-[13.5px] font-medium text-zinc-800 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all duration-150 hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950 active:scale-[0.98]" onClick={() => void blank()}>
                {creatingBlank ? <Loader2 className="h-[15px] w-[15px] animate-spin" /> : <FilePlus2 className="h-[15px] w-[15px] text-zinc-500" />}
                <span>{creatingBlank ? "Создаём…" : "Пустой шаблон"}</span>
              </button>
              <button
                type="submit"
                disabled={!promptReady && !generating}
                aria-busy={generating}
                title={promptReady || generating ? undefined : "Введите описание ниши или выберите пример ниже"}
                className={`group inline-flex h-10 items-center gap-2 rounded-xl px-5 text-[14px] font-medium transition-all duration-150 disabled:opacity-100 ${promptReady || generating ? "cursor-pointer bg-[#cf0234] text-white shadow-sm hover:bg-[#b5022d] hover:shadow-[0_4px_14px_rgba(207,2,52,0.32)] active:scale-[0.98]" : "cursor-not-allowed bg-zinc-100 text-zinc-400"}`}
              >
                {generating ? <Loader2 className="h-[15px] w-[15px] animate-spin" /> : <ArrowRight className="h-[15px] w-[15px] transition-transform group-hover:translate-x-0.5" />}
                <span>{generating ? "Собираем…" : activeFormat === "landing" ? "Собрать лендинг" : "Собрать квиз"}</span>
              </button>
            </div>
          </div>
        </div>
        {error ? <p className="mt-3 text-sm text-[#cf0234]"><span>{error}</span></p> : null}
      </form>

      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        <span className="mr-1 select-none text-[12px] font-medium text-zinc-400"><span>Примеры:</span></span>
        {presets.map((item) => {
          const active = prompt === item.prompt;
          return (
            <button key={item.label} type="button" className={`group inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12.5px] font-medium transition-all duration-150 active:scale-[0.98] ${active ? "border-zinc-300 bg-zinc-50 text-zinc-950" : "border-zinc-200 bg-transparent text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950"}`} onClick={() => { updatePrompt(item.prompt); field.current?.focus(); }}>
              <span>{item.label}</span>
              <ArrowUpRight className="h-3 w-3 text-zinc-400 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-zinc-700" />
            </button>
          );
        })}
      </div>

      <section className="mt-12 border-t border-zinc-200/70 pt-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-2xl font-semibold tracking-tight text-zinc-950"><span>Мои сайты</span></h2>
          <input value={query} placeholder="Поиск" className="h-10 rounded-xl border border-zinc-200 bg-white px-3.5 text-[13.5px] text-zinc-900 outline-none placeholder:text-zinc-400" onChange={(event) => setQuery(event.target.value)} />
        </div>
        <div className="mt-4 flex gap-2 text-sm">
          {filterOptions.map(([id, label]) => (
            <button key={id} type="button" className={`cursor-pointer rounded-full px-3 py-1 text-[13px] font-medium transition-all duration-150 active:scale-[0.98] ${filter === id ? "bg-zinc-900 text-white" : "border border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950"}`} onClick={() => setFilter(id)}>
              <span>{label}</span>
            </button>
          ))}
        </div>
        {loadError ? <p className="mt-4 text-sm text-[#cf0234]"><span>{loadError}</span></p> : null}
        {visible.length === 0 ? <p className="mt-6 rounded-2xl border border-dashed border-zinc-200 px-6 py-12 text-center text-sm text-zinc-500"><span>Сайтов пока нет.</span></p> : (
          <ul className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
            {visible.map((site) => {
              const address = site.subdomain ? getPublicSiteDisplayUrl(site.subdomain) : "";
              const publicUrl = site.subdomain ? getPublicSiteUrl(site.subdomain) : "";
              const conversion = site.views > 0 ? Math.round((site.leads / site.views) * 1000) / 10 : 0;
              const openingEditor = openingId === site.id && openingKind === "editor";
              const openingLeads = openingId === site.id && openingKind === "leads";
              const menuOpen = openMenuId === site.id;
              return (
                <li key={site.id} className={`group relative rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] ${menuOpen ? "z-30" : ""}`}>
                  <button type="button" className="relative block w-full cursor-pointer overflow-hidden rounded-t-2xl text-left" onClick={() => open(site, "editor")}>
                    <SiteCover site={site} />
                    {openingEditor ? <span className="absolute inset-0 grid place-items-center bg-black/25"><Loader2 className="h-5 w-5 animate-spin text-white" /></span> : null}
                  </button>
                  <div className="px-4 pb-4 pt-3.5">
                    <button type="button" className="block w-full cursor-pointer truncate text-left text-[15.5px] font-semibold text-zinc-950 transition-colors group-hover:text-black" onClick={() => open(site, "editor")}>
                      <span>{site.title}</span>
                    </button>
                    <div className="mt-1.5 flex items-center gap-1.5 text-[12.5px] text-zinc-500">
                      {address ? (
                        <a href={publicUrl} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate transition-colors hover:text-zinc-900"><span>{address}</span></a>
                      ) : <span className="truncate">Адрес появится после публикации</span>}
                      {site.subdomain ? (
                        <button type="button" title="Скопировать ссылку" className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full px-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900" onClick={() => void copyText(publicUrl).then((ok) => { if (!ok) return; setCopiedId(site.id); window.setTimeout(() => setCopiedId((current) => current === site.id ? null : current), 2000); })}>
                          {copiedId === site.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedId === site.id ? <span>Скопировано ✓</span> : null}
                        </button>
                      ) : null}
                    </div>
                    <p className="mt-2.5 text-[12.5px] text-zinc-500">
                      {site.siteType === "quiz" ? (
                        <Link
                          href={`/funnels/${site.id}?tab=analytics`}
                          title="Открыть аналитику воронки"
                          className="underline-offset-2 transition-colors hover:text-zinc-900 hover:underline"
                        >
                          <span>{`${site.views} просмотров · ${site.leads} лидов · ${conversion}%`}</span>
                        </Link>
                      ) : (
                        <span>{`${site.views} просмотров · ${site.leads} лидов · ${conversion}%`}</span>
                      )}
                      <span>{` · ${site.agentName ?? "Агент не выбран"}`}</span>
                    </p>
                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-zinc-100 pt-3.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <button type="button" className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-zinc-900 px-3 text-[12.5px] font-medium text-white transition-all hover:bg-zinc-800 active:scale-[0.98]" onClick={() => open(site, "editor")}>
                          {openingEditor ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                          <span>{openingEditor ? "Открываем…" : "Открыть редактор"}</span>
                        </button>
                        {site.siteType === "quiz" ? (
                          <button type="button" className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] font-medium text-zinc-700 transition-all hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950 active:scale-[0.98]" onClick={() => open(site, "leads")}>
                            {openingLeads ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Inbox className="h-3.5 w-3.5" />}
                            <span>{openingLeads ? "Открываем…" : "Заявки"}</span>
                          </button>
                        ) : null}
                      </div>
                      <SiteCardMenu
                        site={site}
                        open={menuOpen}
                        duplicating={duplicatingId === site.id}
                        onToggle={() => setOpenMenuId((current) => (current === site.id ? null : site.id))}
                        onClose={() => setOpenMenuId((current) => (current === site.id ? null : current))}
                        onDuplicate={() => void duplicate(site)}
                        onTransfer={() => setTransferTarget(site)}
                        onAnalytics={() => open(site, "analytics")}
                        onSettings={() => open(site, "settings")}
                        onDelete={() => setTarget(site)}
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {target ? <DeleteSiteDialog site={target} busy={deleting} onCancel={() => { if (!deleting) setTarget(null); }} onConfirm={() => void confirmDelete()} /> : null}
      {transferTarget ? <TransferSiteModal site={transferTarget} canTransfer={entitlement?.canTransferSite ?? true} onClose={() => setTransferTarget(null)} /> : null}
      {upgradePrompt ? <SitesUpgradeModal prompt={upgradePrompt} onClose={() => setUpgradePrompt(null)} /> : null}
    </div>
  );
}

function SiteCover({ site }: { site: LandingListItem }) {
  const preview = coverOf(site);
  const frame = preview.backgroundImageUrl
    ? preview.heroContrastMode === "dark"
      ? "dark_premium"
      : preview.heroContrastMode === "light"
        ? preview.preset === "editorial_warm" ? "editorial_warm" : "light_minimal"
        : preview.preset
    : preview.preset;
  const surface = SURFACES[frame];
  const headline = stripMarkers(preview.headline || site.title);
  const brand = stripMarkers(preview.brandName);
  const published = site.status === "published";
  const lang = normalizeSiteLanguage(preview.language);
  const startLabel = getSiteDictionary(lang).startCta;
  return (
    <div className="relative h-[168px] overflow-hidden" style={{ background: surface.bg, color: surface.fg }}>
      {preview.backgroundImageUrl ? (
        <img src={preview.backgroundImageUrl} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
      ) : (
        <div
          className="absolute inset-0"
          style={{
            backgroundColor: surface.bg,
            backgroundImage: `linear-gradient(${surface.line} 1px, transparent 1px), linear-gradient(90deg, ${surface.line} 1px, transparent 1px), radial-gradient(circle at 80% 0%, ${preview.accentColor}33, transparent 42%)`,
            backgroundSize: "22px 22px, 22px 22px, auto",
          }}
        />
      )}
      <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, transparent 20%, ${surface.veil} 100%)` }} />
      <div className="absolute left-3 top-3 flex items-center gap-1.5">
        <span className="rounded-full bg-white/80 px-2 py-1 text-[11px] font-medium text-zinc-800 backdrop-blur-md"><span>{site.siteType === "quiz" ? "Квиз" : "Лендинг"}</span></span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-2 py-1 text-[11px] font-medium text-zinc-800 backdrop-blur-md">
          <span className={`h-1.5 w-1.5 rounded-full ${published ? "bg-emerald-500" : "bg-zinc-400"}`} />
          <span>{published ? "Опубликован" : site.status === "paused" ? "Пауза" : "Черновик"}</span>
        </span>
        {lang !== "ru" ? (
          <span className="rounded-full bg-white/80 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-800 backdrop-blur-md">
            <span>{lang}</span>
          </span>
        ) : null}
      </div>
      <div className="absolute inset-x-3 bottom-3">
        {brand && brand !== headline ? <p className="mb-1 truncate text-[10px] font-medium uppercase tracking-[0.14em]" style={{ color: surface.muted }}><span>{brand}</span></p> : null}
        <p className="line-clamp-2 text-[15px] font-semibold leading-5 tracking-tight" style={{ color: surface.fg }}><span>{headline}</span></p>
        <span className="mt-2 inline-flex h-6 items-center rounded-full px-2.5 text-[10px] font-semibold" style={{ background: preview.accentColor, color: contrastInk(preview.accentColor) }}><span>{startLabel}</span></span>
      </div>
    </div>
  );
}

function LanguagePicker({ value, onChange }: { value: SiteLanguage; onChange: (language: SiteLanguage) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = getSiteLanguageConfig(value);
  const options = getSiteLanguageOptions();

  useEffect(() => {
    if (!open) return;
    function onDocClick(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label="Язык сайта"
        aria-expanded={open}
        title="Язык сайта"
        className="inline-flex h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-200/70 bg-zinc-100/80 px-3 text-[13px] font-medium text-zinc-800 transition-colors hover:border-zinc-300 hover:bg-zinc-100 active:scale-[0.98]"
        onClick={() => setOpen((prev) => !prev)}
      >
        <Globe className="h-3.5 w-3.5 text-zinc-500" />
        <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{current.shortLabel}</span>
        <span className="max-w-[110px] truncate">{current.nativeName}</span>
        <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
      </button>
      {open ? (
        <div
          role="listbox"
          aria-label="Выбор языка сайта"
          className="absolute left-0 z-40 mt-1.5 max-h-80 w-60 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1.5 shadow-[0_14px_34px_-12px_rgba(0,0,0,0.22)]"
        >
          {options.map((option) => {
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={selected}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${selected ? "bg-zinc-100 font-medium text-zinc-950" : "text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950"}`}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="w-6 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{option.shortLabel}</span>
                  <span className="truncate">{option.label}</span>
                </span>
                {selected ? <Check className="h-3.5 w-3.5 shrink-0 text-zinc-900" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function coverOf(site: LandingListItem): SiteCardPreview {
  return site.preview ?? {
    language: "ru",
    preset: "dark_premium",
    accentColor: "#cf0234",
    backgroundImageUrl: null,
    headline: site.title,
    brandName: "",
    heroContrastMode: "theme",
  };
}

function SiteCardMenu({
  site,
  open,
  duplicating,
  onToggle,
  onClose,
  onDuplicate,
  onTransfer,
  onAnalytics,
  onSettings,
  onDelete,
}: {
  site: LandingListItem;
  open: boolean;
  duplicating: boolean;
  onToggle: () => void;
  onClose: () => void;
  onDuplicate: () => void;
  onTransfer: () => void;
  onAnalytics: () => void;
  onSettings: () => void;
  onDelete: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const itemClass =
    "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-zinc-700 transition-colors hover:bg-zinc-100/80 hover:text-zinc-950";

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        title="Действия с сайтом"
        aria-label="Действия с сайтом"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-all active:scale-95 ${
          open
            ? "border-zinc-300 bg-zinc-100 text-zinc-900"
            : "border-transparent text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
        }`}
        onClick={onToggle}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label={`Действия для «${site.title}»`}
          className="studio-ink absolute right-0 top-full z-40 mt-1.5 w-52 rounded-xl border border-black/[0.08] bg-white p-1.5 shadow-lg"
        >
          {site.siteType === "quiz" ? (
            <button
              type="button"
              role="menuitem"
              disabled={duplicating}
              className={`${itemClass} disabled:opacity-60`}
              onClick={() => {
                onClose();
                onDuplicate();
              }}
            >
              {duplicating ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-zinc-500" /> : <Copy className="h-4 w-4 shrink-0 text-zinc-500" />}
              <span>{duplicating ? "Дублируем…" : "Дублировать"}</span>
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className={itemClass}
            onClick={() => {
              onClose();
              onTransfer();
            }}
          >
            <ArrowRightLeft className="h-4 w-4 shrink-0 text-zinc-500" />
            <span>Отправить копию</span>
          </button>
          {site.siteType === "quiz" ? (
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                onClose();
                onAnalytics();
              }}
            >
              <BarChart3 className="h-4 w-4 shrink-0 text-zinc-500" />
              <span>Аналитика</span>
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className={itemClass}
            onClick={() => {
              onClose();
              onSettings();
            }}
          >
            <Settings className="h-4 w-4 shrink-0 text-zinc-500" />
            <span>Настройки</span>
          </button>
          <div className="my-1 border-t border-black/[0.06]" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-red-600 transition-colors hover:bg-red-50"
            onClick={() => {
              onClose();
              onDelete();
            }}
          >
            <Trash2 className="h-4 w-4 shrink-0 text-red-500" />
            <span>Удалить сайт</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function DeleteSiteDialog({ site, busy, onCancel, onConfirm }: { site: LandingListItem; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 px-4 backdrop-blur-[2px]" onClick={onCancel}>
      <div role="dialog" aria-modal="true" aria-labelledby="delete-site-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-[0_24px_64px_-24px_rgba(0,0,0,0.45)]" onClick={(event) => event.stopPropagation()}>
        <span className="grid h-10 w-10 place-items-center rounded-full bg-red-50 text-red-600">
          <Trash2 className="h-4 w-4" />
        </span>
        <h2 id="delete-site-title" className="mt-4 text-[17px] font-semibold tracking-tight text-zinc-950"><span>{`Удалить сайт «${site.title}»?`}</span></h2>
        <p className="mt-1.5 text-[13.5px] leading-5 text-zinc-500"><span>Сайт, его сценарий и настройки будут удалены без возможности восстановления.</span></p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="inline-flex h-9 cursor-pointer items-center rounded-lg border border-zinc-200 bg-white px-3 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-50" disabled={busy} onClick={onCancel}><span>Отмена</span></button>
          <button type="button" className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-red-600 px-3 text-[13px] font-medium text-white transition hover:bg-red-700 disabled:opacity-70" disabled={busy} onClick={onConfirm}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{busy ? "Удаляем…" : "Удалить"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
