"use client";

import { activeAccountHeader } from "@/lib/active-account";

export class CrmApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "CrmApiError";
    this.status = status;
    this.code = code;
  }
}

export async function crmFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const accountId = activeAccountHeader();
  const headers = new Headers(init?.headers);
  if (accountId && !headers.has("x-account-id")) {
    headers.set("x-account-id", accountId);
  }
  if (init?.body && !(init.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  const response = await fetch(url, {
    ...init,
    credentials: "same-origin",
    headers,
  });

  const payload = (await response.json().catch(() => ({}))) as T & {
    error?: string;
    code?: string;
  };

  if (!response.ok) {
    throw new CrmApiError(
      typeof payload.error === "string" && payload.error.trim()
        ? payload.error
        : "Не удалось выполнить запрос к CRM.",
      response.status,
      typeof payload.code === "string" ? payload.code : undefined,
    );
  }

  return payload;
}

export async function crmDownloadCsv(url: string, filename: string): Promise<void> {
  const accountId = activeAccountHeader();
  const response = await fetch(url, {
    credentials: "same-origin",
    headers: accountId ? { "x-account-id": accountId } : undefined,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || "Не удалось скачать CSV.");
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(objectUrl);
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  RUB: "₽",
  KZT: "₸",
  BYN: "Br",
  GEL: "₾",
};

export function formatMoney(amount: number, currency = "USD"): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = safe.toLocaleString("ru-RU", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const sym = CURRENCY_SYMBOLS[currency] ?? currency;
  return `${formatted} ${sym}`;
}

export function formatWhen(iso: string, nowMs: number | null): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (nowMs !== null) {
    const now = new Date(nowMs);
    if (date.toDateString() === now.toDateString()) return `Сегодня, ${time}`;
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return `Вчера, ${time}`;
  }
  const day = date
    .toLocaleDateString("ru-RU", { day: "numeric", month: "short" })
    .replace(".", "");
  return `${day}, ${time}`;
}

export function periodStartIso(period: string): string {
  if (period === "all") return "";
  const now = new Date();
  if (period === "today") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return start.toISOString();
  }
  if (period === "7d") return new Date(now.getTime() - 7 * 86_400_000).toISOString();
  if (period === "30d") return new Date(now.getTime() - 30 * 86_400_000).toISOString();
  return "";
}

export const SOURCE_META: Record<string, { label: string; tone: string }> = {
  site: { label: "Сайт", tone: "bg-zinc-100 text-zinc-700" },
  quiz: { label: "Квиз", tone: "bg-violet-50 text-violet-700" },
  voice_agent: { label: "Голосовой агент", tone: "bg-rose-50 text-[#cf0234]" },
  chat_agent: { label: "Чат-агент", tone: "bg-sky-50 text-sky-700" },
  import: { label: "Импорт", tone: "bg-amber-50 text-amber-800" },
  manual: { label: "Вручную", tone: "bg-zinc-100 text-zinc-600" },
  webhook: { label: "Вебхук", tone: "bg-emerald-50 text-emerald-700" },
};

export function sourceAppearance(source: string) {
  return SOURCE_META[source] ?? { label: source || "Вручную", tone: "bg-zinc-100 text-zinc-600" };
}

export const TASK_TYPE_LABELS: Record<string, string> = {
  call: "Связаться",
  meeting: "Встреча",
  proposal: "Подготовить КП",
  follow_up: "Follow-up",
  other: "Другое",
};

export function taskTypeLabel(type: string): string {
  return TASK_TYPE_LABELS[type] ?? "Задача";
}

export function trafficLightInfo(
  nextTaskAt: string | null,
  nowMs: number | null,
): { status: "overdue" | "no_task" | "scheduled"; dotClass: string; textClass: string; label: string } {
  if (!nextTaskAt) {
    return {
      status: "no_task",
      dotClass: "bg-amber-400",
      textClass: "text-amber-700",
      label: "Без задачи",
    };
  }
  const ts = Date.parse(nextTaskAt);
  const currentMs = nowMs ?? ts;
  if (Number.isFinite(ts) && ts < currentMs) {
    return {
      status: "overdue",
      dotClass: "bg-[#cf0234]",
      textClass: "text-[#cf0234]",
      label: formatTaskDueShort(nextTaskAt, nowMs),
    };
  }
  return {
    status: "scheduled",
    dotClass: "bg-emerald-500",
    textClass: "text-emerald-700",
    label: formatTaskDueShort(nextTaskAt, nowMs),
  };
}

export function formatTaskDueShort(iso: string, nowMs: number | null): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (nowMs !== null) {
    const now = new Date(nowMs);
    if (date.toDateString() === now.toDateString()) return `Сегодня, ${time}`;
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    if (date.toDateString() === tomorrow.toDateString()) return `Завтра, ${time}`;
  }
  const day = date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" }).replace(".", "");
  return `${day}, ${time}`;
}

export function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function presetDueDate(preset: "2h" | "tomorrow10" | "3d"): Date {
  const now = new Date();
  if (preset === "2h") {
    return new Date(now.getTime() + 2 * 3_600_000);
  }
  if (preset === "tomorrow10") {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0, 0, 0);
    return d;
  }
  const d = new Date(now);
  d.setDate(d.getDate() + 3);
  d.setHours(10, 0, 0, 0);
  return d;
}
