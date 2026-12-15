"use client";

import { Check, ChevronDown, Globe, X } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";
import {
  DEMO_LANGUAGES,
  getDemoDictionary,
  getDemoLanguageOption,
  type DemoLanguageCode,
} from "@/lib/voice/demo-i18n";
import type { VoiceDemoTheme } from "@/lib/voice/types";

function LanguageChipsGrid({
  selectedLang,
  onSelect,
  theme,
  accentColor,
}: {
  selectedLang?: DemoLanguageCode | null;
  onSelect: (lang: DemoLanguageCode) => void;
  theme: VoiceDemoTheme;
  accentColor: string;
}) {
  const isLight = theme === "light";

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
      {DEMO_LANGUAGES.map((lang) => {
        const isSelected = selectedLang === lang.code;
        return (
          <button
            key={lang.code}
            type="button"
            onClick={() => onSelect(lang.code)}
            style={
              isSelected
                ? {
                    borderColor: accentColor,
                    backgroundColor: `${accentColor}16`,
                  }
                : undefined
            }
            className={cn(
              "group flex min-w-0 items-center gap-2 rounded-2xl border px-3 py-2.5 text-left transition-all duration-150 active:scale-[0.98]",
              isLight
                ? "border-slate-200/90 bg-white/85 text-slate-800 shadow-2xs hover:border-slate-300 hover:bg-slate-50"
                : "border-white/10 bg-white/[0.04] text-zinc-200 hover:border-white/25 hover:bg-white/[0.09] hover:text-white",
            )}
          >
            <span
              style={isSelected ? { color: accentColor } : undefined}
              className={cn(
                "shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wider uppercase",
                isLight ? "bg-slate-100 text-slate-600" : "bg-white/10 text-zinc-300",
              )}
            >
              {lang.shortCode}
            </span>
            <span dir={lang.dir} className="min-w-0 flex-1 truncate text-[13px] font-medium leading-tight">
              {lang.nativeName}
            </span>
            {isSelected ? (
              <Check className="size-3.5 shrink-0" style={{ color: accentColor }} strokeWidth={2.25} />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function DemoLanguageStartOverlay({
  theme,
  accentColor,
  isClosing,
  onSelect,
}: {
  theme: VoiceDemoTheme;
  accentColor: string;
  isClosing: boolean;
  onSelect: (lang: DemoLanguageCode) => void;
}) {
  const isLight = theme === "light";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Choose your language"
      className={cn(
        "fixed inset-0 z-40 flex items-center justify-center overflow-y-auto px-4 py-6 transition-opacity duration-300",
        isLight ? "bg-white/55 backdrop-blur-md" : "bg-[#050507]/55 backdrop-blur-md",
        isClosing ? "pointer-events-none opacity-0" : "opacity-100",
      )}
    >
      <div
        className={cn(
          "w-full max-w-xl rounded-3xl border p-5 transition-all duration-300 sm:p-7",
          isLight
            ? "border-slate-200/85 bg-white/88 text-slate-900 shadow-[0_24px_60px_-15px_rgba(15,23,42,0.16)] backdrop-blur-xl"
            : "border-white/12 bg-zinc-950/78 text-white shadow-[0_24px_70px_-12px_rgba(0,0,0,0.85)] backdrop-blur-xl",
          isClosing ? "scale-95 opacity-0" : "scale-100 opacity-100",
        )}
      >
        <div className="mb-5 flex flex-col items-center text-center">
          <div
            className="mb-3 grid size-11 place-items-center rounded-2xl border"
            style={{
              borderColor: `${accentColor}40`,
              backgroundColor: `${accentColor}16`,
              color: accentColor,
            }}
          >
            <Globe className="size-5" strokeWidth={1.75} />
          </div>
          <h2
            className={cn(
              "font-sans text-lg font-semibold tracking-tight sm:text-xl",
              isLight ? "text-slate-900" : "text-white",
            )}
          >
            Choose your language
          </h2>
          <p className={cn("mt-1 text-xs sm:text-sm", isLight ? "text-slate-500" : "text-zinc-400")}>
            Select a language to start the voice demo
          </p>
        </div>

        <LanguageChipsGrid onSelect={onSelect} theme={theme} accentColor={accentColor} />
      </div>
    </div>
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

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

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
        <div
          role="dialog"
          aria-modal="true"
          aria-label={dict.changeLanguageAriaLabel}
          onClick={() => setOpen(false)}
          className={cn(
            "fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4",
            isLight ? "bg-slate-900/25 backdrop-blur-sm" : "bg-black/60 backdrop-blur-sm",
          )}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            className={cn(
              "w-full max-w-xl rounded-3xl border p-5 shadow-2xl sm:p-6",
              isLight
                ? "border-slate-200/90 bg-white/95 text-slate-900 backdrop-blur-xl"
                : "border-white/12 bg-zinc-950/92 text-white backdrop-blur-xl",
            )}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="grid size-8 place-items-center rounded-xl border"
                  style={{
                    borderColor: `${accentColor}40`,
                    backgroundColor: `${accentColor}15`,
                    color: accentColor,
                  }}
                >
                  <Globe className="size-4" strokeWidth={1.75} />
                </span>
                <h2 className="font-sans text-base font-semibold tracking-tight">{dict.languagePickerTitle}</h2>
              </div>

              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={dict.closeLanguageMenuLabel}
                className={cn(
                  "grid size-8 place-items-center rounded-full transition-colors",
                  isLight
                    ? "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    : "text-zinc-400 hover:bg-white/10 hover:text-white",
                )}
              >
                <X className="size-4" strokeWidth={2} />
              </button>
            </div>

            <LanguageChipsGrid
              selectedLang={currentLang}
              theme={theme}
              accentColor={accentColor}
              onSelect={(lang) => {
                onSelect(lang);
                setOpen(false);
              }}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
