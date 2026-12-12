"use client";

import {
  AlertCircle,
  Check,
  ChevronDown,
  Clock,
  Coins,
  Copy,
  Download,
  Globe,
  Headphones,
  Loader2,
  MessageSquareText,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  UserCheck,
  Volume2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { activeAccountHeader } from "@/lib/active-account";
import { copyText } from "@/lib/sites/public-url";
import type { VoiceSessionsSummary } from "@/lib/voice/sessions";
import {
  filterVoiceSessions,
  formatRecordingBytes,
  formatVoiceMinutesValue,
  RECORDING_MIME_TO_EXT,
  resolveVoiceSessionDisplayStatus,
  type VoiceDisplayStatus,
  type VoiceSessionFilter,
} from "@/lib/voice/sessions-utils";
import type { VoiceSessionRecord } from "@/lib/voice/types";

const DATE_FORMAT = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const STATUS_BADGE: Readonly<Record<VoiceDisplayStatus, { label: string; dotClass: string; badgeClass: string }>> = {
  active: {
    label: "Активна",
    dotClass: "bg-emerald-500",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
  completed: {
    label: "Завершена",
    dotClass: "bg-neutral-400",
    badgeClass: "border-neutral-200 bg-neutral-100 text-neutral-700",
  },
  interrupted: {
    label: "Прервана",
    dotClass: "bg-amber-500",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
  },
  limit_reached: {
    label: "Лимит",
    dotClass: "bg-amber-500",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
  },
  error: {
    label: "Ошибка",
    dotClass: "bg-rose-500",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-700",
  },
};

const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;

function accountHeaders() {
  const headers = new Headers();
  const accountId = activeAccountHeader();
  if (accountId) headers.set("x-account-id", accountId);
  return headers;
}

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatDate(iso: string) {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? "—" : DATE_FORMAT.format(parsed);
}

function recordingStreamUrl(sessionId: string, download = false) {
  const base = `/api/voice/sessions/${encodeURIComponent(sessionId)}/recording`;
  return download ? `${base}?download=1` : base;
}

function formatTranscriptForCopy(session: VoiceSessionRecord): string {
  const header = `Голосовая сессия ${formatDate(session.started_at)} (${session.origin_host || "STRIKE"}, ${formatDuration(session.duration_seconds)})`;
  const lines = session.transcript.map(
    (entry) => `[${entry.role === "user" ? "Клиент" : "Агент"}] ${entry.text}`,
  );
  return [header, ...lines].join("\n");
}

export function VoiceSessionsTab({
  agentId,
  active = true,
  refreshKey = 0,
}: {
  agentId: string | null;
  active?: boolean;
  refreshKey?: number;
}) {
  const [sessions, setSessions] = useState<VoiceSessionRecord[]>([]);
  const [summary, setSummary] = useState<VoiceSessionsSummary | null>(null);
  const [loading, setLoading] = useState(Boolean(agentId));
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<VoiceSessionFilter>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Состояние встроенного аудиоплеера (одна активная запись на весь список)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingSessionId, setPlayingSessionId] = useState<string | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [audioLoadingId, setAudioLoadingId] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<{ sessionId: string; message: string } | null>(null);
  const [audioCurrentSec, setAudioCurrentSec] = useState(0);
  const [audioDurationSec, setAudioDurationSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<(typeof PLAYBACK_RATES)[number]>(1);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const stopAudio = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    setPlayingSessionId(null);
    setIsAudioPlaying(false);
    setAudioLoadingId(null);
    setAudioCurrentSec(0);
    setAudioDurationSec(0);
  }, []);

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
    if (!agentId || !active) return;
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
  }, [active, agentId, refreshKey]);

  useEffect(() => {
    if (active) return;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    const timer = window.setTimeout(stopAudio, 0);
    return () => window.clearTimeout(timer);
  }, [active, stopAudio]);

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (audio) {
        audio.pause();
        audio.removeAttribute("src");
      }
    };
  }, []);

  const togglePlayRecording = useCallback(
    (session: VoiceSessionRecord) => {
      if (!session.has_recording) return;
      const audio = audioRef.current;
      if (!audio) return;

      setAudioError(null);

      if (playingSessionId === session.id) {
        if (audio.paused) {
          audio.playbackRate = playbackRate;
          void audio.play().catch(() => {
            setAudioError({ sessionId: session.id, message: "Не удалось возобновить воспроизведение." });
          });
        } else {
          audio.pause();
        }
        return;
      }

      audio.pause();
      setPlayingSessionId(session.id);
      setExpandedId(session.id);
      setAudioLoadingId(session.id);
      setAudioCurrentSec(0);
      setAudioDurationSec(session.recording_duration_sec ?? session.duration_seconds ?? 0);
      audio.src = recordingStreamUrl(session.id, false);
      audio.playbackRate = playbackRate;
      audio.load();
      void audio.play().catch(() => {
        setAudioLoadingId(null);
        setIsAudioPlaying(false);
        setAudioError({ sessionId: session.id, message: "Не удалось воспроизвести аудиозапись." });
      });
    },
    [playbackRate, playingSessionId],
  );

  const handleSeek = useCallback((nextSec: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(nextSec)) return;
    audio.currentTime = Math.max(0, nextSec);
    setAudioCurrentSec(nextSec);
  }, []);

  const cyclePlaybackRate = useCallback(() => {
    const idx = PLAYBACK_RATES.indexOf(playbackRate);
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length] ?? 1;
    setPlaybackRate(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = next;
    }
  }, [playbackRate]);

  const handleDownloadRecording = useCallback(async (session: VoiceSessionRecord) => {
    if (!session.has_recording) return;
    setDownloadingId(session.id);
    setAudioError(null);
    try {
      const link = document.createElement("a");
      link.href = recordingStreamUrl(session.id, true);
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      setAudioError({ sessionId: session.id, message: "Не удалось скачать файл записи." });
    } finally {
      setTimeout(() => setDownloadingId((prev) => (prev === session.id ? null : prev)), 600);
    }
  }, []);

  const handleCopyTranscript = useCallback(async (session: VoiceSessionRecord) => {
    const ok = await copyText(formatTranscriptForCopy(session));
    if (ok) {
      setCopiedId(session.id);
      setTimeout(() => setCopiedId((prev) => (prev === session.id ? null : prev)), 1600);
    }
  }, []);

  const maxSessionSeconds = summary?.maxSessionSeconds ?? 300;
  const filteredSessions = useMemo(() => filterVoiceSessions(sessions, filter), [filter, sessions]);

  const filterCounts = useMemo(
    () => ({
      all: sessions.length,
      with_recording: sessions.filter((item) => Boolean(item.has_recording)).length,
      with_leads: sessions.filter((item) => item.lead_captured).length,
      widget: sessions.filter((item) => item.source !== "demo").length,
      demo: sessions.filter((item) => item.source === "demo").length,
    }),
    [sessions],
  );

  if (!agentId) {
    return (
      <section className="studio-ink rounded-2xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
        Сначала создайте и сохраните голосового агента — после этого здесь появится история звонков, аудиозаписи и транскрипты.
      </section>
    );
  }

  const todayLimit = summary?.dailyMinutesLimit ?? 0;
  const todaySeconds = summary?.todaySeconds ?? 0;
  const todayMinutesFormatted = formatVoiceMinutesValue(summary?.todayMinutes ?? 0);
  const limitPercent =
    todayLimit > 0 ? Math.min(100, Math.round((todaySeconds / (todayLimit * 60)) * 100)) : 0;

  return (
    <div className="studio-ink grid gap-4">
      <audio
        ref={audioRef}
        preload="metadata"
        onLoadStart={() => {
          if (playingSessionId) setAudioLoadingId(playingSessionId);
        }}
        onCanPlay={() => setAudioLoadingId(null)}
        onPlaying={() => {
          setAudioLoadingId(null);
          setIsAudioPlaying(true);
        }}
        onPause={() => setIsAudioPlaying(false)}
        onEnded={() => {
          setIsAudioPlaying(false);
          setAudioCurrentSec(audioDurationSec);
        }}
        onLoadedMetadata={(event) => {
          const dur = event.currentTarget.duration;
          if (Number.isFinite(dur) && dur > 0) setAudioDurationSec(dur);
        }}
        onTimeUpdate={(event) => {
          setAudioCurrentSec(event.currentTarget.currentTime);
          const dur = event.currentTarget.duration;
          if (Number.isFinite(dur) && dur > 0) setAudioDurationSec(dur);
        }}
        onError={() => {
          setAudioLoadingId(null);
          setIsAudioPlaying(false);
          if (playingSessionId) {
            setAudioError({ sessionId: playingSessionId, message: "Ошибка загрузки аудиофайла." });
          }
        }}
        className="hidden"
      />

      {/* Верхняя KPI-панель (4 бенто-карточки) */}
      {summary ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl border border-neutral-200/80 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-neutral-500">Сессий</span>
              <span className="grid size-7 place-items-center rounded-lg bg-neutral-100 text-neutral-600">
                <Headphones className="size-3.5" />
              </span>
            </div>
            <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums text-neutral-900">
              {summary.totalSessions}
            </p>
            <p className="mt-1 text-[11px] text-neutral-500 tabular-nums">
              С аудиозаписью: {summary.recordingsCount}
            </p>
          </div>

          <div className="rounded-2xl border border-neutral-200/80 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-neutral-500">Минут сегодня</span>
              <span className="grid size-7 place-items-center rounded-lg bg-rose-50 text-[#cf0234]">
                <Clock className="size-3.5" />
              </span>
            </div>
            <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums text-neutral-900">
              {todayLimit > 0 ? (
                <>
                  {todayMinutesFormatted}
                  <span className="text-base font-normal text-neutral-400"> / {todayLimit}</span>
                </>
              ) : (
                `${todayMinutesFormatted} мин`
              )}
            </p>
            {todayLimit > 0 ? (
              <div className="mt-2 grid gap-1">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      limitPercent >= 90 ? "bg-rose-500" : limitPercent >= 70 ? "bg-amber-500" : "bg-[#cf0234]"
                    }`}
                    style={{ width: `${limitPercent}%` }}
                  />
                </div>
                <span className="text-[11px] text-neutral-500 tabular-nums">
                  {limitPercent}% от лимита (UTC)
                </span>
              </div>
            ) : (
              <p className="mt-1 text-[11px] text-neutral-500">Без дневного лимита (UTC)</p>
            )}
          </div>

          <div className="rounded-2xl border border-neutral-200/80 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-neutral-500">Расход SC</span>
              <span className="grid size-7 place-items-center rounded-lg bg-amber-50 text-amber-600">
                <Coins className="size-3.5" />
              </span>
            </div>
            <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums text-neutral-900">
              {summary.totalScSpent} <span className="text-sm font-medium text-neutral-500">SC</span>
            </p>
            <p className="mt-1 text-[11px] text-neutral-500 tabular-nums">
              Баланс: {summary.walletCredits} SC
            </p>
          </div>

          <div
            className={`rounded-2xl border px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] ${
              summary.leadsCaptured > 0
                ? "border-emerald-200/90 bg-emerald-50/40"
                : "border-neutral-200/80 bg-white"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-neutral-500">Лидов</span>
              <span
                className={`grid size-7 place-items-center rounded-lg ${
                  summary.leadsCaptured > 0
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-neutral-100 text-neutral-600"
                }`}
              >
                <UserCheck className="size-3.5" />
              </span>
            </div>
            <p
              className={`mt-1.5 text-2xl font-semibold tracking-tight tabular-nums ${
                summary.leadsCaptured > 0 ? "text-emerald-700" : "text-neutral-900"
              }`}
            >
              {summary.leadsCaptured}
            </p>
            <p className="mt-1 text-[11px] text-neutral-500">
              {summary.leadsCaptured > 0 ? "Зафиксированы контакты" : "Пока без контактов"}
            </p>
          </div>
        </div>
      ) : null}

      {/* Список сессий */}
      <section className="grid gap-4 rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-neutral-900">История голосовых сессий</h3>
            <p className="text-xs text-neutral-500">
              Аудиозаписи звонков, транскрипты диалогов и захваченные лиды виджета и демо.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadSessions()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-neutral-200/90 bg-white px-3 text-xs font-medium text-neutral-700 transition-colors hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900 disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Обновить
          </button>
        </div>

        {/* Фильтры */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: "Все", count: filterCounts.all },
              { id: "with_recording", label: "С записью", count: filterCounts.with_recording },
              { id: "with_leads", label: "С лидами", count: filterCounts.with_leads },
              { id: "widget", label: "Виджет", count: filterCounts.widget },
              { id: "demo", label: "Демо", count: filterCounts.demo },
            ] as const
          ).map((item) => {
            const selected = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-all ${
                  selected
                    ? "border-[#cf0234] bg-[#cf0234] text-white shadow-2xs"
                    : "border-neutral-200/80 bg-white text-neutral-600 hover:border-neutral-300 hover:text-neutral-900"
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none tabular-nums ${
                    selected ? "bg-white/20 text-white" : "bg-neutral-100 text-neutral-600"
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        {error ? (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
            <AlertCircle className="size-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        {loading && sessions.length === 0 ? (
          <div className="grid gap-2.5">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="h-16 animate-pulse rounded-xl border border-neutral-100 bg-neutral-100/80" />
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <div className="grid place-items-center gap-1.5 rounded-xl border border-dashed border-neutral-200 bg-neutral-50/70 px-4 py-10 text-center">
            <Headphones className="size-6 text-neutral-400" />
            <p className="text-sm font-medium text-neutral-700">Голосовых сессий пока не было</p>
            <p className="text-xs text-neutral-500">
              Запустите тест агента или встройте виджет на сайт — записи и диалоги появятся здесь автоматически.
            </p>
          </div>
        ) : filteredSessions.length === 0 ? (
          <div className="grid place-items-center gap-2 rounded-xl border border-dashed border-neutral-200 bg-neutral-50/70 px-4 py-8 text-center">
            <p className="text-sm font-medium text-neutral-700">По выбранному фильтру сессий не найдено</p>
            <button
              type="button"
              onClick={() => setFilter("all")}
              className="text-xs font-medium text-[#cf0234] hover:underline"
            >
              Показать все сессии
            </button>
          </div>
        ) : (
          <div className="grid gap-2.5">
            {filteredSessions.map((session) => {
              const displayStatus = resolveVoiceSessionDisplayStatus(session, maxSessionSeconds);
              const badge = STATUS_BADGE[displayStatus];
              const isExpanded = expandedId === session.id;
              const isCurrentTrack = playingSessionId === session.id;
              const isPlayingNow = isCurrentTrack && isAudioPlaying;
              const isLoadingAudio = audioLoadingId === session.id;
              const hasRecording = Boolean(session.has_recording);
              const totalDurSec =
                isCurrentTrack && audioDurationSec > 0
                  ? audioDurationSec
                  : (session.recording_duration_sec ?? session.duration_seconds ?? 0);
              const curSec = isCurrentTrack ? audioCurrentSec : 0;
              const fileSizeLabel = formatRecordingBytes(session.recording_size_bytes);
              const extLabel = (
                RECORDING_MIME_TO_EXT[(session.recording_mime_type ?? "").split(";")[0]?.toLowerCase() ?? ""] ?? "webm"
              ).toUpperCase();

              return (
                <div
                  key={session.id}
                  className={`overflow-hidden rounded-xl border transition-colors ${
                    isExpanded || isCurrentTrack
                      ? "border-neutral-300 bg-white shadow-xs"
                      : "border-neutral-200/80 bg-white hover:border-neutral-300"
                  }`}
                >
                  {/* Свернутая строка сессии */}
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      {hasRecording ? (
                        <button
                          type="button"
                          onClick={() => togglePlayRecording(session)}
                          aria-label={isPlayingNow ? "Пауза" : "Воспроизвести запись"}
                          title={isPlayingNow ? "Пауза" : "Прослушать запись звонка"}
                          className={`grid size-9 shrink-0 place-items-center rounded-full border transition-all ${
                            isPlayingNow
                              ? "border-[#cf0234] bg-[#cf0234] text-white shadow-xs"
                              : "border-rose-200 bg-rose-50 text-[#cf0234] hover:border-[#cf0234] hover:bg-[#cf0234] hover:text-white"
                          }`}
                        >
                          {isLoadingAudio ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : isPlayingNow ? (
                            <Pause className="size-4" />
                          ) : (
                            <Play className="ml-0.5 size-4" />
                          )}
                        </button>
                      ) : (
                        <span
                          title="Аудиозапись не сохранена"
                          aria-label="Аудиозапись не сохранена"
                          className="grid size-9 shrink-0 place-items-center rounded-full border border-neutral-200/80 bg-neutral-50 text-neutral-300"
                        >
                          <Volume2 className="size-4" />
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : session.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-neutral-900 tabular-nums">
                            {formatDate(session.started_at)}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.badgeClass}`}
                          >
                            <span className={`size-1.5 rounded-full ${badge.dotClass}`} />
                            {badge.label}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                              session.source === "demo"
                                ? "border-rose-200 bg-rose-50 text-[#be123c]"
                                : "border-neutral-200 bg-neutral-50 text-neutral-600"
                            }`}
                          >
                            {session.source === "demo" ? (
                              <>
                                <Sparkles className="size-2.5" />
                                Демо
                              </>
                            ) : (
                              <>
                                <Globe className="size-2.5" />
                                {session.origin_host || "Виджет"}
                              </>
                            )}
                          </span>
                          {session.lead_captured ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                              <UserCheck className="size-3" />
                              Лид
                            </span>
                          ) : null}
                        </div>
                      </button>
                    </div>

                    <div className="flex items-center gap-2 text-xs tabular-nums">
                      <span className="hidden text-neutral-500 sm:inline">
                        Реплик: {session.turns_count}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-lg bg-neutral-100 px-2 py-1 font-medium text-neutral-700">
                        <Clock className="size-3 text-neutral-500" />
                        {formatDuration(session.duration_seconds)}
                      </span>
                      {hasRecording ? (
                        <button
                          type="button"
                          onClick={() => void handleDownloadRecording(session)}
                          disabled={downloadingId === session.id}
                          title="Скачать запись"
                          aria-label="Скачать аудиозапись"
                          className="grid size-8 place-items-center rounded-lg border border-neutral-200/80 bg-white text-neutral-600 transition-colors hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900 disabled:opacity-50"
                        >
                          {downloadingId === session.id ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Download className="size-3.5" />
                          )}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : session.id)}
                        aria-label={isExpanded ? "Свернуть детали" : "Раскрыть детали"}
                        className="grid size-8 place-items-center rounded-lg border border-neutral-200/80 bg-white text-neutral-500 transition-colors hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
                      >
                        <ChevronDown
                          className={`size-4 transition-transform duration-150 ${isExpanded ? "rotate-180" : ""}`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Раскрытая область: встроенный аудиоплеер + транскрипт + тех.метаданные */}
                  {isExpanded || isCurrentTrack ? (
                    <div className="grid gap-3 border-t border-neutral-100 bg-neutral-50/60 px-4 py-3.5">
                      {hasRecording ? (
                        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-neutral-200/90 bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                          <button
                            type="button"
                            onClick={() => togglePlayRecording(session)}
                            aria-label={isPlayingNow ? "Пауза" : "Воспроизвести"}
                            className="grid size-8 shrink-0 place-items-center rounded-full bg-[#cf0234] text-white transition-colors hover:bg-[#b5022d]"
                          >
                            {isLoadingAudio ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : isPlayingNow ? (
                              <Pause className="size-3.5" />
                            ) : (
                              <Play className="ml-0.5 size-3.5" />
                            )}
                          </button>

                          <div className="flex min-w-[160px] flex-1 items-center gap-2.5">
                            <input
                              type="range"
                              min={0}
                              max={Math.max(1, totalDurSec)}
                              step={0.1}
                              value={Math.min(Math.max(1, totalDurSec), curSec)}
                              onChange={(event) => {
                                if (!isCurrentTrack) {
                                  togglePlayRecording(session);
                                }
                                handleSeek(Number(event.target.value));
                              }}
                              aria-label="Перемотка аудиозаписи"
                              className="h-1.5 flex-1 cursor-pointer accent-[#cf0234]"
                            />
                            <span className="shrink-0 font-mono text-[11px] text-neutral-500 tabular-nums">
                              {formatDuration(curSec)} / {formatDuration(totalDurSec)}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={cyclePlaybackRate}
                              title="Скорость воспроизведения"
                              className="rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1 text-[11px] font-semibold text-neutral-700 tabular-nums transition-colors hover:bg-neutral-100"
                            >
                              {playbackRate}×
                            </button>
                            <span className="rounded-md border border-neutral-200/80 bg-neutral-50 px-2 py-1 text-[10px] font-medium text-neutral-500">
                              {extLabel}
                              {fileSizeLabel ? ` · ${fileSizeLabel}` : ""}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleDownloadRecording(session)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-neutral-200 bg-white px-2.5 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-50 hover:text-neutral-900"
                            >
                              <Download className="size-3" />
                              Скачать
                            </button>
                          </div>
                        </div>
                      ) : null}

                      {audioError?.sessionId === session.id ? (
                        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                          <AlertCircle className="size-3.5 shrink-0" />
                          <span>{audioError.message}</span>
                        </div>
                      ) : null}

                      {isExpanded ? (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-neutral-700">Транскрипт диалога</span>
                            {session.transcript.length > 0 ? (
                              <button
                                type="button"
                                onClick={() => void handleCopyTranscript(session)}
                                className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900"
                              >
                                {copiedId === session.id ? (
                                  <>
                                    <Check className="size-3 text-emerald-600" />
                                    Скопировано
                                  </>
                                ) : (
                                  <>
                                    <Copy className="size-3" />
                                    Копировать диалог
                                  </>
                                )}
                              </button>
                            ) : null}
                          </div>

                          {session.transcript.length === 0 ? (
                            <p className="rounded-xl border border-dashed border-neutral-200 bg-white py-5 text-center text-xs text-neutral-500">
                              В этой сессии нет сохранённых реплик.
                            </p>
                          ) : (
                            <ul className="grid max-h-72 gap-2 overflow-y-auto pr-1">
                              {session.transcript.map((entry, idx) => (
                                <li
                                  key={`${session.id}-${idx}`}
                                  className={`rounded-xl border px-3.5 py-2.5 text-xs leading-5 ${
                                    entry.role === "user"
                                      ? "border-neutral-200 bg-white text-neutral-800"
                                      : "border-rose-200/80 bg-rose-50/50 text-neutral-900"
                                  }`}
                                >
                                  <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-neutral-500">
                                    <span className="inline-flex items-center gap-1 font-medium text-neutral-700">
                                      {entry.source === "text" ? (
                                        <MessageSquareText className="size-3 text-neutral-400" />
                                      ) : (
                                        <Mic className="size-3 text-[#cf0234]" />
                                      )}
                                      {entry.role === "user" ? "Клиент" : "Агент"}
                                    </span>
                                    {entry.ts ? <span className="tabular-nums">{formatDate(entry.ts)}</span> : null}
                                  </div>
                                  <p className="whitespace-pre-wrap">{entry.text}</p>
                                </li>
                              ))}
                            </ul>
                          )}

                          {/* Служебные метаданные в компактном подвале карточки */}
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200/70 pt-2.5 text-[11px] text-neutral-500 tabular-nums">
                            <div className="flex flex-wrap items-center gap-3">
                              <span>Токенов: {session.tokens_used}</span>
                              <span>Списано: {session.sc_spent} SC</span>
                              <span>Реплик: {session.turns_count}</span>
                            </div>
                            <span className="font-mono text-[10px] text-neutral-400">ID: {session.id}</span>
                          </div>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
