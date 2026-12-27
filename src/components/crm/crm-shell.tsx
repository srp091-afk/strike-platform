"use client";

import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  Download,
  HelpCircle,
  Loader2,
  Plus,
  Settings2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { AnalyticsView } from "@/components/crm/analytics-view";
import { ContactsView } from "@/components/crm/contacts-view";
import { CrmApiError, crmDownloadCsv, crmFetch } from "@/components/crm/crm-api";
import { CrmSettingsModal, type CrmSettingsTab } from "@/components/crm/crm-settings-modal";
import { CsvImportModal } from "@/components/crm/csv-import-modal";
import { DealDrawer } from "@/components/crm/deal-drawer";
import { DealsView, type DealsFilterSnapshot } from "@/components/crm/deals-view";
import { CrmGuideModal } from "@/components/crm/guide/crm-guide-modal";
import { IncomingCallBanner } from "@/components/crm/incoming-call-banner";
import { NewDealModal } from "@/components/crm/new-deal-modal";
import { TasksView } from "@/components/crm/tasks-view";
import { CRM_GUIDE_SEEN_KEY } from "@/lib/crm/crm-guide";
import { useI18n } from "@/lib/i18n/locale-provider";
import type {
  CrmFieldDefinition,
  CrmTaskCounts,
  CrmTasksPageResult,
  CrmTeamMember,
  CrmTeamResponse,
  CrmTeamSettings,
} from "@/lib/crm/phase3-types";
import type { CrmDeal, CrmPipeline, CrmStage, CrmWorkspaceAgent } from "@/lib/crm/types";
import { resolveTeamPermissions, type TeamPermissions } from "@/lib/team-permissions";

type CrmTab = "deals" | "tasks" | "contacts" | "analytics";

export function CrmShell({ viewerId }: { viewerId: string }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<CrmTab>("deals");
  const [pipelines, setPipelines] = useState<CrmPipeline[]>([]);
  const [activePipelineId, setActivePipelineId] = useState("");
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

  // Global deal drawer when jumping from Tasks or Contacts
  const [linkedOpenDeal, setLinkedOpenDeal] = useState<CrmDeal | null>(null);

  const [refreshNonce, setRefreshNonce] = useState(0);
  const [newDealStageId, setNewDealStageId] = useState<string | null | undefined>(undefined);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<CrmSettingsTab>("pipelines");
  const [guideOpen, setGuideOpen] = useState(false);
  const [showGuideDot, setShowGuideDot] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [csvMenuOpen, setCsvMenuOpen] = useState(false);
  const csvMenuRef = useRef<HTMLDivElement | null>(null);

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
      crmFetch<{ pipelines: CrmPipeline[]; defaultPipelineId: string }>("/api/crm/pipelines"),
      crmFetch<CrmTeamResponse>("/api/crm/team").catch(() => null),
      crmFetch<{ fields: CrmFieldDefinition[] }>("/api/crm/fields?entityType=all").catch(() => null),
      crmFetch<CrmTasksPageResult>("/api/crm/tasks?bucket=overdue&limit=1").catch(() => null),
      crmFetch<{ telephonyEnabled: boolean }>("/api/crm/telephony/active").catch(() => null),
      crmFetch<{ agents: CrmWorkspaceAgent[] }>("/api/crm/agents").catch(() => null),
    ])
      .then(([pipeRes, teamRes, fieldsRes, tasksRes, telRes, agentsRes]) => {
        if (cancelled) return;
        setPipelines(pipeRes.pipelines);
        setActivePipelineId((curr) =>
          curr && pipeRes.pipelines.some((p) => p.id === curr)
            ? curr
            : pipeRes.defaultPipelineId || pipeRes.pipelines[0]?.id || "",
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

  async function openDealById(dealId: string) {
    try {
      const res = await crmFetch<{ deal: CrmDeal }>(`/api/crm/deals/${dealId}`);
      setLinkedOpenDeal(res.deal);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("crm.errors.openDeal"));
    }
  }

  async function handleExportCsv() {
    setCsvMenuOpen(false);
    const snap = filtersRef.current;
    const params = new URLSearchParams();
    if (snap.pipelineId || activePipelineId) {
      params.set("pipelineId", snap.pipelineId || activePipelineId);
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

  return (
    <div className="studio-ink mx-auto w-full max-w-[1440px] px-6 pb-16 pt-7 text-zinc-950">
      {/* Верхняя навигация CRM */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200/80 pb-4">
        <div className="flex flex-wrap items-center gap-6">
          <h1 className="text-[28px] font-semibold tracking-tight text-zinc-950">
            <span>CRM</span>
          </h1>

          <nav aria-label={t("crm.sectionsAria")} className="flex items-center gap-1 rounded-xl bg-zinc-100 p-1">
            {(
              [
                ["deals", t("crm.tabs.deals")],
                ["tasks", t("crm.tabs.tasks")],
                ["contacts", t("crm.tabs.contacts")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-[9px] px-3.5 py-1.5 text-[13px] transition-colors ${
                  tab === id
                    ? "bg-white font-medium text-zinc-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                <span>{label}</span>
                {id === "tasks" && overdueTasksCount > 0 ? (
                  <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#cf0234] px-1 text-[10px] font-semibold text-white">
                    {overdueTasksCount > 99 ? "99+" : overdueTasksCount}
                  </span>
                ) : null}
              </button>
            ))}
          </nav>
        </div>

        {/* Действия справа */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!activePipelineId}
            onClick={() => setNewDealStageId(null)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#cf0234] px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-[#b5022d] disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>{t("crm.actions.newDeal")}</span>
          </button>

          {permissions.canExportCsv ? (
            <div ref={csvMenuRef} className="relative">
              <button
                type="button"
                disabled={!activePipelineId}
                onClick={() => setCsvMenuOpen((prev) => !prev)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
              >
                <span>{t("crm.actions.csv")}</span>
                <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
              </button>
              {csvMenuOpen ? (
                <div className="absolute right-0 z-30 mt-1.5 w-52 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setCsvMenuOpen(false);
                      setImportOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-zinc-800 hover:bg-zinc-100"
                  >
                    <Upload className="h-3.5 w-3.5 text-zinc-500" />
                    <span>{t("crm.actions.importCsv")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportCsv()}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-zinc-800 hover:bg-zinc-100"
                  >
                    <Download className="h-3.5 w-3.5 text-zinc-500" />
                    <span>{t("crm.actions.exportCsv")}</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {permissions.canViewAnalytics ? (
            <button
              type="button"
              disabled={!activePipelineId}
              onClick={() => setTab((prev) => (prev === "analytics" ? "deals" : "analytics"))}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[13px] font-medium transition-colors disabled:opacity-50 ${
                tab === "analytics"
                  ? "border-zinc-900 bg-zinc-900 text-white"
                  : "border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50"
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
              disabled={!activePipelineId}
              onClick={() => {
                setSettingsInitialTab(canManageSettings ? "pipelines" : "team");
                setSettingsOpen(true);
              }}
              className="grid h-9 w-9 cursor-pointer place-items-center rounded-xl border border-zinc-200/90 bg-white text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50 disabled:opacity-50"
            >
              <Settings2 className="h-4 w-4" />
            </button>
          ) : null}

          <button
            type="button"
            title={t("crm.guide.buttonTooltip")}
            aria-label={t("crm.guide.buttonTooltip")}
            onClick={openGuide}
            className="relative grid h-9 w-9 cursor-pointer place-items-center rounded-xl border border-zinc-200/90 bg-white text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950"
          >
            <HelpCircle className="h-4 w-4" strokeWidth={1.8} />
            {showGuideDot ? (
              <span
                aria-hidden="true"
                className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#D91E48] ring-2 ring-white"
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
        <div className="mt-8 flex items-center gap-2 text-sm text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("crm.loading")}</span>
        </div>
      ) : null}

      {!loadingPipelines && !migrationRequired && pipelines.length > 0 ? (
        tab === "deals" ? (
          <DealsView
            viewerId={viewerId}
            actorId={actorId}
            crmScope={permissions.crmScope}
            canDeleteDeals={permissions.canDeleteDeals}
            pipelines={pipelines}
            activePipelineId={activePipelineId}
            teamMembers={teamMembers}
            agents={workspaceAgents}
            dealFieldDefinitions={dealFieldDefinitions}
            telephonyEnabled={telephonyEnabled}
            refreshNonce={refreshNonce}
            onSelectPipeline={(id) => setActivePipelineId(id)}
            onQuickCreateDeal={(stageId) => setNewDealStageId(stageId ?? null)}
            onFiltersChange={handleFiltersChange}
            onTasksChanged={refreshOverdueCount}
          />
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
            pipelines={pipelines}
            initialPipelineId={activePipelineId}
            teamMembers={teamMembers}
            onBackToDeals={() => setTab("deals")}
          />
        ) : (
          <ContactsView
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
            if (optimistic) setLinkedOpenDeal((prev) => (prev ? optimistic(prev) : prev));
            const res = await crmFetch<{ deal: CrmDeal }>(`/api/crm/deals/${dealId}`, {
              method: "PATCH",
              body: JSON.stringify(patch),
            });
            setLinkedOpenDeal(res.deal);
            setRefreshNonce((n) => n + 1);
            return res.deal;
          }}
          onMoveDeal={(deal, targetStage: CrmStage) => {
            void crmFetch<{ deal: CrmDeal }>(`/api/crm/deals/${deal.id}`, {
              method: "PATCH",
              body: JSON.stringify({ stageId: targetStage.id }),
            }).then((res) => {
              setLinkedOpenDeal(res.deal);
              setRefreshNonce((n) => n + 1);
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
        />
      ) : null}

      {newDealStageId !== undefined && activePipelineId ? (
        <NewDealModal
          pipelines={pipelines}
          initialPipelineId={activePipelineId}
          initialStageId={newDealStageId}
          onClose={() => setNewDealStageId(undefined)}
          onCreated={() => {
            setNewDealStageId(undefined);
            setRefreshNonce((n) => n + 1);
          }}
        />
      ) : null}

      {settingsOpen && activePipelineId ? (
        <CrmSettingsModal
          pipelines={pipelines}
          activePipelineId={activePipelineId}
          fields={fields}
          teamMembers={teamMembers}
          teamSettings={teamSettings}
          canManageSettings={canManageSettings}
          canManageTeam={permissions.canManageTeam}
          actorRole={permissions.role}
          isPlatformAdmin={isPlatformAdmin}
          initialTab={settingsInitialTab}
          onClose={() => setSettingsOpen(false)}
          onPipelinesChanged={(nextPipelines, preferredId) => {
            setPipelines(nextPipelines);
            if (preferredId) setActivePipelineId(preferredId);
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

      {importOpen && activePipelineId ? (
        <CsvImportModal
          pipelines={pipelines}
          initialPipelineId={activePipelineId}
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
