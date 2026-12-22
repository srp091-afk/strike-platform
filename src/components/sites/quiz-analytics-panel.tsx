"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Globe,
  Loader2,
  Monitor,
  Smartphone,
  Sparkles,
  Users,
} from "lucide-react";

import { toast } from "@/components/ui/toaster";
import { copyText } from "@/lib/sites/public-url";
import {
  ANALYTICS_DIRECT_UTM,
  formatDurationRu,
  type AnalyticsDeviceFilter,
  type AnalyticsPeriod,
  type QuestionAnswerDistribution,
  type QuizAnalyticsReport,
} from "@/lib/sites/quiz-analytics";

type ApiReport = QuizAnalyticsReport & { migrationPending?: boolean };

const PERIOD_OPTIONS: Array<{ id: Exclude<AnalyticsPeriod, "day">; label: string }> = [
  { id: "today", label: "Сегодня" },
  { id: "7d", label: "7 дней" },
  { id: "30d", label: "30 дней" },
  { id: "all", label: "Всё время" },
];

const DEVICE_OPTIONS: Array<{ id: AnalyticsDeviceFilter; label: string }> = [
  { id: "all", label: "Все" },
  { id: "mobile", label: "Мобильные" },
  { id: "desktop", label: "Десктоп" },
];

function localTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function formatReadableDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  try {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(dt);
  } catch {
    return iso;
  }
}

export function QuizAnalyticsPanel({
  siteId,
  publicUrl,
  isPublished,
  onOpenStep,
}: {
  siteId: string;
  publicUrl: string;
  isPublished: boolean;
  onOpenStep: (stepScreen: string) => void;
}) {
  const todayIso = useMemo(() => localTodayIso(), []);
  const tz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  const [period, setPeriod] = useState<AnalyticsPeriod>("7d");
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);
  const [device, setDevice] = useState<AnalyticsDeviceFilter>("all");
  const [utmSource, setUtmSource] = useState<string>("all");
  const [report, setReport] = useState<ApiReport | null>(null);
  const [resolvedKey, setResolvedKey] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [copied, setCopied] = useState<boolean>(false);
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);

  const requestKey = useMemo(() => {
    const params = new URLSearchParams();
    params.set("period", period);
    if (period === "day") params.set("date", selectedDate);
    params.set("tz", tz);
    params.set("device", device);
    if (utmSource !== "all") params.set("utmSource", utmSource);
    return `${siteId}?${params.toString()}`;
  }, [siteId, period, selectedDate, tz, device, utmSource]);

  const loading = resolvedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const query = requestKey.split("?")[1] ?? "";
        const response = await fetch(`/api/sites/${siteId}/analytics?${query}`, {
          cache: "no-store",
        });
        const payload = (await response.json().catch(() => null)) as (ApiReport & { error?: string }) | null;
        if (cancelled) return;
        if (!response.ok || !payload || !payload.kpis) {
          setError(payload?.error || "Не удалось загрузить аналитику.");
          setResolvedKey(requestKey);
          return;
        }
        setError("");
        setReport(payload);
        setResolvedKey(requestKey);
      } catch {
        if (cancelled) return;
        setError("Ошибка сети при загрузке аналитики.");
        setResolvedKey(requestKey);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [requestKey, siteId]);

  const activeDayIso = period === "day" ? selectedDate : todayIso;
  const canStepForward = activeDayIso < todayIso;

  function pickDate(nextDate: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
    const clamped = nextDate > todayIso ? todayIso : nextDate;
    setSelectedDate(clamped);
    setPeriod("day");
  }

  function stepDay(delta: -1 | 1) {
    const base = period === "day" ? selectedDate : todayIso;
    const next = shiftIsoDate(base, delta);
    if (next > todayIso) return;
    setSelectedDate(next);
    setPeriod("day");
  }

  async function handleCopyUrl() {
    if (!publicUrl) return;
    const ok = await copyText(publicUrl);
    if (ok) {
      setCopied(true);
      toast.success("Ссылка на квиз скопирована");
      window.setTimeout(() => setCopied(false), 2000);
    }
  }

  const answerByStep = useMemo(() => {
    const map = new Map<string, QuestionAnswerDistribution>();
    for (const item of report?.answerDistributions ?? []) {
      map.set(item.stepId, item);
    }
    return map;
  }, [report]);

  const maxTimelineVisits = useMemo(() => {
    const values = (report?.timeline ?? []).map((pt) => pt.visits);
    return Math.max(1, ...values);
  }, [report]);

  const hasFilters = period !== "all" || device !== "all" || utmSource !== "all";
  const isEmpty = !loading && !error && report && report.kpis.visits === 0;

  return (
    <div className="mx-auto w-full max-w-4xl px-5 py-7">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-neutral-900">
            <span>Аналитика воронки</span>
          </h2>
          <p className="mt-0.5 text-[13px] text-neutral-500">
            <span>
              {period === "day"
                ? `Данные за ${formatReadableDate(selectedDate)} · уникальные сессии (${tz})`
                : `Уникальные сессии без дублей «Назад / Далее» · ${tz}`}
            </span>
          </p>
        </div>
        {!isPublished ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-[11.5px] font-medium text-amber-800">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            <span>Квиз ещё не опубликован — события начнут собираться после публикации</span>
          </span>
        ) : null}
      </div>

      {/* Filters Bar */}
      <div className="mb-5 flex flex-wrap items-center gap-2.5 rounded-2xl border border-neutral-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
        <div className="inline-flex flex-wrap items-center rounded-xl bg-neutral-100 p-0.5">
          {PERIOD_OPTIONS.map((item) => {
            const active = period === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setPeriod(item.id);
                  if (item.id === "today") setSelectedDate(todayIso);
                }}
                className={`cursor-pointer whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs transition ${
                  active
                    ? "bg-white font-semibold text-neutral-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-neutral-500 hover:text-neutral-900"
                }`}
              >
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Specific day picker with prev/next arrows */}
        <div
          className={`inline-flex h-8 items-center overflow-hidden rounded-xl border bg-white transition ${
            period === "day"
              ? "border-[#cf0234]/50 ring-2 ring-[#cf0234]/10"
              : "border-neutral-200"
          }`}
        >
          <button
            type="button"
            aria-label="Предыдущий день"
            title="Предыдущий день"
            onClick={() => stepDay(-1)}
            className="grid h-full w-7 shrink-0 cursor-pointer place-items-center text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <label className="relative flex h-full cursor-pointer items-center gap-1.5 px-2 text-xs text-neutral-800">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
            <input
              type="date"
              aria-label="Выбрать конкретный день"
              max={todayIso}
              value={activeDayIso}
              onChange={(event) => pickDate(event.target.value)}
              className="studio-plain h-full w-[114px] cursor-pointer bg-transparent text-xs font-medium text-neutral-800 outline-none"
            />
          </label>
          <button
            type="button"
            aria-label="Следующий день"
            title="Следующий день"
            disabled={!canStepForward}
            onClick={() => stepDay(1)}
            className="grid h-full w-7 shrink-0 cursor-pointer place-items-center text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="inline-flex items-center rounded-xl bg-neutral-100 p-0.5">
          {DEVICE_OPTIONS.map((item) => {
            const active = device === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setDevice(item.id)}
                className={`cursor-pointer whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs transition ${
                  active
                    ? "bg-white font-semibold text-neutral-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-neutral-500 hover:text-neutral-900"
                }`}
              >
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="relative ml-auto min-w-[150px]">
          <select
            aria-label="Фильтр по UTM-источнику"
            value={utmSource}
            onChange={(event) => setUtmSource(event.target.value)}
            className="h-8 w-full cursor-pointer appearance-none rounded-xl border border-neutral-200 bg-white pl-2.5 pr-7 text-xs font-medium text-neutral-700 outline-none transition hover:border-neutral-300 focus:border-neutral-400"
          >
            <option value="all">Все источники</option>
            <option value={ANALYTICS_DIRECT_UTM}>Прямой заход (без UTM)</option>
            {(report?.availableUtmSources ?? []).map((src) => (
              <option key={src} value={src}>
                {src}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
        </div>
      </div>

      {report?.migrationPending ? (
        <div className="mb-5 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">Доступны базовые события (ожидается SQL-миграция)</p>
            <p className="mt-0.5 text-amber-800">
              Примените миграцию <code className="rounded bg-amber-100 px-1 py-0.5">20261222_quiz_funnel_analytics.sql</code> в Supabase SQL Editor, чтобы включить пошаговый трекинг вопросов, ответы, устройства, UTM-метки и время прохождения.
            </p>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-4 text-sm text-[#b91c1c]">
          <p>{error}</p>
        </div>
      ) : loading && !report ? (
        <div className="flex min-h-[260px] flex-col items-center justify-center gap-2 rounded-2xl border border-neutral-200/80 bg-white">
          <Loader2 className="h-5 w-5 animate-spin text-neutral-400" />
          <span className="text-xs text-neutral-500">Загружаем аналитику…</span>
        </div>
      ) : isEmpty ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-neutral-200 bg-white px-6 py-14 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-neutral-100 text-neutral-500">
            <BarChart3 className="h-5 w-5" />
          </span>
          <h3 className="mt-4 text-base font-semibold text-neutral-900">
            <span>
              {period === "day"
                ? `За ${formatReadableDate(selectedDate)} визитов не было`
                : "За выбранный период пока нет данных"}
            </span>
          </h3>
          <p className="mt-1.5 max-w-md text-[13px] leading-5 text-neutral-500">
            <span>
              Попробуйте выбрать другой период или поделитесь ссылкой на опубликованный квиз, чтобы увидеть воронку по шагам.
            </span>
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {hasFilters ? (
              <button
                type="button"
                onClick={() => {
                  setPeriod("all");
                  setDevice("all");
                  setUtmSource("all");
                }}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-neutral-900 px-3.5 text-xs font-medium text-white transition hover:bg-neutral-800"
              >
                <span>Показать за всё время</span>
              </button>
            ) : null}
            {publicUrl ? (
              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-neutral-200 bg-white px-3.5 text-xs font-medium text-neutral-800 transition hover:bg-neutral-50"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 text-neutral-500" />}
                <span>{copied ? "Скопировано ✓" : "Скопировать ссылку"}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : report ? (
        <div className={`grid gap-5 transition-opacity ${loading ? "opacity-60" : "opacity-100"}`}>
          {/* KPI strip (5 compact cards) */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <KpiCard
              icon={<Users className="h-3.5 w-3.5" />}
              label="Визиты"
              value={String(report.kpis.visits)}
              hint="уник. сессий"
            />
            <KpiCard
              icon={<Sparkles className="h-3.5 w-3.5" />}
              label="Начали квиз"
              value={String(report.kpis.quizStarts)}
              hint={`${report.kpis.quizStartRate}% от старта`}
            />
            <KpiCard
              icon={<ArrowRight className="h-3.5 w-3.5" />}
              label="До контактов"
              value={String(report.kpis.contactViews)}
              hint={`${report.kpis.contactRate}% от старта`}
            />
            <KpiCard
              icon={<Check className="h-3.5 w-3.5" />}
              label="Заявки"
              value={String(report.kpis.leads)}
              hint={`CR ${report.kpis.conversionRate}%`}
              accent
            />
            <KpiCard
              icon={<Clock className="h-3.5 w-3.5" />}
              label="Среднее время"
              value={formatDurationRu(report.kpis.avgCompletionMs)}
              hint={
                report.kpis.medianCompletionMs
                  ? `медиана ${formatDurationRu(report.kpis.medianCompletionMs)}`
                  : "до заявки"
              }
            />
          </div>

          {/* Main block: Step-by-step funnel */}
          <section className="overflow-hidden rounded-2xl border border-neutral-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 px-5 py-3.5">
              <div>
                <h3 className="text-[14.5px] font-semibold text-neutral-900">
                  <span>Пошаговая воронка</span>
                </h3>
                <p className="text-xs text-neutral-500">
                  <span>Нажмите на вопрос, чтобы раскрыть распределение ответов</span>
                </p>
              </div>
              {report.bottleneck ? (
                <button
                  type="button"
                  onClick={() => onOpenStep(report.bottleneck!.editorScreen)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#fecaca] bg-[#fef2f2] px-3 py-1 text-[11.5px] font-medium text-[#cf0234] transition hover:bg-[#fee2e2]"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{`Главный отвал: ${report.bottleneck.label} (−${report.bottleneck.dropOffRate}%)`}</span>
                </button>
              ) : null}
            </div>

            <div className="divide-y divide-neutral-100">
              {report.funnel.map((step, index) => {
                const dist = step.kind === "question" ? answerByStep.get(step.stepId) : undefined;
                const isExpanded = expandedStepId === step.stepId;
                const barWidth = Math.max(step.sessions > 0 ? 3 : 0, Math.min(100, step.conversionFromStart));
                const badgeText =
                  step.kind === "start"
                    ? "СТАРТ"
                    : step.kind === "preloader"
                      ? "РАСЧЁТ"
                      : step.kind === "contact"
                        ? "ФОРМА"
                        : step.kind === "lead_submit"
                          ? "ЛИД"
                          : `В${step.questionNumber ?? index}`;

                return (
                  <div
                    key={step.key}
                    className={`px-5 py-3.5 transition ${
                      step.isBottleneck ? "bg-[#fff8f8]" : "hover:bg-neutral-50/60"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span
                          className={`inline-flex h-6 min-w-[44px] shrink-0 items-center justify-center rounded-md px-1.5 text-[10px] font-semibold tracking-wide ${
                            step.isBottleneck
                              ? "bg-[#fee2e2] text-[#cf0234]"
                              : step.kind === "lead_submit"
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-neutral-100 text-neutral-600"
                          }`}
                        >
                          {badgeText}
                        </span>
                        {dist ? (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedStepId((curr) => (curr === step.stepId ? null : step.stepId))
                            }
                            className="flex min-w-0 cursor-pointer items-center gap-1.5 text-left text-[13.5px] font-medium text-neutral-900 hover:text-black"
                          >
                            <span className="truncate">{step.label}</span>
                            <ChevronDown
                              className={`h-3.5 w-3.5 shrink-0 text-neutral-400 transition-transform ${
                                isExpanded ? "rotate-180" : ""
                              }`}
                            />
                          </button>
                        ) : (
                          <span className="truncate text-[13.5px] font-medium text-neutral-900">
                            {step.label}
                          </span>
                        )}
                        {step.isBottleneck ? (
                          <span className="inline-flex shrink-0 items-center rounded-full bg-[#cf0234] px-2 py-0.5 text-[10px] font-semibold text-white">
                            Главный отвал
                          </span>
                        ) : null}
                      </div>

                      <div className="flex shrink-0 items-center gap-2.5 text-xs tabular-nums">
                        {step.kind !== "lead_submit" && step.dropOffCount > 0 ? (
                          <span
                            title={`Из ${step.sessions} чел. на этом шаге не перешли дальше ${step.dropOffCount} (${step.dropOffRate}%)`}
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              step.isBottleneck || step.dropOffRate >= 40
                                ? "bg-[#fee2e2] text-[#cf0234]"
                                : "bg-neutral-100 text-neutral-600"
                            }`}
                          >
                            {`ушло −${step.dropOffRate}% (${step.dropOffCount})`}
                          </span>
                        ) : null}
                        <span className="font-semibold text-neutral-900">{step.sessions}</span>
                        <span className="w-12 text-right text-neutral-500">{`${step.conversionFromStart}%`}</span>
                        {step.isBottleneck ? (
                          <button
                            type="button"
                            onClick={() => onOpenStep(step.editorScreen)}
                            className="ml-1 inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-[#fecaca] bg-white px-2 text-[11px] font-medium text-[#cf0234] transition hover:bg-[#fef2f2]"
                          >
                            <span>Изменить шаг</span>
                          </button>
                        ) : null}
                      </div>
                    </div>

                    <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-neutral-100">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          step.kind === "lead_submit"
                            ? "bg-emerald-500"
                            : step.isBottleneck
                              ? "bg-[#cf0234]"
                              : "bg-neutral-900"
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>

                    {dist && isExpanded ? (
                      <div className="mt-3 rounded-xl border border-neutral-200/70 bg-neutral-50/70 p-3">
                        <AnswerBars distribution={dist} />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Activity chart */}
          <section className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[14.5px] font-semibold text-neutral-900">
                  <span>
                    {report.granularity === "hour"
                      ? `Активность по часам${report.date ? ` (${formatReadableDate(report.date)})` : ""}`
                      : "Динамика по дням"}
                  </span>
                </h3>
                <p className="text-xs text-neutral-500">
                  <span>Тёмные столбцы — визиты, зелёные — заявки</span>
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-neutral-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-xs bg-neutral-900" />
                  <span>Визиты</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-xs bg-emerald-500" />
                  <span>Заявки</span>
                </span>
              </div>
            </div>

            {report.timeline.length === 0 ? (
              <p className="py-6 text-center text-xs text-neutral-400">Нет точек для отображения</p>
            ) : (
              <div className="flex h-36 items-end gap-1 overflow-x-auto pb-1">
                {report.timeline.map((point, idx) => {
                  const vHeight = point.visits > 0 ? Math.max(8, Math.round((point.visits / maxTimelineVisits) * 100)) : 2;
                  const lHeight = point.leads > 0 ? Math.max(6, Math.round((point.leads / maxTimelineVisits) * 100)) : 0;
                  const showLabel =
                    report.timeline.length <= 14 ||
                    (report.granularity === "hour" ? idx % 3 === 0 : idx % Math.ceil(report.timeline.length / 10) === 0);
                  return (
                    <div
                      key={point.key}
                      title={`${point.label}: ${point.visits} виз. / ${point.leads} заяв.`}
                      className="group flex h-full min-w-[14px] flex-1 flex-col items-center justify-end gap-1"
                    >
                      <div className="flex h-full w-full items-end justify-center gap-[2px]">
                        <span
                          className={`w-full max-w-[14px] rounded-t-sm transition ${
                            point.visits > 0 ? "bg-neutral-900 group-hover:bg-neutral-700" : "bg-neutral-100"
                          }`}
                          style={{ height: `${vHeight}%` }}
                        />
                        {lHeight > 0 ? (
                          <span
                            className="w-full max-w-[10px] rounded-t-sm bg-emerald-500 transition group-hover:bg-emerald-600"
                            style={{ height: `${lHeight}%` }}
                          />
                        ) : null}
                      </div>
                      <span className="h-3.5 text-[10px] tabular-nums text-neutral-400">
                        {showLabel ? (report.granularity === "hour" ? point.key : point.label) : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Breakdowns: Devices & UTM */}
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <section className="overflow-hidden rounded-2xl border border-neutral-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
              <div className="border-b border-neutral-100 px-5 py-3.5">
                <h3 className="text-[14.5px] font-semibold text-neutral-900">Устройства</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-neutral-100 text-[11px] font-medium text-neutral-400">
                      <th className="px-5 py-2.5">Устройство</th>
                      <th className="px-3 py-2.5 text-right">Визиты</th>
                      <th className="px-3 py-2.5 text-right">Контакты</th>
                      <th className="px-3 py-2.5 text-right">Заявки</th>
                      <th className="px-5 py-2.5 text-right">CR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {report.devices.map((row) => (
                      <tr key={row.device} className="text-neutral-700">
                        <td className="px-5 py-2.5">
                          <span className="inline-flex items-center gap-2 font-medium text-neutral-900">
                            {row.device === "mobile" ? (
                              <Smartphone className="h-3.5 w-3.5 text-neutral-400" />
                            ) : row.device === "desktop" ? (
                              <Monitor className="h-3.5 w-3.5 text-neutral-400" />
                            ) : (
                              <Globe className="h-3.5 w-3.5 text-neutral-400" />
                            )}
                            <span>
                              {row.device === "mobile"
                                ? "Мобильные"
                                : row.device === "desktop"
                                  ? "Десктоп"
                                  : "Не определено"}
                            </span>
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{row.visits}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{row.contactViews}</td>
                        <td className="px-3 py-2.5 text-right font-medium tabular-nums text-neutral-900">{row.leads}</td>
                        <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-emerald-700">{`${row.conversionRate}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="overflow-hidden rounded-2xl border border-neutral-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
              <div className="border-b border-neutral-100 px-5 py-3.5">
                <h3 className="text-[14.5px] font-semibold text-neutral-900">UTM-источники</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-neutral-100 text-[11px] font-medium text-neutral-400">
                      <th className="px-5 py-2.5">Источник / кампания</th>
                      <th className="px-3 py-2.5 text-right">Визиты</th>
                      <th className="px-3 py-2.5 text-right">Заявки</th>
                      <th className="px-5 py-2.5 text-right">CR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {report.utmSources.map((row, idx) => (
                      <tr key={`${row.utmSource}-${row.utmCampaign}-${idx}`} className="text-neutral-700">
                        <td className="px-5 py-2.5">
                          <span className="block max-w-[200px] truncate font-medium text-neutral-900">
                            {row.utmSource || "Прямой заход"}
                          </span>
                          {row.utmCampaign ? (
                            <span className="block max-w-[200px] truncate text-[11px] text-neutral-400">
                              {row.utmCampaign}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{row.visits}</td>
                        <td className="px-3 py-2.5 text-right font-medium tabular-nums text-neutral-900">{row.leads}</td>
                        <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-emerald-700">{`${row.conversionRate}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {/* Answer distributions */}
          {report.answerDistributions.length > 0 ? (
            <section className="overflow-hidden rounded-2xl border border-neutral-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
              <div className="border-b border-neutral-100 px-5 py-3.5">
                <h3 className="text-[14.5px] font-semibold text-neutral-900">Распределение ответов</h3>
                <p className="text-xs text-neutral-500">
                  Популярность вариантов среди уникальных пользователей, ответивших на вопрос
                </p>
              </div>
              <div className="divide-y divide-neutral-100">
                {report.answerDistributions.map((dist) => (
                  <div key={dist.stepId} className="px-5 py-4">
                    <div className="mb-2.5 flex items-center justify-between gap-2">
                      <p className="min-w-0 truncate text-[13px] font-semibold text-neutral-900">
                        <span className="mr-2 text-[11px] font-medium text-neutral-400">
                          {String(dist.orderIndex + 1).padStart(2, "0")}
                        </span>
                        <span>{dist.title}</span>
                      </p>
                      <span className="shrink-0 text-[11px] tabular-nums text-neutral-500">
                        {`ответов: ${dist.answeredSessions}`}
                      </span>
                    </div>
                    <AnswerBars distribution={dist} />
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function KpiCard({
  icon,
  label,
  value,
  hint,
  accent = false,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-neutral-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
      <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-neutral-500">
        <span className={accent ? "text-[#cf0234]" : "text-neutral-400"}>{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <p className={`mt-2 text-xl font-semibold tracking-tight tabular-nums ${accent ? "text-[#cf0234]" : "text-neutral-900"}`}>
        {value}
      </p>
      <p className="mt-0.5 truncate text-[11px] text-neutral-400">{hint}</p>
    </div>
  );
}

function AnswerBars({ distribution }: { distribution: QuestionAnswerDistribution }) {
  if (distribution.options.length === 0) {
    return <p className="text-xs text-neutral-400">Свободный ответ — пока нет данных.</p>;
  }
  return (
    <div className="grid gap-2">
      {distribution.options.map((option) => (
        <div key={option.id} className="grid gap-1">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="min-w-0 truncate text-neutral-700">{option.label}</span>
            <span className="shrink-0 tabular-nums text-neutral-500">
              <strong className="font-semibold text-neutral-900">{option.count}</strong>
              {` · ${option.share}%`}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
            <div
              className="h-full rounded-full bg-neutral-800 transition-all duration-300"
              style={{ width: `${option.count > 0 ? Math.max(2, Math.min(100, option.share)) : 0}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
