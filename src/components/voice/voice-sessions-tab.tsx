"use client";

import { Clock, Coins, Globe, Loader2, MessageSquareText, Mic, RefreshCw, UserCheck, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { activeAccountHeader } from "@/lib/active-account";
import type { VoiceSessionsSummary } from "@/lib/voice/sessions";
import type { VoiceSessionRecord, VoiceSessionStatus } from "@/lib/voice/types";

const DATE_FORMAT = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const STATUS_BADGE: Record<VoiceSessionStatus, { label: string; className: string }> = {
  active: { label: "Активна", className: "border-emerald-700/60 bg-emerald-950/50 text-emerald-300" },
  completed: { label: "Завершена", className: "border-zinc-700 bg-zinc-800/80 text-zinc-200" },
  limit_reached: { label: "Лимит", className: "border-amber-700/60 bg-amber-950/50 text-amber-300" },
  error: { label: "Ошибка", className: "border-red-800/60 bg-red-950/50 text-red-300" },
};

function accountHeaders() {
  const headers = new Headers();
  const accountId = activeAccountHeader();
  if (accountId) headers.set("x-account-id", accountId);
  return headers;
}

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatDate(iso: string) {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? "—" : DATE_FORMAT.format(parsed);
}

export function VoiceSessionsTab({ agentId }: { agentId: string | null }) {
  const [sessions, setSessions] = useState<VoiceSessionRecord[]>([]);
  const [summary, setSummary] = useState<VoiceSessionsSummary | null>(null);
  const [loading, setLoading] = useState(Boolean(agentId));
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    if (!agentId) return;
    setLoading(true);
    try {
      const response = await fetch(`/api/voice/agents/${encodeURIComponent(agentId)}/sessions`, {
        credentials: "same-origin",
        headers: accountHeaders(),
      });
      const data = (await response.json().catch(() => null)) as {
        sessions?: VoiceSessionRecord[];
        summary?: VoiceSessionsSummary;
        error?: string;
      } | null;
      if (!response.ok || !data) {
        setError(data?.error ?? "Не удалось загрузить историю сессий.");
        return;
      }
      setError(null);
      setSessions(data.sessions ?? []);
      setSummary(data.summary ?? null);
    } catch {
      setError("Не удалось загрузить историю сессий.");
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => {
    if (!agentId) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/voice/agents/${encodeURIComponent(agentId)}/sessions`, {
          credentials: "same-origin",
          headers: accountHeaders(),
        });
        const data = (await response.json().catch(() => null)) as {
          sessions?: VoiceSessionRecord[];
          summary?: VoiceSessionsSummary;
          error?: string;
        } | null;
        if (cancelled) return;
        if (!response.ok || !data) {
          setError(data?.error ?? "Не удалось загрузить историю сессий.");
          return;
        }
        setError(null);
        setSessions(data.sessions ?? []);
        setSummary(data.summary ?? null);
      } catch {
        if (!cancelled) setError("Не удалось загрузить историю сессий.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  if (!agentId) {
    return (
      <section className="rounded-2xl border border-dashed border-zinc-700 bg-zinc-900 p-6 text-sm text-zinc-400">
        Сначала создайте голосового агента, после этого здесь появится история звонков и транскрипты.
      </section>
    );
  }

  const selected = sessions.find((item) => item.id === selectedId) ?? null;

  return (
    <div className="grid gap-4">
      {summary ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MetricCard label="Сессий" value={String(summary.totalSessions)} />
          <MetricCard
            label="Минут сегодня"
            value={
              summary.dailyMinutesLimit > 0
                ? `${summary.todayMinutes} / ${summary.dailyMinutesLimit}`
                : `${summary.todayMinutes}`
            }
          />
          <MetricCard label="Списано SC" value={`${summary.totalScSpent} SC`} hint={`Баланс: ${summary.walletCredits} SC`} />
          <MetricCard label="Лидов" value={String(summary.leadsCaptured)} />
        </div>
      ) : null}

      <section className="grid gap-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-white">История голосовых сессий</h3>
            <p className="text-xs text-zinc-400">Отдельная история виджета (не смешивается с разделом «Чаты»).</p>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void loadSessions()}>
            {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            Обновить
          </Button>
        </div>

        {error ? (
          <p className="rounded-xl border border-red-900/60 bg-red-950/40 px-4 py-3 text-xs text-red-200">{error}</p>
        ) : null}

        {loading && sessions.length === 0 ? (
          <div className="grid gap-2">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="h-14 animate-pulse rounded-xl bg-zinc-800" />
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-800 bg-black px-4 py-8 text-center text-sm text-zinc-500">
            Голосовых сессий пока не было. Запустите тест или встройте виджет на сайт.
          </p>
        ) : (
          <div className="grid gap-2">
            {sessions.map((session) => {
              const badge = STATUS_BADGE[session.status];
              const active = selected?.id === session.id;
              return (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => setSelectedId(active ? null : session.id)}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                    active ? "border-strike bg-strike/10" : "border-zinc-800 bg-black hover:border-zinc-700"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-white">{formatDate(session.started_at)}</span>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                        {badge.label}
                      </span>
                      {session.source === "demo" ? (
                        <span className="rounded-full border border-rose-300/80 bg-rose-50/90 px-2 py-0.5 text-[10px] font-semibold text-[#be123c]">
                          Демо
                        </span>
                      ) : null}
                      {session.lead_captured ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-700/60 bg-emerald-950/50 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <UserCheck className="size-3" />
                          Лид
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                      <span className="inline-flex items-center gap-1">
                        <Globe className="size-3 text-zinc-500" />
                        {session.origin_host || "STRIKE"}
                      </span>
                      <span>Реплик: {session.turns_count}</span>
                      <span>Токенов: {session.tokens_used}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-4 text-xs tabular-nums">
                    <span className="inline-flex items-center gap-1 text-zinc-300">
                      <Clock className="size-3.5 text-zinc-500" />
                      {formatDuration(session.duration_seconds)}
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-white">
                      <Coins className="size-3.5 text-amber-400" />
                      {session.sc_spent} SC
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {selected ? (
          <div className="mt-2 rounded-2xl border border-zinc-800 bg-black p-4">
            <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Транскрипт диалога</p>
                <p className="text-xs text-zinc-500">
                  {formatDate(selected.started_at)} · {selected.origin_host || "STRIKE"} · {formatDuration(selected.duration_seconds)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Скрыть транскрипт"
                className="grid size-7 place-items-center rounded-lg text-zinc-400 hover:bg-zinc-900 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>

            {selected.transcript.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-500">В этой сессии нет сохранённых реплик.</p>
            ) : (
              <ul className="mt-3 grid max-h-80 gap-2.5 overflow-y-auto pr-1">
                {selected.transcript.map((entry, idx) => (
                  <li
                    key={`${selected.id}-${idx}`}
                    className={`rounded-xl border px-3.5 py-2.5 text-xs leading-5 ${
                      entry.role === "user"
                        ? "border-zinc-800 bg-zinc-900/70 text-zinc-200"
                        : "border-strike/25 bg-strike/10 text-zinc-100"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-zinc-400">
                      <span className="inline-flex items-center gap-1 font-semibold">
                        {entry.source === "text" ? <MessageSquareText className="size-3" /> : <Mic className="size-3" />}
                        {entry.role === "user" ? "Клиент" : "Агент"}
                      </span>
                      {entry.ts ? <span>{formatDate(entry.ts)}</span> : null}
                    </div>
                    <p className="whitespace-pre-wrap">{entry.text}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function MetricCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3.5">
      <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-white">{value}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-zinc-500">{hint}</p> : null}
    </div>
  );
}
