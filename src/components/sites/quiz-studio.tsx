"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ArrowDown, ArrowLeft, ArrowRightLeft, ArrowUp, Ban, BarChart3, Bot, Check, CheckCircle2, ChevronDown, ChevronUp, Code2, Copy, ExternalLink, Globe, GripVertical, Home, ImagePlus, Languages, Loader2, Lock, Monitor, PanelLeft, PanelRight, Play, Plus, Search, Shield, Smartphone, Sparkles, Trash2, UserRound, X } from "lucide-react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import { AccentField, LogoField } from "@/components/sites/design-fields";
import { CalendarBookingInspector } from "@/components/sites/calendar-booking-inspector";
import { LeadIntegrations } from "@/components/sites/lead-integrations";
import { SiteCrmRoutingSection } from "@/components/sites/site-crm-routing-section";
import { SiteMetaCapiSection } from "@/components/sites/site-meta-capi-section";
import { SiteWhatsAppFollowupSection } from "@/components/sites/site-whatsapp-followup-section";
import { FooterSettings } from "@/components/sites/quiz-footer";
import {
  SettingsAccordionRow,
  SettingsIcon,
  SettingsSection,
  SettingsStatusPill,
  settingsInputClass,
  settingsLabelClass,
  settingsTextareaClass,
} from "@/components/sites/settings-accordion";
import { QuizAnalyticsPanel } from "@/components/sites/quiz-analytics-panel";
import { QuizRunner } from "@/components/sites/quiz-runner";
import { StartInspector } from "@/components/sites/start-inspector";
import { ThanksInspector } from "@/components/sites/thanks-inspector";
import { ResultInspector } from "@/components/sites/result-inspector";
import { ConsultantSettings, HelperInspector } from "@/components/sites/consultant-inspector";
import { TransferSiteForm } from "@/components/sites/transfer-site";
import { SitesUpgradeModal, type SitesUpgradePrompt } from "@/components/sites/sites-upgrade-modal";
import { saveQuiz } from "@/app/funnels/site-actions";
import { toast as appToast } from "@/components/ui/toaster";
import { canHideStrikeBadge, canTransferSite, canUseCustomDomain, type SitesPlanId } from "@/lib/billing/sites-plans";
import { normalizeSiteCrmConfig, type SiteCrmConfig } from "@/lib/crm/site-routing";
import { useI18n } from "@/lib/i18n/locale-provider";
import { normalizeCustomDomain, normalizeSubdomain } from "@/lib/sites/domains";
import { getSiteDictionary, getSiteLanguageConfig, getSiteLanguageOptions, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import { copyText, getPublicSiteDisplayUrl, getPublicSiteUrl, getRootDomain } from "@/lib/sites/public-url";
import { ContactChannelIcon } from "@/components/sites/contact-channel-icon";
import { CountryDefaultPicker } from "@/components/sites/phone-mask-input";
import { CONTACT_CHANNEL_ICON_OPTIONS, resolveContactChannelIcon, type ContactChannelIconKey } from "@/lib/sites/contact-channel-icons";
import { defaultMessengerOptions, messengerPresets, resolveMessengerOptions, sameMessengerOptions, type MessengerOption } from "@/lib/sites/contact-channels";
import {
  CONTACT_BENEFITS_TEMPLATE_OPTIONS,
  MAX_CONTACT_BENEFITS,
  MAX_CONTACT_BENEFIT_LENGTH,
  MAX_CONTACT_BENEFITS_TITLE_LENGTH,
  getContactBenefitsTemplate,
  type ContactBenefitsStyle,
  type ContactBenefitsTemplateId,
} from "@/lib/sites/contact-benefits";
import { sanitizeMetaPixelId } from "@/lib/sites/custom-code";
import { uploadSiteAssetDirect } from "@/lib/sites/client-upload";
import { emptyFooter, MAX_CUSTOM_CODE_LENGTH, MAX_OPTION_DESCRIPTION_LENGTH, MAX_STEP_OPTIONS, MIN_STEP_OPTIONS, newStep, resolveCalculating, stepAllowsMultiple, type AnalyticsConfig, type QuizSchema, type SeoConfig, type ThemeConfig, type ThemePreset } from "@/lib/sites/quiz-schema";
import { addStepOption, duplicateQuizStep, moveOption, removeStepOption, reorderQuizSteps } from "@/lib/sites/quiz-steps";
import { stripMarkers } from "@/lib/sites/quiz-polish";
import { StudioSelect, StudioToggle } from "@/components/sites/studio-controls";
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
  crmConfig: SiteCrmConfig;
  agentId: string | null;
};

type Panel = "flow" | "design" | "settings" | "analytics";
type Screen = "start" | "lead" | "thanks" | string;

const field = "h-11 w-full min-w-0 max-w-full rounded-xl border border-[#e4e4e7] bg-[#fff] px-3 text-sm text-[#09090b] outline-none";
const compactField = "h-9 w-full min-w-0 max-w-full rounded-xl border border-[#e4e4e7] bg-[#fff] px-3 text-xs text-[#09090b] outline-none";
const LEFT_KEY = "strike_studio_left_panel";
const RIGHT_KEY = "strike_studio_right_panel";

export function QuizStudio({ site, agents, initialPanel = "flow", sitesPlan = "free" }: { site: StudioSite; agents: { id: string; name: string }[]; initialPanel?: Panel; sitesPlan?: SitesPlanId }) {
  const [title, setTitle] = useState(stripMarkers(site.title));
  const [draft, setDraft] = useState<QuizSchema>(() => {
    const legacyHead = site.analytics.customHeadCode || site.analytics.headCode || "";
    const legacyFooter = site.analytics.customFooterCode || "";
    const needsHeadFallback = site.draft.customHeadCode === undefined && Boolean(legacyHead);
    const needsFooterFallback = site.draft.customFooterCode === undefined && Boolean(legacyFooter);
    if (!needsHeadFallback && !needsFooterFallback) return site.draft;
    return {
      ...site.draft,
      ...(needsHeadFallback ? { customHeadCode: legacyHead } : {}),
      ...(needsFooterFallback ? { customFooterCode: legacyFooter } : {}),
    };
  });
  const [theme, setTheme] = useState(site.theme);
  const [analytics, setAnalytics] = useState(site.analytics);
  const [seo, setSeo] = useState(site.seo);
  const [crmConfig, setCrmConfig] = useState<SiteCrmConfig>(() => normalizeSiteCrmConfig(site.crmConfig));
  const [agentId, setAgentId] = useState(site.agentId ?? "");
  const [subdomain, setSubdomain] = useState(site.subdomain ?? "");
  const [customDomain, setCustomDomain] = useState(site.customDomain ?? "");
  const [domainNote, setDomainNote] = useState("");
  const [panel, setPanel] = useState<Panel>(initialPanel);
  const [screen, setScreen] = useState<Screen>("start");
  const [leadPreviewStep, setLeadPreviewStep] = useState<"contact" | "calendar">("contact");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [walk, setWalk] = useState(false);
  const [status, setStatus] = useState(site.status);
  const [publishing, setPublishing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [upgradePrompt, setUpgradePrompt] = useState<SitesUpgradePrompt | null>(null);
  const [toast, setToast] = useState<{ href: string } | null>(null);
  const [calcPreview, setCalcPreview] = useState(0);
  const [translating, setTranslating] = useState(false);
  const [translateNotice, setTranslateNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [draggingStepId, setDraggingStepId] = useState<string | null>(null);
  const [overStepId, setOverStepId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const currentLanguage = normalizeSiteLanguage(draft.language);
  const currentLangConfig = getSiteLanguageConfig(currentLanguage);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const calStatus = params.get("calendar");
    if (!calStatus) return;
    const message = params.get("message");
    params.delete("calendar");
    params.delete("message");
    const nextSearch = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}`);
    const timer = window.setTimeout(() => {
      if (calStatus === "connected") {
        appToast.success("Google Calendar подключён.");
      } else if (calStatus === "error") {
        appToast.error(message || "Не удалось подключить Google Calendar.");
      }
      setPanel("flow");
      setScreen("lead");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const snapshot = useMemo(() => JSON.stringify({ title, draft, theme, analytics, seo, crmConfig, agentId, subdomain, customDomain }), [title, draft, theme, analytics, seo, crmConfig, agentId, subdomain, customDomain]);
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot);
  const saved = savedSnapshot === snapshot;
  const [baseline, setBaseline] = useState(snapshot);
  const chain = useRef(Promise.resolve());
  const patch = { title, subdomain, customDomain, theme, draft, analytics, seo, crmConfig, agentId: agentId || null };

  function enqueue(task: () => Promise<void>) {
    const run = chain.current.then(task, task);
    chain.current = run.then(() => undefined, () => undefined);
    return run;
  }

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (window.localStorage.getItem(LEFT_KEY) === "false") setLeftOpen(false);
      if (window.localStorage.getItem(RIGHT_KEY) === "false") setRightOpen(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (snapshot === savedSnapshot) return;
    const timer = window.setTimeout(() => {
      void enqueue(async () => {
        const result = await saveQuiz(site.id, patch);
        if (result.ok) setSavedSnapshot(snapshot);
        if (!result.ok && result.error) setErrorText(result.error);
      });
    }, 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, savedSnapshot, site.id]);

  const step = draft.steps.find((item) => item.id === screen) ?? null;
  const rootDomain = getRootDomain();
  const liveHost = normalizeSubdomain(subdomain);
  const hostLabel = !subdomain.trim() ? `https://имя.${rootDomain}` : liveHost.ok ? getPublicSiteDisplayUrl(liveHost.slug) : liveHost.reason;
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
        if (savedResult.ok) setSavedSnapshot(snapshot);
        if (!savedResult.ok) throw new Error(savedResult.error ?? "Не удалось сохранить черновик.");
        const response = await fetch(`/api/sites/${site.id}/publish`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(patch),
        });
        const body = (await response.json().catch(() => null)) as { ok?: boolean; code?: string; error?: string; publicUrl?: string; subdomain?: string; plan?: string; limit?: number; current?: number } | null;
        if (!response.ok || !body?.ok) {
          if (response.status === 403 && body?.code) {
            setUpgradePrompt({
              code: body.code,
              message: body.error || "Достигнут лимит тарифа.",
              plan: body.plan,
              limit: body.limit,
              current: body.current,
            });
            return;
          }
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

  function handleAddStep() {
    const created = newStep(draft.steps.length, currentLanguage);
    setDraft((current) => ({
      ...current,
      steps: [...current.steps, { ...created, order: current.steps.length }],
    }));
    setScreen(created.id);
  }

  function handleDuplicateStep(stepId: string) {
    const result = duplicateQuizStep(draft.steps, stepId);
    if (!result) return;
    setDraft((current) => {
      const next = duplicateQuizStep(current.steps, stepId);
      return next ? { ...current, steps: next.steps } : current;
    });
    setScreen(result.duplicated.id);
  }

  function handleDeleteStep(stepId: string) {
    const index = draft.steps.findIndex((item) => item.id === stepId);
    const remaining = draft.steps.filter((item) => item.id !== stepId).map((item, order) => ({ ...item, order }));
    setDraft((current) => ({
      ...current,
      steps: current.steps.filter((item) => item.id !== stepId).map((item, order) => ({ ...item, order })),
    }));
    const fallbackStep = remaining[Math.min(Math.max(0, index), Math.max(0, remaining.length - 1))];
    setScreen(fallbackStep?.id ?? "start");
  }

  function handleDragStart(event: DragStartEvent) {
    setDraggingStepId(String(event.active.id));
    setOverStepId(String(event.active.id));
  }

  function handleDragOver(event: DragOverEvent) {
    setOverStepId(event.over ? String(event.over.id) : null);
  }

  function handleDragEnd(event: DragEndEvent) {
    const activeId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : "";
    setDraggingStepId(null);
    setOverStepId(null);
    if (!overId || activeId === overId) return;
    setDraft((current) => {
      const reordered = reorderQuizSteps(current.steps, activeId, overId);
      return reordered ? { ...current, steps: reordered } : current;
    });
  }

  function handleDragCancel() {
    setDraggingStepId(null);
    setOverStepId(null);
  }

  function changeLanguage(nextLanguage: SiteLanguage) {
    setTranslateNotice(null);
    setDraft((current) => ({ ...current, language: nextLanguage }));
  }

  async function translateSite(targetLanguage: SiteLanguage) {
    if (translating) return;
    setTranslating(true);
    setTranslateNotice(null);
    setErrorText("");
    try {
      await enqueue(async () => {
        const response = await fetch(`/api/funnels/${site.id}/translate`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            targetLanguage,
            title,
            seo,
            draft,
          }),
        });
        const payload = (await response.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          title?: string;
          seo?: SeoConfig;
          draft?: QuizSchema;
        } | null;
        if (!response.ok || !payload?.ok || !payload.draft) {
          throw new Error(payload?.error || `Не удалось перевести сайт (${response.status}).`);
        }
        const nextTitle = payload.title ?? title;
        const nextSeo = payload.seo ?? seo;
        if (payload.title) setTitle(payload.title);
        if (payload.seo) setSeo(payload.seo);
        setDraft(payload.draft);
        setSavedSnapshot(JSON.stringify({ title: nextTitle, draft: payload.draft, theme, analytics, seo: nextSeo, agentId, subdomain, customDomain }));
        const langLabel = getSiteLanguageConfig(targetLanguage).nativeName;
        const message = `Сайт полностью переведён на ${langLabel}`;
        setTranslateNotice({ kind: "success", text: message });
        appToast.success(message);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Не удалось перевести сайт.";
      setTranslateNotice({ kind: "error", text: message });
      appToast.error(message);
    } finally {
      setTranslating(false);
    }
  }

  const fullPage = panel === "settings" || panel === "analytics";
  const showLeft = leftOpen && !fullPage;
  const showRight = rightOpen && !fullPage;

  function selectPanel(next: Panel) {
    setPanel(next);
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        if (next === "flow") url.searchParams.delete("tab");
        else url.searchParams.set("tab", next);
        url.searchParams.delete("panel");
        window.history.replaceState(null, "", url.toString());
      } catch {
        // Ignore history errors
      }
    }
  }
  const settings = (
    <Settings
      siteId={site.id}
      title={title}
      sitesPlan={sitesPlan}
      subdomain={subdomain}
      customDomain={customDomain}
      language={currentLanguage}
      translating={translating}
      translateNotice={translateNotice}
      onLanguage={changeLanguage}
      onTranslate={(target) => void translateSite(target)}
      agents={agents}
      agentId={agentId}
      analytics={analytics}
      customHeadCode={draft.customHeadCode ?? ""}
      customFooterCode={draft.customFooterCode ?? ""}
      onCustomHeadCode={(customHeadCode) => setDraft((current) => ({ ...current, customHeadCode }))}
      onCustomFooterCode={(customFooterCode) => setDraft((current) => ({ ...current, customFooterCode }))}
      seo={seo}
      crmConfig={crmConfig}
      onCrmConfig={setCrmConfig}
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
      hideStrikeBadge={Boolean(draft.hideBranding || draft.hideStrikeBadge)}
      onHideStrikeBadge={(hide) =>
        setDraft((current) => ({ ...current, hideBranding: hide, hideStrikeBadge: hide }))
      }
      integrations={draft.integrations}
      onIntegrations={(integrations) => setDraft((current) => {
        if (!integrations) {
          const next = { ...current };
          delete next.integrations;
          return next;
        }
        return { ...current, integrations };
      })}
    />
  );

  const dragActiveIndex = draggingStepId ? draft.steps.findIndex((item) => item.id === draggingStepId) : -1;
  const dragOverIndex = overStepId ? draft.steps.findIndex((item) => item.id === overStepId) : -1;
  const draggingStep = draggingStepId ? draft.steps.find((item) => item.id === draggingStepId) ?? null : null;

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-[#fafafa] text-[#09090b]">
      <header className="studio-ink flex h-[52px] shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-neutral-200 bg-white px-3 xl:gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 xl:gap-2">
          <Link
            href="/funnels"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-200/80 bg-white px-2.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>Сайты</span>
          </Link>
          <span className="h-4 w-px shrink-0 bg-neutral-200" aria-hidden />
          <div className="inline-grid min-w-0 max-w-[140px] shrink items-center overflow-hidden sm:max-w-[180px] xl:max-w-[240px] 2xl:max-w-[280px]">
            <span aria-hidden className="invisible col-start-1 row-start-1 min-w-0 truncate whitespace-pre px-1.5 text-sm font-semibold tracking-normal">
              {title || "Без названия"}
            </span>
            <input
              aria-label="Название сайта"
              title={title || "Без названия"}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              className="studio-plain col-start-1 row-start-1 h-8 w-full min-w-0 truncate rounded-md bg-transparent px-1.5 text-sm font-semibold tracking-normal text-neutral-900 outline-none transition-colors hover:bg-neutral-100/70 focus:bg-neutral-100"
            />
          </div>
          <span className="shrink-0 rounded-md bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
            {currentLangConfig.shortLabel}
          </span>
          {!fullPage ? (
            <button
              type="button"
              title="Скрыть / показать левую панель"
              aria-pressed={leftOpen}
              className={`grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg transition-colors ${leftOpen ? "bg-neutral-100 text-neutral-900" : "text-neutral-500 hover:bg-neutral-100/70 hover:text-neutral-900"}`}
              onClick={() => togglePanel("left")}
            >
              <PanelLeft className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center justify-center">
          <div className="inline-flex items-center rounded-lg bg-neutral-100 p-0.5" role="tablist" aria-label="Режим студии">
            {(["flow", "design", "settings", "analytics"] as Panel[]).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={panel === item}
                className={`cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1 text-xs transition ${panel === item ? "bg-white font-semibold text-neutral-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-neutral-500 hover:text-neutral-800"}`}
                onClick={() => selectPanel(item)}
              >
                <span>
                  {item === "flow"
                    ? "Сценарий"
                    : item === "design"
                      ? "Дизайн"
                      : item === "settings"
                        ? "Настройки"
                        : "Аналитика"}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-[1_0_0%] items-center justify-end gap-1.5 2xl:gap-2">
          {!fullPage ? (
            <>
              <div className="inline-flex shrink-0 items-center rounded-lg bg-neutral-100 p-0.5">
                <button
                  type="button"
                  aria-label="Desktop"
                  className={`grid h-7 w-8 cursor-pointer place-items-center rounded-md transition ${device === "desktop" ? "bg-white text-neutral-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-neutral-500 hover:text-neutral-800"}`}
                  onClick={() => setDevice("desktop")}
                >
                  <Monitor className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Mobile"
                  className={`grid h-7 w-8 cursor-pointer place-items-center rounded-md transition ${device === "mobile" ? "bg-white text-neutral-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-neutral-500 hover:text-neutral-800"}`}
                  onClick={() => setDevice("mobile")}
                >
                  <Smartphone className="h-3.5 w-3.5" />
                </button>
              </div>
              <button
                type="button"
                title={walk ? "Редактирование" : "Пройти как клиент"}
                aria-label={walk ? "Редактирование" : "Пройти как клиент"}
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
                onClick={() => setWalk((value) => !value)}
              >
                <Play className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden min-[1360px]:inline">{walk ? "Редактирование" : "Пройти как клиент"}</span>
              </button>
              <span className="hidden h-4 w-px shrink-0 bg-neutral-200 xl:block" aria-hidden />
            </>
          ) : null}

          <div
            className={`h-8 shrink-0 items-center overflow-hidden rounded-full border border-neutral-200 bg-white pl-2.5 ${
              fullPage
                ? "hidden min-w-[168px] max-w-[260px] md:flex"
                : "hidden w-[180px] xl:flex min-[1440px]:w-[210px] 2xl:w-[248px]"
            }`}
          >
            {liveHost.ok ? (
              <a
                href={publicUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={status === "draft" ? "Сначала нажмите «Опубликовать»" : publicUrl}
                className="inline-flex min-w-0 flex-1 items-center gap-1 whitespace-nowrap text-[11px] text-neutral-900"
              >
                <span className="min-w-0 truncate">{hostLabel}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            ) : (
              <button
                type="button"
                className="inline-flex min-w-0 flex-1 cursor-pointer items-center text-left text-[11px] text-neutral-500"
                onClick={() => selectPanel("settings")}
              >
                <span className="min-w-0 truncate">{hostLabel}</span>
              </button>
            )}
            <span className="mx-1 h-3.5 w-px shrink-0 bg-neutral-200" aria-hidden />
            <button
              type="button"
              title="Скопировать ссылку"
              aria-label="Скопировать ссылку"
              disabled={!liveHost.ok}
              className="grid h-8 w-7 shrink-0 cursor-pointer place-items-center text-neutral-600 disabled:cursor-not-allowed disabled:text-neutral-300"
              onClick={() => { if (liveHost.ok) void copyLink(liveHost.slug); }}
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
          {!fullPage ? (
            <button
              type="button"
              title="Скопировать ссылку"
              aria-label="Скопировать ссылку"
              disabled={!liveHost.ok}
              className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-neutral-200 bg-white text-neutral-600 transition-colors hover:bg-neutral-50 disabled:cursor-not-allowed disabled:text-neutral-300 xl:hidden"
              onClick={() => { if (liveHost.ok) void copyLink(liveHost.slug); }}
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          ) : null}

          <Link
            href={`/crm?siteId=${site.id}`}
            className="hidden shrink-0 whitespace-nowrap text-xs text-neutral-600 transition-colors hover:text-neutral-900 sm:inline"
          >
            <span>{`Заявки (${site.leads})`}</span>
          </Link>
          <span
            className={`shrink-0 whitespace-nowrap text-[11px] text-neutral-400 ${
              fullPage ? "hidden sm:inline" : "hidden min-[1440px]:inline"
            }`}
          >
            <span>{saved ? "Сохранено" : "Сохраняем…"}</span>
          </span>
          <button
            type="button"
            disabled={publishing}
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition disabled:opacity-70 ${unpublished ? "bg-[#cf0234] text-white hover:bg-[#b8022e]" : "border border-neutral-200 bg-white text-neutral-900 hover:bg-neutral-50"}`}
            onClick={() => void publish()}
          >
            {publishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{publishLabel}</span>
          </button>
          {!fullPage ? (
            <button
              type="button"
              title="Скрыть / показать инспектор"
              aria-pressed={rightOpen}
              className={`grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg transition-colors ${rightOpen ? "bg-neutral-100 text-neutral-900" : "text-neutral-500 hover:bg-neutral-100/70 hover:text-neutral-900"}`}
              onClick={() => togglePanel("right")}
            >
              <PanelRight className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </header>
      {errorText ? <p className="shrink-0 border-b border-[#fecaca] bg-[#fef2f2] px-4 py-2 text-sm text-[#b91c1c]"><span>{errorText}</span></p> : null}
      {toast ? (
        <div className="fixed right-4 top-4 z-[90] flex items-center gap-3 rounded-xl border border-[#e4e4e7] bg-[#fff] px-4 py-3 text-sm text-[#09090b] shadow-[0_12px_32px_-16px_rgba(0,0,0,0.25)]">
          <span>Сайт опубликован</span>
          <a href={toast.href} target="_blank" rel="noopener noreferrer" className="font-medium text-[#cf0234]"><span>Открыть ↗</span></a>
        </div>
      ) : null}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className={`studio-ink flex h-full min-w-0 shrink-0 flex-col overflow-hidden border-r bg-white transition-[width,border-color] duration-200 ease-out ${showLeft ? "w-[280px] border-zinc-200" : "w-0 border-transparent"}`}>
            <div className="flex h-full w-[280px] flex-col overflow-hidden">
              {panel === "flow" ? (
                <div className="scrollbar-studio min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2.5 py-3">
                  <FlowButton
                    active={screen === "start"}
                    icon={<Home className="h-3.5 w-3.5 shrink-0" />}
                    label="Старт"
                    onClick={() => setScreen("start")}
                  />

                  <div className="my-2.5 border-t border-zinc-200/80" />
                  <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    Вопросы
                  </p>

                  <DndContext
                    id="quiz-steps-dnd"
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragStart={handleDragStart}
                    onDragOver={handleDragOver}
                    onDragEnd={handleDragEnd}
                    onDragCancel={handleDragCancel}
                  >
                    <SortableContext items={draft.steps.map((item) => item.id)} strategy={verticalListSortingStrategy}>
                      <div className="grid gap-1">
                        {draft.steps.map((item, index) => {
                          const showDropLine = Boolean(draggingStepId && overStepId === item.id && draggingStepId !== item.id);
                          const dropPosition = dragActiveIndex > dragOverIndex ? "top" : "bottom";
                          return (
                            <SortableStepRow
                              key={item.id}
                              step={item}
                              index={index}
                              active={screen === item.id}
                              dropIndicator={showDropLine ? dropPosition : null}
                              onSelect={() => setScreen(item.id)}
                              onDuplicate={() => handleDuplicateStep(item.id)}
                            />
                          );
                        })}
                      </div>
                    </SortableContext>
                    <DragOverlay>
                      {draggingStep ? (
                        <div className="flex w-[256px] items-center gap-2 rounded-xl border border-zinc-200 bg-white px-2.5 py-2 text-sm shadow-[0_12px_28px_-10px_rgba(0,0,0,0.22)]">
                          <GripVertical className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                          <span className="shrink-0 text-[12px] font-medium tabular-nums text-zinc-400">
                            {String(Math.max(0, dragActiveIndex) + 1).padStart(2, "0")}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-medium text-zinc-900">{draggingStep.title}</span>
                        </div>
                      ) : null}
                    </DragOverlay>
                  </DndContext>

                  <button
                    type="button"
                    onClick={handleAddStep}
                    className="mt-1.5 inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 bg-transparent px-3 text-[12.5px] font-medium text-zinc-600 transition hover:border-[#cf0234]/50 hover:bg-[#fff5f7] hover:text-[#cf0234] active:scale-[0.99]"
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span>Добавить вопрос</span>
                  </button>

                  <div className="my-3 border-t border-zinc-200/80" />
                  <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    Финал
                  </p>
                  <div className="grid gap-1">
                    <FlowButton
                      active={screen === "lead"}
                      icon={<UserRound className="h-3.5 w-3.5 shrink-0" />}
                      label="Контакт"
                      onClick={() => setScreen("lead")}
                    />
                    <FlowButton
                      active={screen === "thanks"}
                      icon={<CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                      label="Спасибо"
                      onClick={() => setScreen("thanks")}
                    />
                  </div>
                </div>
              ) : null}
              {panel === "design" ? (
                <div className="scrollbar-studio min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-3">
                  <Design theme={theme} consultant={draft.consultant} siteId={site.id} onChange={setTheme} onConsultant={(consultant) => setDraft((current) => ({ ...current, consultant }))} />
                </div>
              ) : null}
            </div>
          </aside>
          {panel === "settings" ? (
            <main className="studio-ink min-h-0 min-w-0 flex-1 overflow-y-auto bg-zinc-50/70">
              {settings}
            </main>
          ) : panel === "analytics" ? (
            <main className="studio-ink min-h-0 min-w-0 flex-1 overflow-y-auto bg-zinc-50/70">
              <QuizAnalyticsPanel
                siteId={site.id}
                publicUrl={publicUrl}
                isPublished={status === "published"}
                onOpenStep={(targetStepScreen) => {
                  selectPanel("flow");
                  if (targetStepScreen) setScreen(targetStepScreen);
                }}
              />
            </main>
          ) : (
            <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-4">
              {!walk &&
              screen === "lead" &&
              draft.leadScreen.calendarBooking?.enabled &&
              draft.leadScreen.calendarBooking.displayMode === "after_contact" ? (
                <div className="mb-3 flex shrink-0 justify-center">
                  <div className="inline-flex items-center gap-1 rounded-full border border-[#e4e4e7] bg-[#fff] p-1 shadow-xs">
                    <button
                      type="button"
                      onClick={() => setLeadPreviewStep("contact")}
                      className={`cursor-pointer rounded-full px-3.5 py-1.5 text-[12px] font-medium transition ${
                        leadPreviewStep === "contact"
                          ? "bg-[#09090b] text-[#fff]"
                          : "text-[#52525b] hover:text-[#09090b]"
                      }`}
                    >
                      <span>Шаг 1: Контакт</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLeadPreviewStep("calendar")}
                      className={`cursor-pointer rounded-full px-3.5 py-1.5 text-[12px] font-medium transition ${
                        leadPreviewStep === "calendar"
                          ? "bg-[#09090b] text-[#fff]"
                          : "text-[#52525b] hover:text-[#09090b]"
                      }`}
                    >
                      <span>Шаг 2: Календарь</span>
                    </button>
                  </div>
                </div>
              ) : null}
              <div className={`mx-auto flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-xl border border-[#e4e4e7]/80 bg-[#fff] shadow-sm ${device === "mobile" ? "max-w-[390px]" : ""}`}>
                <div className="min-h-0 flex-1">
                  <QuizRunner
                    schema={draft}
                    theme={theme}
                    siteId={site.id}
                    siteTitle={title}
                    siteSlug={subdomain || site.id}
                    hideBadge={canHideStrikeBadge(sitesPlan) && Boolean(draft.hideBranding || draft.hideStrikeBadge)}
                    live={false}
                    screen={walk ? undefined : screen}
                    leadPreviewStep={screen === "lead" && !walk ? leadPreviewStep : undefined}
                    compact={device === "mobile"}
                    embedded
                    calcPreview={screen === "lead" && !walk ? calcPreview : 0}
                    onSchemaChange={walk ? undefined : setDraft}
                  />
                </div>
              </div>
            </main>
          )}
          {showRight ? (
            <aside className="studio-ink scrollbar-studio w-[320px] shrink-0 overflow-x-hidden overflow-y-auto border-l border-[#e4e4e7] bg-[#fff] px-4 pt-4 pb-20">
              {screen === "start" ? <StartInspector siteId={site.id} title={title} preset={theme.preset} draft={draft} onChange={setDraft} /> : null}
              {step ? <StepInspector siteId={site.id} title={title} language={currentLanguage} preset={theme.preset} nicheHint={stripMarkers(draft.startScreen.headline)} accentColor={theme.accentColor} step={step} steps={draft.steps} consultant={draft.consultant} calculatorOpen={draft.resultPreview.enabled} onChange={updateStep} onConsultant={(consultant) => setDraft((current) => ({ ...current, consultant }))} onDuplicate={() => handleDuplicateStep(step.id)} onDelete={() => handleDeleteStep(step.id)} /> : null}
              {screen === "lead" ? <LeadInspector siteId={site.id} title={title} draft={draft} leadPreviewStep={leadPreviewStep} onLeadPreviewStepChange={setLeadPreviewStep} onChange={setDraft} onPreview={() => setCalcPreview((value) => value + 1)} /> : null}
              {screen === "thanks" ? <ThanksInspector draft={draft} onChange={setDraft} onOpenDesign={() => setPanel("design")} /> : null}
            </aside>
          ) : null}
        </div>
      {upgradePrompt ? (
        <SitesUpgradeModal prompt={upgradePrompt} onClose={() => setUpgradePrompt(null)} />
      ) : null}
    </div>
  );
}

function SortableStepRow({
  step,
  index,
  active,
  dropIndicator,
  onSelect,
  onDuplicate,
}: {
  step: QuizSchema["steps"][number];
  index: number;
  active: boolean;
  dropIndicator: "top" | "bottom" | null;
  onSelect: () => void;
  onDuplicate: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: step.id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div ref={setNodeRef} style={style} className="relative">
      {dropIndicator === "top" ? (
        <div className="pointer-events-none absolute -top-[3px] left-1 right-1 z-20 flex items-center" aria-hidden>
          <span className="h-1.5 w-1.5 rounded-full bg-[#cf0234]" />
          <span className="h-[2px] flex-1 rounded-full bg-[#cf0234]" />
        </div>
      ) : null}
      <div
        className={`group flex min-w-0 items-center rounded-xl transition-colors ${
          isDragging
            ? "border border-dashed border-zinc-300 bg-zinc-100/70 opacity-40"
            : active
              ? "bg-[#f4f4f5] text-[#09090b]"
              : "text-[#18181b] hover:bg-[#fafafa]"
        }`}
      >
        <button
          type="button"
          onClick={onSelect}
          {...attributes}
          {...listeners}
          className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 py-2 pl-2 pr-1.5 text-left text-[13.5px] active:cursor-grabbing"
        >
          <GripVertical
            className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-opacity ${
              active ? "opacity-75" : "opacity-35 group-hover:opacity-90"
            }`}
            aria-hidden
          />
          <span className="shrink-0 text-[12px] font-medium tabular-nums text-[#a1a1aa]">
            {String(index + 1).padStart(2, "0")}
          </span>
          <span className={`min-w-0 flex-1 truncate ${active ? "font-medium" : ""}`}>
            {step.title}
          </span>
        </button>
        <button
          type="button"
          title="Дублировать вопрос"
          aria-label="Дублировать вопрос"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onDuplicate();
          }}
          className={`mr-1 grid h-6 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-lg text-[#71717a] transition-all hover:bg-zinc-200/70 hover:text-[#09090b] focus-visible:w-6 focus-visible:opacity-100 ${
            active
              ? "w-6 opacity-80 hover:opacity-100"
              : "pointer-events-none w-0 opacity-0 group-hover:pointer-events-auto group-hover:w-6 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:w-6 group-focus-within:opacity-100"
          }`}
        >
          <Copy className="h-3.5 w-3.5" />
        </button>
      </div>
      {dropIndicator === "bottom" ? (
        <div className="pointer-events-none absolute -bottom-[3px] left-1 right-1 z-20 flex items-center" aria-hidden>
          <span className="h-1.5 w-1.5 rounded-full bg-[#cf0234]" />
          <span className="h-[2px] flex-1 rounded-full bg-[#cf0234]" />
        </div>
      ) : null}
    </div>
  );
}

function FlowButton({ active, icon, label, onClick }: { active: boolean; icon?: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[13.5px] transition-colors ${
        active ? "bg-[#f4f4f5] font-medium text-[#09090b]" : "text-[#18181b] hover:bg-[#fafafa]"
      }`}
    >
      {icon ? <span className={active ? "text-[#09090b]" : "text-[#71717a]"}>{icon}</span> : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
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
  title: string;
  sitesPlan: SitesPlanId;
  subdomain: string;
  customDomain: string;
  language: SiteLanguage;
  translating: boolean;
  translateNotice: { kind: "success" | "error"; text: string } | null;
  onLanguage: (value: SiteLanguage) => void;
  onTranslate: (targetLanguage: SiteLanguage) => void;
  agents: { id: string; name: string }[];
  agentId: string;
  analytics: AnalyticsConfig;
  customHeadCode: string;
  customFooterCode: string;
  onCustomHeadCode: (value: string) => void;
  onCustomFooterCode: (value: string) => void;
  seo: SeoConfig;
  crmConfig: SiteCrmConfig;
  onCrmConfig: (next: SiteCrmConfig) => void;
  domainNote: string;
  footer: QuizSchema["footer"];
  onFooter: (footer: QuizSchema["footer"]) => void;
  hideStrikeBadge: boolean;
  onHideStrikeBadge: (hide: boolean) => void;
  integrations: QuizSchema["integrations"];
  onIntegrations: (integrations: QuizSchema["integrations"]) => void;
  onSubdomain: (value: string) => void;
  onDomain: (value: string) => void;
  onAgent: (value: string) => void;
  onAnalytics: (value: AnalyticsConfig) => void;
  onSeo: (value: SeoConfig) => void;
  onCheck: () => void;
  copied: boolean;
  onCopy: (slug: string) => void;
}) {
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const toggleRow = (key: string) => setOpenRows((current) => ({ ...current, [key]: !current[key] }));
  const { t } = useI18n();

  const rootDomain = getRootDomain();
  const check = normalizeSubdomain(props.subdomain);
  const domain = normalizeCustomDomain(props.customDomain);
  const openUrl = check.ok ? getPublicSiteUrl(check.slug) : "";
  const domainSummary = domain.ok && props.customDomain.trim() ? domain.domain : check.ok ? `${check.slug}.${rootDomain}` : "Не задан";

  const languageOptions = getSiteLanguageOptions();
  const targetConfig = getSiteLanguageConfig(props.language);

  const linkedAgent = props.agents.find((agent) => agent.id === props.agentId);
  const activeCounters = [
    props.analytics.metaPixelId,
    props.analytics.ga4Id,
    props.analytics.yandexMetrikaId,
  ].filter((value) => value.trim().length > 0).length;
  const metaPixelInvalid =
    props.analytics.metaPixelId.trim().length > 0 && !sanitizeMetaPixelId(props.analytics.metaPixelId);
  const hasCustomCode = Boolean(props.customHeadCode.trim() || props.customFooterCode.trim());
  const seoFilled = Boolean(props.seo.title.trim() || props.seo.description.trim());

  return (
    <div className="mx-auto w-full max-w-[760px] space-y-6 px-4 py-7 pb-20 sm:px-6 sm:py-8">
      <header>
        <h2 className="font-sans text-xl font-semibold tracking-[-0.015em] text-neutral-900">
          <span>Настройки сайта</span>
        </h2>
        <p className="mt-1 text-sm text-neutral-500">
          <span>Домен, язык, обработка заявок, аналитика, SEO и юридический подвал</span>
        </p>
      </header>

      <SettingsSection title="Основное">
        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-sky-50 text-sky-600">
              <Globe className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="Адрес и домен"
          description="Публичный адрес квиза и подключение своего домена"
          open={Boolean(openRows.domain)}
          onToggleOpen={() => toggleRow("domain")}
          badge={<SettingsStatusPill label={domainSummary} plain />}
          action={
            <button
              type="button"
              title="Скопировать ссылку"
              aria-label="Скопировать ссылку"
              disabled={!check.ok}
              onClick={() => { if (check.ok) props.onCopy(check.slug); }}
              className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg border border-neutral-200/80 bg-white text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {props.copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          }
        >
          <div className="space-y-4">
            <label className="block">
              <span className={settingsLabelClass}>Адрес сайта (субдомен)</span>
              <div className="flex items-center gap-2">
                <div className="flex h-10 min-w-0 flex-1 items-center overflow-hidden rounded-xl border border-neutral-200 bg-white transition focus-within:border-neutral-400 focus-within:ring-2 focus-within:ring-neutral-900/5">
                  <input
                    className="studio-plain h-full min-w-0 flex-1 bg-transparent px-3 text-[13.5px] text-neutral-900 outline-none"
                    value={props.subdomain}
                    onChange={(event) => props.onSubdomain(event.target.value)}
                  />
                  <span className="flex h-full shrink-0 items-center border-l border-neutral-100 bg-neutral-50 px-3 text-xs text-neutral-500">
                    .{rootDomain}
                  </span>
                </div>
                <button
                  type="button"
                  title="Копировать ссылку"
                  aria-label="Копировать ссылку"
                  disabled={!check.ok}
                  className="grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-xl border border-neutral-200 bg-white text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-40"
                  onClick={() => { if (check.ok) props.onCopy(check.slug); }}
                >
                  {props.copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                </button>
                {openUrl ? (
                  <a
                    title={openUrl || "Открыть сайт"}
                    aria-label="Открыть сайт"
                    href={openUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-neutral-200 bg-white text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                ) : (
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-neutral-200 bg-white text-neutral-300">
                    <ExternalLink className="h-4 w-4" />
                  </span>
                )}
              </div>
              {check.ok ? null : <p className="mt-1.5 text-xs text-[#b91c1c]"><span>{check.reason}</span></p>}
            </label>

            <label className="block">
              <span className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-neutral-600">Свой домен</span>
                {!canUseCustomDomain(props.sitesPlan) ? (
                  <Link
                    href="/dashboard/billing?tab=sites"
                    className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[10.5px] font-medium text-zinc-700 hover:bg-zinc-200"
                  >
                    <Lock className="h-2.5 w-2.5" />
                    <span>Доступно с тарифа Starter →</span>
                  </Link>
                ) : null}
              </span>
              <input
                className={`${settingsInputClass} disabled:cursor-not-allowed disabled:bg-neutral-50 disabled:text-neutral-400`}
                value={props.customDomain}
                placeholder="myagency.com"
                disabled={!canUseCustomDomain(props.sitesPlan)}
                onChange={(event) => props.onDomain(event.target.value)}
              />
              <p className="mt-1.5 text-xs leading-snug text-neutral-400">
                <span>
                  {canUseCustomDomain(props.sitesPlan)
                    ? "Подключите свой домен через CNAME-запись в DNS."
                    : "Подключение собственного домена и SSL открывается с тарифа Starter."}
                </span>
              </p>
              {props.customDomain && canUseCustomDomain(props.sitesPlan) ? (
                <div className="mt-2 text-xs leading-5 text-neutral-500">
                  <p><span>CNAME → cname.vercel-dns.com · A → 76.76.21.21</span></p>
                  <button
                    type="button"
                    className="mt-1 cursor-pointer font-medium text-neutral-700 hover:text-neutral-900"
                    onClick={props.onCheck}
                  >
                    <span>Проверить DNS</span>
                  </button>
                  {props.domainNote ? <p className="mt-1"><span>{props.domainNote}</span></p> : null}
                  {domain.ok ? null : <p className="text-[#b91c1c]"><span>{domain.reason}</span></p>}
                </div>
              ) : null}
            </label>
          </div>
        </SettingsAccordionRow>

        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-violet-50 text-violet-600">
              <Languages className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="Язык сайта и перевод"
          description="Язык интерфейса и полный маркетинговый перевод контента с ИИ"
          open={Boolean(openRows.language)}
          onToggleOpen={() => toggleRow("language")}
          badge={<SettingsStatusPill label={`${targetConfig.shortLabel} · ${targetConfig.nativeName}`} plain />}
        >
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <label className="block">
                <span className={settingsLabelClass}>Язык сайта</span>
                <StudioSelect
                  ariaLabel="Язык сайта"
                  value={props.language}
                  disabled={props.translating}
                  options={languageOptions.map((item) => ({ value: item.value, label: item.label }))}
                  onChange={(next) => props.onLanguage(next as SiteLanguage)}
                />
              </label>
              <button
                type="button"
                disabled={props.translating}
                aria-busy={props.translating}
                className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-neutral-900 px-4 text-[13px] font-medium text-white transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-65"
                onClick={() => props.onTranslate(props.language)}
              >
                {props.translating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                <span>{props.translating ? "Переводим сайт…" : `Перевести весь сайт с ИИ (${targetConfig.shortLabel})`}</span>
              </button>
            </div>
            <p className="text-xs leading-5 text-neutral-500">
              <span>Смена языка сразу переключает системные кнопки, счётчики и валидацию форм. Нажмите «Перевести весь сайт с ИИ», чтобы перевести весь контент: заголовки, вопросы, варианты, бонусы, консультанта, экран «Спасибо», подвал и SEO.</span>
            </p>
            {props.translateNotice ? (
              <p
                className={`rounded-xl border px-3 py-2 text-xs font-medium ${
                  props.translateNotice.kind === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-red-200 bg-red-50 text-red-700"
                }`}
              >
                <span>{props.translateNotice.text}</span>
              </p>
            ) : null}
          </div>
        </SettingsAccordionRow>
      </SettingsSection>

      <SettingsSection title="Заявки и интеграции">
        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-amber-50 text-amber-600">
              <Bot className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="CRM и AI-агент"
          description="Сохранение заявок в CRM и автоматический запуск диалога агентом"
          open={Boolean(openRows.crm)}
          onToggleOpen={() => toggleRow("crm")}
          badge={
            !props.crmConfig.enabled ? (
              <SettingsStatusPill label={t("sites.crmRouting.badgeDisabled")} active={false} />
            ) : linkedAgent ? (
              <SettingsStatusPill label={`${t("sites.crmRouting.badgeConnected")} · ${linkedAgent.name}`} active />
            ) : (
              <SettingsStatusPill label={t("sites.crmRouting.badgeCrmOnly")} plain />
            )
          }
        >
          <div className="space-y-4">
            <SiteCrmRoutingSection
              siteId={props.siteId}
              value={props.crmConfig}
              onChange={props.onCrmConfig}
              variant="light"
            />
            <label className="block">
              <span className={settingsLabelClass}>AI-агент</span>
              <StudioSelect
                ariaLabel="AI-агент"
                value={props.agentId}
                onChange={props.onAgent}
                options={[{ value: "", label: "Не привязан" }, ...props.agents.map((agent) => ({ value: agent.id, label: agent.name }))]}
              />
              <p className="mt-1.5 text-xs leading-snug text-neutral-400">
                <span>Выбранный агент автоматически подхватит диалог с новой заявкой.</span>
              </p>
            </label>
          </div>
        </SettingsAccordionRow>

        <SiteWhatsAppFollowupSection
          siteId={props.siteId}
          siteAgentId={props.agentId}
          agents={props.agents}
          config={props.integrations?.whatsapp_auto_followup}
          onChange={(whatsapp_auto_followup) =>
            props.onIntegrations({
              ...props.integrations,
              whatsapp_auto_followup,
            })
          }
        />

        <LeadIntegrations siteId={props.siteId} integrations={props.integrations} onChange={props.onIntegrations} />
      </SettingsSection>

      <SettingsSection title="Аналитика, SEO и юридическое">
        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-indigo-50 text-indigo-600">
              <BarChart3 className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="Аналитика и пиксели"
          description="Счётчики посещений и конверсий на опубликованной странице"
          open={Boolean(openRows.analytics)}
          onToggleOpen={() => toggleRow("analytics")}
          badge={
            activeCounters > 0 ? (
              <SettingsStatusPill label={`Активно (${activeCounters})`} active />
            ) : (
              <SettingsStatusPill label="Не настроено" active={false} />
            )
          }
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label>
              <span className={settingsLabelClass}>Meta Pixel ID</span>
              <input
                className={settingsInputClass}
                value={props.analytics.metaPixelId}
                placeholder="123456789012345"
                onChange={(event) => props.onAnalytics({ ...props.analytics, metaPixelId: event.target.value })}
              />
            </label>
            <label>
              <span className={settingsLabelClass}>Google Analytics (GA4)</span>
              <input
                className={settingsInputClass}
                value={props.analytics.ga4Id}
                placeholder="G-XXXXXXXXXX"
                onChange={(event) => props.onAnalytics({ ...props.analytics, ga4Id: event.target.value })}
              />
            </label>
            <label>
              <span className={settingsLabelClass}>Яндекс.Метрика</span>
              <input
                className={settingsInputClass}
                value={props.analytics.yandexMetrikaId}
                placeholder="98765432"
                onChange={(event) => props.onAnalytics({ ...props.analytics, yandexMetrikaId: event.target.value })}
              />
            </label>
          </div>
          {metaPixelInvalid ? (
            <p className="mt-2.5 text-xs leading-5 text-[#b91c1c]">
              <span>Meta Pixel ID должен содержать только цифры (например, 123456789012345). HTML/JS-код вставьте в блок «Код в Head и Footer» ниже.</span>
            </p>
          ) : null}
          <p className="mt-3 text-xs leading-5 text-neutral-500">
            <span>Для базового Meta Pixel достаточно указать ID — платформа сама подключит скрипт и отправит события PageView и Lead. Для ручного кода, подтверждения домена или GTM используйте блок «Код в Head и Footer» ниже.</span>
          </p>
          <div className="mt-3 rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-500">
            <span>После успешной отправки заявки сайт автоматически меняет URL на <code className="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[11px] text-neutral-700">?thank-you=1</code> и отправляет стандартное событие <code className="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[11px] text-neutral-700">Lead</code> в Meta Pixel (работает как с Meta Pixel ID, так и с ручным кодом пикселя в Head/Footer). В Meta Ads можно оптимизировать рекламу по событию Lead или по правилу «URL содержит thank-you».</span>
          </div>
          <SiteMetaCapiSection
            siteId={props.siteId}
            pixelId={props.analytics.metaPixelId}
            variant="light"
          />
        </SettingsAccordionRow>

        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-violet-50 text-violet-600">
              <Code2 className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="Код в Head и Footer"
          description="Вставка произвольного HTML/JS-кода: Meta Pixel, верификация домена, GTM, виджеты"
          open={Boolean(openRows.customCode)}
          onToggleOpen={() => toggleRow("customCode")}
          badge={
            <SettingsStatusPill
              label={hasCustomCode ? "Настроено" : "Не настроено"}
              active={hasCustomCode}
            />
          }
        >
          <div className="space-y-5">
            <label className="block">
              <span className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-neutral-600">Код в &lt;head&gt; (Хедер)</span>
                <span className="flex items-center gap-2.5">
                  <span className="text-[11px] tabular-nums text-neutral-400">
                    {props.customHeadCode.length} / {MAX_CUSTOM_CODE_LENGTH}
                  </span>
                  {props.customHeadCode ? (
                    <button
                      type="button"
                      className="cursor-pointer text-[11px] font-medium text-neutral-500 hover:text-neutral-900"
                      onClick={() => props.onCustomHeadCode("")}
                    >
                      <span>Очистить</span>
                    </button>
                  ) : null}
                </span>
              </span>
              <textarea
                rows={7}
                spellCheck={false}
                maxLength={MAX_CUSTOM_CODE_LENGTH}
                className={`${settingsTextareaClass} resize-y font-mono text-xs leading-5`}
                value={props.customHeadCode}
                placeholder={'<meta name="facebook-domain-verification" content="..." />\n<script>\n  /* Ваш код Meta Pixel, GTM или TikTok Pixel */\n</script>'}
                onChange={(event) => props.onCustomHeadCode(event.target.value)}
              />
              <p className="mt-1.5 text-xs leading-snug text-neutral-400">
                <span>Вставляется внутрь &lt;head&gt; опубликованной страницы. Мета-теги верификации домена выводятся сразу в исходном HTML.</span>
              </p>
            </label>

            <label className="block">
              <span className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-neutral-600">Код перед &lt;/body&gt; (Футер)</span>
                <span className="flex items-center gap-2.5">
                  <span className="text-[11px] tabular-nums text-neutral-400">
                    {props.customFooterCode.length} / {MAX_CUSTOM_CODE_LENGTH}
                  </span>
                  {props.customFooterCode ? (
                    <button
                      type="button"
                      className="cursor-pointer text-[11px] font-medium text-neutral-500 hover:text-neutral-900"
                      onClick={() => props.onCustomFooterCode("")}
                    >
                      <span>Очистить</span>
                    </button>
                  ) : null}
                </span>
              </span>
              <textarea
                rows={6}
                spellCheck={false}
                maxLength={MAX_CUSTOM_CODE_LENGTH}
                className={`${settingsTextareaClass} resize-y font-mono text-xs leading-5`}
                value={props.customFooterCode}
                placeholder={'<script>\n  /* Чат-виджеты, счётчики или кастомные события */\n</script>'}
                onChange={(event) => props.onCustomFooterCode(event.target.value)}
              />
              <p className="mt-1.5 text-xs leading-snug text-neutral-400">
                <span>Вставляется в конец &lt;body&gt; опубликованной страницы.</span>
              </p>
            </label>

            <div className="rounded-xl border border-neutral-200/80 bg-white px-3.5 py-2.5 text-xs leading-5 text-neutral-500">
              <span>Код выполняется только на опубликованном сайте и не запускается в редакторе. После успешной отправки заявки ручной Meta Pixel автоматически получает URL <code className="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[11px] text-neutral-700">?thank-you=1</code> и событие <code className="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[11px] text-neutral-700">Lead</code>. Не забудьте нажать «Опубликовать изменения».</span>
            </div>
          </div>
        </SettingsAccordionRow>

        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-teal-50 text-teal-600">
              <Search className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="SEO и превью ссылок"
          description="Заголовок и описание в поиске и при отправке ссылки"
          open={Boolean(openRows.seo)}
          onToggleOpen={() => toggleRow("seo")}
          badge={<SettingsStatusPill label={seoFilled ? "Заполнено" : "По умолчанию"} active={seoFilled} />}
        >
          <div className="space-y-4">
            <label className="block">
              <span className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-neutral-600">SEO-заголовок (Title)</span>
                <span className="text-[11px] tabular-nums text-neutral-400">{props.seo.title.length} / 60</span>
              </span>
              <input
                className={settingsInputClass}
                value={props.seo.title}
                onChange={(event) => props.onSeo({ ...props.seo, title: event.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-neutral-600">SEO-описание (Description)</span>
                <span className="text-[11px] tabular-nums text-neutral-400">{props.seo.description.length} / 160</span>
              </span>
              <textarea
                className={`${settingsTextareaClass} h-20`}
                value={props.seo.description}
                onChange={(event) => props.onSeo({ ...props.seo, description: event.target.value })}
              />
            </label>
          </div>
        </SettingsAccordionRow>

        <FooterSettings footer={props.footer} onChange={props.onFooter} />

        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-rose-50 text-[#cf0234]">
              <Shield className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="Брендинг STRIKE (White-label)"
          description="Управление бейджем Powered by STRIKE на опубликованном сайте"
          open={Boolean(openRows.branding)}
          onToggleOpen={() => toggleRow("branding")}
          badge={<SettingsStatusPill label="Agency" active={canHideStrikeBadge(props.sitesPlan) && props.hideStrikeBadge} />}
        >
          <div className="space-y-3 rounded-xl border border-neutral-200/80 bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[13.5px] font-medium text-neutral-900">
                    <span>Скрыть бейдж Powered by STRIKE</span>
                  </p>
                  <span className="rounded-full bg-zinc-900 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                    <span>Agency</span>
                  </span>
                </div>
                <p className="mt-1 text-xs leading-5 text-neutral-500">
                  <span>Убирает упоминание платформы STRIKE со стартового экрана, шагов и подвала опубликованного сайта.</span>
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={canHideStrikeBadge(props.sitesPlan) && props.hideStrikeBadge}
                aria-label="Скрыть бейдж Powered by STRIKE"
                disabled={!canHideStrikeBadge(props.sitesPlan)}
                onClick={() => {
                  if (canHideStrikeBadge(props.sitesPlan)) {
                    props.onHideStrikeBadge(!props.hideStrikeBadge);
                  }
                }}
                className={`relative mt-0.5 inline-flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  !canHideStrikeBadge(props.sitesPlan)
                    ? "cursor-not-allowed bg-neutral-200 opacity-60"
                    : props.hideStrikeBadge
                      ? "cursor-pointer bg-[#cf0234]"
                      : "cursor-pointer bg-neutral-300"
                }`}
              >
                <span
                  className={`h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                    canHideStrikeBadge(props.sitesPlan) && props.hideStrikeBadge ? "translate-x-4" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
            {!canHideStrikeBadge(props.sitesPlan) ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3 py-2 text-xs">
                <span className="text-zinc-600">Отключение бейджа доступно на тарифе Agency.</span>
                <Link
                  href="/dashboard/billing?tab=sites"
                  className="font-semibold text-[#cf0234] hover:underline"
                >
                  <span>Доступно на тарифе Agency →</span>
                </Link>
              </div>
            ) : null}
          </div>
        </SettingsAccordionRow>
      </SettingsSection>

      <SettingsSection title="Передача сайта">
        <SettingsAccordionRow
          icon={
            <SettingsIcon tone="bg-sky-50 text-sky-600">
              <ArrowRightLeft className="h-4 w-4" aria-hidden />
            </SettingsIcon>
          }
          title="Передать копию другому пользователю"
          description="Независимая копия сайта по email в статусе черновика"
          open={Boolean(openRows.transfer)}
          onToggleOpen={() => toggleRow("transfer")}
          badge={!canTransferSite(props.sitesPlan) ? <SettingsStatusPill label="Agency" plain /> : undefined}
        >
          <TransferSiteForm
            siteId={props.siteId}
            siteTitle={props.title}
            showHistory
            canTransfer={canTransferSite(props.sitesPlan)}
          />
        </SettingsAccordionRow>
      </SettingsSection>
    </div>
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

function StepInspector({ siteId, title, language, preset, nicheHint, accentColor, step, steps, consultant, calculatorOpen, onChange, onConsultant, onDuplicate, onDelete }: { siteId: string; title: string; language: SiteLanguage; preset: ThemePreset; nicheHint: string; accentColor: string; step: QuizSchema["steps"][number]; steps: QuizSchema["steps"]; consultant: QuizSchema["consultant"]; calculatorOpen: boolean; onChange: (step: QuizSchema["steps"][number]) => void; onConsultant: (consultant: QuizSchema["consultant"]) => void; onDuplicate: () => void; onDelete: () => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const [pendingFocusOptionId, setPendingFocusOptionId] = useState<string | null>(null);
  const stepRef = useRef(step);
  const optionInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  useEffect(() => {
    stepRef.current = step;
  }, [step]);
  useEffect(() => {
    if (!pendingFocusOptionId) return;
    const input = optionInputRefs.current.get(pendingFocusOptionId);
    if (!input) return;
    input.focus();
    input.select();
    input.scrollIntoView({ block: "nearest", behavior: "smooth" });
    setPendingFocusOptionId(null);
  }, [pendingFocusOptionId, step.options]);
  const dict = getSiteDictionary(language);
  const format = stepFormat(step);
  const multiple = stepAllowsMultiple(step);
  const choice = format === "cards" || format === "list";
  const canAddOption = step.options.length < MAX_STEP_OPTIONS;
  const canDeleteOption = step.options.length > MIN_STEP_OPTIONS;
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
  async function generatePhoto(option: QuizSchema["steps"][number]["options"][number]) {
    if (!option.label.trim() || batch) return;
    setBusy(`ai:${option.id}`);
    setError("");
    try {
      const url = await requestOptionImage({ siteId, siteTitle: title, nicheHint, questionTitle: step.title, optionLabel: option.label, theme: preset });
      const current = stepRef.current;
      onChange({ ...current, options: current.options.map((item) => item.id === option.id ? { ...item, imageUrl: url } : item) });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сгенерировать фото.");
    } finally {
      setBusy("");
    }
  }
  async function generateEmpty() {
    const current = stepRef.current;
    const queue = current.options.filter((option) => !option.imageUrl.trim() && option.label.trim());
    if (queue.length === 0) {
      setError("Сначала введите название варианта");
      return;
    }
    setError("");
    for (let index = 0; index < queue.length; index += 1) {
      const target = queue[index]!;
      setBatch({ done: index + 1, total: queue.length });
      try {
        const url = await requestOptionImage({ siteId, siteTitle: title, nicheHint, questionTitle: stepRef.current.title, optionLabel: target.label, theme: preset });
        const latest = stepRef.current;
        onChange({
          ...latest,
          options: latest.options.map((item) => item.id === target.id ? { ...item, imageUrl: url } : item),
        });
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
  function handleAddOption() {
    const result = addStepOption(step, language);
    if (!result) return;
    onChange(result.step);
    setPendingFocusOptionId(result.option.id);
  }
  function handleRemoveOption(optionId: string) {
    const nextStep = removeStepOption(step, optionId);
    if (!nextStep) return;
    onChange(nextStep);
  }
  function handleMoveOption(index: number, direction: "up" | "down") {
    const nextOptions = moveOption(step.options, index, direction);
    if (nextOptions.every((item, itemIndex) => item === step.options[itemIndex])) return;
    patchOptions(nextOptions);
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
          <div className="flex items-center gap-1">
            <input
              ref={(node) => {
                if (node) optionInputRefs.current.set(option.id, node);
                else optionInputRefs.current.delete(option.id);
              }}
              className={`${field} min-w-0 flex-1`}
              aria-label="Название варианта"
              placeholder={`${dict.optionPlaceholderPrefix} ${index + 1}`}
              value={option.label}
              onChange={(event) => {
                patchOptions(step.options.map((item) => item.id === option.id ? { ...item, label: event.target.value } : item));
              }}
            />
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                aria-label="Переместить вариант выше"
                title={index === 0 ? "Уже первый вариант" : "Переместить выше"}
                disabled={index === 0 || batch !== null}
                onClick={() => handleMoveOption(index, "up")}
                className="grid h-8 w-7 shrink-0 cursor-pointer place-items-center rounded-lg border border-transparent text-[#71717a] transition hover:border-[#e4e4e7] hover:bg-[#f4f4f5] hover:text-[#09090b] disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-transparent disabled:hover:bg-transparent disabled:hover:text-[#71717a]"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Переместить вариант ниже"
                title={index === step.options.length - 1 ? "Уже последний вариант" : "Переместить ниже"}
                disabled={index === step.options.length - 1 || batch !== null}
                onClick={() => handleMoveOption(index, "down")}
                className="grid h-8 w-7 shrink-0 cursor-pointer place-items-center rounded-lg border border-transparent text-[#71717a] transition hover:border-[#e4e4e7] hover:bg-[#f4f4f5] hover:text-[#09090b] disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-transparent disabled:hover:bg-transparent disabled:hover:text-[#71717a]"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Удалить вариант"
                title={canDeleteOption ? "Удалить вариант" : `Минимум ${MIN_STEP_OPTIONS} варианта ответа`}
                disabled={!canDeleteOption || batch !== null || busy === option.id || busy === `ai:${option.id}`}
                onClick={() => handleRemoveOption(option.id)}
                className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-transparent text-[#71717a] transition hover:border-[#fecaca] hover:bg-[#fef2f2] hover:text-[#cf0234] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-transparent disabled:hover:bg-transparent disabled:hover:text-[#71717a]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          {format === "list" ? (
            <label className="grid gap-1 text-xs text-[#52525b]">
              <span>Описание</span>
              <div className="relative flex items-center">
                <input
                  className={`${compactField} ${option.description ? "pr-8" : ""}`}
                  aria-label="Описание варианта"
                  placeholder="Необязательно — пояснение под вариантом"
                  maxLength={MAX_OPTION_DESCRIPTION_LENGTH}
                  value={option.description}
                  onChange={(event) => {
                    const nextDescription = event.target.value;
                    patchOptions(step.options.map((item) => item.id === option.id ? { ...item, description: nextDescription } : item));
                  }}
                  onBlur={() => {
                    if (option.description && !option.description.trim()) {
                      patchOptions(step.options.map((item) => item.id === option.id ? { ...item, description: "" } : item));
                    }
                  }}
                />
                {option.description ? (
                  <button
                    type="button"
                    aria-label="Очистить описание"
                    title="Очистить описание"
                    onClick={() => {
                      patchOptions(step.options.map((item) => item.id === option.id ? { ...item, description: "" } : item));
                    }}
                    className="absolute right-1.5 grid h-6 w-6 cursor-pointer place-items-center rounded-md text-[#71717a] transition hover:bg-[#f4f4f5] hover:text-[#09090b]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            </label>
          ) : null}
          {format === "cards" ? (
            <OptionImage
              siteId={siteId}
              option={option}
              busy={busy === option.id}
              generating={busy === `ai:${option.id}`}
              locked={batch !== null}
              onBusy={(value) => setBusy(value ? option.id : "")}
              onGenerate={() => void generatePhoto(option)}
              onError={setError}
              onChange={(imageUrl) => patchOptions(step.options.map((item) => item.id === option.id ? { ...item, imageUrl } : item))}
            />
          ) : null}
          {choice ? (
            <label className="grid gap-1 text-xs text-[#52525b]">
              <span>Значение / вес</span>
              <input className={field} inputMode="decimal" value={option.numericValue ?? ""} placeholder="6000000" onChange={(event) => {
                const raw = event.target.value.trim();
                const numericValue = raw === "" ? undefined : Number(raw.replace(",", "."));
                patchOptions(step.options.map((item) => {
                  if (item.id !== option.id) return item;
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
            patchOptions(step.options.map((item) => item.id === option.id ? { ...item, nextStepId: next || null } : item));
          }} options={[{ value: "", label: "Дальше по порядку" }, ...steps.filter((item) => item.id !== step.id).map((item) => ({ value: item.id, label: item.title }))]} />
        </div>
      )) : null}
      {choice ? (
        <button
          type="button"
          onClick={handleAddOption}
          disabled={!canAddOption || batch !== null}
          title={canAddOption ? "Добавить вариант ответа" : `Максимум ${MAX_STEP_OPTIONS} вариантов`}
          className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 bg-transparent px-3 text-[12.5px] font-medium text-zinc-600 transition hover:border-[#cf0234]/50 hover:bg-[#fff5f7] hover:text-[#cf0234] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-zinc-300 disabled:hover:bg-transparent disabled:hover:text-zinc-600"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span>Добавить вариант</span>
        </button>
      ) : null}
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
      <HelperInspector siteId={siteId} title={title} language={language} step={step} consultant={consultant} onChange={onChange} onConsultant={onConsultant} />
      <div className="mt-2 grid gap-2 border-t border-[#e4e4e7] pt-4">
        <button
          type="button"
          onClick={onDuplicate}
          className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#e4e4e7] bg-[#fafafa] px-3 text-[13px] font-medium text-[#18181b] transition hover:border-[#d4d4d8] hover:bg-[#f4f4f5] active:scale-[0.99]"
        >
          <Copy className="h-3.5 w-3.5 text-[#52525b]" />
          <span>Дублировать вопрос</span>
        </button>
        {steps.length > 1 ? (
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#fecaca] bg-[#fef2f2]/70 px-3 text-[13px] font-medium text-[#cf0234] transition hover:border-[#fca5a5] hover:bg-[#fef2f2] active:scale-[0.99]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Удалить вопрос</span>
          </button>
        ) : null}
      </div>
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
  const [edited, setEdited] = useState<{ base: string; value: string } | null>(null);
  const draft = edited?.base === parsed ? edited.value : parsed;
  const swatches = [accentHex, ...SLIDER_SWATCHES.filter((hex) => hex !== accentHex)];
  function apply(next: string) {
    const hex = hexColor(next);
    if (!hex) return;
    setEdited(null);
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
            setEdited({ base: parsed, value: event.target.value });
            const hex = hexColor(event.target.value);
            if (!hex) return;
            if (hex === accentHex) onReset();
            else onChange(hex);
          }}
          onBlur={() => setEdited(null)}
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
  const result = await uploadSiteAssetDirect({ siteId, kind: "option_image", file });
  onBusy(false);
  if (!result.ok) {
    onError(result.error);
    return;
  }
  onChange(result.url);
}

function messengerPatch(lead: QuizSchema["leadScreen"], next: MessengerOption[], language: SiteLanguage): Partial<QuizSchema["leadScreen"]> {
  const defaults = defaultMessengerOptions(language);
  if (sameMessengerOptions(next, defaults)) {
    return { messengerOptions: undefined, messengers: defaults.map((item) => item.id) };
  }
  return { messengerOptions: next, messengers: next.map((item) => item.id) };
}

function LeadInspector({ siteId, title, draft, leadPreviewStep, onLeadPreviewStepChange, onChange, onPreview }: { siteId: string; title: string; draft: QuizSchema; leadPreviewStep: "contact" | "calendar"; onLeadPreviewStepChange: (step: "contact" | "calendar") => void; onChange: (draft: QuizSchema) => void; onPreview: () => void }) {
  const [channelFocus, setChannelFocus] = useState("");
  const lead = draft.leadScreen;
  const language = normalizeSiteLanguage(draft.language);
  const calc = draft.calculatingScreen;
  const calcOpen = calc?.enabled ? calc : null;
  const resolvedCalc = resolveCalculating(calc, language);
  const calcSteps = calc?.steps?.length ? calc.steps : resolvedCalc.steps;
  const benefitsEnabled = lead.benefitsEnabled === true;
  const benefitsStyle: ContactBenefitsStyle = lead.benefitsStyle === "card" ? "card" : "list";
  const benefitItems = lead.benefits ?? [];
  function patch(next: Partial<QuizSchema["leadScreen"]>) {
    onChange({ ...draft, leadScreen: { ...lead, ...next } });
  }
  function applyBenefitsTemplate(templateId: ContactBenefitsTemplateId) {
    const preset = getContactBenefitsTemplate(templateId, language);
    patch({
      benefitsEnabled: true,
      benefitsTitle: preset.title,
      benefits: preset.items,
    });
  }
  function moveBenefit(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= benefitItems.length) return;
    const next = [...benefitItems];
    [next[index], next[target]] = [next[target]!, next[index]!];
    patch({ benefits: next });
  }
  function setCalc(next: NonNullable<QuizSchema["calculatingScreen"]>) {
    onChange({ ...draft, calculatingScreen: next });
  }
  return (
    <div className="grid grid-cols-1 min-w-0 gap-3">
      <p className="text-sm font-semibold"><span>Контакт</span></p>
      <Text label="Заголовок" value={lead.headline} onChange={(headline) => patch({ headline })} />
      <Area
        rows={3}
        label="Подзаголовок"
        value={lead.subheadline}
        placeholder="Например: Менеджер напишет с конкретным следующим шагом."
        hint="Enter — перенос, - или ✓ — список, **текст** — жирный"
        onChange={(subheadline) => patch({ subheadline })}
      />
      <Text label="Кнопка" value={lead.ctaText} onChange={(ctaText) => patch({ ctaText })} />
      <Area label="Текст согласия (под кнопкой)" value={lead.privacyText} placeholder="Нажимая кнопку, вы соглашаетесь на обработку контакта." hint="Оставьте пустым, чтобы скрыть" onChange={(privacyText) => patch({ privacyText })} />
      <div className="grid grid-cols-1 min-w-0 gap-2.5 rounded-xl border border-[#e4e4e7] p-3">
        <StudioToggle
          label="Что вы получите"
          checked={benefitsEnabled}
          onChange={(enabled) => {
            if (enabled && benefitItems.length === 0 && !(lead.benefitsTitle ?? "").trim()) {
              applyBenefitsTemplate("estimate");
              return;
            }
            patch({ benefitsEnabled: enabled });
          }}
        />
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {CONTACT_BENEFITS_TEMPLATE_OPTIONS.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => applyBenefitsTemplate(tpl.id)}
              className="inline-flex cursor-pointer items-center rounded-lg border border-[#e4e4e7] bg-[#fff] px-2 py-1 text-[11px] font-medium text-[#3f3f46] transition hover:bg-[#fafafa]"
            >
              <span>{tpl.label}</span>
            </button>
          ))}
        </div>
        {benefitsEnabled ? (
          <>
            <div className="grid gap-1">
              <p className="text-[11px] font-medium text-[#52525b]"><span>Вид блока</span></p>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
                {([["list", "Список"], ["card", "Карточка"]] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => patch({ benefitsStyle: value })}
                    className={`cursor-pointer rounded-md px-1 py-1.5 ${benefitsStyle === value ? "bg-[#fff] font-medium text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.04)]" : "text-[#71717a]"}`}
                  >
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
            <label className="grid min-w-0 gap-1 text-xs text-[#52525b]">
              <span>Подводка над списком</span>
              <input
                className={compactField}
                maxLength={MAX_CONTACT_BENEFITS_TITLE_LENGTH}
                placeholder={getContactBenefitsTemplate("estimate", language).title}
                value={lead.benefitsTitle ?? ""}
                onChange={(event) => patch({ benefitsTitle: event.target.value })}
              />
              <span className="text-[11px] text-[#71717a]"><span>Оставьте пустым, чтобы скрыть</span></span>
            </label>
            <div className="grid min-w-0 gap-1.5">
              {benefitItems.map((item, index) => (
                <div key={index} className="flex w-full min-w-0 items-center gap-1.5">
                  <input
                    className="h-8 w-0 min-w-0 flex-1 rounded-lg border border-[#e4e4e7] bg-[#fff] px-2 text-[12.5px] text-[#09090b] outline-none placeholder:text-[#a1a1aa]"
                    aria-label={`Пункт выгоды ${index + 1}`}
                    maxLength={MAX_CONTACT_BENEFIT_LENGTH}
                    placeholder={`Пункт ${index + 1}`}
                    value={item}
                    onChange={(event) => {
                      const next = benefitItems.map((entry, i) => (i === index ? event.target.value : entry));
                      patch({ benefits: next });
                    }}
                  />
                  <button
                    type="button"
                    aria-label="Выше"
                    disabled={index === 0}
                    className="grid h-8 w-5 shrink-0 cursor-pointer place-items-center text-[#71717a] disabled:cursor-not-allowed disabled:opacity-30"
                    onClick={() => moveBenefit(index, -1)}
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label="Ниже"
                    disabled={index === benefitItems.length - 1}
                    className="grid h-8 w-5 shrink-0 cursor-pointer place-items-center text-[#71717a] disabled:cursor-not-allowed disabled:opacity-30"
                    onClick={() => moveBenefit(index, 1)}
                  >
                    <ArrowDown size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label="Удалить пункт"
                    className="grid h-8 w-6 shrink-0 cursor-pointer place-items-center rounded-md text-[#71717a] transition hover:text-[#cf0234]"
                    onClick={() => patch({ benefits: benefitItems.filter((_, i) => i !== index) })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <span className="text-[11px] text-[#71717a]"><span>**текст** — жирный акцент</span></span>
              {benefitItems.length < MAX_CONTACT_BENEFITS ? (
                <button
                  type="button"
                  onClick={() => patch({ benefits: [...benefitItems, ""] })}
                  className="inline-flex w-fit cursor-pointer items-center gap-1 rounded-lg border border-[#e4e4e7] bg-[#fff] px-2.5 py-1.5 text-[11px] font-medium text-[#3f3f46] transition hover:bg-[#fafafa]"
                >
                  <Plus className="h-3 w-3 shrink-0" />
                  <span>Добавить пункт</span>
                </button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
      <div className="grid grid-cols-1 min-w-0 gap-2 rounded-xl border border-[#e4e4e7] p-3">
        <p className="text-xs font-medium text-[#52525b]"><span>Поля формы контакта</span></p>
        <StudioToggle label="Имя" checked={lead.askName} onChange={(askName) => patch({ askName })} />
        {lead.askName ? <StudioToggle label="Имя обязательно" checked={lead.nameRequired} onChange={(nameRequired) => patch({ nameRequired })} /> : null}
        <StudioToggle label="Телефон" checked={lead.askPhone} onChange={(askPhone) => patch({ askPhone })} />
        {lead.askPhone ? (
          <>
            <StudioToggle label="Телефон обязательно" checked={lead.phoneRequired} onChange={(phoneRequired) => patch({ phoneRequired })} />
            <StudioToggle label="Адаптивная маска телефона" checked={lead.phoneMaskEnabled === true} onChange={(phoneMaskEnabled) => patch({ phoneMaskEnabled })} />
            {lead.phoneMaskEnabled ? (
              <CountryDefaultPicker
                value={lead.phoneDefaultCountry}
                language={language}
                onChange={(phoneDefaultCountry) => patch({ phoneDefaultCountry })}
              />
            ) : null}
          </>
        ) : null}
        <StudioToggle label="Email" checked={lead.askEmail} onChange={(askEmail) => patch({ askEmail })} />
        {lead.askEmail ? <StudioToggle label="Email обязательно" checked={lead.emailRequired} onChange={(emailRequired) => patch({ emailRequired })} /> : null}
        <StudioToggle label="Выбор способа связи" checked={lead.askMessenger} onChange={(askMessenger) => patch({ askMessenger })} />
        {lead.askMessenger ? (
          <>
            <StudioToggle label="Иконки способов связи" checked={lead.contactChannelIconsEnabled === true} onChange={(contactChannelIconsEnabled) => patch({ contactChannelIconsEnabled })} />
            <ChannelOptions
              lead={lead}
              language={language}
              iconsEnabled={lead.contactChannelIconsEnabled === true}
              focusId={channelFocus}
              onFocus={setChannelFocus}
              onChange={(messengerOptions) => patch(messengerPatch(lead, messengerOptions, language))}
            />
          </>
        ) : null}
      </div>
      <div className="grid grid-cols-1 min-w-0 gap-3 rounded-xl border border-[#e4e4e7] p-3">
        <StudioToggle label="Предзагрузка (расчёт)" checked={calc?.enabled === true} onChange={(enabled) => setCalc({
          enabled,
          title: calc?.title?.trim() ? calc.title : resolvedCalc.title,
          steps: calcSteps,
          durationMs: calc?.durationMs === 1500 || calc?.durationMs === 4000 ? calc.durationMs : 2500,
        })} />
        {calcOpen ? (
          <>
            <Text label="Заголовок" value={calcOpen.title ?? resolvedCalc.title} onChange={(nextTitle) => setCalc({ enabled: true, title: nextTitle, steps: calcSteps, durationMs: calcOpen.durationMs ?? 2500 })} />
            <div className="grid grid-cols-1 min-w-0 gap-2">
              <p className="text-xs text-[#52525b]"><span>Этапы расчёта</span></p>
              {calcSteps.map((step, index) => (
                <div key={index} className="flex min-w-0 items-center gap-2">
                  <input className={field} value={step} aria-label={`Этап ${index + 1}`} onChange={(event) => {
                    const steps = calcSteps.map((item, itemIndex) => itemIndex === index ? event.target.value : item);
                    setCalc({ enabled: true, title: calcOpen.title, steps, durationMs: calcOpen.durationMs ?? 2500 });
                  }} />
                  {calcSteps.length > 2 ? (
                    <button type="button" aria-label="Удалить этап" className="shrink-0 text-[#71717a]" onClick={() => setCalc({ enabled: true, title: calcOpen.title, steps: calcSteps.filter((_, itemIndex) => itemIndex !== index), durationMs: calcOpen.durationMs ?? 2500 })}>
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
            <div className="grid grid-cols-1 min-w-0 gap-1.5">
              <p className="text-[11px] font-medium text-[#52525b]"><span>Длительность</span></p>
              <div className="grid grid-cols-3 min-w-0 gap-1 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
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
      <CalendarBookingInspector
        siteId={siteId}
        config={lead.calendarBooking}
        leadPreviewStep={leadPreviewStep}
        onLeadPreviewStepChange={onLeadPreviewStepChange}
        onChange={(calendarBooking) => patch({ calendarBooking })}
      />
      <ResultInspector siteId={siteId} title={title} draft={draft} onChange={onChange} />
    </div>
  );
}

function ChannelOptions({
  lead,
  language,
  iconsEnabled,
  focusId,
  onFocus,
  onChange,
}: {
  lead: QuizSchema["leadScreen"];
  language: SiteLanguage;
  iconsEnabled: boolean;
  focusId: string;
  onFocus: (id: string) => void;
  onChange: (next: MessengerOption[]) => void;
}) {
  const options = resolveMessengerOptions(lead, language);
  const presets = messengerPresets(language);
  const taken = new Set(options.map((item) => item.label.trim().toLowerCase()));
  function update(next: MessengerOption[]) {
    onChange(next.slice(0, 6));
  }
  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= options.length) return;
    const next = [...options];
    const [item] = next.splice(index, 1);
    if (!item) return;
    next.splice(target, 0, item);
    update(next);
  }
  function setChannelIcon(channelId: string, nextIcon: ContactChannelIconKey | undefined) {
    update(
      options.map((entry) => {
        if (entry.id !== channelId) return entry;
        if (!nextIcon) {
          const rest = { ...entry };
          delete rest.icon;
          return rest;
        }
        return { ...entry, icon: nextIcon };
      }),
    );
  }
  return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-2 pt-1">
      {options.map((item, index) => (
        <div key={item.id} className="flex w-full min-w-0 items-center gap-1.5">
          {iconsEnabled ? (
            <ChannelIconPicker
              option={item}
              onChange={(nextIcon) => setChannelIcon(item.id, nextIcon)}
            />
          ) : null}
          <input
            className="h-8 w-0 min-w-0 flex-1 rounded-lg border border-[#e4e4e7] bg-[#fff] px-2 text-[12.5px] text-[#09090b] outline-none"
            aria-label={`Название способа связи ${index + 1}`}
            value={item.label}
            autoFocus={focusId === item.id}
            placeholder="Название"
            onChange={(event) => update(options.map((entry) => entry.id === item.id ? { ...entry, label: event.target.value.slice(0, 32) } : entry))}
          />
          <button type="button" aria-label="Выше" disabled={index === 0} className="grid h-8 w-5 shrink-0 place-items-center text-[#71717a] disabled:opacity-30" onClick={() => move(index, -1)}>
            <ArrowUp size={13} />
          </button>
          <button type="button" aria-label="Ниже" disabled={index === options.length - 1} className="grid h-8 w-5 shrink-0 place-items-center text-[#71717a] disabled:opacity-30" onClick={() => move(index, 1)}>
            <ArrowDown size={13} />
          </button>
          <button type="button" aria-label="Удалить" title={options.length <= 1 ? "Должен остаться хотя бы один вариант" : "Удалить вариант"} disabled={options.length <= 1} className="grid h-8 w-6 shrink-0 place-items-center rounded-md text-[#71717a] hover:text-[#cf0234] disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:text-[#71717a]" onClick={() => update(options.filter((entry) => entry.id !== item.id))}>
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      {options.length < 6 ? (
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {presets.filter((preset) => !options.some((item) => item.id === preset.id) && !taken.has(preset.label.toLowerCase())).map((preset) => (
            <button key={preset.id} type="button" className="rounded-full border border-[#e4e4e7] bg-[#fff] px-2 py-1 text-[11px] text-[#3f3f46]" onClick={() => update([...options, preset])}>
              <span>+ {preset.label}</span>
            </button>
          ))}
          <button
            type="button"
            className="rounded-full border border-[#e4e4e7] bg-[#fff] px-2 py-1 text-[11px] font-medium text-[#cf0234]"
            onClick={() => {
              const id = `custom-${Math.random().toString(36).slice(2, 7)}`;
              onFocus(id);
              update([...options, { id, label: "" }]);
            }}
          >
            <span>+ Свой вариант</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ChannelIconPicker({
  option,
  onChange,
}: {
  option: MessengerOption;
  onChange: (next: ContactChannelIconKey | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const resolved = resolveContactChannelIcon(option);

  useEffect(() => {
    if (!open) return;
    function syncPosition() {
      if (!triggerRef.current) return;
      const rect = triggerRef.current.getBoundingClientRect();
      const width = 188;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const openAbove = window.innerHeight - rect.bottom < 260 && rect.top > 260;
      const top = openAbove ? Math.max(8, rect.top - 266) : rect.bottom + 4;
      setPos({ top, left });
    }
    syncPosition();
    function onDocMouseDown(event: MouseEvent) {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("resize", syncPosition);
    window.addEventListener("scroll", syncPosition, true);
    document.addEventListener("mousedown", onDocMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", syncPosition);
      window.removeEventListener("scroll", syncPosition, true);
      document.removeEventListener("mousedown", onDocMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Иконка для ${option.label || "способа связи"}`}
        title="Выбрать иконку"
        onClick={() => setOpen((prev) => !prev)}
        className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-[#e4e4e7] bg-[#fff] text-[#18181b] transition hover:border-[#d4d4d8] hover:bg-[#fafafa]"
      >
        {resolved === "none" ? (
          <Ban className="h-3.5 w-3.5 text-[#a1a1aa]" />
        ) : (
          <ContactChannelIcon icon={resolved} size={14} />
        )}
      </button>
      {open && pos && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              className="fixed z-[9999] max-h-64 w-[188px] overflow-y-auto rounded-xl border border-[#e4e4e7] bg-[#ffffff] p-1 text-[#09090b] shadow-[0_14px_32px_-12px_rgba(0,0,0,0.22)]"
              style={{ top: pos.top, left: pos.left }}
            >
              <button
                type="button"
                onClick={() => {
                  onChange(undefined);
                  setOpen(false);
                }}
                className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs ${
                  option.icon === undefined ? "bg-[#f4f4f5] font-medium text-[#09090b]" : "text-[#3f3f46] hover:bg-[#fafafa]"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#71717a]" />
                <span className="min-w-0 flex-1 truncate">Авто</span>
                {option.icon === undefined ? <Check className="h-3.5 w-3.5 shrink-0 text-[#09090b]" /> : null}
              </button>
              <div className="my-1 border-t border-[#f4f4f5]" />
              {CONTACT_CHANNEL_ICON_OPTIONS.map((entry) => {
                const selected = option.icon === entry.key;
                return (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => {
                      onChange(entry.key);
                      setOpen(false);
                    }}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs ${
                      selected ? "bg-[#f4f4f5] font-medium text-[#09090b]" : "text-[#3f3f46] hover:bg-[#fafafa]"
                    }`}
                  >
                    {entry.key === "none" ? (
                      <Ban className="h-3.5 w-3.5 shrink-0 text-[#a1a1aa]" />
                    ) : (
                      <ContactChannelIcon icon={entry.key} size={14} className="shrink-0 text-[#18181b]" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                    {selected ? <Check className="h-3.5 w-3.5 shrink-0 text-[#09090b]" /> : null}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function Area({ label, value, placeholder, hint, rows = 2, onChange }: { label: string; value: string; placeholder?: string; hint?: string; rows?: number; onChange: (value: string) => void }) {
  return (
    <label className="grid min-w-0 gap-1 text-xs text-[#52525b]">
      <span>{label}</span>
      <textarea rows={rows} className="w-full min-w-0 max-w-full resize-y rounded-xl border border-[#e4e4e7] bg-[#fff] px-3 py-2 text-sm text-[#09090b] outline-none placeholder:text-[#a1a1aa]" placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} />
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

async function checkDomain(id: string, setNote: (value: string) => void) {
  const response = await fetch(`/api/sites/${id}/verify-domain`, { method: "POST" });
  const body = (await response.json()) as { detail?: string };
  setNote(body.detail ?? "");
}
