"use client";

import {
  AlertTriangle,
  BarChart3,
  Briefcase,
  ChevronDown,
  Download,
  HelpCircle,
  Layers,
  ListTodo,
  Loader2,
  Plus,
  Settings2,
  Upload,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AnalyticsView } from "@/components/crm/analytics-view";
import { ContactsView } from "@/components/crm/contacts-view";
import { CrmApiError, crmDownloadCsv, crmFetch } from "@/components/crm/crm-api";
import { CrmSettingsModal, type CrmSettingsTab } from "@/components/crm/crm-settings-modal";
import { CsvImportModal } from "@/components/crm/csv-import-modal";
import { DealDrawer } from "@/components/crm/deal-drawer";
import { DealsView, type DealsFilterSnapshot } from "@/components/crm/deals-view";
import { CrmGuideModal } from "@/components/crm/guide/crm-guide-modal";
import {
  HandoffDealModal,
  type HandoffModalConfirmPayload,
} from "@/components/crm/handoff-deal-modal";
import { IncomingCallBanner } from "@/components/crm/incoming-call-banner";
import { NewDealModal } from "@/components/crm/new-deal-modal";
import { ProjectsEmptyState } from "@/components/crm/projects-empty-state";
import { TasksView } from "@/components/crm/tasks-view";
import { toast } from "@/components/ui/toaster";
import {
  extractUnknownErrorDetails,
  reportClientError,
} from "@/lib/client-error-reporter";
import { CRM_GUIDE_SEEN_KEY } from "@/lib/crm/crm-guide";
import { filterPipelinesByKind, resolveWinHandoffFlow } from "@/lib/crm/projects";
import type {
  CrmFieldDefinition,
  CrmTaskCounts,
  CrmTasksPageResult,
  CrmTeamMember,
  CrmTeamResponse,
  CrmTeamSettings,
} from "@/lib/crm/phase3-types";
import type { CrmDeal, CrmPipeline, CrmStage, CrmWorkspaceAgent } from "@/lib/crm/types";
import { useI18n } from "@/lib/i18n/locale-provider";
import { resolveTeamPermissions, type TeamPermissions } from "@/lib/team-permissions";

type CrmTab = "deals" | "projects" | "tasks" | "contacts" | "analytics";

export function CrmShell({ viewerId }: { viewerId: string }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<CrmTab>("deals");
  const [pipelines, setPipelines] = useState<CrmPipeline[]>([]);
  const [activeSalesPipelineId, setActiveSalesPipelineId] = useState("");
  const [activeProjectPipelineId, setActiveProjectPipelineId] = useState("");
  const [projectsMigrationReady, setProjectsMigrationReady] = useState(true);
  const [loadingPipelines, setLoadingPipelines] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [error, setError] = useState("");

  // Phase 3 workspace state
  const [teamMembers, setTeamMembers] = useState<CrmTeamMember[]>([]);
  const [workspaceAgents, setWorkspaceAgents] = useState<CrmWorkspaceAgent[]>([]);
  const [teamSettings, setTeamSettings] = useState<CrmTeamSettings>({
    userId: viewerId,
    roundRobinEnabled: false,
    roundRobinMembers: [],
    roundRobinCursor: 0,
    defaultCurrency: "USD",
    updatedAt: "",
  });
  const [canManageSettings, setCanManageSettings] = useState(true);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [permissions, setPermissions] = useState<TeamPermissions>(() =>
    resolveTeamPermissions({ isOwner: true }),
  );
  const [actorId, setActorId] = useState(viewerId);
  const [fields, setFields] = useState<CrmFieldDefinition[]>([]);
  const [overdueTasksCount, setOverdueTasksCount] = useState(0);
  const [telephonyEnabled, setTelephonyEnabled] = useState(false);

  // Global deal/project drawer when jumping from Tasks, Contacts, or Handoff links
  const [linkedOpenDeal, setLinkedOpenDeal] = useState<CrmDeal | null>(null);
  const [linkedWinHandoff, setLinkedWinHandoff] = useState<{
    deal: CrmDeal;
    targetStage: CrmStage;
    sourcePipeline: CrmPipeline;
  } | null>(null);
  const [linkedHandoffBusy, setLinkedHandoffBusy] = useState(false);
  const [linkedHandoffError, setLinkedHandoffError] = useState("");

  const [refreshNonce, setRefreshNonce] = useState(0);
  const [newDealStageId, setNewDealStageId] = useState<string | null | undefined>(undefined);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<CrmSettingsTab>("pipelines");
  const [guideOpen, setGuideOpen] = useState(false);
  const [showGuideDot, setShowGuideDot] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [csvMenuOpen, setCsvMenuOpen] = useState(false);
  const csvMenuRef = useRef<HTMLDivElement | null>(null);

  const salesPipelines = useMemo(() => filterPipelinesByKind(pipelines, "sales"), [pipelines]);
  const projectPipelines = useMemo(() => filterPipelinesByKind(pipelines, "projects"), [pipelines]);

  const effectiveSalesPipelineId =
    salesPipelines.find((p) => p.id === activeSalesPipelineId)?.id ??
    salesPipelines.find((p) => p.isDefault)?.id ??
    salesPipelines[0]?.id ??
    "";
  const effectiveProjectPipelineId =
    projectPipelines.find((p) => p.id === activeProjectPipelineId)?.id ??
    projectPipelines[0]?.id ??
    "";

  const activePipelineIdForTab =
    tab === "projects" ? effectiveProjectPipelineId : effectiveSalesPipelineId || pipelines[0]?.id || "";

  const filtersRef = useRef<DealsFilterSnapshot>({
    pipelineId: "",
    q: "",
    source: "",
    dateFrom: "",
    dateTo: "",
    ownerId: "",
    agentId: "",
    tag: "",
    address: "",
    stageIds: [],
    amountMin: "",
    amountMax: "",
    sort: "created_desc",
  });

  const refreshOverdueCount = useCallback(() => {
    void crmFetch<CrmTasksPageResult>("/api/crm/tasks?bucket=overdue&limit=1")
      .then((res) => setOverdueTasksCount(res.counts.overdue))
      .catch(() => {});
  }, []);

  const refreshTelephonyStatus = useCallback(() => {
    void crmFetch<{ telephonyEnabled: boolean }>("/api/crm/telephony/active")
      .then((res) => setTelephonyEnabled(Boolean(res.telephonyEnabled)))
      .catch(() => {});
  }, []);

  const openGuide = useCallback(() => {
    setGuideOpen(true);
    setShowGuideDot(false);
    try {
      window.localStorage.setItem(CRM_GUIDE_SEEN_KEY, "1");
    } catch {
      // Ignore storage restrictions.
    }
  }, []);

  const closeGuide = useCallback(() => {
    setGuideOpen(false);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("guide")) {
        url.searchParams.delete("guide");
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // Ignore URL errors.
    }
  }, []);

  useEffect(() => {
    function onWindowError(event: ErrorEvent) {
      const details = extractUnknownErrorDetails(event.error ?? event.message);
      reportClientError({
        source: "window-error",
        name: details.name,
        message: details.message || event.message || "Window error",
        stack: details.stack,
      });
    }
    function onUnhandledRejection(event: PromiseRejectionEvent) {
      const details = extractUnknownErrorDetails(event.reason);
      reportClientError({
        source: "unhandled-rejection",
        name: details.name,
        message: details.message,
        stack: details.stack,
      });
    }
    window.addEventListener("error", onWindowError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    return () => {
      window.removeEventListener("error", onWindowError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      let seen = false;
      try {
        seen = window.localStorage.getItem(CRM_GUIDE_SEEN_KEY) === "1";
      } catch {
        seen = true;
      }
      const wantsGuide = new URLSearchParams(window.location.search).get("guide") === "1";
      if (wantsGuide) {
        setGuideOpen(true);
        setShowGuideDot(false);
        try {
          window.localStorage.setItem(CRM_GUIDE_SEEN_KEY, "1");
        } catch {
          // Ignore storage restrictions.
        }
      } else {
        setShowGuideDot(!seen);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      crmFetch<{
        pipelines: CrmPipeline[];
        defaultPipelineId: string;
        projectsMigrationReady?: boolean;
      }>("/api/crm/pipelines"),
      crmFetch<CrmTeamResponse>("/api/crm/team").catch(() => null),
      crmFetch<{ fields: CrmFieldDefinition[] }>("/api/crm/fields?entityType=all").catch(() => null),
      crmFetch<CrmTasksPageResult>("/api/crm/tasks?bucket=overdue&limit=1").catch(() => null),
      crmFetch<{ telephonyEnabled: boolean }>("/api/crm/telephony/active").catch(() => null),
      crmFetch<{ agents: CrmWorkspaceAgent[] }>("/api/crm/agents").catch(() => null),
    ])
      .then(([pipeRes, teamRes, fieldsRes, tasksRes, telRes, agentsRes]) => {
        if (cancelled) return;
        const allPipes = pipeRes.pipelines;
        const sales = filterPipelinesByKind(allPipes, "sales");
        const projects = filterPipelinesByKind(allPipes, "projects");
        setPipelines(allPipes);
        setProjectsMigrationReady(pipeRes.projectsMigrationReady !== false);
        setActiveSalesPipelineId((curr) =>
          curr && sales.some((p) => p.id === curr)
            ? curr
            : sales.find((p) => p.id === pipeRes.defaultPipelineId)?.id ??
              sales.find((p) => p.isDefault)?.id ??
              sales[0]?.id ??
              "",
        );
        setActiveProjectPipelineId((curr) =>
          curr && projects.some((p) => p.id === curr)
            ? curr
            : projects[0]?.id ?? "",
        );
        if (teamRes) {
          setTeamMembers(teamRes.members);
          setTeamSettings(teamRes.settings);
          setCanManageSettings(teamRes.canManageSettings);
          setIsPlatformAdmin(Boolean(teamRes.isPlatformAdmin));
          if (teamRes.permissions) {
            setPermissions(teamRes.permissions);
          } else if (!teamRes.canManageSettings) {
            setPermissions(resolveTeamPermissions({ isOwner: false, role: "manager" }));
          }
          if (teamRes.actorId) {
            setActorId(teamRes.actorId);
          }
        }
        if (fieldsRes) {
          setFields(fieldsRes.fields);
        }
        if (tasksRes) {
          setOverdueTasksCount(tasksRes.counts.overdue);
        }
        if (telRes) {
          setTelephonyEnabled(Boolean(telRes.telephonyEnabled));
        }
        if (agentsRes && Array.isArray(agentsRes.agents)) {
          setWorkspaceAgents(agentsRes.agents);
        }
        setMigrationRequired(false);
        setError("");
        setLoadingPipelines(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof CrmApiError && err.code === "MIGRATION_REQUIRED") {
          setMigrationRequired(true);
        }
        setError(err instanceof Error ? err.message : t("crm.errors.loadCrm"));
        setLoadingPipelines(false);
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  useEffect(() => {
    if (!csvMenuOpen) return;
    function onDocClick(event: MouseEvent) {
      if (csvMenuRef.current && !csvMenuRef.current.contains(event.target as Node)) {
        setCsvMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [csvMenuOpen]);

  const handleFiltersChange = useCallback((snapshot: DealsFilterSnapshot) => {
    filtersRef.current = snapshot;
  }, []);

  const handleTasksCountsChanged = useCallback((counts: CrmTaskCounts) => {
    setOverdueTasksCount(counts.overdue);
  }, []);

  const openDealById = useCallback(
    async (dealId: string) => {
      try {
        const res = await crmFetch<{ deal: CrmDeal }>(`/api/crm/deals/${dealId}`);
        setLinkedOpenDeal(res.deal);
        const targetPipe = pipelines.find((p) => p.id === res.deal.pipelineId);
        if (targetPipe?.kind === "projects") {
          setTab("projects");
          setActiveProjectPipelineId(targetPipe.id);
        } else if (targetPipe) {
          setActiveSalesPipelineId(targetPipe.id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : t("crm.errors.openDeal"));
      }
    },
    [pipelines, t],
  );

  // Поддержка deep-link из уведомлений (?tab=projects&deal=<id> или ?deal=<id>).
  const deepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (loadingPipelines || deepLinkHandledRef.current || pipelines.length === 0) return;
    deepLinkHandledRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const rawTab = params.get("tab");
    const rawDeal = params.get("deal");
    const shouldClean = Boolean(rawDeal);
    const timer = window.setTimeout(() => {
      if (rawTab === "projects" || rawTab === "deals" || rawTab === "tasks" || rawTab === "contacts") {
        setTab(rawTab);
      }
      if (rawDeal && /^[0-9a-f-]{36}$/i.test(rawDeal)) {
        void openDealById(rawDeal);
      }
      if (shouldClean) {
        try {
          const url = new URL(window.location.href);
          url.searchParams.delete("deal");
          window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
        } catch {
          // Ignore URL errors.
        }
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadingPipelines, pipelines.length, openDealById]);

  async function handleExportCsv() {
    setCsvMenuOpen(false);
    const snap = filtersRef.current;
    const params = new URLSearchParams();
    if (snap.pipelineId || activePipelineIdForTab) {
      params.set("pipelineId", snap.pipelineId || activePipelineIdForTab);
    }
    if (snap.q) params.set("q", snap.q);
    if (snap.source) params.set("source", snap.source);
    if (snap.dateFrom) params.set("dateFrom", snap.dateFrom);
    if (snap.dateTo) params.set("dateTo", snap.dateTo);
    if (snap.ownerId) params.set("ownerId", snap.ownerId);
    if (snap.agentId) params.set("agentId", snap.agentId);
    if (snap.tag) params.set("tag", snap.tag);
    if (snap.address) params.set("address", snap.address);
    if (snap.stageIds.length > 0) params.set("stageIds", snap.stageIds.join(","));
    if (snap.amountMin) params.set("amountMin", snap.amountMin);
    if (snap.amountMax) params.set("amountMax", snap.amountMax);
    if (snap.sort) params.set("sort", snap.sort);

    try {
      await crmDownloadCsv(`/api/crm/deals/export?${params.toString()}`, "strike-crm-deals.csv");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.errors.exportCsv"));
    }
  }

  const dealFieldDefinitions = fields.filter((f) => f.entityType === "deal");
  const contactFieldDefinitions = fields.filter((f) => f.entityType === "contact");
  const linkedPipeline =
    linkedOpenDeal
      ? pipelines.find((p) => p.id === linkedOpenDeal.pipelineId) ?? pipelines[0] ?? null
      : null;

  const canCreateInCurrentTab =
    tab === "projects" ? Boolean(effectiveProjectPipelineId) : Boolean(effectiveSalesPipelineId || pipelines[0]?.id);

  return (
    <div className="studio-ink mx-auto w-full max-w-[1440px] px-6 pb-16 pt-7 text-neutral-950">
      {/* Верхняя навигация CRM */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-200/80 pb-4">
        <div className="flex flex-wrap items-center gap-6">
          <h1 className="font-sans text-[22px] font-semibold tracking-[-0.025em] text-neutral-950">
            <span>CRM</span>
          </h1>

          <nav
            aria-label={t("crm.sectionsAria")}
            className="inline-flex items-center gap-0.5 rounded-xl bg-neutral-100/80 p-1 ring-1 ring-inset ring-neutral-200/70"
          >
            {(
              [
                ["deals", t("crm.tabs.deals"), Briefcase],
                ["projects", t("crm.tabs.projects"), Layers],
                ["tasks", t("crm.tabs.tasks"), ListTodo],
                ["contacts", t("crm.tabs.contacts"), Users],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`group inline-flex cursor-pointer items-center gap-2 rounded-[9px] px-3 py-1.5 font-sans text-[13px] font-medium tracking-[-0.01em] transition-all ${
                    active
                      ? "bg-[#ffffff] text-neutral-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-neutral-950/[0.05]"
                      : "text-neutral-500 hover:text-neutral-800"
                  }`}
                >
                  <Icon
                    className={`h-[15px] w-[15px] shrink-0 transition-colors ${
                      active ? "text-neutral-900" : "text-neutral-400 group-hover:text-neutral-600"
                    }`}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>{label}</span>
                  {id === "tasks" && overdueTasksCount > 0 ? (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-strike px-1 font-sans text-[10px] font-semibold tabular-nums text-[#ffffff]">
                      {overdueTasksCount > 99 ? "99+" : overdueTasksCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Действия справа */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canCreateInCurrentTab}
            onClick={() => setNewDealStageId(null)}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-strike px-3.5 text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-[#b5022d] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>
              {tab === "projects" ? t("crm.projects.newProject") : t("crm.actions.newDeal")}
            </span>
          </button>

          {permissions.canExportCsv ? (
            <div ref={csvMenuRef} className="relative">
              <button
                type="button"
                disabled={!activePipelineIdForTab}
                onClick={() => setCsvMenuOpen((prev) => !prev)}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[13px] font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
              >
                <span>{t("crm.actions.csv")}</span>
                <ChevronDown className="h-3.5 w-3.5 text-neutral-400" />
              </button>
              {csvMenuOpen ? (
                <div className="absolute right-0 z-30 mt-1.5 w-52 rounded-xl border border-neutral-200 bg-[#ffffff] p-1.5 shadow-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setCsvMenuOpen(false);
                      setImportOpen(true);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-neutral-800 hover:bg-neutral-100"
                  >
                    <Upload className="h-3.5 w-3.5 text-neutral-500" />
                    <span>{t("crm.actions.importCsv")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportCsv()}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-neutral-800 hover:bg-neutral-100"
                  >
                    <Download className="h-3.5 w-3.5 text-neutral-500" />
                    <span>{t("crm.actions.exportCsv")}</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {permissions.canViewAnalytics ? (
            <button
              type="button"
              disabled={!effectiveSalesPipelineId}
              onClick={() => setTab((prev) => (prev === "analytics" ? "deals" : "analytics"))}
              className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-[13px] font-medium transition-colors disabled:opacity-50 ${
                tab === "analytics"
                  ? "border-neutral-900 bg-neutral-900 text-[#ffffff]"
                  : "border-neutral-200 bg-[#ffffff] text-neutral-800 hover:bg-neutral-50"
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>{t("crm.actions.analytics")}</span>
            </button>
          ) : null}

          {canManageSettings || permissions.canManageTeam ? (
            <button
              type="button"
              title={t("crm.actions.settings")}
              aria-label={t("crm.actions.settings")}
              disabled={!pipelines.length}
              onClick={() => {
                setSettingsInitialTab(canManageSettings ? "pipelines" : "team");
                setSettingsOpen(true);
              }}
              className="grid h-9 w-9 cursor-pointer place-items-center rounded-xl border border-neutral-200/90 bg-[#ffffff] text-neutral-700 transition-colors hover:border-neutral-300 hover:bg-neutral-50 disabled:opacity-50"
            >
              <Settings2 className="h-4 w-4" />
            </button>
          ) : null}

          <button
            type="button"
            title={t("crm.guide.buttonTooltip")}
            aria-label={t("crm.guide.buttonTooltip")}
            onClick={openGuide}
            className="relative grid h-9 w-9 cursor-pointer place-items-center rounded-xl border border-neutral-200/90 bg-[#ffffff] text-neutral-700 transition-colors hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-950"
          >
            <HelpCircle className="h-4 w-4" strokeWidth={1.8} />
            {showGuideDot ? (
              <span
                aria-hidden="true"
                className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#D91E48] ring-2 ring-[#ffffff]"
              />
            ) : null}
          </button>
        </div>
      </div>

      {migrationRequired ? (
        <div className="mt-6 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-[13.5px] text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">
              <span>{t("crm.errors.migrationTitle")}</span>
            </p>
            <p className="mt-1 text-amber-900">
              <span>{t("crm.errors.migrationHint")}</span>
            </p>
          </div>
        </div>
      ) : null}

      {error && !migrationRequired ? (
        <p className="mt-5 text-sm text-[#cf0234]">{error}</p>
      ) : null}

      {loadingPipelines ? (
        <div className="mt-8 flex items-center gap-2 text-sm text-neutral-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("crm.loading")}</span>
        </div>
      ) : null}

      {!loadingPipelines && !migrationRequired && pipelines.length > 0 ? (
        tab === "deals" ? (
          <DealsView
            key="sales-view"
            mode="sales"
            viewerId={viewerId}
            actorId={actorId}
            crmScope={permissions.crmScope}
            canDeleteDeals={permissions.canDeleteDeals}
            pipelines={salesPipelines.length > 0 ? salesPipelines : pipelines}
            allPipelines={pipelines}
            activePipelineId={effectiveSalesPipelineId || pipelines[0]!.id}
            defaultCurrency={teamSettings.defaultCurrency || "USD"}
            teamMembers={teamMembers}
            agents={workspaceAgents}
            dealFieldDefinitions={dealFieldDefinitions}
            telephonyEnabled={telephonyEnabled}
            refreshNonce={refreshNonce}
            onSelectPipeline={(id) => setActiveSalesPipelineId(id)}
            onQuickCreateDeal={(stageId) => setNewDealStageId(stageId ?? null)}
            onFiltersChange={handleFiltersChange}
            onTasksChanged={refreshOverdueCount}
            onOpenRelatedDeal={(dealId) => void openDealById(dealId)}
            onProjectsMutated={() => setRefreshNonce((n) => n + 1)}
          />
        ) : tab === "projects" ? (
          !projectsMigrationReady || projectPipelines.length === 0 ? (
            <ProjectsEmptyState
              migrationReady={projectsMigrationReady}
              canManageSettings={canManageSettings}
              onCreated={(createdPipeline, allPipes) => {
                setPipelines(allPipes);
                setProjectsMigrationReady(true);
                setActiveProjectPipelineId(createdPipeline.id);
                setRefreshNonce((n) => n + 1);
              }}
            />
          ) : (
            <DealsView
              key="projects-view"
              mode="projects"
              viewerId={viewerId}
              actorId={actorId}
              crmScope={permissions.crmScope}
              canDeleteDeals={permissions.canDeleteDeals}
              pipelines={projectPipelines}
              allPipelines={pipelines}
              activePipelineId={effectiveProjectPipelineId}
              defaultCurrency={teamSettings.defaultCurrency || "USD"}
              teamMembers={teamMembers}
              agents={workspaceAgents}
              dealFieldDefinitions={dealFieldDefinitions}
              telephonyEnabled={telephonyEnabled}
              refreshNonce={refreshNonce}
              onSelectPipeline={(id) => setActiveProjectPipelineId(id)}
              onQuickCreateDeal={(stageId) => setNewDealStageId(stageId ?? null)}
              onFiltersChange={handleFiltersChange}
              onTasksChanged={refreshOverdueCount}
              onOpenRelatedDeal={(dealId) => void openDealById(dealId)}
              onProjectsMutated={() => setRefreshNonce((n) => n + 1)}
            />
          )
        ) : tab === "tasks" ? (
          <TasksView
            teamMembers={teamMembers}
            refreshNonce={refreshNonce}
            onOpenDeal={(dealId) => void openDealById(dealId)}
            onCountsChanged={handleTasksCountsChanged}
            onTasksMutated={() => setRefreshNonce((n) => n + 1)}
          />
        ) : tab === "analytics" ? (
          <AnalyticsView
            pipelines={salesPipelines.length > 0 ? salesPipelines : pipelines}
            initialPipelineId={effectiveSalesPipelineId}
            defaultCurrency={teamSettings.defaultCurrency || "USD"}
            teamMembers={teamMembers}
            onBackToDeals={() => setTab("deals")}
          />
        ) : (
          <ContactsView
            defaultCurrency={teamSettings.defaultCurrency || "USD"}
            contactFieldDefinitions={contactFieldDefinitions}
            telephonyEnabled={telephonyEnabled}
            onOpenDeal={(dealId) => void openDealById(dealId)}
          />
        )
      ) : null}

      {linkedOpenDeal && linkedPipeline ? (
        <DealDrawer
          key={linkedOpenDeal.id}
          deal={linkedOpenDeal}
          pipeline={linkedPipeline}
          allPipelines={pipelines}
          teamMembers={teamMembers}
          dealFieldDefinitions={dealFieldDefinitions}
          telephonyEnabled={telephonyEnabled}
          actorId={actorId}
          crmScope={permissions.crmScope}
          canDeleteDeals={permissions.canDeleteDeals}
          onClose={() => setLinkedOpenDeal(null)}
          onPatchDealLocal={(dealId, updater) => {
            setLinkedOpenDeal((prev) => (prev?.id === dealId ? updater(prev) : prev));
            setRefreshNonce((n) => n + 1);
          }}
          onSaveDeal={async (dealId, patch, optimistic) => {
            const prevDeal = linkedOpenDeal;
            if (optimistic) setLinkedOpenDeal((prev) => (prev ? optimistic(prev) : prev));
            try {
              const res = await crmFetch<{ deal: CrmDeal }>(`/api/crm/deals/${dealId}`, {
                method: "PATCH",
                body: JSON.stringify(patch),
              });
              setLinkedOpenDeal((prev) =>
                prev && prev.id === dealId
                  ? {
                      ...res.deal,
                      paymentSummary: res.deal.paymentSummary ?? prev.paymentSummary,
                      checklistProgress: res.deal.checklistProgress ?? prev.checklistProgress,
                      linkedProject: res.deal.linkedProject ?? prev.linkedProject,
                    }
                  : res.deal,
              );
              setRefreshNonce((n) => n + 1);
              return res.deal;
            } catch (err) {
              if (prevDeal && prevDeal.id === dealId) {
                setLinkedOpenDeal(prevDeal);
              }
              toast.error(err instanceof Error ? err.message : t("crm.errors.updateDeal"));
              return null;
            }
          }}
          onMoveDeal={(deal, targetStage: CrmStage) => {
            if (targetStage.stageType === "won") {
              const decision = resolveWinHandoffFlow({
                sourcePipeline: linkedPipeline,
                projectPipelines,
                alreadyHasLinkedProject: Boolean(deal.linkedProject),
                isAutomatedTransition: false,
              });
              if (decision === "prompt") {
                setLinkedHandoffError("");
                setLinkedWinHandoff({ deal, targetStage, sourcePipeline: linkedPipeline });
                return;
              }
            }
            void crmFetch<{ deal: CrmDeal; handoffProject?: CrmDeal }>(`/api/crm/deals/${deal.id}`, {
              method: "PATCH",
              body: JSON.stringify({ stageId: targetStage.id }),
            })
              .then((res) => {
                setLinkedOpenDeal(res.deal);
                setRefreshNonce((n) => n + 1);
                if (res.handoffProject) {
                  const projectId = res.handoffProject.id;
                  toast.success(
                    t("crm.projects.handoffAutoToast", { title: res.handoffProject.title }),
                    {
                      action: {
                        label: t("crm.projects.openProjectLink"),
                        onClick: () => void openDealById(projectId),
                      },
                    },
                  );
                }
              })
              .catch((err) => {
                toast.error(err instanceof Error ? err.message : t("crm.errors.moveDeal"));
              });
          }}
          onDeleteDeal={async (dealId) => {
            await crmFetch(`/api/crm/deals/${dealId}`, { method: "DELETE" });
            setLinkedOpenDeal(null);
            refreshOverdueCount();
            setRefreshNonce((n) => n + 1);
          }}
          onContactUpdated={(contact) => {
            setLinkedOpenDeal((prev) => (prev ? { ...prev, contact } : prev));
          }}
          onTasksChanged={() => {
            refreshOverdueCount();
            setRefreshNonce((n) => n + 1);
          }}
          onOpenRelatedDeal={(dealId) => void openDealById(dealId)}
          onHandoffCreated={() => {
            setRefreshNonce((n) => n + 1);
          }}
        />
      ) : null}

      {linkedWinHandoff && projectPipelines.length > 0 ? (
        <HandoffDealModal
          mode="win"
          deal={linkedWinHandoff.deal}
          sourcePipeline={linkedWinHandoff.sourcePipeline}
          projectPipelines={projectPipelines}
          teamMembers={teamMembers}
          defaultOwnerId={actorId}
          submitting={linkedHandoffBusy}
          error={linkedHandoffError}
          onCancel={() => {
            if (!linkedHandoffBusy) {
              setLinkedWinHandoff(null);
              setLinkedHandoffError("");
            }
          }}
          onConfirm={async (payload: HandoffModalConfirmPayload) => {
            if (linkedHandoffBusy) return;
            setLinkedHandoffBusy(true);
            setLinkedHandoffError("");
            try {
              const res = await crmFetch<{ deal: CrmDeal; handoffProject?: CrmDeal }>(
                `/api/crm/deals/${linkedWinHandoff.deal.id}`,
                {
                  method: "PATCH",
                  body: JSON.stringify({
                    stageId: linkedWinHandoff.targetStage.id,
                    handoff: {
                      action: "create",
                      targetPipelineId: payload.targetPipelineId,
                      targetStageId: payload.targetStageId,
                      amount: payload.amount,
                      ownerId: payload.ownerId,
                      ownerName: payload.ownerName,
                    },
                  }),
                },
              );
              setLinkedOpenDeal(res.deal);
              setLinkedWinHandoff(null);
              setRefreshNonce((n) => n + 1);
              if (res.handoffProject) {
                const projectId = res.handoffProject.id;
                toast.success(
                  t("crm.projects.handoffManualToast", { title: res.handoffProject.title }),
                  {
                    action: {
                      label: t("crm.projects.openProjectLink"),
                      onClick: () => void openDealById(projectId),
                    },
                  },
                );
              }
            } catch (err) {
              setLinkedHandoffError(
                err instanceof Error ? err.message : t("crm.projects.errHandoff"),
              );
            } finally {
              setLinkedHandoffBusy(false);
            }
          }}
          onSkipHandoff={async () => {
            if (linkedHandoffBusy) return;
            setLinkedHandoffBusy(true);
            setLinkedHandoffError("");
            try {
              const res = await crmFetch<{ deal: CrmDeal }>(
                `/api/crm/deals/${linkedWinHandoff.deal.id}`,
                {
                  method: "PATCH",
                  body: JSON.stringify({
                    stageId: linkedWinHandoff.targetStage.id,
                    handoff: { action: "skip" },
                  }),
                },
              );
              setLinkedOpenDeal(res.deal);
              setLinkedWinHandoff(null);
              setRefreshNonce((n) => n + 1);
            } catch (err) {
              setLinkedHandoffError(
                err instanceof Error ? err.message : t("crm.errors.moveDeal"),
              );
            } finally {
              setLinkedHandoffBusy(false);
            }
          }}
        />
      ) : null}

      {newDealStageId !== undefined && activePipelineIdForTab ? (
        <NewDealModal
          pipelines={tab === "projects" && projectPipelines.length > 0 ? projectPipelines : salesPipelines.length > 0 ? salesPipelines : pipelines}
          initialPipelineId={activePipelineIdForTab}
          initialStageId={newDealStageId}
          defaultCurrency={teamSettings.defaultCurrency || "USD"}
          mode={tab === "projects" ? "projects" : "sales"}
          onClose={() => setNewDealStageId(undefined)}
          onCreated={() => {
            setNewDealStageId(undefined);
            setRefreshNonce((n) => n + 1);
          }}
        />
      ) : null}

      {settingsOpen && pipelines.length > 0 ? (
        <CrmSettingsModal
          pipelines={pipelines}
          activePipelineId={activePipelineIdForTab || pipelines[0]!.id}
          fields={fields}
          teamMembers={teamMembers}
          teamSettings={teamSettings}
          canManageSettings={canManageSettings}
          canManageTeam={permissions.canManageTeam}
          actorRole={permissions.role}
          isPlatformAdmin={isPlatformAdmin}
          initialTab={settingsInitialTab}
          projectsMigrationReady={projectsMigrationReady}
          onClose={() => setSettingsOpen(false)}
          onPipelinesChanged={(nextPipelines, preferredId) => {
            setPipelines(nextPipelines);
            const nextSales = filterPipelinesByKind(nextPipelines, "sales");
            const nextProjects = filterPipelinesByKind(nextPipelines, "projects");
            if (preferredId) {
              const target = nextPipelines.find((p) => p.id === preferredId);
              if (target?.kind === "projects") {
                setActiveProjectPipelineId(preferredId);
              } else {
                setActiveSalesPipelineId(preferredId);
              }
            } else {
              if (!nextSales.some((p) => p.id === activeSalesPipelineId)) {
                setActiveSalesPipelineId(nextSales[0]?.id ?? "");
              }
              if (!nextProjects.some((p) => p.id === activeProjectPipelineId)) {
                setActiveProjectPipelineId(nextProjects[0]?.id ?? "");
              }
            }
            setRefreshNonce((n) => n + 1);
          }}
          onFieldsChanged={(nextFields) => setFields(nextFields)}
          onTeamSettingsChanged={(nextSettings) => setTeamSettings(nextSettings)}
          onMembersChanged={(nextMembers) => setTeamMembers(nextMembers)}
          onTelephonyChanged={refreshTelephonyStatus}
        />
      ) : null}

      <IncomingCallBanner
        enabled={telephonyEnabled}
        onOpenDeal={(dealId) => void openDealById(dealId)}
      />

      {importOpen && activePipelineIdForTab ? (
        <CsvImportModal
          pipelines={pipelines}
          initialPipelineId={activePipelineIdForTab}
          onClose={() => setImportOpen(false)}
          onImported={() => setRefreshNonce((n) => n + 1)}
        />
      ) : null}

      {guideOpen ? (
        <CrmGuideModal
          onClose={closeGuide}
          onNavigateTab={(nextTab) => {
            setTab(nextTab);
            closeGuide();
          }}
        />
      ) : null}
    </div>
  );
}
