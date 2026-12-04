"use client";

import { Check, KeyRound, Loader2, Play, RotateCcw, Search, Square, Volume2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import {
  VOICE_STYLE_LABELS,
  type VoiceOption,
  type VoiceProvider,
  type VoiceStyleTag,
} from "@/lib/voice/types";

const DEFAULT_RUSSIAN_PREVIEW = "Привет! Подскажите, пожалуйста, чем могу помочь — давайте посмотрим варианты.";
const BUSINESS_RUSSIAN_PREVIEW = "Здравствуйте! Подскажите, какая у вас сейчас задача и в какие сроки планируете запуск?";

const SAFE_VOICE_ID = /^[A-Za-z0-9_-]{2,80}$/;

const GENDER_LABEL: Record<VoiceOption["gender"], string> = {
  female: "Женский",
  male: "Мужской",
  neutral: "Нейтральный",
};

const GENDER_FILTERS: ReadonlyArray<{ value: "all" | VoiceOption["gender"]; label: string }> = [
  { value: "all", label: "Все" },
  { value: "female", label: "Женские" },
  { value: "male", label: "Мужские" },
  { value: "neutral", label: "Нейтральные" },
];

const STYLE_FILTERS: ReadonlyArray<{ value: "all" | VoiceStyleTag; label: string }> = [
  { value: "all", label: "Любой стиль" },
  { value: "conversational", label: VOICE_STYLE_LABELS.conversational },
  { value: "business", label: VOICE_STYLE_LABELS.business },
  { value: "friendly", label: VOICE_STYLE_LABELS.friendly },
  { value: "energetic", label: VOICE_STYLE_LABELS.energetic },
  { value: "calm", label: VOICE_STYLE_LABELS.calm },
  { value: "deep", label: VOICE_STYLE_LABELS.deep },
];

export type VoicePreviewTarget = {
  id: string;
  name: string;
  provider: VoiceProvider;
};

type VoicePickerModalProps = {
  provider: VoiceProvider;
  voices: VoiceOption[];
  loading: boolean;
  selectedVoiceId: string;
  selectedVoiceName: string;
  greetingText?: string;
  elevenlabsConfigured: boolean;
  previewingId: string | null;
  playingId: string | null;
  onPreview: (voice: VoicePreviewTarget, previewText?: string) => void;
  onSelect: (voice: { id: string; name: string }) => void;
  onClose: () => void;
  accountHeaders: (extra?: HeadersInit) => Headers;
};

export function VoicePickerModal({
  provider,
  voices,
  loading,
  selectedVoiceId,
  selectedVoiceName,
  greetingText = "",
  elevenlabsConfigured,
  previewingId,
  playingId,
  onPreview,
  onSelect,
  onClose,
  accountHeaders,
}: VoicePickerModalProps) {
  const isCustomInitial = useMemo(
    () => provider === "elevenlabs" && !voices.some((voice) => voice.id === selectedVoiceId),
    [provider, voices, selectedVoiceId],
  );

  const [mode, setMode] = useState<"catalog" | "custom">(isCustomInitial ? "custom" : "catalog");
  const [pendingVoice, setPendingVoice] = useState<{ id: string; name: string }>({
    id: selectedVoiceId,
    name: selectedVoiceName,
  });

  const [sampleText, setSampleText] = useState(DEFAULT_RUSSIAN_PREVIEW);
  const [search, setSearch] = useState("");
  const [genderFilter, setGenderFilter] = useState<"all" | VoiceOption["gender"]>("all");
  const [styleFilter, setStyleFilter] = useState<"all" | VoiceStyleTag>("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | "russian" | "account" | "multilingual">("all");

  const [customId, setCustomId] = useState(isCustomInitial ? selectedVoiceId : "");
  const [customName, setCustomName] = useState(isCustomInitial ? selectedVoiceName : "");
  const [checkingId, setCheckingId] = useState(false);
  const [lookupInfo, setLookupInfo] = useState<VoiceOption | null>(null);
  const [lookupVerified, setLookupVerified] = useState<boolean | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const hasAccountVoices = useMemo(
    () => voices.some((voice) => voice.source === "account"),
    [voices],
  );

  const hasRussianNativeVoices = useMemo(
    () => voices.some((voice) => (voice.language ?? "").toLowerCase().includes("натив") || voice.tags?.includes("русский")),
    [voices],
  );

  const cleanGreeting = useMemo(() => {
    const trimmed = greetingText.trim();
    if (!trimmed || /\[[^\]]+\]/.test(trimmed)) return "";
    return trimmed.slice(0, 260);
  }, [greetingText]);

  const availableStyles = useMemo(() => {
    const present = new Set(voices.map((voice) => voice.style).filter(Boolean));
    return STYLE_FILTERS.filter((item) => item.value === "all" || present.has(item.value));
  }, [voices]);

  const filteredVoices = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return voices.filter((voice) => {
      if (genderFilter !== "all" && voice.gender !== genderFilter) return false;
      if (styleFilter !== "all" && voice.style !== styleFilter) return false;
      if (sourceFilter === "account" && voice.source !== "account") return false;
      if (
        sourceFilter === "russian" &&
        !(voice.language ?? "").toLowerCase().includes("натив") &&
        !voice.tags?.includes("русский")
      ) {
        return false;
      }
      if (
        sourceFilter === "multilingual" &&
        !`${voice.language ?? ""}`.toLowerCase().match(/мультиязыч|ru|multi/)
      ) {
        return false;
      }
      if (!needle) return true;
      const styleLabel = voice.style ? VOICE_STYLE_LABELS[voice.style] : "";
      const haystack = [
        voice.name,
        voice.id,
        voice.accent,
        voice.description,
        voice.language ?? "",
        styleLabel,
        GENDER_LABEL[voice.gender],
        ...(voice.tags ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [voices, search, genderFilter, styleFilter, sourceFilter]);

  const hasActiveFilters =
    Boolean(search.trim()) || genderFilter !== "all" || styleFilter !== "all" || sourceFilter !== "all";

  function resetFilters() {
    setSearch("");
    setGenderFilter("all");
    setStyleFilter("all");
    setSourceFilter("all");
  }

  async function handleLookupVoiceId() {
    const trimmed = customId.trim();
    if (!SAFE_VOICE_ID.test(trimmed)) {
      setLookupError("Некорректный Voice ID. Допустимы латинские буквы, цифры, «-» и «_» (от 2 до 80 символов).");
      setLookupInfo(null);
      setLookupVerified(null);
      return;
    }

    setCheckingId(true);
    setLookupError(null);
    try {
      const response = await fetch(
        `/api/voice/voices?provider=${encodeURIComponent(provider)}&voiceId=${encodeURIComponent(trimmed)}`,
        {
          credentials: "same-origin",
          headers: accountHeaders(),
        },
      );
      const data = (await response.json().catch(() => null)) as {
        voice?: VoiceOption;
        verified?: boolean;
        error?: string;
      } | null;

      if (!response.ok || !data?.voice) {
        setLookupInfo(null);
        setLookupVerified(null);
        setLookupError(data?.error ?? "Не удалось проверить Voice ID.");
        return;
      }

      setLookupInfo(data.voice);
      setLookupVerified(Boolean(data.verified));
      if (!customName.trim() || customName.trim().startsWith("Голос ")) {
        setCustomName(data.voice.name);
      }
    } catch {
      setLookupInfo(null);
      setLookupVerified(null);
      setLookupError("Ошибка соединения при проверке Voice ID.");
    } finally {
      setCheckingId(false);
    }
  }

  function applyCustomVoice() {
    const trimmed = customId.trim();
    if (!SAFE_VOICE_ID.test(trimmed)) {
      setLookupError("Укажите корректный Voice ID (латинские буквы, цифры, «-» и «_»).");
      return;
    }
    const resolvedName = customName.trim() || lookupInfo?.name || `Голос ${trimmed.slice(0, 8)}`;
    onSelect({ id: trimmed, name: resolvedName });
    onClose();
  }

  const trimmedCustomId = customId.trim();
  const customIdValid = SAFE_VOICE_ID.test(trimmedCustomId);
  const searchLooksLikeId = provider === "elevenlabs" && SAFE_VOICE_ID.test(search.trim());

  return createPortal(
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center bg-[#09090b]/55 p-3 sm:p-5 backdrop-blur-xs"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="voice-picker-modal-title"
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#e5e7eb] bg-[#ffffff] text-[#111827] shadow-2xl"
      >
        {/* Шапка */}
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e5e7eb] bg-[#ffffff] px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="voice-picker-modal-title" className="text-lg font-semibold text-[#111827] sm:text-xl">
                Выбор голоса
              </h2>
              <span className="rounded-full border border-[#e5e7eb] bg-[#f9fafb] px-2.5 py-0.5 text-xs font-medium text-[#4b5563]">
                {provider === "elevenlabs" ? "ElevenLabs" : "OpenAI"}
              </span>
              <span className="text-xs text-[#6b7280]">{voices.length} в каталоге</span>
            </div>
            <p className="mt-0.5 text-xs text-[#6b7280]">
              Подберите подходящий тембр и прослушайте пример или подключите любой голос из вашего аккаунта ElevenLabs.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть выбор голоса"
            className="grid size-8 shrink-0 place-items-center rounded-xl border border-[#e5e7eb] bg-[#ffffff] text-[#4b5563] transition-colors hover:bg-[#f3f4f6] hover:text-[#111827]"
          >
            <X className="size-4" />
          </button>

          {provider === "elevenlabs" ? (
            <div className="flex w-full items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setMode("catalog")}
                className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  mode === "catalog"
                    ? "bg-[#cf0234] text-[#ffffff] shadow-xs"
                    : "border border-[#e5e7eb] bg-[#f9fafb] text-[#374151] hover:bg-[#f3f4f6]"
                }`}
              >
                Каталог голосов ({voices.length})
              </button>
              <button
                type="button"
                onClick={() => setMode("custom")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  mode === "custom"
                    ? "bg-[#cf0234] text-[#ffffff] shadow-xs"
                    : "border border-[#e5e7eb] bg-[#f9fafb] text-[#374151] hover:bg-[#f3f4f6]"
                }`}
              >
                <KeyRound className="size-3.5" />
                Свой Voice ID
              </button>
            </div>
          ) : null}
        </header>

        {mode === "catalog" ? (
          <>
            {/* Поиск и быстрые фильтры */}
            <div className="grid gap-3 border-b border-[#e5e7eb] bg-[#f9fafb] px-5 py-3.5 sm:px-6">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#9ca3af]" />
                <input
                  type="text"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Поиск по имени, тегу, тембру, описанию или Voice ID…"
                  className="h-10 w-full rounded-xl border border-[#e5e7eb] bg-[#ffffff] pl-10 pr-9 text-sm text-[#111827] outline-none placeholder:text-[#9ca3af] focus:border-[#cf0234]"
                />
                {search ? (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Очистить поиск"
                    className="absolute right-2.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-md text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827]"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {GENDER_FILTERS.map((item) => {
                  const active = genderFilter === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setGenderFilter(item.value)}
                      className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? "bg-[#111827] text-[#ffffff]"
                          : "border border-[#e5e7eb] bg-[#ffffff] text-[#4b5563] hover:border-[#d1d5db] hover:text-[#111827]"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}

                <span className="mx-1 h-4 w-px bg-[#e5e7eb]" aria-hidden />

                {availableStyles.map((item) => {
                  const active = styleFilter === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setStyleFilter(item.value)}
                      className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? "bg-[#cf0234] text-[#ffffff]"
                          : "border border-[#e5e7eb] bg-[#ffffff] text-[#4b5563] hover:border-[#d1d5db] hover:text-[#111827]"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}

                {hasRussianNativeVoices ? (
                  <button
                    type="button"
                    onClick={() => setSourceFilter((current) => (current === "russian" ? "all" : "russian"))}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                      sourceFilter === "russian"
                        ? "bg-[#1d4ed8] text-[#ffffff]"
                        : "border border-[#e5e7eb] bg-[#ffffff] text-[#1d4ed8] hover:border-[#93c5fd] hover:bg-[#eff6ff]"
                    }`}
                  >
                    Русские (нативные)
                  </button>
                ) : null}

                {hasAccountVoices ? (
                  <button
                    type="button"
                    onClick={() => setSourceFilter((current) => (current === "account" ? "all" : "account"))}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                      sourceFilter === "account"
                        ? "bg-[#059669] text-[#ffffff]"
                        : "border border-[#e5e7eb] bg-[#ffffff] text-[#4b5563] hover:border-[#d1d5db] hover:text-[#111827]"
                    }`}
                  >
                    Из аккаунта ElevenLabs
                  </button>
                ) : null}

                {provider === "elevenlabs" ? (
                  <button
                    type="button"
                    onClick={() => setSourceFilter((current) => (current === "multilingual" ? "all" : "multilingual"))}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                      sourceFilter === "multilingual"
                        ? "bg-[#2563eb] text-[#ffffff]"
                        : "border border-[#e5e7eb] bg-[#ffffff] text-[#4b5563] hover:border-[#d1d5db] hover:text-[#111827]"
                    }`}
                  >
                    RU / Мультиязычные
                  </button>
                ) : null}

                {hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[#cf0234] hover:bg-rose-50"
                  >
                    <RotateCcw className="size-3" />
                    Сбросить
                  </button>
                ) : null}
              </div>

              {/* Фраза для быстрого предпрослуха на русском языке */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#e5e7eb] bg-[#ffffff] px-3 py-2">
                <span className="shrink-0 text-[11px] font-semibold text-[#6b7280]">Фраза превью:</span>
                <input
                  type="text"
                  value={sampleText}
                  maxLength={280}
                  onChange={(event) => setSampleText(event.target.value)}
                  placeholder={DEFAULT_RUSSIAN_PREVIEW}
                  className="min-w-44 flex-1 bg-transparent text-xs text-[#111827] outline-none placeholder:text-[#9ca3af]"
                />
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setSampleText(DEFAULT_RUSSIAN_PREVIEW)}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      sampleText === DEFAULT_RUSSIAN_PREVIEW
                        ? "bg-[#fff1f4] text-[#cf0234]"
                        : "bg-[#f3f4f6] text-[#4b5563] hover:text-[#111827]"
                    }`}
                  >
                    Живая RU
                  </button>
                  <button
                    type="button"
                    onClick={() => setSampleText(BUSINESS_RUSSIAN_PREVIEW)}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      sampleText === BUSINESS_RUSSIAN_PREVIEW
                        ? "bg-[#fff1f4] text-[#cf0234]"
                        : "bg-[#f3f4f6] text-[#4b5563] hover:text-[#111827]"
                    }`}
                  >
                    Деловая RU
                  </button>
                  {cleanGreeting ? (
                    <button
                      type="button"
                      onClick={() => setSampleText(cleanGreeting)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                        sampleText === cleanGreeting
                          ? "bg-[#fff1f4] text-[#cf0234]"
                          : "bg-[#f3f4f6] text-[#4b5563] hover:text-[#111827]"
                      }`}
                    >
                      Приветствие
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Список голосов */}
            <div className="min-h-0 flex-1 overflow-y-auto bg-[#ffffff] p-5 sm:p-6">
              {loading ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {Array.from({ length: 6 }, (_, index) => (
                    <div key={index} className="h-28 animate-pulse rounded-xl bg-[#f3f4f6]" />
                  ))}
                </div>
              ) : filteredVoices.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#e5e7eb] bg-[#f9fafb] px-6 py-12 text-center">
                  <p className="text-sm font-medium text-[#111827]">Подходящих голосов не найдено</p>
                  <p className="mt-1 max-w-md text-xs text-[#6b7280]">
                    Попробуйте изменить фильтры или подключить любой голос из вашего кабинета ElevenLabs по Voice ID.
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    {searchLooksLikeId ? (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomId(search.trim());
                          setMode("custom");
                        }}
                        className="rounded-xl bg-[#cf0234] px-3.5 py-2 text-xs font-semibold text-[#ffffff] hover:bg-[#b50830]"
                      >
                        Использовать «{search.trim()}» как свой Voice ID
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="rounded-xl border border-[#e5e7eb] bg-[#ffffff] px-3.5 py-2 text-xs font-medium text-[#374151] hover:bg-[#f3f4f6]"
                    >
                      Сбросить фильтры
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {filteredVoices.map((voice) => {
                    const selected = pendingVoice.id === voice.id;
                    const isPreviewing = previewingId === voice.id;
                    const isPlaying = playingId === voice.id;
                    const styleLabel = voice.style ? VOICE_STYLE_LABELS[voice.style] : null;
                    return (
                      <div
                        key={voice.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setPendingVoice({ id: voice.id, name: voice.name })}
                        onDoubleClick={() => {
                          onSelect({ id: voice.id, name: voice.name });
                          onClose();
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setPendingVoice({ id: voice.id, name: voice.name });
                          }
                        }}
                        className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-3.5 transition-colors ${
                          selected
                            ? "border-[#cf0234] bg-[#fff1f4] shadow-xs"
                            : "border-[#e5e7eb] bg-[#ffffff] hover:border-[#d1d5db] hover:bg-[#f9fafb]"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Volume2 className={`size-4 shrink-0 ${selected ? "text-[#cf0234]" : "text-[#9ca3af]"}`} />
                            <span className="truncate text-sm font-semibold text-[#111827]">{voice.name}</span>
                            {selected ? (
                              <span className="inline-flex size-4 items-center justify-center rounded-full bg-[#cf0234] text-[#ffffff]">
                                <Check className="size-2.5" strokeWidth={3} />
                              </span>
                            ) : null}
                            {voice.source === "account" ? (
                              <span className="rounded-full bg-[#ecfdf5] px-2 py-0.5 text-[10px] font-semibold text-[#047857]">
                                Аккаунт
                              </span>
                            ) : null}
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-1">
                            <span className="rounded-md bg-[#f3f4f6] px-1.5 py-0.5 text-[10px] font-medium text-[#374151]">
                              {GENDER_LABEL[voice.gender]}
                            </span>
                            {styleLabel ? (
                              <span className="rounded-md bg-[#f3f4f6] px-1.5 py-0.5 text-[10px] font-medium text-[#374151]">
                                {styleLabel}
                              </span>
                            ) : null}
                            {voice.language ? (
                              <span className="rounded-md bg-[#f3f4f6] px-1.5 py-0.5 text-[10px] font-medium text-[#4b5563]">
                                {voice.language}
                              </span>
                            ) : null}
                            <span className="truncate text-[11px] text-[#6b7280]">{voice.accent}</span>
                          </div>

                          {voice.description ? (
                            <p className="mt-1.5 line-clamp-2 text-[11px] leading-4 text-[#6b7280]">
                              {voice.description}
                            </p>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onPreview({ id: voice.id, name: voice.name, provider: voice.provider }, sampleText);
                          }}
                          disabled={isPreviewing}
                          aria-label={`Прослушать голос ${voice.name}`}
                          className={
                            selected
                              ? "grid size-9 shrink-0 place-items-center rounded-lg bg-[#cf0234] text-[#ffffff] shadow-xs transition-colors hover:bg-[#b50830] disabled:opacity-50"
                              : "grid size-9 shrink-0 place-items-center rounded-lg border border-[#fecdd3] bg-[#ffffff] text-[#cf0234] transition-colors hover:bg-[#fff1f4] disabled:opacity-50"
                          }
                        >
                          {isPreviewing ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : isPlaying ? (
                            <Square className="size-3.5 fill-current" />
                          ) : (
                            <Play className="size-3.5 fill-current" />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Подвал каталога */}
            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e5e7eb] bg-[#f9fafb] px-5 py-3.5 sm:px-6">
              <div className="min-w-0 text-xs text-[#4b5563]">
                <span>Выбран: </span>
                <strong className="font-semibold text-[#111827]">{pendingVoice.name}</strong>
                <span className="ml-2 font-mono text-[11px] text-[#6b7280]">{pendingVoice.id}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-[#e5e7eb] bg-[#ffffff] px-4 py-2 text-xs font-semibold text-[#374151] transition-colors hover:bg-[#f3f4f6]"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelect(pendingVoice);
                    onClose();
                  }}
                  className="rounded-xl bg-[#cf0234] px-4 py-2 text-xs font-semibold text-[#ffffff] shadow-xs transition-colors hover:bg-[#b50830]"
                >
                  Применить голос
                </button>
              </div>
            </footer>
          </>
        ) : (
          /* Вкладка ручного ввода Voice ID */
          <div className="flex-1 overflow-y-auto bg-[#ffffff] p-5 sm:p-6">
            <div className="mx-auto grid max-w-xl gap-4">
              <div className="rounded-xl border border-[#e5e7eb] bg-[#f9fafb] p-4 text-xs leading-5 text-[#4b5563]">
                Вставьте любой <strong className="text-[#111827]">Voice ID</strong> из вашего кабинета ElevenLabs
                (Voice Library, клонированный или собственный голос).
                {!elevenlabsConfigured ? " Сейчас ELEVENLABS_API_KEY не задан — проверка и превью на сервере недоступны." : ""}
              </div>

              <label className="grid gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280]">
                  ElevenLabs Voice ID
                </span>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={customId}
                    onChange={(event) => {
                      setCustomId(event.target.value);
                      setLookupError(null);
                      setLookupInfo(null);
                      setLookupVerified(null);
                    }}
                    placeholder="Например: 21m00Tcm4TlvDq8ikWAM"
                    className="h-10 flex-1 rounded-xl border border-[#e5e7eb] bg-[#ffffff] px-3.5 font-mono text-sm text-[#111827] outline-none placeholder:font-sans placeholder:text-[#9ca3af] focus:border-[#cf0234]"
                  />
                  <button
                    type="button"
                    disabled={checkingId || !trimmedCustomId}
                    onClick={() => void handleLookupVoiceId()}
                    className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#e5e7eb] bg-[#f9fafb] px-4 text-xs font-semibold text-[#111827] transition-colors hover:bg-[#f3f4f6] disabled:opacity-50"
                  >
                    {checkingId ? <Loader2 className="size-3.5 animate-spin" /> : null}
                    Проверить ID
                  </button>
                </div>
              </label>

              {lookupError ? (
                <div className="rounded-xl border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-xs text-[#b91c1c]">
                  {lookupError}
                </div>
              ) : null}

              {lookupInfo ? (
                <div className="flex items-start justify-between gap-3 rounded-xl border border-[#bbf7d0] bg-[#f0fdf4] p-3.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#111827]">{lookupInfo.name}</span>
                      <span className="rounded-full bg-[#dcfce7] px-2 py-0.5 text-[10px] font-semibold text-[#15803d]">
                        {lookupVerified ? "Найден в ElevenLabs" : "Сохранён вручную"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#374151]">
                      {GENDER_LABEL[lookupInfo.gender]} · {lookupInfo.accent}
                    </p>
                    {lookupInfo.description ? (
                      <p className="mt-1 text-xs text-[#4b5563]">{lookupInfo.description}</p>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <label className="grid gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280]">
                  Название в STRIKE (необязательно)
                </span>
                <input
                  type="text"
                  value={customName}
                  maxLength={120}
                  onChange={(event) => setCustomName(event.target.value)}
                  placeholder="Например: Анна — голос бренда"
                  className="h-10 rounded-xl border border-[#e5e7eb] bg-[#ffffff] px-3.5 text-sm text-[#111827] outline-none placeholder:text-[#9ca3af] focus:border-[#cf0234]"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  disabled={!customIdValid || previewingId === trimmedCustomId}
                  onClick={() =>
                    onPreview(
                      {
                        id: trimmedCustomId,
                        name: customName.trim() || lookupInfo?.name || trimmedCustomId,
                        provider,
                      },
                      sampleText,
                    )
                  }
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#fecdd3] bg-[#fff1f4] px-4 text-xs font-semibold text-[#cf0234] transition-colors hover:bg-[#ffe4e9] disabled:opacity-50"
                >
                  {previewingId === trimmedCustomId ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : playingId === trimmedCustomId ? (
                    <Square className="size-3.5 fill-current" />
                  ) : (
                    <Play className="size-3.5 fill-current" />
                  )}
                  {playingId === trimmedCustomId ? "Остановить" : "Прослушать превью"}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-10 rounded-xl border border-[#e5e7eb] bg-[#ffffff] px-4 text-xs font-semibold text-[#374151] transition-colors hover:bg-[#f3f4f6]"
                  >
                    Отмена
                  </button>
                  <button
                    type="button"
                    disabled={!customIdValid}
                    onClick={applyCustomVoice}
                    className="h-10 rounded-xl bg-[#cf0234] px-4 text-xs font-semibold text-[#ffffff] shadow-xs transition-colors hover:bg-[#b50830] disabled:opacity-50"
                  >
                    Применить этот голос
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
