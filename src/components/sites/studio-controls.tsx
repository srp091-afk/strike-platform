"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronDown } from "lucide-react";

const realInk = {
  "--color-white": "#ffffff",
  "--color-zinc-200": "#e4e4e7",
  "--color-zinc-950": "#09090b",
} as CSSProperties;

export function IconSwitch({
  checked,
  onChange,
  label,
  accent = "ink",
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  accent?: "ink" | "strike";
}) {
  const activeColor = accent === "strike" ? "#cf0234" : "#09090b";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      style={{ backgroundColor: checked ? activeColor : "#e4e4e7" }}
      className={
        accent === "strike"
          ? "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-0 p-0 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#cf0234]/45 focus-visible:ring-offset-1"
          : "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-0 p-0 transition-colors"
      }
      onClick={() => onChange(!checked)}
    >
      <span
        aria-hidden="true"
        style={{ backgroundColor: "#ffffff", width: "1rem", height: "1rem" }}
        className={`pointer-events-none block h-4 w-4 rounded-full shadow-xs transition-transform ${checked ? "translate-x-4" : "translate-x-0.5"}`}
      />
    </button>
  );
}

export function StudioToggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <label className="flex w-full min-w-0 items-center justify-between gap-3 text-xs text-[#52525b]">
      <span className="min-w-0 flex-1 break-words">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        style={{ ...realInk, backgroundColor: checked ? "#09090b" : "#e4e4e7" }}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-0 p-0 transition-colors ${checked ? "bg-zinc-950" : "bg-zinc-200"}`}
        onClick={() => onChange(!checked)}
      >
        <span
          aria-hidden="true"
          style={{ backgroundColor: "#ffffff", width: "1rem", height: "1rem" }}
          className={`pointer-events-none block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${checked ? "translate-x-4" : "translate-x-0.5"}`}
        />
      </button>
    </label>
  );
}

export function StudioSelect({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = options.find((item) => item.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    function onDocClick(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative w-full min-w-0 max-w-full">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        disabled={disabled}
        className="flex h-10 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3 text-left text-[13.5px] text-[#09090b] outline-none transition focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5 disabled:cursor-not-allowed disabled:opacity-60"
        onClick={() => { if (!disabled) setOpen((item) => !item); }}
      >
        <span className="min-w-0 flex-1 truncate">{current?.label ?? ""}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-[#71717a]" />
      </button>
      {open && !disabled ? (
        <div className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-[#e4e4e7] bg-[#ffffff] p-1 text-[#09090b] shadow-[0_12px_32px_-16px_rgba(0,0,0,0.25)]">
          {options.map((item) => (
            <button key={item.value || item.label} type="button" className={`block w-full cursor-pointer rounded-lg px-3 py-2 text-left text-sm text-[#09090b] ${item.value === value ? "bg-[#f4f4f5] font-medium" : "hover:bg-[#fafafa]"}`} onClick={() => { onChange(item.value); setOpen(false); }}>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
