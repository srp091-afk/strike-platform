"use client";

import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  Download,
  Loader2,
  Plug,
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
import { IncomingCallBanner } from "@/components/crm/incoming-call-banner";
import { NewDealModal } from "@/components/crm/new-deal-modal";
import { TasksView } from "@/components/crm/tasks-view";
import type {
  CrmFieldDefinition,
  CrmTaskCounts,
  CrmTasksPageResult,
  CrmTeamMember,
  CrmTeamResponse,
  CrmTeamSettings,
} from "@/lib/crm/phase3-types";
import type { CrmDeal, CrmPipeline, CrmStage } from "@/lib/crm/types";
import { resolveTeamPermissions, type TeamPermissions } from "@/lib/team-permissions";

type CrmTab = "deals" | "tasks" | "contacts" | "analytics";

export function CrmShell({ viewerId }: { viewerId: string }) {
  const [tab, setTab] = useState<CrmTab>("deals");
  const [pipelines, setPipelines] = useState<CrmPipeline[]>([]);
  const [activePipelineId, setActivePipelineId] = useState("");
  const [loadingPipelines, setLoadingPipelines] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [error, setError] = useState("");

  // Phase 3 workspace state
  const [teamMembers, setTeamMembers] = useState<CrmTeamMember[]>([]);
  const [teamSettings, setTeamSettings] = useState<CrmTeamSettings>({
    userId: viewerId,
    roundRobinEnabled: false,
    roundRobinMembers: [],
    roundRobinCursor: 0,
    updatedAt: "",
  });
  const [canManageSettings, setCanManageSettings] = useState(true);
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
  const [importOpen, setImportOpen] = useState(false);
  const [csvMenuOpen, setCsvMenuOpen] = useState(false);
  const csvMenuRef = useRef<HTMLDivElement | null>(null);

  const filtersRef = useRef<DealsFilterSnapshot>({
    pipelineId: "",
    q: "",
    source: "",
    dateFrom: "",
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

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      crmFetch<{ pipelines: CrmPipeline[]; defaultPipelineId: string }>("/api/crm/pipelines"),
      crmFetch<CrmTeamResponse>("/api/crm/team").catch(() => null),
      crmFetch<{ fields: CrmFieldDefinition[] }>("/api/crm/fields?entityType=all").catch(() => null),
      crmFetch<CrmTasksPageResult>("/api/crm/tasks?bucket=overdue&limit=1").catch(() => null),
      crmFetch<{ telephonyEnabled: boolean }>("/api/crm/telephony/active").catch(() => null),
    ])
      .then(([pipeRes, teamRes, fieldsRes, tasksRes, telRes]) => {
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
          if (teamRes.permissions) {
            setPermissions(teamRes.permissions);
          } else if (!teamRes.canManageSettings) {
            setPermissions(resolveTeamPermissions({ isOwner: false, role: "full_delegate" }));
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
        setMigrationRequired(false);
        setError("");
        setLoadingPipelines(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof CrmApiError && err.code === "MIGRATION_REQUIRED") {
          setMigrationRequired(true);
        }
        setError(err instanceof Error ? err.message : "Не удалось загрузить CRM.");
        setLoadingPipelines(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
      setError(err instanceof Error ? err.message : "Не удалось открыть сделку.");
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

    try {
      await crmDownloadCsv(`/api/crm/deals/export?${params.toString()}`, "strike-crm-deals.csv");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось экспортировать CSV.");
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

          <nav aria-label="Разделы CRM" className="flex items-center gap-1 rounded-xl bg-zinc-100 p-1">
            {(
              [
                ["deals", "Сделки"],
                ["tasks", "Задачи"],
                ["contacts", "Контакты"],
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
            <span>Новая сделка</span>
          </button>

          {permissions.canExportCsv ? (
            <div ref={csvMenuRef} className="relative">
              <button
                type="button"
                disabled={!activePipelineId}
                onClick={() => setCsvMenuOpen((prev) => !prev)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
              >
                <span>Импорт / Экспорт CSV</span>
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
                    <span>Импорт из CSV / Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportCsv()}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-zinc-800 hover:bg-zinc-100"
                  >
                    <Download className="h-3.5 w-3.5 text-zinc-500" />
                    <span>Экспорт сделок в CSV</span>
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
              <span>Аналитика</span>
            </button>
          ) : null}

          {canManageSettings ? (
            <button
              type="button"
              disabled={!activePipelineId}
              onClick={() => {
                setSettingsInitialTab("integrations");
                setSettingsOpen(true);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
            >
              <Plug className="h-3.5 w-3.5 text-[#cf0234]" />
              <span>Интеграции</span>
            </button>
          ) : null}

          {canManageSettings || permissions.canManageTeam ? (
            <button
              type="button"
              title="Настройки CRM"
              aria-label="Настройки CRM"
              disabled={!activePipelineId}
              onClick={() => {
                setSettingsInitialTab(canManageSettings ? "pipelines" : "team");
                setSettingsOpen(true);
              }}
              className="grid h-9 w-9 place-items-center rounded-xl border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
            >
              <Settings2 className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      {migrationRequired ? (
        <div className="mt-6 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-[13.5px] text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">
              <span>Требуется применить SQL-миграцию ядра CRM</span>
            </p>
            <p className="mt-1 text-amber-900">
              <span>
                Выполните миграции <code>supabase/migrations/20261220_crm_core_v1.sql</code> –{" "}
                <code>20261222_crm_tasks_team_fields_v3.sql</code> в Supabase SQL Editor и обновите
                страницу.
              </span>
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
          <span>Загружаем CRM…</span>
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
            onOpenDeal={(dealId) => void openDealById(dealId)}
            onCountsChanged={handleTasksCountsChanged}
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
    </div>
  );
}
