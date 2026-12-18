"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Pause, Play, Volume2, VolumeX, X } from "lucide-react";

import { InlineEditableText } from "@/components/sites/inline-editable-text";
import { AI_AVATARS, consultantPortrait, findAvatar } from "@/lib/sites/ai-avatars";
import { getSiteDictionary, type SiteLanguage } from "@/lib/sites/i18n";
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
  const name = consultant.name.trim();
  const role = consultant.role.trim();
  const named = name ? AI_AVATARS.find((item) => name.startsWith(item.name.split(" ")[0] ?? "")) : undefined;
  const portrait = consultantPortrait(consultant) || (mode === "ai_avatar" ? findAvatar(step.helper.aiAvatar.avatarId)?.previewImageUrl ?? null : null) || named?.previewImageUrl || null;
  const written = step.helper.text.trim();
  const spoken = step.helper.aiAvatar.script.trim();
  const text = mode === "ai_avatar" ? spoken || written : written;
  const generated = step.helper.aiAvatar.videoUrl;
  const own = step.helper.customVideoUrl;
  const playable = mode === "custom_video" ? own : mode === "ai_avatar" ? generated : null;
  const base = { name, role, portrait, text };
  if (mode !== "text" && playable) {
    return { ...base, mode: "video", videoUrl: playable, poster: step.helper.customVideoPosterUrl, placeholder: false };
  }
  if (!text) {
    if (!preview || mode !== "text") return null;
    return { ...base, mode: "text", text: "", videoUrl: "", poster: null, placeholder: true };
  }
  return { ...base, mode: "text", videoUrl: "", poster: null, placeholder: false };
}

export function ConsultantHost({
  resolved,
  palette,
  compact,
  framed,
  stepId,
  variant,
  tone,
  language = "ru",
  editable = false,
  maxTextLength = 180,
  onTextChange,
  onNameChange,
  onRoleChange,
}: {
  resolved: ResolvedConsultant;
  palette: QuizPalette;
  compact: boolean;
  framed: boolean;
  stepId: string;
  variant: "card" | "bubble";
  tone: NoteTone;
  language?: SiteLanguage;
  editable?: boolean;
  maxTextLength?: number;
  onTextChange?: (next: string) => void;
  onNameChange?: (next: string) => void;
  onRoleChange?: (next: string) => void;
}) {
  if (variant === "bubble") {
    if (resolved.mode !== "video") return null;
    return <VideoBubble resolved={resolved} palette={palette} framed={framed} stepId={stepId} language={language} />;
  }
  return (
    <StepConsultantWidget
      resolved={resolved}
      palette={palette}
      compact={compact}
      framed={framed}
      stepId={stepId}
      tone={tone}
      language={language}
      editable={editable}
      maxTextLength={maxTextLength}
      onTextChange={onTextChange}
      onNameChange={onNameChange}
      onRoleChange={onRoleChange}
    />
  );
}

export function StepConsultantWidget({
  resolved,
  palette,
  compact,
  framed,
  stepId,
  tone,
  language = "ru",
  editable = false,
  maxTextLength = 180,
  onTextChange,
  onNameChange,
  onRoleChange,
}: {
  resolved: ResolvedConsultant;
  palette: QuizPalette;
  compact: boolean;
  framed: boolean;
  stepId: string;
  tone: NoteTone;
  language?: SiteLanguage;
  editable?: boolean;
  maxTextLength?: number;
  onTextChange?: (next: string) => void;
  onNameChange?: (next: string) => void;
  onRoleChange?: (next: string) => void;
}) {
  void framed;
  return (
    <Editorial
      resolved={resolved}
      palette={palette}
      compact={compact}
      stepId={stepId}
      tone={tone}
      language={language}
      editable={editable}
      maxTextLength={maxTextLength}
      onTextChange={onTextChange}
      onNameChange={onNameChange}
      onRoleChange={onRoleChange}
    />
  );
}

export function ExpertSign({
  consultant,
  palette,
  editable = false,
  onNameChange,
  onRoleChange,
}: {
  consultant: QuizConsultant;
  palette: QuizPalette;
  editable?: boolean;
  onNameChange?: (next: string) => void;
  onRoleChange?: (next: string) => void;
}) {
  const name = consultant.name.trim();
  const role = consultant.role.trim();
  if (!consultant.enabled || !consultant.showOnLeadScreen || (!name && !role && !editable)) return null;
  return (
    <div className="mt-6 flex items-center gap-3">
      <Face name={name || role} src={consultantPortrait(consultant)} size={32} palette={palette} />
      <p className="min-w-0 flex-1 text-[13px] leading-4">
        {name || (editable && onNameChange) ? (
          <InlineEditableText
            editable={editable && Boolean(onNameChange)}
            value={consultant.name}
            maxLength={60}
            placeholder="Имя эксперта"
            ariaLabel="Имя эксперта"
            onChange={onNameChange}
            className="block font-medium"
          />
        ) : null}
        {role || (editable && onRoleChange) ? (
          <InlineEditableText
            editable={editable && Boolean(onRoleChange)}
            value={consultant.role}
            maxLength={80}
            placeholder="Должность / подпись"
            ariaLabel="Должность эксперта"
            onChange={onRoleChange}
            className={`${name || (editable && onNameChange) ? "mt-0.5 " : ""}block text-[11px]`}
            style={{ color: palette.muted }}
          />
        ) : null}
      </p>
    </div>
  );
}

function Editorial({
  resolved,
  palette,
  compact,
  stepId,
  tone,
  language,
  editable = false,
  maxTextLength = 180,
  onTextChange,
  onNameChange,
  onRoleChange,
}: {
  resolved: ResolvedConsultant;
  palette: QuizPalette;
  compact: boolean;
  stepId: string;
  tone: NoteTone;
  language: SiteLanguage;
  editable?: boolean;
  maxTextLength?: number;
  onTextChange?: (next: string) => void;
  onNameChange?: (next: string) => void;
  onRoleChange?: (next: string) => void;
}) {
  const dict = getSiteDictionary(language);
  const ink = NOTES[tone];
  const canEditText = editable && Boolean(onTextChange);
  const copy = canEditText ? (
    <div key={stepId} className={compact ? "mt-2" : "mt-2 lg:mt-0"} style={{ animation: "quiz-note-in 220ms ease-out" }}>
      <p className="break-words text-[14px] leading-[1.65]" style={{ color: ink.body }}>
        <InlineEditableText
          multiline
          editable
          value={resolved.text}
          maxLength={maxTextLength}
          placeholder={dict.consultantPlaceholder}
          ariaLabel="Подсказка эксперта"
          renderDisplay={(val) => <Rich text={val} body={ink.body} strong={ink.strong} />}
          onChange={onTextChange}
        />
      </p>
    </div>
  ) : (
    <div key={stepId} className={compact ? "mt-2" : "mt-2 lg:mt-0"} style={{ animation: "quiz-note-in 220ms ease-out" }}>
      {resolved.placeholder ? (
        <p className="break-words text-[14px] italic leading-[1.65]" style={{ color: ink.placeholder }}><span>{dict.consultantPlaceholder}</span></p>
      ) : resolved.text ? (
        <p className="break-words text-[14px] leading-[1.65]"><Rich text={resolved.text} body={ink.body} strong={ink.strong} /></p>
      ) : null}
    </div>
  );
  const video = resolved.mode === "video" ? (
    <PortraitVideo src={resolved.videoUrl} poster={resolved.poster} stepId={stepId} language={language} className={compact ? "mt-3 aspect-video w-full max-w-[160px]" : "mt-3 aspect-video w-full max-w-[160px] lg:mb-5 lg:mt-0 lg:aspect-[4/5] lg:max-w-[220px]"} />
  ) : null;
  const showByline = Boolean(resolved.portrait || resolved.name || resolved.role || (editable && (onNameChange || onRoleChange)));
  return (
    <aside className={`flex min-w-0 flex-col ${compact ? "" : "lg:border-l lg:py-1 lg:pl-7"}`} style={compact ? undefined : { borderColor: ink.line }}>
      <p className={`mb-3 text-[10.5px] font-medium uppercase tracking-[0.14em] ${compact ? "hidden" : "hidden lg:block"}`} style={{ color: ink.label }}><span>{dict.consultantLabel}</span></p>
      {video}
      {canEditText || resolved.placeholder || resolved.text ? copy : null}
      {showByline ? (
        <div className={compact ? "order-first" : "order-first lg:order-none"}>
          <Byline
            resolved={resolved}
            palette={palette}
            ink={ink}
            compact={compact}
            editable={editable}
            onNameChange={onNameChange}
            onRoleChange={onRoleChange}
          />
        </div>
      ) : null}
    </aside>
  );
}

function Byline({
  resolved,
  palette,
  ink,
  compact,
  editable = false,
  onNameChange,
  onRoleChange,
}: {
  resolved: ResolvedConsultant;
  palette: QuizPalette;
  ink: (typeof NOTES)["dark"];
  compact: boolean;
  editable?: boolean;
  onNameChange?: (next: string) => void;
  onRoleChange?: (next: string) => void;
}) {
  const name = resolved.name.trim();
  const role = resolved.role.trim();
  const canEditName = editable && Boolean(onNameChange);
  const canEditRole = editable && Boolean(onRoleChange);
  if (!resolved.portrait && !name && !role && !canEditName && !canEditRole) return null;
  return (
    <div className={compact ? "flex items-center gap-2.5" : "flex items-center gap-2.5 lg:mt-5 lg:gap-3"}>
      <span className={`relative block shrink-0 ${compact ? "h-7 w-7" : "h-7 w-7 lg:h-10 lg:w-10"}`}>
        <Face name={name || role} src={resolved.portrait} size={28} palette={palette} ring={ink.ring} fill />
        <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500" style={{ boxShadow: `0 0 0 2px ${palette.bg}` }} />
      </span>
      {name || role || canEditName || canEditRole ? (
        <p className="min-w-0 flex-1">
          {name || canEditName ? (
            <InlineEditableText
              editable={canEditName}
              value={resolved.name}
              maxLength={60}
              placeholder="Имя эксперта"
              ariaLabel="Имя эксперта"
              onChange={onNameChange}
              className={`block text-[13px] font-medium leading-4 ${canEditName ? "" : "truncate"}`}
              style={{ color: ink.name }}
            />
          ) : null}
          {role || canEditRole ? (
            <InlineEditableText
              editable={canEditRole}
              value={resolved.role}
              maxLength={80}
              placeholder="Должность / подпись"
              ariaLabel="Должность эксперта"
              onChange={onRoleChange}
              className={`${name || canEditName ? "mt-0.5 " : ""}block text-[11.5px] leading-4 ${canEditRole ? "" : "truncate"}`}
              style={{ color: ink.role }}
            />
          ) : null}
        </p>
      ) : null}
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

function VideoBubble({ resolved, palette, framed, stepId, language }: { resolved: ResolvedConsultant; palette: QuizPalette; framed: boolean; stepId: string; language: SiteLanguage }) {
  const dict = getSiteDictionary(language);
  const [openStepId, setOpenStepId] = useState<string | null>(null);
  const open = openStepId === stepId;
  const preview = useRef<HTMLVideoElement>(null);
  const modal = useRef<HTMLVideoElement>(null);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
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
        onClick={() => setOpenStepId(stepId)}
      >
        <span className="relative grid h-[60px] w-[60px] place-items-center overflow-hidden rounded-full" style={{ boxShadow: `0 0 0 1px ${palette.accent}` }}>
          <video ref={preview} src={resolved.videoUrl} poster={resolved.poster ?? undefined} muted autoPlay loop playsInline className="h-full w-full object-cover" onLoadedMetadata={(event) => setSeconds(Math.round(event.currentTarget.duration || 0))} />
          <Play className="absolute h-4 w-4" color="#fff" fill="#fff" />
        </span>
        <span className="text-[10px]" style={{ color: palette.muted }}><span>{`${dict.consultantVideoHint} · ${clock(seconds)}`}</span></span>
      </button>
      {open ? (
        <div className={`${framed ? "absolute" : "fixed"} inset-0 z-30 flex items-end justify-center`} style={{ background: "rgba(0,0,0,0.55)" }}>
          <div className="w-full max-w-sm rounded-t-2xl p-4" style={{ background: palette.bg, color: palette.fg }}>
            <div className="mb-3 flex justify-end">
              <button type="button" aria-label={dict.closeAria} onClick={() => { modal.current?.pause(); setOpenStepId(null); }}>
                <X className="h-4 w-4" color={palette.fg} />
              </button>
            </div>
            <PortraitVideo src={resolved.videoUrl} poster={resolved.poster} stepId={stepId} language={language} className="aspect-[4/5] w-full" startWithSound videoRef={modal} />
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
  language,
  className,
  startWithSound = false,
  videoRef,
}: {
  src: string;
  poster: string | null;
  stepId: string;
  language: SiteLanguage;
  className: string;
  startWithSound?: boolean;
  videoRef?: RefObject<HTMLVideoElement | null>;
}) {
  const dict = getSiteDictionary(language);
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
              <span>{dict.unmuteVideo}</span>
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

function Face({ name, src, size, palette, ring, fill = false }: { name: string; src: string | null; size: number; palette: QuizPalette; ring?: string; fill?: boolean }) {
  const frame = ring ? { boxShadow: `0 0 0 1px ${ring}` } : undefined;
  const box = fill ? { width: "100%", height: "100%", ...frame } : { width: size, height: size, ...frame };
  if (src) return <img src={src} alt="" className="shrink-0 rounded-full object-cover" style={box} />;
  const letters = name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase() || "A";
  return (
    <span className="grid shrink-0 place-items-center rounded-full text-[11px] font-medium" style={{ ...box, background: palette.card, color: palette.fg, boxShadow: ring ? `0 0 0 1px ${ring}` : undefined, border: ring ? undefined : `1px solid ${palette.line}` }}>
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
