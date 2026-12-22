"use client";

import { Check, ChevronDown, Globe, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { cn } from "@/lib/utils";
import {
  DEMO_LANGUAGES,
  PRIMARY_DEMO_LANGUAGES,
  getDemoDictionary,
  getDemoLanguageOption,
  searchDemoLanguages,
  type DemoLanguageCode,
} from "@/lib/voice/demo-i18n";
import type { VoiceDemoTheme } from "@/lib/voice/types";

function LanguageSearchPanel({
  selectedLang,
  theme,
  accentColor,
  anchor = "center",
  searchPlaceholder,
  noResultsLabel,
  closeLabel,
  titleLabel,
  onSelect,
  onClose,
}: {
  selectedLang?: DemoLanguageCode | null;
  theme: VoiceDemoTheme;
  accentColor: string;
  anchor?: "center" | "top-right";
  searchPlaceholder: string;
  noResultsLabel: string;
  closeLabel: string;
  titleLabel: string;
  onSelect: (lang: DemoLanguageCode) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Map<DemoLanguageCode, HTMLButtonElement>>(new Map());
  const isLight = theme === "light";

  const filtered = useMemo(() => searchDemoLanguages(query), [query]);
  const clampedIndex = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : -1;

  useEffect(() => {
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(focusTimer);
  }, []);

  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (clampedIndex < 0) return;
    const item = filtered[clampedIndex];
    if (!item) return;
    optionRefs.current.get(item.code)?.scrollIntoView({ block: "nearest" });
  }, [clampedIndex, filtered]);

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (filtered.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (event.key === "Enter" && clampedIndex >= 0) {
      const picked = filtered[clampedIndex];
      if (picked) {
        event.preventDefault();
        onSelect(picked.code);
      }
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titleLabel}
      onClick={onClose}
      onKeyDown={handleKeyDown}
      className={cn(
        "fixed inset-0 z-50 flex items-end justify-center transition-opacity duration-200",
        anchor === "top-right"
          ? "sm:items-start sm:justify-end sm:pt-[4.75rem] sm:pr-10 sm:p-4"
          : "sm:items-center sm:p-4",
        isLight ? "bg-slate-900/25 backdrop-blur-sm" : "bg-black/60 backdrop-blur-sm",
      )}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className={cn(
          "relative flex w-full flex-col overflow-hidden border transition-all duration-200",
          "rounded-t-[28px] border-x border-t pb-[max(0.75rem,env(safe-area-inset-bottom))]",
          "sm:max-w-[430px] sm:rounded-3xl sm:border sm:pb-0",
          isLight
            ? "border-slate-200/90 bg-white/95 text-slate-900 shadow-[0_24px_65px_-15px_rgba(15,23,42,0.22)] backdrop-blur-2xl"
            : "border-white/15 bg-zinc-950/92 text-white shadow-[0_28px_80px_-14px_rgba(0,0,0,0.92)] backdrop-blur-2xl",
        )}
      >
        {/* Декоративный верхний блик и мобильный хендл */}
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent to-transparent",
            isLight ? "via-slate-400/35" : "via-white/35",
          )}
        />
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
          <span className={cn("h-1 w-10 rounded-full", isLight ? "bg-slate-300" : "bg-white/20")} />
        </div>

        {/* Поле поиска */}
        <div
          className={cn(
            "flex items-center gap-2.5 border-b px-4 py-3 sm:px-4 sm:py-3.5",
            isLight ? "border-slate-200/80" : "border-white/10",
          )}
        >
          <Search
            className={cn("size-4 shrink-0", isLight ? "text-slate-400" : "text-zinc-400")}
            strokeWidth={1.75}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className={cn(
              "min-w-0 flex-1 bg-transparent text-sm outline-none",
              isLight ? "text-slate-900 placeholder:text-slate-400" : "text-white placeholder:text-zinc-500",
            )}
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-full transition-colors",
                isLight ? "text-slate-400 hover:bg-slate-100 hover:text-slate-700" : "text-zinc-400 hover:bg-white/10 hover:text-white",
              )}
            >
              <X className="size-3.5" strokeWidth={2} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className={cn(
              "grid size-7 shrink-0 place-items-center rounded-full transition-colors",
              isLight ? "text-slate-500 hover:bg-slate-100 hover:text-slate-900" : "text-zinc-400 hover:bg-white/10 hover:text-white",
            )}
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>

        {/* Список языков с плавным скроллом */}
        <div
          role="listbox"
          aria-label={titleLabel}
          className="max-h-[58dvh] overflow-y-auto overscroll-contain p-2 sm:max-h-[340px]"
        >
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
              <Globe className={cn("mb-2 size-6 opacity-45", isLight ? "text-slate-500" : "text-zinc-400")} strokeWidth={1.5} />
              <p className={cn("text-sm font-medium", isLight ? "text-slate-600" : "text-zinc-300")}>{noResultsLabel}</p>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {filtered.map((lang, idx) => {
                const isSelected = selectedLang === lang.code;
                const isHighlighted = idx === clampedIndex;
                return (
                  <button
                    key={lang.code}
                    ref={(node) => {
                      if (node) optionRefs.current.set(lang.code, node);
                      else optionRefs.current.delete(lang.code);
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => onSelect(lang.code)}
                    style={
                      isSelected
                        ? {
                            borderColor: `${accentColor}55`,
                            backgroundColor: `${accentColor}12`,
                          }
                        : undefined
                    }
                    className={cn(
                      "flex w-full items-center gap-3 rounded-2xl border border-transparent px-3 py-2.5 text-left transition-colors",
                      isHighlighted && !isSelected
                        ? isLight
                          ? "bg-slate-100/90"
                          : "bg-white/[0.08]"
                        : "",
                      !isHighlighted && !isSelected
                        ? isLight
                          ? "hover:bg-slate-100/80"
                          : "hover:bg-white/[0.06]"
                        : "",
                    )}
                  >
                    <span
                      style={isSelected ? { color: accentColor } : undefined}
                      className={cn(
                        "inline-flex w-9 shrink-0 items-center justify-center rounded-lg py-1 font-mono text-[11px] font-semibold tracking-wider uppercase",
                        isLight ? "bg-slate-100 text-slate-600" : "bg-white/[0.08] text-zinc-300",
                      )}
                    >
                      {lang.shortCode}
                    </span>

                    <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                      <span
                        dir={lang.dir}
                        className={cn("text-sm font-medium leading-snug", isLight ? "text-slate-900" : "text-white")}
                      >
                        {lang.nativeName}
                      </span>
                      <span className={cn("text-xs leading-snug", isLight ? "text-slate-500" : "text-zinc-400")}>
                        {lang.englishName}
                      </span>
                    </span>

                    {isSelected ? (
                      <Check className="size-4 shrink-0" style={{ color: accentColor }} strokeWidth={2.25} />
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function DemoLanguageStartOverlay({
  theme,
  accentColor,
  isClosing,
  onSelect,
  badgeLabel = "AI Voice Demo",
  title = "Hi! Pick your language to start",
  subtitle = "Choose how you'd like to talk — I'll adapt the interface, greeting, and voice conversation to your language instantly.",
}: {
  theme: VoiceDemoTheme;
  accentColor: string;
  isClosing: boolean;
  onSelect: (lang: DemoLanguageCode) => void;
  badgeLabel?: string;
  title?: string;
  subtitle?: string;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const isLight = theme === "light";

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          "fixed inset-0 z-40 flex items-center justify-center overflow-y-auto px-4 py-6 transition-opacity duration-300",
          isLight ? "bg-white/45 backdrop-blur-md" : "bg-[#050507]/50 backdrop-blur-md",
          isClosing ? "pointer-events-none opacity-0" : "opacity-100",
        )}
      >
        <div
          className={cn(
            "relative w-full max-w-[560px] overflow-hidden rounded-[28px] border p-6 transition-all duration-300 sm:p-8",
            isLight
              ? "border-slate-200/90 bg-white/86 text-slate-900 shadow-[0_24px_70px_-16px_rgba(15,23,42,0.16)] backdrop-blur-2xl"
              : "border-white/[0.14] bg-zinc-950/76 text-white shadow-[0_28px_80px_-16px_rgba(0,0,0,0.88)] backdrop-blur-2xl",
            isClosing ? "scale-95 opacity-0" : "scale-100 opacity-100",
          )}
        >
          {/* Мягкое акцентное свечение и тонкий верхний блик */}
          <div
            aria-hidden
            className="pointer-events-none absolute -top-24 left-1/2 h-44 w-72 -translate-x-1/2 rounded-full opacity-20 blur-3xl"
            style={{ backgroundColor: accentColor }}
          />
          <div
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent to-transparent",
              isLight ? "via-slate-400/40" : "via-white/40",
            )}
          />

          <div className="relative flex flex-col items-center text-center">
            <span
              className={cn(
                "mb-4 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-medium tracking-wide",
                isLight
                  ? "border-slate-200/90 bg-white/80 text-slate-600 shadow-2xs"
                  : "border-white/12 bg-white/[0.06] text-zinc-300",
              )}
            >
              <span className="relative flex size-2">
                <span
                  className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
                  style={{ backgroundColor: accentColor }}
                />
                <span className="relative inline-flex size-2 rounded-full" style={{ backgroundColor: accentColor }} />
              </span>
              {badgeLabel}
            </span>

            <h2
              className={cn(
                "font-sans text-xl font-semibold tracking-tight sm:text-2xl",
                isLight ? "text-slate-900" : "text-white",
              )}
            >
              {title}
            </h2>

            <p
              className={cn(
                "mt-2 max-w-md text-[13px] leading-relaxed sm:text-sm",
                isLight ? "text-slate-500" : "text-zinc-400",
              )}
            >
              {subtitle}
            </p>

            {/* Один аккуратный ряд из 5 ключевых языков */}
            <div className="mt-6 flex w-full flex-wrap items-center justify-center gap-2 sm:flex-nowrap">
              {PRIMARY_DEMO_LANGUAGES.map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => onSelect(lang.code)}
                  className={cn(
                    "group inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border px-3.5 py-2 text-[13px] font-medium transition-all duration-150 hover:-translate-y-0.5 active:scale-[0.97]",
                    isLight
                      ? "border-slate-200/90 bg-white/90 text-slate-800 shadow-xs hover:border-slate-300 hover:bg-white hover:shadow-sm"
                      : "border-white/12 bg-white/[0.06] text-zinc-100 hover:border-white/30 hover:bg-white/[0.12] hover:text-white",
                  )}
                >
                  <span>{lang.nativeName}</span>
                </button>
              ))}
            </div>

            {/* Кнопка Other для поиска по всем 40 языкам */}
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className={cn(
                "mt-3 inline-flex items-center gap-2 rounded-full border px-4 py-2 text-[13px] font-medium transition-all duration-150 active:scale-[0.98]",
                isLight
                  ? "border-slate-200/80 bg-slate-50/90 text-slate-600 hover:border-slate-300 hover:bg-white hover:text-slate-900"
                  : "border-white/10 bg-white/[0.03] text-zinc-300 hover:border-white/25 hover:bg-white/[0.08] hover:text-white",
              )}
            >
              <Search className="size-3.5 opacity-75" strokeWidth={1.75} />
              <span>Other language…</span>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                  isLight ? "bg-slate-200/80 text-slate-600" : "bg-white/10 text-zinc-400",
                )}
              >
                {DEMO_LANGUAGES.length}
              </span>
              <ChevronDown className="size-3.5 opacity-65" strokeWidth={2} />
            </button>
          </div>
        </div>
      </div>

      {searchOpen ? (
        <LanguageSearchPanel
          theme={theme}
          accentColor={accentColor}
          anchor="center"
          titleLabel="Choose your language"
          searchPlaceholder="Search language (English, ქართული, cs)…"
          noResultsLabel="No matching language found"
          closeLabel="Close language selector"
          onSelect={(lang) => {
            setSearchOpen(false);
            onSelect(lang);
          }}
          onClose={() => setSearchOpen(false)}
        />
      ) : null}
    </>
  );
}

export function DemoLanguageHeaderSwitcher({
  currentLang,
  theme,
  accentColor,
  onSelect,
}: {
  currentLang: DemoLanguageCode;
  theme: VoiceDemoTheme;
  accentColor: string;
  onSelect: (lang: DemoLanguageCode) => void;
}) {
  const [open, setOpen] = useState(false);
  const isLight = theme === "light";
  const option = getDemoLanguageOption(currentLang);
  const dict = getDemoDictionary(currentLang);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={dict.changeLanguageAriaLabel}
        aria-expanded={open}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all duration-150 active:scale-95",
          isLight
            ? "border-slate-200/90 bg-white/85 text-slate-800 shadow-xs backdrop-blur-md hover:border-slate-300 hover:bg-white"
            : "border-white/15 bg-white/[0.07] text-white/90 backdrop-blur-md hover:border-white/25 hover:bg-white/[0.12]",
        )}
      >
        <Globe className="size-3.5 opacity-80" strokeWidth={1.75} />
        <span className="font-mono tracking-wide">{option.shortCode}</span>
        <ChevronDown className="size-3 opacity-70" strokeWidth={2} />
      </button>

      {open ? (
        <LanguageSearchPanel
          selectedLang={currentLang}
          theme={theme}
          accentColor={accentColor}
          anchor="top-right"
          titleLabel={dict.languagePickerTitle}
          searchPlaceholder={dict.searchLanguagePlaceholder}
          noResultsLabel={dict.noLanguageFound}
          closeLabel={dict.closeLanguageMenuLabel}
          onSelect={(lang) => {
            onSelect(lang);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
