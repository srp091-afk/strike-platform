import type { QuizSchema } from "@/lib/sites/quiz-schema";

export type AnalyticsPeriod = "today" | "7d" | "30d" | "all" | "day";
export type AnalyticsDeviceFilter = "all" | "mobile" | "desktop";
export type AnalyticsGranularity = "hour" | "day";

export const ANALYTICS_DIRECT_UTM = "__direct__";
export const ANALYTICS_MAX_COMPLETION_MS = 30 * 60 * 1000;

export const ALLOWED_SITE_EVENT_TYPES = [
  "view",
  "start_view",
  "quiz_start",
  "step_view",
  "step_answer",
  "step_complete",
  "preloader_view",
  "contact_view",
  "lead_submit",
] as const;

export type SiteEventType = (typeof ALLOWED_SITE_EVENT_TYPES)[number];

export type RawSiteEvent = {
  id?: string | null;
  event_type: string;
  step_id?: string | null;
  step_index?: number | null;
  session_id?: string | null;
  device_type?: string | null;
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
};

export type FunnelStepKind = "start" | "quiz_start" | "question" | "preloader" | "contact" | "lead_submit";

export type FunnelStepMetric = {
  key: string;
  kind: FunnelStepKind;
  stepId: string;
  editorScreen: string;
  label: string;
  orderIndex: number;
  questionNumber?: number;
  sessions: number;
  conversionFromStart: number;
  conversionFromPrev: number;
  dropOffCount: number;
  dropOffRate: number;
  isBottleneck: boolean;
};

export type AnswerOptionStat = {
  id: string;
  label: string;
  count: number;
  share: number;
};

export type QuestionAnswerDistribution = {
  stepId: string;
  orderIndex: number;
  title: string;
  type: string;
  answeredSessions: number;
  options: AnswerOptionStat[];
};

export type DeviceSliceMetric = {
  device: "mobile" | "desktop" | "unknown";
  visits: number;
  contactViews: number;
  leads: number;
  conversionRate: number;
};

export type UtmSliceMetric = {
  utmSource: string;
  utmCampaign: string;
  visits: number;
  leads: number;
  conversionRate: number;
};

export type TimelinePoint = {
  key: string;
  label: string;
  visits: number;
  leads: number;
};

export type AnalyticsBottleneck = {
  stepKey: string;
  stepId: string;
  editorScreen: string;
  label: string;
  dropOffCount: number;
  dropOffRate: number;
  fromSessions: number;
  toSessions: number;
  nextLabel: string;
};

export type QuizAnalyticsReport = {
  period: AnalyticsPeriod;
  date: string | null;
  tz: string;
  granularity: AnalyticsGranularity;
  rangeStartIso: string | null;
  rangeEndIso: string | null;
  device: AnalyticsDeviceFilter;
  utmSource: string;
  availableUtmSources: string[];
  kpis: {
    visits: number;
    quizStarts: number;
    quizStartRate: number;
    contactViews: number;
    contactRate: number;
    leads: number;
    conversionRate: number;
    avgCompletionMs: number | null;
    medianCompletionMs: number | null;
  };
  bottleneck: AnalyticsBottleneck | null;
  funnel: FunnelStepMetric[];
  answerDistributions: QuestionAnswerDistribution[];
  devices: DeviceSliceMetric[];
  utmSources: UtmSliceMetric[];
  timeline: TimelinePoint[];
};

const BOT_UA_PATTERN =
  /facebookexternalhit|facebot|whatsapp|telegrambot|slackbot|discordbot|twitterbot|linkedinbot|pinterestbot|googlebot|bingbot|yandexbot|duckduckbot|applebot|headlesschrome|lighthouse|pagespeed|puppeteer|playwright|phantomjs|crawler|crawl|spider|slurp|mediapartners|preview|curl|wget|python-requests|go-http-client|uptime|pingdom|datadog|monitor|semrush|ahrefs|mj12bot|\bbot\b/i;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Detects obvious crawlers, headless renderers, and link-preview bots. */
export function isLikelyBotUserAgent(userAgent?: string | null): boolean {
  if (!userAgent) return false;
  return BOT_UA_PATTERN.test(userAgent);
}

/** Detects browser prefetch / prerender requests that should not be counted as visits. */
export function isPrefetchRequest(headers: {
  purpose?: string | null;
  secPurpose?: string | null;
  xPurpose?: string | null;
  nextRouterPrefetch?: string | null;
}): boolean {
  const values = [
    headers.purpose,
    headers.secPurpose,
    headers.xPurpose,
    headers.nextRouterPrefetch,
  ];
  for (const raw of values) {
    if (!raw) continue;
    if (/prefetch|prerender|preview|^1$/i.test(raw.trim())) return true;
  }
  return false;
}

/** Strict client-side guard to exclude editor previews, iframes, `?preview=1`, and bots. */
export function shouldTrackQuizEvent(input: {
  live: boolean;
  editable: boolean;
  forced: boolean;
  embedded?: boolean;
  inIframe?: boolean;
  search?: string;
  userAgent?: string | null;
}): boolean {
  if (!input.live || input.editable || input.forced || input.embedded || input.inIframe) {
    return false;
  }
  if (input.search) {
    try {
      const params = new URLSearchParams(input.search);
      const previewParam = (params.get("preview") ?? "").trim().toLowerCase();
      if (previewParam === "1" || previewParam === "true") return false;
    } catch {
      // Ignore malformed search strings.
    }
  }
  if (isLikelyBotUserAgent(input.userAgent)) return false;
  return true;
}

/** Validates an IANA timezone string and safely falls back to UTC. */
export function sanitizeTimezone(tz?: string | null): string {
  const candidate = (tz ?? "").trim();
  if (!candidate) return "UTC";
  try {
    Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date(0));
    return candidate;
  } catch {
    return "UTC";
  }
}

export function normalizeAnalyticsPeriod(value?: string | null): AnalyticsPeriod {
  const raw = (value ?? "").trim().toLowerCase();
  if (raw === "today" || raw === "7d" || raw === "30d" || raw === "all" || raw === "day") {
    return raw;
  }
  return "7d";
}

export function normalizeAnalyticsDevice(value?: string | null): AnalyticsDeviceFilter {
  const raw = (value ?? "").trim().toLowerCase();
  if (raw === "mobile" || raw === "desktop") return raw;
  return "all";
}

function getTzParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = Number(part.value);
  }
  return {
    year: map.year ?? date.getUTCFullYear(),
    month: map.month ?? date.getUTCMonth() + 1,
    day: map.day ?? date.getUTCDate(),
    hour: (map.hour ?? date.getUTCHours()) % 24,
    minute: map.minute ?? date.getUTCMinutes(),
    second: map.second ?? date.getUTCSeconds(),
  };
}

/** Formats a Date into `YYYY-MM-DD` in the given IANA timezone. */
export function formatLocalDateKey(date: Date, timeZone: string): string {
  const tz = sanitizeTimezone(timeZone);
  const p = getTzParts(date, tz);
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Returns local hour `0..23` in the given IANA timezone. */
export function formatLocalHour(date: Date, timeZone: string): number {
  const tz = sanitizeTimezone(timeZone);
  return getTzParts(date, tz).hour;
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** Converts a local midnight `YYYY-MM-DD 00:00:00` in `timeZone` to a UTC Date accurately across DST. */
function localMidnightToUtc(dateKey: string, timeZone: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  const targetUtc = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, 0, 0, 0, 0);
  // First guess using offset at targetUtc
  let guess = targetUtc;
  for (let i = 0; i < 2; i += 1) {
    const p = getTzParts(new Date(guess), timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const offsetMs = asUtc - guess;
    guess = targetUtc - offsetMs;
  }
  return new Date(guess);
}

export type ResolvedDateRange = {
  period: AnalyticsPeriod;
  date: string | null;
  tz: string;
  granularity: AnalyticsGranularity;
  startDateKey: string | null;
  endDateKey: string | null;
  startIso: string | null;
  endIso: string | null;
  startMs: number | null;
  endMs: number | null;
};

/** Resolves exact UTC boundaries `[startIso, endIso)` for period/day filtering in the user's timezone. */
export function resolveAnalyticsDateRange(input: {
  period?: string | null;
  date?: string | null;
  tz?: string | null;
  now?: Date;
}): ResolvedDateRange {
  const tz = sanitizeTimezone(input.tz);
  const now = input.now ?? new Date();
  const todayKey = formatLocalDateKey(now, tz);
  let period = normalizeAnalyticsPeriod(input.period);
  const rawDate = (input.date ?? "").trim();
  const validDate = DATE_RE.test(rawDate) ? rawDate : null;

  if (period === "day") {
    const dayKey = validDate ?? todayKey;
    const start = localMidnightToUtc(dayKey, tz);
    const end = localMidnightToUtc(shiftDateKey(dayKey, 1), tz);
    return {
      period,
      date: dayKey,
      tz,
      granularity: "hour",
      startDateKey: dayKey,
      endDateKey: dayKey,
      startIso: start.toISOString(),
      endIso: end.toISOString(),
      startMs: start.getTime(),
      endMs: end.getTime(),
    };
  }

  if (period === "today") {
    const start = localMidnightToUtc(todayKey, tz);
    const end = localMidnightToUtc(shiftDateKey(todayKey, 1), tz);
    return {
      period,
      date: todayKey,
      tz,
      granularity: "hour",
      startDateKey: todayKey,
      endDateKey: todayKey,
      startIso: start.toISOString(),
      endIso: end.toISOString(),
      startMs: start.getTime(),
      endMs: end.getTime(),
    };
  }

  if (period === "7d" || period === "30d") {
    const span = period === "7d" ? 7 : 30;
    const startDateKey = shiftDateKey(todayKey, -(span - 1));
    const start = localMidnightToUtc(startDateKey, tz);
    const end = localMidnightToUtc(shiftDateKey(todayKey, 1), tz);
    return {
      period,
      date: null,
      tz,
      granularity: "day",
      startDateKey,
      endDateKey: todayKey,
      startIso: start.toISOString(),
      endIso: end.toISOString(),
      startMs: start.getTime(),
      endMs: end.getTime(),
    };
  }

  // Fallback for "all"
  period = "all";
  return {
    period,
    date: null,
    tz,
    granularity: "day",
    startDateKey: null,
    endDateKey: null,
    startIso: null,
    endIso: null,
    startMs: null,
    endMs: null,
  };
}

type SessionAnswer = {
  optionIds: string[];
  optionLabels: string[];
  answerText: string;
  ts: number;
};

type SessionRecord = {
  id: string;
  firstTs: number;
  visitTs: number;
  leadTs: number | null;
  visited: boolean;
  started: boolean;
  viewedSteps: Set<string>;
  answersByStep: Map<string, SessionAnswer>;
  preloaderViewed: boolean;
  contactViewed: boolean;
  submitted: boolean;
  completionMs: number | null;
  device: "mobile" | "desktop" | "unknown";
  utmSource: string;
  utmCampaign: string;
};

function roundPct(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

function normalizeDeviceValue(value?: string | null): "mobile" | "desktop" | "unknown" {
  const raw = (value ?? "").trim().toLowerCase();
  if (raw === "mobile") return "mobile";
  if (raw === "desktop") return "desktop";
  return "unknown";
}

function extractStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
}

/**
 * Pure aggregation engine for step-by-step quiz funnel analytics.
 * Deduplicates repeated Back/Next events strictly by `session_id`.
 */
export function aggregateQuizAnalytics(input: {
  schema: QuizSchema;
  events: readonly RawSiteEvent[];
  period?: string | null;
  date?: string | null;
  tz?: string | null;
  device?: string | null;
  utmSource?: string | null;
  now?: Date;
}): QuizAnalyticsReport {
  const range = resolveAnalyticsDateRange({
    period: input.period,
    date: input.date,
    tz: input.tz,
    now: input.now,
  });
  const deviceFilter = normalizeAnalyticsDevice(input.device);
  const utmFilter = (input.utmSource ?? "all").trim() || "all";

  // Sort chronologically so latest answers and first timestamps are deterministic
  const sortedEvents = input.events
    .map((event, idx) => ({ event, idx, ts: Date.parse(event.created_at) }))
    .filter((entry) => Number.isFinite(entry.ts))
    .filter((entry) => {
      if (range.startMs !== null && entry.ts < range.startMs) return false;
      if (range.endMs !== null && entry.ts >= range.endMs) return false;
      return true;
    })
    .sort((a, b) => (a.ts !== b.ts ? a.ts - b.ts : a.idx - b.idx));

  const sessionsMap = new Map<string, SessionRecord>();
  let anonCounter = 0;

  const hasPreloader =
    input.schema.calculatingScreen?.enabled === true ||
    (input.schema.resultPreview.enabled && input.schema.resultPreview.loader.enabled);
  const lastStepId =
    input.schema.steps.length > 0 ? input.schema.steps[input.schema.steps.length - 1]!.id : null;

  for (const { event, ts } of sortedEvents) {
    const rawSession = (event.session_id ?? "").trim();
    const sessionKey = rawSession || `__anon_${event.id ?? (anonCounter += 1)}`;
    let session = sessionsMap.get(sessionKey);
    if (!session) {
      session = {
        id: sessionKey,
        firstTs: ts,
        visitTs: ts,
        leadTs: null,
        visited: false,
        started: false,
        viewedSteps: new Set<string>(),
        answersByStep: new Map<string, SessionAnswer>(),
        preloaderViewed: false,
        contactViewed: false,
        submitted: false,
        completionMs: null,
        device: "unknown",
        utmSource: "",
        utmCampaign: "",
      };
      sessionsMap.set(sessionKey, session);
    }

    if (ts < session.firstTs) session.firstTs = ts;

    const eventDevice = normalizeDeviceValue(event.device_type);
    if (session.device === "unknown" && eventDevice !== "unknown") {
      session.device = eventDevice;
    }

    const src = (event.utm_source ?? "").trim();
    if (!session.utmSource && src) session.utmSource = src;
    const camp = (event.utm_campaign ?? "").trim();
    if (!session.utmCampaign && camp) session.utmCampaign = camp;

    const stepId = (event.step_id ?? "").trim();
    const meta = event.metadata && typeof event.metadata === "object" && !Array.isArray(event.metadata)
      ? event.metadata
      : null;

    switch (event.event_type) {
      case "view":
      case "start_view": {
        if (!session.visited) session.visitTs = ts;
        session.visited = true;
        break;
      }
      case "quiz_start": {
        session.visited = true;
        session.started = true;
        break;
      }
      case "step_view": {
        session.visited = true;
        session.started = true;
        if (stepId && stepId !== "start" && stepId !== "contact" && stepId !== "thank_you") {
          session.viewedSteps.add(stepId);
        }
        break;
      }
      case "step_answer":
      case "step_complete": {
        session.visited = true;
        session.started = true;
        if (stepId && stepId !== "start" && stepId !== "preloader" && stepId !== "contact" && stepId !== "thank_you") {
          session.viewedSteps.add(stepId);
          if (meta) {
            const optionIds = extractStringArray(meta.optionIds);
            const optionLabels = extractStringArray(meta.optionLabels);
            const answerText = typeof meta.answerText === "string" ? meta.answerText.trim() : "";
            if (optionIds.length > 0 || optionLabels.length > 0 || answerText) {
              session.answersByStep.set(stepId, {
                optionIds,
                optionLabels,
                answerText,
                ts,
              });
            }
          }
          // When the visitor answers the last question, attribute passage into the preloader (or contact screen for legacy events)
          if (lastStepId && stepId === lastStepId) {
            if (hasPreloader) {
              session.preloaderViewed = true;
            } else if (event.event_type === "step_complete") {
              session.contactViewed = true;
            }
          }
        }
        break;
      }
      case "preloader_view": {
        session.visited = true;
        session.started = true;
        session.preloaderViewed = true;
        break;
      }
      case "contact_view": {
        session.visited = true;
        session.started = true;
        if (hasPreloader) session.preloaderViewed = true;
        session.contactViewed = true;
        break;
      }
      case "lead_submit": {
        session.visited = true;
        session.started = true;
        if (hasPreloader) session.preloaderViewed = true;
        session.contactViewed = true;
        if (!session.submitted) {
          session.submitted = true;
          session.leadTs = ts;
          const explicitElapsed = meta && typeof meta.elapsedMs === "number" && Number.isFinite(meta.elapsedMs)
            ? meta.elapsedMs
            : null;
          const derivedElapsed = explicitElapsed !== null ? explicitElapsed : ts - session.firstTs;
          if (derivedElapsed > 0 && derivedElapsed <= ANALYTICS_MAX_COMPLETION_MS) {
            session.completionMs = Math.round(derivedElapsed);
          }
        }
        break;
      }
      default:
        break;
    }
  }

  const allSessions = Array.from(sessionsMap.values()).filter((s) => s.visited);
  const availableUtmSet = new Set<string>();
  for (const s of allSessions) {
    if (s.utmSource) availableUtmSet.add(s.utmSource);
  }
  const availableUtmSources = Array.from(availableUtmSet).sort((a, b) => a.localeCompare(b));

  const filteredSessions = allSessions.filter((s) => {
    if (deviceFilter !== "all" && s.device !== deviceFilter) return false;
    if (utmFilter !== "all") {
      if (utmFilter === ANALYTICS_DIRECT_UTM) {
        if (s.utmSource) return false;
      } else if (s.utmSource !== utmFilter) {
        return false;
      }
    }
    return true;
  });

  // KPIs
  const visits = filteredSessions.length;
  const quizStarts = filteredSessions.filter((s) => s.started).length;
  const preloaderViews = filteredSessions.filter((s) => s.preloaderViewed).length;
  const contactViews = filteredSessions.filter((s) => s.contactViewed).length;
  const leads = filteredSessions.filter((s) => s.submitted).length;

  const completionTimes = filteredSessions
    .map((s) => s.completionMs)
    .filter((v): v is number => typeof v === "number" && v > 0 && v <= ANALYTICS_MAX_COMPLETION_MS)
    .sort((a, b) => a - b);

  const avgCompletionMs =
    completionTimes.length > 0
      ? Math.round(completionTimes.reduce((sum, n) => sum + n, 0) / completionTimes.length)
      : null;

  const medianCompletionMs =
    completionTimes.length > 0
      ? completionTimes.length % 2 === 1
        ? completionTimes[Math.floor(completionTimes.length / 2)]!
        : Math.round(
            (completionTimes[completionTimes.length / 2 - 1]! +
              completionTimes[completionTimes.length / 2]!) /
              2,
          )
      : null;

  // Funnel steps — real screens only (no duplicate "Начали квиз" row; quizStarts stays in KPIs)
  const showPreloaderRow = hasPreloader || preloaderViews > 0;
  const funnelRaw: Array<{
    key: string;
    kind: FunnelStepKind;
    stepId: string;
    editorScreen: string;
    label: string;
    questionNumber?: number;
    sessions: number;
  }> = [
    ...(input.schema.startScreen.enabled !== false
      ? [
          {
            key: "start",
            kind: "start" as const,
            stepId: "start",
            editorScreen: "start",
            label: "Старт",
            sessions: visits,
          },
        ]
      : []),
    ...input.schema.steps.map((step, index) => ({
      key: `step:${step.id}`,
      kind: "question" as const,
      stepId: step.id,
      editorScreen: step.id,
      label: step.title.trim() || `Вопрос ${index + 1}`,
      questionNumber: index + 1,
      sessions: filteredSessions.filter((s) => s.viewedSteps.has(step.id)).length,
    })),
    ...(showPreloaderRow
      ? [
          {
            key: "preloader",
            kind: "preloader" as const,
            stepId: "preloader",
            editorScreen: "lead",
            label: "Предзагрузка (расчёт)",
            sessions: preloaderViews,
          },
        ]
      : []),
    {
      key: "contact",
      kind: "contact",
      stepId: "contact",
      editorScreen: "lead",
      label: "Контакты",
      sessions: contactViews,
    },
    {
      key: "lead_submit",
      kind: "lead_submit",
      stepId: "lead_submit",
      editorScreen: "lead",
      label: "Заявка",
      sessions: leads,
    },
  ];

  // Drop-off is strictly attributed to THIS step (how many visitors who reached row `i` did NOT reach row `i + 1`).
  const funnel: FunnelStepMetric[] = funnelRaw.map((row, idx) => {
    const isLast = idx === funnelRaw.length - 1;
    const nextSessions = isLast ? row.sessions : funnelRaw[idx + 1]!.sessions;
    const prevSessions = idx === 0 ? row.sessions : funnelRaw[idx - 1]!.sessions;
    const dropOffCount = isLast ? 0 : Math.max(0, row.sessions - nextSessions);
    const dropOffRate = isLast || row.sessions <= 0 ? 0 : roundPct(dropOffCount, row.sessions);
    const conversionFromPrev = idx === 0 ? 100 : roundPct(row.sessions, prevSessions);
    const conversionFromStart = visits <= 0 ? 0 : roundPct(row.sessions, visits);
    return {
      ...row,
      orderIndex: idx,
      conversionFromStart,
      conversionFromPrev,
      dropOffCount,
      dropOffRate,
      isBottleneck: false,
    };
  });

  // Identify bottleneck on the EXACT same row whose `dropOffRate` / `dropOffCount` represents losses leaving that step.
  let bottleneck: AnalyticsBottleneck | null = null;
  if (visits >= 3) {
    let bestDropRate = 0;
    let bestDropCount = 0;
    let bestStepIdx = -1;

    for (let i = 0; i < funnel.length - 1; i += 1) {
      const curr = funnel[i]!;
      if (curr.sessions < 2 || curr.dropOffCount <= 0) continue;
      if (
        curr.dropOffRate > bestDropRate ||
        (curr.dropOffRate === bestDropRate && curr.dropOffCount > bestDropCount)
      ) {
        bestDropRate = curr.dropOffRate;
        bestDropCount = curr.dropOffCount;
        bestStepIdx = i;
      }
    }

    if (bestStepIdx >= 0) {
      const curr = funnel[bestStepIdx]!;
      const next = funnel[bestStepIdx + 1]!;
      curr.isBottleneck = true;
      bottleneck = {
        stepKey: curr.key,
        stepId: curr.stepId,
        editorScreen: curr.editorScreen,
        label: curr.label,
        dropOffCount: curr.dropOffCount,
        dropOffRate: curr.dropOffRate,
        fromSessions: curr.sessions,
        toSessions: next.sessions,
        nextLabel: next.label,
      };
    }
  }

  // Answer distributions per question
  const answerDistributions: QuestionAnswerDistribution[] = input.schema.steps.map((step, index) => {
    const countsByKey = new Map<string, { id: string; label: string; count: number }>();
    for (const option of step.options) {
      countsByKey.set(option.id, {
        id: option.id,
        label: option.label.trim() || option.id,
        count: 0,
      });
    }

    let answeredSessions = 0;
    for (const session of filteredSessions) {
      const ans = session.answersByStep.get(step.id);
      if (!ans) continue;
      answeredSessions += 1;

      if (ans.optionIds.length > 0) {
        const seenInSession = new Set<string>();
        ans.optionIds.forEach((optId, optIdx) => {
          if (seenInSession.has(optId)) return;
          seenInSession.add(optId);
          const existing = countsByKey.get(optId);
          if (existing) {
            existing.count += 1;
          } else {
            countsByKey.set(optId, {
              id: optId,
              label: ans.optionLabels[optIdx] || optId,
              count: 1,
            });
          }
        });
      } else if (ans.optionLabels.length > 0) {
        const seenLabels = new Set<string>();
        for (const label of ans.optionLabels) {
          if (seenLabels.has(label)) continue;
          seenLabels.add(label);
          const key = `lbl:${label.toLowerCase()}`;
          const existing = countsByKey.get(key);
          if (existing) existing.count += 1;
          else countsByKey.set(key, { id: key, label, count: 1 });
        }
      } else if (ans.answerText) {
        const trimmed = ans.answerText.slice(0, 60);
        const key = `txt:${trimmed.toLowerCase()}`;
        const existing = countsByKey.get(key);
        if (existing) existing.count += 1;
        else countsByKey.set(key, { id: key, label: trimmed, count: 1 });
      }
    }

    const options: AnswerOptionStat[] = Array.from(countsByKey.values())
      .map((item) => ({
        ...item,
        share: answeredSessions > 0 ? roundPct(item.count, answeredSessions) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    return {
      stepId: step.id,
      orderIndex: index,
      title: step.title.trim() || `Вопрос ${index + 1}`,
      type: step.type,
      answeredSessions,
      options,
    };
  });

  // Device breakdown (computed across utm-filtered sessions regardless of device filter if "all", else filtered)
  const deviceBuckets: Record<"mobile" | "desktop" | "unknown", { visits: number; contactViews: number; leads: number }> = {
    mobile: { visits: 0, contactViews: 0, leads: 0 },
    desktop: { visits: 0, contactViews: 0, leads: 0 },
    unknown: { visits: 0, contactViews: 0, leads: 0 },
  };
  for (const session of filteredSessions) {
    const bucket = deviceBuckets[session.device];
    bucket.visits += 1;
    if (session.contactViewed) bucket.contactViews += 1;
    if (session.submitted) bucket.leads += 1;
  }
  const devices: DeviceSliceMetric[] = (["mobile", "desktop", "unknown"] as const)
    .filter((key) => key !== "unknown" || deviceBuckets.unknown.visits > 0)
    .map((key) => ({
      device: key,
      visits: deviceBuckets[key].visits,
      contactViews: deviceBuckets[key].contactViews,
      leads: deviceBuckets[key].leads,
      conversionRate: roundPct(deviceBuckets[key].leads, deviceBuckets[key].visits),
    }));

  // UTM breakdown
  const utmMap = new Map<string, { utmSource: string; utmCampaign: string; visits: number; leads: number }>();
  for (const session of filteredSessions) {
    const src = session.utmSource || "";
    const camp = session.utmCampaign || "";
    const mapKey = `${src}||${camp}`;
    let entry = utmMap.get(mapKey);
    if (!entry) {
      entry = { utmSource: src, utmCampaign: camp, visits: 0, leads: 0 };
      utmMap.set(mapKey, entry);
    }
    entry.visits += 1;
    if (session.submitted) entry.leads += 1;
  }
  const utmSources: UtmSliceMetric[] = Array.from(utmMap.values())
    .map((item) => ({
      utmSource: item.utmSource,
      utmCampaign: item.utmCampaign,
      visits: item.visits,
      leads: item.leads,
      conversionRate: roundPct(item.leads, item.visits),
    }))
    .sort((a, b) => (b.visits !== a.visits ? b.visits - a.visits : b.leads - a.leads));

  // Timeline (hourly for today/day, daily for 7d/30d/all)
  const timeline: TimelinePoint[] = [];
  if (range.granularity === "hour") {
    const hours = Array.from({ length: 24 }, (_, hour) => ({
      key: String(hour).padStart(2, "0"),
      label: `${String(hour).padStart(2, "0")}:00`,
      visits: 0,
      leads: 0,
    }));
    for (const session of filteredSessions) {
      const visitHour = formatLocalHour(new Date(session.visitTs), range.tz);
      if (hours[visitHour]) hours[visitHour]!.visits += 1;
      if (session.submitted && session.leadTs !== null) {
        const leadHour = formatLocalHour(new Date(session.leadTs), range.tz);
        if (hours[leadHour]) hours[leadHour]!.leads += 1;
      }
    }
    timeline.push(...hours);
  } else {
    const buckets = new Map<string, { visits: number; leads: number }>();
    if (range.startDateKey && range.endDateKey) {
      let cursor = range.startDateKey;
      for (let guard = 0; guard < 62 && cursor <= range.endDateKey; guard += 1) {
        buckets.set(cursor, { visits: 0, leads: 0 });
        cursor = shiftDateKey(cursor, 1);
      }
    }
    for (const session of filteredSessions) {
      const visitDay = formatLocalDateKey(new Date(session.visitTs), range.tz);
      const vBucket = buckets.get(visitDay) ?? { visits: 0, leads: 0 };
      vBucket.visits += 1;
      buckets.set(visitDay, vBucket);
      if (session.submitted && session.leadTs !== null) {
        const leadDay = formatLocalDateKey(new Date(session.leadTs), range.tz);
        const lBucket = buckets.get(leadDay) ?? { visits: 0, leads: 0 };
        lBucket.leads += 1;
        buckets.set(leadDay, lBucket);
      }
    }
    const keys = Array.from(buckets.keys()).sort();
    for (const key of keys) {
      const parts = key.split("-");
      const label = `${parts[2]}.${parts[1]}`;
      const b = buckets.get(key)!;
      timeline.push({ key, label, visits: b.visits, leads: b.leads });
    }
  }

  return {
    period: range.period,
    date: range.date,
    tz: range.tz,
    granularity: range.granularity,
    rangeStartIso: range.startIso,
    rangeEndIso: range.endIso,
    device: deviceFilter,
    utmSource: utmFilter,
    availableUtmSources,
    kpis: {
      visits,
      quizStarts,
      quizStartRate: roundPct(quizStarts, visits),
      contactViews,
      contactRate: roundPct(contactViews, visits),
      leads,
      conversionRate: roundPct(leads, visits),
      avgCompletionMs,
      medianCompletionMs,
    },
    bottleneck,
    funnel,
    answerDistributions,
    devices,
    utmSources,
    timeline,
  };
}

/** Formats milliseconds as a compact Russian duration label (e.g., `1 мин 15 сек`). */
export function formatDurationRu(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return "—";
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds} сек`;
  if (seconds === 0) return `${minutes} мин`;
  return `${minutes} мин ${seconds} сек`;
}
