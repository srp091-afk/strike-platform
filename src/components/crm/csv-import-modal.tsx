"use client";

import { CheckCircle2, FileSpreadsheet, Loader2, Upload, X } from "lucide-react";
import { useEffect, useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import { mapCsvRowsToImportPayload, parseCsvText, suggestCsvMapping } from "@/lib/crm/csv";
import {
  CRM_CURRENCIES,
  type CrmImportColumnField,
  type CrmImportResult,
  type CrmPipeline,
} from "@/lib/crm/types";

type CsvImportModalProps = {
  pipelines: CrmPipeline[];
  initialPipelineId: string;
  onClose: () => void;
  onImported: () => void;
};

const FIELD_OPTIONS: Array<{ value: CrmImportColumnField; label: string }> = [
  { value: "skip", label: "Пропустить" },
  { value: "name", label: "Имя" },
  { value: "phone", label: "Телефон" },
  { value: "email", label: "Email" },
  { value: "company", label: "Компания" },
  { value: "title", label: "Название сделки" },
  { value: "amount", label: "Сумма" },
  { value: "source", label: "Источник" },
  { value: "notes", label: "Заметка" },
];

export function CsvImportModal({
  pipelines,
  initialPipelineId,
  onClose,
  onImported,
}: CsvImportModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [fileName, setFileName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<number, CrmImportColumnField>>({});
  const [pipelineId, setPipelineId] = useState(initialPipelineId);
  const activePipeline = pipelines.find((p) => p.id === pipelineId) ?? pipelines[0] ?? null;
  const [stageId, setStageId] = useState(
    activePipeline?.stages.find((s) => s.stageType === "active")?.id ??
      activePipeline?.stages[0]?.id ??
      "",
  );
  const [currency, setCurrency] = useState("USD");
  const [draggingOver, setDraggingOver] = useState(false);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<CrmImportResult | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleFile(file: File) {
    setError("");
    setFileName(file.name);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
        const buffer = await file.arrayBuffer();
        const XLSX = await import("xlsx");
        const workbook = XLSX.read(buffer, { type: "array" });
        const firstSheet = workbook.SheetNames[0];
        if (!firstSheet) throw new Error("Файл Excel пуст.");
        const sheet = workbook.Sheets[firstSheet]!;
        const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
        const cleanRows = matrix
          .map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? "").trim()) : []))
          .filter((row) => row.some((cell) => cell.length > 0));
        if (cleanRows.length < 2) {
          throw new Error("В файле должно быть минимум 2 строки (заголовки и данные).");
        }
        const parsedHeaders = cleanRows[0]!.map((h, i) => h || `Колонка ${i + 1}`);
        setHeaders(parsedHeaders);
        setRows(cleanRows.slice(1));
        setMapping(suggestCsvMapping(parsedHeaders));
        setStep(2);
        return;
      }

      const text = await file.text();
      const parsed = parseCsvText(text);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        throw new Error("Не удалось найти строки с данными в файле.");
      }
      setHeaders(parsed.headers);
      setRows(parsed.rows);
      setMapping(suggestCsvMapping(parsed.headers));
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось прочитать файл.");
    }
  }

  async function runImport() {
    if (importing) return;
    setError("");
    const payloadRows = mapCsvRowsToImportPayload(rows, mapping);
    if (payloadRows.length === 0) {
      setError("Назначьте хотя бы одну колонку (Имя, Телефон, Email или Название сделки).");
      return;
    }

    setImporting(true);
    try {
      const res = await crmFetch<CrmImportResult>("/api/crm/deals/import", {
        method: "POST",
        body: JSON.stringify({
          pipelineId,
          stageId,
          currency,
          rows: payloadRows,
        }),
      });
      setResult(res);
      setStep(3);
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка при импорте.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Закрыть"
        className="absolute inset-0 bg-zinc-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="studio-ink relative flex max-h-[90vh] w-full max-w-[780px] flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-zinc-950 shadow-2xl">
        <header className="flex items-center justify-between border-b border-zinc-200/80 px-6 py-4">
          <div>
            <h2 className="text-[18px] font-semibold tracking-tight text-zinc-950">
              <span>Импорт сделок и контактов</span>
            </h2>
            <p className="mt-0.5 text-[12.5px] text-zinc-500">
              <span>Шаг {step} из 3 · Поддержка CSV (UTF-8) и Excel (.xlsx)</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-6">
          {step === 1 ? (
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingOver(true);
              }}
              onDragLeave={() => setDraggingOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDraggingOver(false);
                const file = e.dataTransfer.files[0];
                if (file) void handleFile(file);
              }}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-16 text-center transition-colors ${
                draggingOver
                  ? "border-[#cf0234] bg-rose-50/40"
                  : "border-zinc-200 bg-zinc-50/50 hover:border-zinc-300"
              }`}
            >
              <Upload className="h-7 w-7 text-zinc-400" />
              <p className="mt-3 text-[14px] font-medium text-zinc-900">
                <span>Перетащите .csv или .xlsx файл сюда</span>
              </p>
              <p className="mt-1 text-[12.5px] text-zinc-500">
                <span>Или нажмите, чтобы выбрать файл с компьютера</span>
              </p>
              <input
                type="file"
                accept=".csv,.txt,.xlsx,.xls"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFile(file);
                }}
              />
            </label>
          ) : null}

          {step === 2 ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/60 px-4 py-3">
                <div className="flex items-center gap-2 text-[13px] font-medium text-zinc-800">
                  <FileSpreadsheet className="h-4 w-4 text-zinc-500" />
                  <span>{fileName}</span>
                  <span className="text-zinc-400">· {rows.length} строк</span>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-[12.5px] font-medium text-[#cf0234] hover:underline"
                >
                  <span>Выбрать другой файл</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[12px] font-medium text-zinc-600">
                    <span>Целевая воронка</span>
                  </label>
                  <select
                    value={pipelineId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setPipelineId(nextId);
                      const nextPipe = pipelines.find((p) => p.id === nextId);
                      const firstStage =
                        nextPipe?.stages.find((s) => s.stageType === "active") ?? nextPipe?.stages[0];
                      setStageId(firstStage?.id ?? "");
                    }}
                    className="mt-1 h-9 w-full rounded-xl border border-zinc-200 bg-white px-2.5 text-[13px] outline-none"
                  >
                    {pipelines.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-zinc-600">
                    <span>Начальный этап</span>
                  </label>
                  <select
                    value={stageId}
                    onChange={(e) => setStageId(e.target.value)}
                    className="mt-1 h-9 w-full rounded-xl border border-zinc-200 bg-white px-2.5 text-[13px] outline-none"
                  >
                    {(activePipeline?.stages ?? []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-zinc-600">
                    <span>Валюта сумм</span>
                  </label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="mt-1 h-9 w-full rounded-xl border border-zinc-200 bg-white px-2.5 text-[13px] outline-none"
                  >
                    {CRM_CURRENCIES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
                  <span>Сопоставление колонок и превью (первые 5 строк)</span>
                </h3>
                <div className="mt-2.5 overflow-x-auto rounded-xl border border-zinc-200/80">
                  <table className="w-full text-left text-[12.5px]">
                    <thead className="border-b border-zinc-200/80 bg-zinc-50">
                      <tr>
                        {headers.map((header, idx) => (
                          <th key={idx} className="min-w-[140px] p-2.5 align-top font-medium">
                            <p className="truncate text-[11.5px] text-zinc-500">{header}</p>
                            <select
                              value={mapping[idx] ?? "skip"}
                              onChange={(e) =>
                                setMapping((prev) => ({
                                  ...prev,
                                  [idx]: e.target.value as CrmImportColumnField,
                                }))
                              }
                              className="mt-1.5 h-8 w-full rounded-lg border border-zinc-200 bg-white px-2 text-[12px] font-medium text-zinc-900 outline-none"
                            >
                              {FIELD_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, 5).map((row, rIdx) => (
                        <tr key={rIdx} className="border-t border-zinc-100">
                          {headers.map((_, cIdx) => (
                            <td key={cIdx} className="max-w-[180px] truncate px-2.5 py-2 text-zinc-700">
                              {row[cIdx] ?? ""}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {step === 3 && result ? (
            <div className="py-6 text-center">
              <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-600" />
              <h3 className="mt-3 text-[17px] font-semibold text-zinc-950">
                <span>Импорт завершён</span>
              </h3>
              <div className="mx-auto mt-5 grid max-w-[460px] grid-cols-3 gap-3">
                <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 p-3">
                  <p className="text-[20px] font-semibold text-zinc-950">{result.created}</p>
                  <p className="text-[11.5px] text-zinc-500">Создано сделок</p>
                </div>
                <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 p-3">
                  <p className="text-[20px] font-semibold text-zinc-950">
                    {result.contactsCreated + result.contactsLinked}
                  </p>
                  <p className="text-[11.5px] text-zinc-500">Привязано контактов</p>
                </div>
                <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 p-3">
                  <p className="text-[20px] font-semibold text-zinc-950">{result.skipped}</p>
                  <p className="text-[11.5px] text-zinc-500">Пропущено</p>
                </div>
              </div>
              {result.errors.length > 0 ? (
                <div className="mx-auto mt-4 max-w-[520px] rounded-xl border border-rose-200 bg-rose-50 p-3 text-left text-[12px] text-[#cf0234]">
                  {result.errors.map((err, i) => (
                    <p key={i}>{err}</p>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {error ? <p className="mt-4 text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-zinc-200/80 px-6 py-4">
          {step === 2 ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="h-9 rounded-xl border border-zinc-200 bg-white px-4 text-[13px] font-medium text-zinc-700"
              >
                <span>Отмена</span>
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={() => void runImport()}
                className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#cf0234] px-4 text-[13px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-60"
              >
                {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>Импортировать ({rows.length})</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl bg-zinc-900 px-4 text-[13px] font-medium text-white"
            >
              <span>Готово</span>
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
