"use client";

import { AlertTriangle, ChevronDown, Download, Loader2, Plus, Settings2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { ContactsView } from "@/components/crm/contacts-view";
import { CrmApiError, crmDownloadCsv, crmFetch } from "@/components/crm/crm-api";
import { CsvImportModal } from "@/components/crm/csv-import-modal";
import { DealsView, type DealsFilterSnapshot } from "@/components/crm/deals-view";
import { NewDealModal } from "@/components/crm/new-deal-modal";
import { PipelineSettingsModal } from "@/components/crm/pipeline-settings-modal";
import type { CrmPipeline } from "@/lib/crm/types";

type CrmTab = "deals" | "contacts";

export function CrmShell({ viewerId }: { viewerId: string }) {
  const [tab, setTab] = useState<CrmTab>("deals");
  const [pipelines, setPipelines] = useState<CrmPipeline[]>([]);
  const [activePipelineId, setActivePipelineId] = useState("");
  const [loadingPipelines, setLoadingPipelines] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [error, setError] = useState("");

  const [refreshNonce, setRefreshNonce] = useState(0);
  const [newDealStageId, setNewDealStageId] = useState<string | null | undefined>(undefined);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [csvMenuOpen, setCsvMenuOpen] = useState(false);
  const csvMenuRef = useRef<HTMLDivElement | null>(null);

  const filtersRef = useRef<DealsFilterSnapshot>({
    pipelineId: "",
    q: "",
    source: "",
    dateFrom: "",
  });

  useEffect(() => {
    let cancelled = false;
    void crmFetch<{ pipelines: CrmPipeline[]; defaultPipelineId: string }>("/api/crm/pipelines")
      .then((res) => {
        if (cancelled) return;
        setPipelines(res.pipelines);
        setActivePipelineId((curr) =>
          curr && res.pipelines.some((p) => p.id === curr)
            ? curr
            : res.defaultPipelineId || res.pipelines[0]?.id || "",
        );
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

  return (
    <div className="studio-ink mx-auto w-full max-w-[1440px] px-6 pb-16 pt-7 text-zinc-950">
      {/* Верхняя навигация CRM */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200/80 pb-4">
        <div className="flex flex-wrap items-center gap-6">
          <h1 className="text-[28px] font-semibold tracking-tight text-zinc-950">
            <span>CRM</span>
          </h1>

          {/* Вкладки: готова под добавление 3-й вкладки «Задачи» в Фазе 3 */}
          <nav aria-label="Разделы CRM" className="flex items-center gap-1 rounded-xl bg-zinc-100 p-1">
            {(
              [
                ["deals", "Сделки"],
                ["contacts", "Контакты"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`rounded-[9px] px-3.5 py-1.5 text-[13px] transition-colors ${
                  tab === id
                    ? "bg-white font-medium text-zinc-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                <span>{label}</span>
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

          <button
            type="button"
            title="Настройка воронок"
            aria-label="Настройка воронок"
            disabled={!activePipelineId}
            onClick={() => setSettingsOpen(true)}
            className="grid h-9 w-9 place-items-center rounded-xl border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
          >
            <Settings2 className="h-4 w-4" />
          </button>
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
                Выполните файл <code>supabase/migrations/20261220_crm_core_v1.sql</code> в Supabase
                SQL Editor и обновите страницу.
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
          <span>Загружаем воронки CRM…</span>
        </div>
      ) : null}

      {!loadingPipelines && !migrationRequired && pipelines.length > 0 ? (
        tab === "deals" ? (
          <DealsView
            viewerId={viewerId}
            pipelines={pipelines}
            activePipelineId={activePipelineId}
            refreshNonce={refreshNonce}
            onSelectPipeline={(id) => setActivePipelineId(id)}
            onQuickCreateDeal={(stageId) => setNewDealStageId(stageId ?? null)}
            onFiltersChange={handleFiltersChange}
          />
        ) : (
          <ContactsView />
        )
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
        <PipelineSettingsModal
          pipelines={pipelines}
          activePipelineId={activePipelineId}
          onClose={() => setSettingsOpen(false)}
          onPipelinesChanged={(nextPipelines, preferredId) => {
            setPipelines(nextPipelines);
            if (preferredId) setActivePipelineId(preferredId);
            setRefreshNonce((n) => n + 1);
          }}
        />
      ) : null}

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
