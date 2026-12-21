"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useI18n } from "@/lib/i18n/locale-provider";

type AudioPlayerProps = {
  src: string;
  initialDurationSec?: number | null;
};

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function AudioPlayer({ src, initialDurationSec = null }: AudioPlayerProps) {
  const { t } = useI18n();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(
    typeof initialDurationSec === "number" && initialDurationSec > 0 ? initialDurationSec : 0,
  );

  useEffect(() => {
    const el = audioRef.current;
    return () => {
      if (el) el.pause();
    };
  }, []);

  function togglePlay() {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      void el.play().then(
        () => setPlaying(true),
        () => setPlaying(false),
      );
    }
  }

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3 py-2">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(event) => {
          const d = event.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(event) => {
          setCurrentTime(event.currentTarget.currentTime);
        }}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
      />

      <button
        type="button"
        aria-label={playing ? t("crm.drawer.audioPause") : t("crm.drawer.audioPlay")}
        onClick={togglePlay}
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-zinc-900 text-white transition-colors hover:bg-[#cf0234]"
      >
        {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="ml-0.5 h-3.5 w-3.5" />}
      </button>

      <div
        role="slider"
        tabIndex={0}
        aria-label={t("crm.drawer.audioSeek")}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration || 100)}
        aria-valuenow={Math.round(currentTime)}
        onClick={(event) => {
          const el = audioRef.current;
          if (!el || duration <= 0) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
          el.currentTime = ratio * duration;
          setCurrentTime(el.currentTime);
        }}
        className="relative h-1.5 flex-1 cursor-pointer overflow-hidden rounded-full bg-zinc-200"
      >
        <div
          className="h-full rounded-full bg-[#cf0234] transition-[width] duration-75"
          style={{ width: `${progress}%` }}
        />
      </div>

      <span className="shrink-0 font-mono text-[11px] text-zinc-500">
        {formatDuration(playing || currentTime > 0 ? currentTime : duration)}
      </span>
    </div>
  );
}
