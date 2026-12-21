"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Globe, Search, X } from "lucide-react";

import type { SiteLanguage } from "@/lib/sites/i18n";
import {
  buildPhoneMaskPlaceholder,
  filterPhoneCountries,
  formatPhoneByCountry,
  getPhoneCountryByIso,
  getPhoneCountryDisplayName,
  getPhonePickerLabels,
  getPopularPhoneCountries,
  resolveDefaultPhoneCountry,
  type PhoneCountry,
} from "@/lib/sites/phone-mask";
import type { ThemePreset } from "@/lib/sites/quiz-schema";

type DropdownPosition = {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
};

function computeDropdownPosition(anchor: HTMLElement, minWidth = 280): DropdownPosition {
  const rect = anchor.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(Math.max(rect.width, minWidth), vw - 16);
  const left = Math.max(8, Math.min(rect.left, vw - width - 8));
  const spaceBelow = vh - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const openAbove = spaceBelow < 220 && spaceAbove > spaceBelow;
  const maxHeight = Math.max(180, Math.min(320, openAbove ? spaceAbove : spaceBelow));
  const top = openAbove ? Math.max(8, rect.top - maxHeight - 6) : rect.bottom + 6;
  return { top, left, width, maxHeight };
}

export function PhoneMaskInput({
  value,
  country,
  language,
  placeholder,
  preset,
  accent,
  line,
  fg,
  radius,
  inputId,
  focusNonce,
  hasError = false,
  ariaDescribedBy,
  shake = false,
  onChange,
  onCountryChange,
}: {
  value: string;
  country: PhoneCountry;
  language: SiteLanguage;
  placeholder?: string;
  preset: ThemePreset;
  accent: string;
  line: string;
  fg: string;
  radius: number;
  inputId?: string;
  focusNonce?: number;
  hasError?: boolean;
  ariaDescribedBy?: string;
  shake?: boolean;
  onChange: (formatted: string) => void;
  onCountryChange: (country: PhoneCountry) => void;
}) {
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [pos, setPos] = useState<DropdownPosition | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focusNonce) return;
    const node = phoneInputRef.current;
    if (!node) return;
    try {
      node.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {
      // Ignore scroll failures in restricted embed frames.
    }
    node.focus({ preventScroll: true });
  }, [focusNonce]);

  const dark = preset === "dark_premium";
  const warm = preset === "editorial_warm";
  const labels = useMemo(() => getPhonePickerLabels(language), [language]);

  const popular = useMemo(
    () => getPopularPhoneCountries(country.iso, language),
    [country.iso, language],
  );
  const filtered = useMemo(() => filterPhoneCountries(query), [query]);
  const popularSet = useMemo(() => new Set(popular.map((item) => item.iso)), [popular]);
  const remaining = useMemo(
    () => (query.trim() ? filtered : filtered.filter((item) => !popularSet.has(item.iso))),
    [filtered, popularSet, query],
  );
  const flatList = useMemo(
    () => (query.trim() ? filtered : [...popular, ...remaining]),
    [filtered, popular, query, remaining],
  );

  useEffect(() => {
    if (!open) return;
    function syncPosition() {
      if (containerRef.current) {
        setPos(computeDropdownPosition(containerRef.current, 290));
      }
    }
    syncPosition();
    const frame = window.requestAnimationFrame(() => searchInputRef.current?.focus());

    function onDocMouseDown(event: MouseEvent) {
      const target = event.target as Node;
      if (containerRef.current?.contains(target)) return;
      if (dropdownRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        phoneInputRef.current?.focus();
      }
    }
    window.addEventListener("resize", syncPosition);
    window.addEventListener("scroll", syncPosition, true);
    document.addEventListener("mousedown", onDocMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", syncPosition);
      window.removeEventListener("scroll", syncPosition, true);
      document.removeEventListener("mousedown", onDocMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function selectCountry(nextCountry: PhoneCountry) {
    const formatted = formatPhoneByCountry(value.replace(/\D/g, ""), nextCountry);
    onCountryChange(nextCountry);
    onChange(formatted.formatted);
    setOpen(false);
    setQuery("");
    window.requestAnimationFrame(() => phoneInputRef.current?.focus());
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (flatList.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatList.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatList.length) % flatList.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const picked = flatList[activeIndex];
      if (picked) selectCountry(picked);
    }
  }

  function handleInputChange(rawValue: string) {
    const trimmed = rawValue.trim();
    if (trimmed === "+" || trimmed === "00") {
      onChange(trimmed);
      return;
    }
    const result = formatPhoneByCountry(rawValue, country);
    if (result.country.iso !== country.iso) {
      onCountryChange(result.country);
    }
    onChange(result.formatted);
  }

  const surfaceStyle: CSSProperties = dark
    ? {
        background: "#141418",
        borderColor: "rgba(255,255,255,0.14)",
        color: "#F4F4F5",
        boxShadow: "0 18px 42px -12px rgba(0,0,0,0.7)",
      }
    : {
        background: warm ? "#FBF9F5" : "#FFFFFF",
        borderColor: "rgba(9,9,11,0.12)",
        color: "#09090B",
        boxShadow: "0 18px 42px -12px rgba(0,0,0,0.22)",
      };

  const mutedText = dark ? "rgba(244,244,245,0.56)" : "#71717A";
  const subtleBorder = dark ? "rgba(255,255,255,0.1)" : "rgba(9,9,11,0.08)";
  const hoverBg = dark ? "rgba(255,255,255,0.07)" : "#F4F4F5";
  const selectedBg = `color-mix(in srgb, ${accent} ${dark ? "22%" : "12%"}, transparent)`;

  const dividerColor = dark ? "rgba(255,255,255,0.18)" : warm ? "rgba(28,25,23,0.14)" : "rgba(9,9,11,0.12)";
  const shellBackground = hasError
    ? dark
      ? "rgba(239,68,68,0.06)"
      : warm
        ? "rgba(254,242,242,0.75)"
        : "rgba(254,242,242,0.65)"
    : focused || open
      ? dark
        ? "rgba(255,255,255,0.11)"
        : warm
          ? "#FFFFFF"
          : "#FFFFFF"
      : hovered
        ? dark
          ? "rgba(255,255,255,0.09)"
          : warm
            ? "#FFFFFF"
            : "#FFFFFF"
        : dark
          ? "rgba(255,255,255,0.07)"
          : warm
            ? "#FFFDF9"
            : "#FFFFFF";
  const shellBorderColor = hasError
    ? dark
      ? "rgba(239,68,68,0.8)"
      : warm
        ? "#DC2626"
        : "#EF4444"
    : focused || open
      ? accent
      : hovered
        ? dark
          ? "rgba(255,255,255,0.35)"
          : warm
            ? "rgba(28,25,23,0.35)"
            : "rgba(113,113,122,0.75)"
        : dark
          ? "rgba(255,255,255,0.2)"
          : warm
            ? "rgba(28,25,23,0.2)"
            : line || "rgba(212,212,216,0.95)";
  const shellShadow = hasError
    ? dark
      ? "0 0 0 3px rgba(239,68,68,0.20)"
      : "0 0 0 3px rgba(239,68,68,0.15)"
    : focused || open
      ? `0 0 0 3px color-mix(in srgb, ${accent} ${dark ? "25%" : "20%"}, transparent)`
      : undefined;
  const placeholderClass = dark
    ? "placeholder:text-white/30"
    : warm
      ? "placeholder:text-[#78716C]/55"
      : "placeholder:text-zinc-400/70";
  const maskPlaceholder = buildPhoneMaskPlaceholder(country) || placeholder;

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`relative flex h-[50px] min-h-[50px] w-full min-w-0 items-center border transition-[background-color,border-color,box-shadow] duration-150 ${shake ? "animate-quiz-shake" : ""}`}
      style={{
        borderColor: shellBorderColor,
        borderRadius: radius,
        background: shellBackground,
        color: fg,
        boxShadow: shellShadow,
      }}
    >
      <button
        type="button"
        aria-label={labels.selectCountry}
        aria-expanded={open}
        onClick={() => {
          setQuery("");
          setActiveIndex(0);
          setOpen((prev) => !prev);
        }}
        className="flex h-full shrink-0 cursor-pointer items-center gap-1.5 pl-3 pr-2.5 text-left outline-none"
        style={{ color: fg }}
      >
        <span
          className="inline-flex h-5 items-center rounded px-1.5 text-[10px] font-semibold tracking-wider"
          style={{
            background: dark ? "rgba(255,255,255,0.12)" : "rgba(9,9,11,0.06)",
            color: fg,
          }}
        >
          {country.iso}
        </span>
        <span className="text-[14px] font-medium tabular-nums">+{country.dialCode}</span>
        <ChevronDown className="h-3.5 w-3.5 opacity-60" />
      </button>
      <span className="h-5 w-px shrink-0" style={{ background: dividerColor }} aria-hidden="true" />
      <input
        ref={phoneInputRef}
        id={inputId}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        aria-invalid={hasError || undefined}
        aria-describedby={ariaDescribedBy}
        className={`studio-plain h-full min-w-0 flex-1 border-0 bg-transparent px-3 text-[16px] tracking-[0.02em] outline-none @min-[640px]/quiz:text-[15px] ${placeholderClass}`}
        style={{ color: fg }}
        placeholder={maskPlaceholder}
        value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => handleInputChange(event.target.value)}
      />

      {open && pos && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={dropdownRef}
              role="listbox"
              aria-label={labels.selectCountry}
              className="fixed z-[9999] flex flex-col overflow-hidden rounded-xl border"
              style={{
                top: pos.top,
                left: pos.left,
                width: pos.width,
                maxHeight: pos.maxHeight,
                ...surfaceStyle,
              }}
            >
              <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2" style={{ borderColor: subtleBorder }}>
                <Search className="h-3.5 w-3.5 shrink-0" style={{ color: mutedText }} />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActiveIndex(0);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={labels.searchPlaceholder}
                  aria-label={labels.searchPlaceholder}
                  className="studio-plain min-w-0 flex-1 border-0 bg-transparent text-[13px] outline-none"
                  style={{ color: surfaceStyle.color }}
                />
                {query ? (
                  <button
                    type="button"
                    aria-label={labels.clearSearch}
                    onClick={() => {
                      setQuery("");
                      setActiveIndex(0);
                      searchInputRef.current?.focus();
                    }}
                    className="grid h-5 w-5 shrink-0 cursor-pointer place-items-center rounded"
                    style={{ color: mutedText }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                ) : null}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-1">
                {flatList.length === 0 ? (
                  <p className="px-3 py-4 text-center text-xs" style={{ color: mutedText }}>
                    <span>{labels.empty}</span>
                  </p>
                ) : query.trim() ? (
                  filtered.map((item, idx) => (
                    <CountryRow
                      key={item.iso}
                      item={item}
                      displayName={getPhoneCountryDisplayName(item, language)}
                      selected={item.iso === country.iso}
                      active={idx === activeIndex}
                      accent={accent}
                      mutedText={mutedText}
                      hoverBg={hoverBg}
                      selectedBg={selectedBg}
                      onSelect={selectCountry}
                      onHover={() => setActiveIndex(idx)}
                    />
                  ))
                ) : (
                  <>
                    <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider" style={{ color: mutedText }}>
                      <span>{labels.popular}</span>
                    </p>
                    {popular.map((item, idx) => (
                      <CountryRow
                        key={`pop-${item.iso}`}
                        item={item}
                        displayName={getPhoneCountryDisplayName(item, language)}
                        selected={item.iso === country.iso}
                        active={idx === activeIndex}
                        accent={accent}
                        mutedText={mutedText}
                        hoverBg={hoverBg}
                        selectedBg={selectedBg}
                        onSelect={selectCountry}
                        onHover={() => setActiveIndex(idx)}
                      />
                    ))}
                    <p className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider" style={{ color: mutedText }}>
                      <span>{labels.allCountries}</span>
                    </p>
                    {remaining.map((item, idx) => {
                      const flatIndex = popular.length + idx;
                      return (
                        <CountryRow
                          key={item.iso}
                          item={item}
                          displayName={getPhoneCountryDisplayName(item, language)}
                          selected={item.iso === country.iso}
                          active={flatIndex === activeIndex}
                          accent={accent}
                          mutedText={mutedText}
                          hoverBg={hoverBg}
                          selectedBg={selectedBg}
                          onSelect={selectCountry}
                          onHover={() => setActiveIndex(flatIndex)}
                        />
                      );
                    })}
                  </>
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function CountryRow({
  item,
  displayName,
  selected,
  active,
  accent,
  mutedText,
  hoverBg,
  selectedBg,
  onSelect,
  onHover,
}: {
  item: PhoneCountry;
  displayName: string;
  selected: boolean;
  active: boolean;
  accent: string;
  mutedText: string;
  hoverBg: string;
  selectedBg: string;
  onSelect: (country: PhoneCountry) => void;
  onHover: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onMouseEnter={onHover}
      onClick={() => onSelect(item)}
      className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors"
      style={{
        background: selected ? selectedBg : active ? hoverBg : "transparent",
      }}
    >
      <span className="w-6 shrink-0 text-[11px] font-semibold tracking-wide" style={{ color: mutedText }}>
        {item.iso}
      </span>
      <span className="min-w-0 flex-1 truncate">{displayName}</span>
      <span className="shrink-0 text-xs font-medium tabular-nums" style={{ color: mutedText }}>
        +{item.dialCode}
      </span>
      {selected ? <Check className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} /> : null}
    </button>
  );
}

/** Компактный пикер страны по умолчанию для правого инспектора студии. */
export function CountryDefaultPicker({
  value,
  language,
  onChange,
}: {
  value?: string;
  language: SiteLanguage;
  onChange: (iso: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<DropdownPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const autoCountry = useMemo(() => resolveDefaultPhoneCountry(undefined, language), [language]);
  const explicitCountry = useMemo(() => getPhoneCountryByIso(value), [value]);
  const filtered = useMemo(() => filterPhoneCountries(query), [query]);

  useEffect(() => {
    if (!open) return;
    function syncPosition() {
      if (triggerRef.current) {
        setPos(computeDropdownPosition(triggerRef.current, 260));
      }
    }
    syncPosition();
    const frame = window.requestAnimationFrame(() => searchRef.current?.focus());

    function onDocMouseDown(event: MouseEvent) {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (dropdownRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("resize", syncPosition);
    window.addEventListener("scroll", syncPosition, true);
    document.addEventListener("mousedown", onDocMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", syncPosition);
      window.removeEventListener("scroll", syncPosition, true);
      document.removeEventListener("mousedown", onDocMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="grid gap-1 text-xs text-[#52525b]">
      <span>Страна по умолчанию</span>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Страна по умолчанию"
        aria-expanded={open}
        onClick={() => {
          setQuery("");
          setOpen((prev) => !prev);
        }}
        className="flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3 text-left text-[12.5px] text-[#09090b] outline-none transition hover:border-[#d4d4d8]"
      >
        <span className="min-w-0 flex-1 truncate">
          {explicitCountry
            ? `${explicitCountry.nameRu} (${explicitCountry.iso} +${explicitCountry.dialCode})`
            : `Авто (${autoCountry.iso} +${autoCountry.dialCode})`}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#71717a]" />
      </button>

      {open && pos && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={dropdownRef}
              className="fixed z-[9999] flex flex-col overflow-hidden rounded-xl border border-[#e4e4e7] bg-[#ffffff] text-[#09090b] shadow-[0_16px_36px_-12px_rgba(0,0,0,0.22)]"
              style={{
                top: pos.top,
                left: pos.left,
                width: pos.width,
                maxHeight: pos.maxHeight,
              }}
            >
              <div className="flex shrink-0 items-center gap-2 border-b border-[#f4f4f5] px-2.5 py-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-[#71717a]" />
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Поиск страны или кода..."
                  aria-label="Поиск страны по умолчанию"
                  className="studio-plain min-w-0 flex-1 border-0 bg-transparent text-xs text-[#09090b] outline-none"
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Очистить поиск"
                    onClick={() => {
                      setQuery("");
                      searchRef.current?.focus();
                    }}
                    className="grid h-5 w-5 shrink-0 cursor-pointer place-items-center rounded text-[#71717a]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                ) : null}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-1">
                {!query.trim() ? (
                  <button
                    type="button"
                    onClick={() => {
                      onChange(undefined);
                      setOpen(false);
                    }}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs ${
                      !explicitCountry ? "bg-[#f4f4f5] font-medium text-[#09090b]" : "text-[#3f3f46] hover:bg-[#fafafa]"
                    }`}
                  >
                    <Globe className="h-3.5 w-3.5 shrink-0 text-[#71717a]" />
                    <span className="min-w-0 flex-1 truncate">Авто по языку сайта ({autoCountry.iso} +{autoCountry.dialCode})</span>
                    {!explicitCountry ? <Check className="h-3.5 w-3.5 shrink-0 text-[#09090b]" /> : null}
                  </button>
                ) : null}
                {filtered.length === 0 ? (
                  <p className="px-2.5 py-3 text-center text-xs text-[#71717a]">
                    <span>Ничего не найдено</span>
                  </p>
                ) : (
                  filtered.map((item) => {
                    const selected = explicitCountry?.iso === item.iso;
                    return (
                      <button
                        key={item.iso}
                        type="button"
                        onClick={() => {
                          onChange(item.iso);
                          setOpen(false);
                        }}
                        className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs ${
                          selected ? "bg-[#f4f4f5] font-medium text-[#09090b]" : "text-[#3f3f46] hover:bg-[#fafafa]"
                        }`}
                      >
                        <span className="w-6 shrink-0 text-[10.5px] font-semibold text-[#71717a]">{item.iso}</span>
                        <span className="min-w-0 flex-1 truncate">{item.nameRu}</span>
                        <span className="shrink-0 tabular-nums text-[#71717a]">+{item.dialCode}</span>
                        {selected ? <Check className="h-3.5 w-3.5 shrink-0 text-[#09090b]" /> : null}
                      </button>
                    );
                  })
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
