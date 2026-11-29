"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Pause, Play, Volume2, VolumeX, X } from "lucide-react";

import { AI_AVATARS, consultantPortrait, findAvatar } from "@/lib/sites/ai-avatars";
import type { ConsultantMode, QuizConsultant, QuizStep, StepHelper, ThemePreset } from "@/lib/sites/quiz-schema";
import type { QuizPalette } from "@/lib/sites/theme";

export type NoteTone = "dark" | "light" | "warm";

const NOTES: Record<NoteTone, { line: string; body: string; strong: string; name: string; role: string; label: string; ring: string; placeholder: string }> = {
  dark: {
    line: "rgba(255,255,255,0.08)",
    body: "rgba(255,255,255,0.70)",
    strong: "#FFFFFF",
    name: "rgba(255,255,255,0.90)",
    role: "rgba(255,255,255,0.48)",
    label: "rgba(255,255,255,0.40)",
    ring: "rgba(255,255,255,0.15)",
    placeholder: "rgba(255,255,255,0.35)",
  },
  light: {
    line: "rgba(9,9,11,0.08)",
    body: "#52525B",
    strong: "#09090B",
    name: "rgba(9,9,11,0.90)",
    role: "rgba(9,9,11,0.48)",
    label: "rgba(9,9,11,0.40)",
    ring: "rgba(0,0,0,0.10)",
    placeholder: "rgba(9,9,11,0.35)",
  },
  warm: {
    line: "rgba(28,25,23,0.10)",
    body: "#57534E",
    strong: "#0C0A09",
    name: "rgba(28,25,23,0.90)",
    role: "rgba(28,25,23,0.48)",
    label: "rgba(28,25,23,0.40)",
    ring: "rgba(0,0,0,0.10)",
    placeholder: "rgba(28,25,23,0.35)",
  },
};

export function noteTone(preset: ThemePreset): NoteTone {
  if (preset === "light_minimal") return "light";
  if (preset === "editorial_warm") return "warm";
  return "dark";
}

export type ResolvedConsultant = {
  mode: "text" | "video";
  name: string;
  role: string;
  portrait: string | null;
  text: string;
  videoUrl: string;
  poster: string | null;
  placeholder: boolean;
};

export function resolveConsultant(consultant: QuizConsultant, step: QuizStep, preview = false): ResolvedConsultant | null {
  if (!consultant.enabled || !step.helper.enabled) return null;
  const mode = stepMode(step.helper);
  const named = AI_AVATARS.find((item) => consultant.name.trim().startsWith(item.name.split(" ")[0] ?? ""));
  const portrait = consultantPortrait(consultant) || (mode === "ai_avatar" ? findAvatar(step.helper.aiAvatar.avatarId)?.previewImageUrl ?? null : null) || named?.previewImageUrl || null;
  const written = step.helper.text.trim();
  const spoken = step.helper.aiAvatar.script.trim();
  const text = mode === "ai_avatar" ? spoken || written : written;
  const generated = step.helper.aiAvatar.videoUrl;
  const own = step.helper.customVideoUrl;
  const playable = mode === "custom_video" ? own : mode === "ai_avatar" ? generated : null;
  const base = { name: consultant.name, role: consultant.role, portrait, text };
  if (mode !== "text" && playable) {
    return { ...base, mode: "video", videoUrl: playable, poster: step.helper.customVideoPosterUrl, placeholder: false };
  }
  if (!text) {
    if (!preview || mode !== "text") return null;
    return { ...base, mode: "text", text: "", videoUrl: "", poster: null, placeholder: true };
  }
  return { ...base, mode: "text", videoUrl: "", poster: null, placeholder: false };
}

export function useConsultantNarrow(compact: boolean) {
  const [narrow, setNarrow] = useState(compact);
  useEffect(() => {
    if (compact) {
      setNarrow(true);
      return;
    }
    const query = window.matchMedia("(max-width: 1023px)");
    const apply = () => setNarrow(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, [compact]);
  return narrow;
}

export function ConsultantHost({
  resolved,
  palette,
  compact,
  framed,
  stepId,
  variant,
  tone,
}: {
  resolved: ResolvedConsultant;
  palette: QuizPalette;
  compact: boolean;
  framed: boolean;
  stepId: string;
  variant: "card" | "bubble";
  tone: NoteTone;
}) {
  if (variant === "bubble") {
    if (resolved.mode !== "video") return null;
    return <VideoBubble resolved={resolved} palette={palette} framed={framed} stepId={stepId} />;
  }
  return <StepConsultantWidget resolved={resolved} palette={palette} compact={compact} framed={framed} stepId={stepId} tone={tone} />;
}

export function StepConsultantWidget({
  resolved,
  palette,
  compact,
  framed,
  stepId,
  tone,
}: {
  resolved: ResolvedConsultant;
  palette: QuizPalette;
  compact: boolean;
  framed: boolean;
  stepId: string;
  tone: NoteTone;
}) {
  void framed;
  return <Editorial resolved={resolved} palette={palette} compact={compact} stepId={stepId} tone={tone} />;
}

export function ExpertSign({ consultant, palette }: { consultant: QuizConsultant; palette: QuizPalette }) {
  if (!consultant.enabled || !consultant.showOnLeadScreen || !consultant.name.trim()) return null;
  return (
    <div className="mt-6 flex items-center gap-3">
      <Face name={consultant.name} src={consultantPortrait(consultant)} size={32} palette={palette} />
      <p className="min-w-0 text-[13px] leading-4">
        <span className="block font-medium">{consultant.name}</span>
        <span className="block text-[11px]" style={{ color: palette.muted }}>{consultant.role}</span>
      </p>
    </div>
  );
}

function Editorial({ resolved, palette, compact, stepId, tone }: { resolved: ResolvedConsultant; palette: QuizPalette; compact: boolean; stepId: string; tone: NoteTone }) {
  const ink = NOTES[tone];
  const copy = (
    <div key={stepId} style={{ animation: "quiz-note-in 220ms ease-out" }}>
      {resolved.placeholder ? (
        <p className="text-[14px] italic leading-[1.65]" style={{ color: ink.placeholder }}><span>Добавьте комментарий эксперта в панели справа…</span></p>
      ) : resolved.text ? (
        <p className="text-[14px] leading-[1.65]"><Rich text={resolved.text} body={ink.body} strong={ink.strong} /></p>
      ) : null}
    </div>
  );
  const video = resolved.mode === "video" ? (
    <PortraitVideo src={resolved.videoUrl} poster={resolved.poster} stepId={stepId} className={compact ? "aspect-video w-full max-w-[160px]" : "mb-5 aspect-[4/5] w-full max-w-[220px]"} />
  ) : null;
  if (compact) {
    return (
      <aside className="mt-4 border-t pt-3" style={{ borderColor: ink.line }}>
        <Byline resolved={resolved} palette={palette} ink={ink} size={28} />
        {video ? <div className="mt-3 max-w-[120px]">{video}</div> : null}
        {resolved.placeholder || resolved.text ? <div className="mt-2">{copy}</div> : null}
      </aside>
    );
  }
  return (
    <aside className="border-l py-1 pl-7 lg:pl-8" style={{ borderColor: ink.line }}>
      <p className="mb-3 text-[10.5px] font-medium uppercase tracking-[0.14em]" style={{ color: ink.label }}><span>Комментарий эксперта</span></p>
      {video}
      {copy}
      <Byline resolved={resolved} palette={palette} ink={ink} size={40} />
    </aside>
  );
}

function Byline({ resolved, palette, ink, size }: { resolved: ResolvedConsultant; palette: QuizPalette; ink: (typeof NOTES)["dark"]; size: number }) {
  return (
    <div className={size > 32 ? "mt-5 flex items-center gap-3" : "flex items-center gap-2.5"}>
      <span className="relative shrink-0">
        <Face name={resolved.name} src={resolved.portrait} size={size} palette={palette} ring={ink.ring} />
        <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500" style={{ boxShadow: `0 0 0 2px ${palette.bg}` }} />
      </span>
      <p className="min-w-0">
        <span className="block truncate text-[13px] font-medium leading-4" style={{ color: ink.name }}>{resolved.name}</span>
        <span className="mt-0.5 block truncate text-[11.5px] leading-4" style={{ color: ink.role }}>{resolved.role}</span>
      </p>
    </div>
  );
}

function Caption({ text, palette }: { text: string; palette: QuizPalette }) {
  return (
    <p className="text-sm leading-relaxed" style={{ color: palette.muted }}>
      <Rich text={text} body={palette.muted} strong={palette.fg} />
    </p>
  );
}

function VideoBubble({ resolved, palette, framed, stepId }: { resolved: ResolvedConsultant; palette: QuizPalette; framed: boolean; stepId: string }) {
  const [open, setOpen] = useState(false);
  const preview = useRef<HTMLVideoElement>(null);
  const modal = useRef<HTMLVideoElement>(null);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    setOpen(false);
    const node = preview.current;
    return () => {
      if (!node) return;
      node.pause();
      node.muted = true;
      node.currentTime = 0;
    };
  }, [stepId]);
  return (
    <>
      <button
        type="button"
        className={`${framed ? "absolute" : "fixed"} bottom-4 right-4 z-20 grid justify-items-end gap-1`}
        onClick={() => setOpen(true)}
      >
        <span className="relative grid h-[60px] w-[60px] place-items-center overflow-hidden rounded-full" style={{ boxShadow: `0 0 0 1px ${palette.accent}` }}>
          <video ref={preview} src={resolved.videoUrl} poster={resolved.poster ?? undefined} muted autoPlay loop playsInline className="h-full w-full object-cover" onLoadedMetadata={(event) => setSeconds(Math.round(event.currentTarget.duration || 0))} />
          <Play className="absolute h-4 w-4" color="#fff" fill="#fff" />
        </span>
        <span className="text-[10px]" style={{ color: palette.muted }}><span>{`Подсказка · ${clock(seconds)}`}</span></span>
      </button>
      {open ? (
        <div className={`${framed ? "absolute" : "fixed"} inset-0 z-30 flex items-end justify-center`} style={{ background: "rgba(0,0,0,0.55)" }}>
          <div className="w-full max-w-sm rounded-t-2xl p-4" style={{ background: palette.bg, color: palette.fg }}>
            <div className="mb-3 flex justify-end">
              <button type="button" aria-label="Закрыть" onClick={() => { modal.current?.pause(); setOpen(false); }}>
                <X className="h-4 w-4" color={palette.fg} />
              </button>
            </div>
            <PortraitVideo src={resolved.videoUrl} poster={resolved.poster} stepId={stepId} className="aspect-[4/5] w-full" startWithSound videoRef={modal} />
            {resolved.text ? <div className="mt-3"><Caption text={resolved.text} palette={palette} /></div> : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

function PortraitVideo({
  src,
  poster,
  stepId,
  className,
  startWithSound = false,
  videoRef,
}: {
  src: string;
  poster: string | null;
  stepId: string;
  className: string;
  startWithSound?: boolean;
  videoRef?: RefObject<HTMLVideoElement | null>;
}) {
  const local = useRef<HTMLVideoElement>(null);
  const ref = videoRef ?? local;
  const [sound, setSound] = useState(startWithSound);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.pause();
    node.currentTime = 0;
    node.muted = !startWithSound;
    node.loop = !startWithSound;
    setSound(startWithSound);
    setProgress(0);
    setPaused(false);
    void node.play().catch(() => setPaused(true));
    return () => {
      node.pause();
      node.muted = true;
      node.currentTime = 0;
    };
  }, [stepId, src, startWithSound, ref]);
  function enableSound() {
    const node = ref.current;
    if (!node) return;
    node.currentTime = 0;
    node.muted = false;
    node.loop = false;
    setSound(true);
    setPaused(false);
    void node.play();
  }
  return (
    <div className={`relative overflow-hidden rounded-2xl ${className}`} style={{ background: "#141418" }}>
      <video
        ref={ref}
        src={src}
        poster={poster ?? undefined}
        muted={!startWithSound}
        autoPlay
        loop={!startWithSound}
        playsInline
        className="h-full w-full object-cover"
        onTimeUpdate={(event) => {
          const node = event.currentTarget;
          setProgress(node.duration ? node.currentTime / node.duration : 0);
        }}
      />
      <div className="absolute inset-x-0 bottom-0 grid gap-2 p-3" style={{ background: "linear-gradient(transparent, rgba(0,0,0,0.55))" }}>
        {sound ? <span className="h-0.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.25)" }}><span className="block h-full" style={{ width: `${progress * 100}%`, background: "#fff" }} /></span> : null}
        <div className="flex items-center gap-2">
          {sound ? (
            <button type="button" className="grid h-8 w-8 place-items-center rounded-full" style={{ background: "rgba(0,0,0,0.45)" }} onClick={() => {
              const node = ref.current;
              if (!node) return;
              if (node.paused) void node.play();
              else node.pause();
              setPaused(node.paused);
            }}>
              {paused ? <Play className="h-3.5 w-3.5" color="#fff" fill="#fff" /> : <Pause className="h-3.5 w-3.5" color="#fff" />}
            </button>
          ) : (
            <button type="button" className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px]" style={{ background: "rgba(0,0,0,0.45)", color: "#fff" }} onClick={enableSound}>
              <Volume2 className="h-3.5 w-3.5" color="#fff" />
              <span>Включить звук</span>
            </button>
          )}
          {sound ? (
            <button type="button" className="grid h-8 w-8 place-items-center rounded-full" style={{ background: "rgba(0,0,0,0.45)" }} onClick={() => {
              const node = ref.current;
              if (!node) return;
              node.muted = !node.muted;
              setSound(!node.muted);
            }}>
              <VolumeX className="h-3.5 w-3.5" color="#fff" />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Face({ name, src, size, palette, ring }: { name: string; src: string | null; size: number; palette: QuizPalette; ring?: string }) {
  const frame = ring ? { boxShadow: `0 0 0 1px ${ring}` } : undefined;
  if (src) return <img src={src} alt="" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size, ...frame }} />;
  const letters = name.split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase() || "A";
  return (
    <span className="grid shrink-0 place-items-center rounded-full text-[11px] font-medium" style={{ width: size, height: size, background: palette.card, color: palette.fg, boxShadow: ring ? `0 0 0 1px ${ring}` : undefined, border: ring ? undefined : `1px solid ${palette.line}` }}>
      <span>{letters}</span>
    </span>
  );
}

function Rich({ text, body, strong }: { text: string; body: string; strong: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, index) => part.startsWith("**") && part.endsWith("**")
        ? <strong key={index} className="font-medium" style={{ color: strong }}><span>{part.slice(2, -2)}</span></strong>
        : <span key={index} style={{ color: body }}>{part}</span>)}
    </>
  );
}

function stepMode(helper: StepHelper): ConsultantMode {
  return helper.mode === "ai_avatar" || helper.mode === "custom_video" ? helper.mode : "text";
}

function clock(total: number) {
  const seconds = Math.max(0, total);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
