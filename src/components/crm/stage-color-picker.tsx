"use client";

import { Pipette } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { STAGE_COLOR_PALETTE, normalizeStageHexColor } from "@/lib/crm/color";
import { useI18n } from "@/lib/i18n/locale-provider";

type StageColorPickerProps = {
  value: string;
  disabled?: boolean;
  onChange: (hex: string) => void;
};

type PopoverBox = { top: number; left: number };

const POPOVER_WIDTH = 232;
const POPOVER_EST_HEIGHT = 178;

export function StageColorPicker({
  value,
  disabled = false,
  onChange,
}: StageColorPickerProps) {
  const { t } = useI18n();
  const normalizedValue = normalizeStageHexColor(value) ?? "#2563EB";
  const [open, setOpen] = useState(false);
  const [hexDraft, setHexDraft] = useState(normalizedValue);
  const [box, setBox] = useState<PopoverBox | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const spectrumRef = useRef<HTMLInputElement | null>(null);
  const popoverId = useId();

  function place() {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 12;
    let left = rect.left;
    if (left + POPOVER_WIDTH > window.innerWidth - margin) {
      left = window.innerWidth - margin - POPOVER_WIDTH;
    }
    left = Math.max(margin, left);

    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const top =
      spaceBelow >= POPOVER_EST_HEIGHT || rect.top < POPOVER_EST_HEIGHT
        ? Math.min(rect.bottom + 6, window.innerHeight - margin - POPOVER_EST_HEIGHT)
        : Math.max(margin, rect.top - POPOVER_EST_HEIGHT - 6);

    setBox({ top, left });
  }

  useLayoutEffect(() => {
    if (!open) return;
    place();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    }
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    }
    function onScrollOrResize() {
      place();
    }
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open]);

  function commitHex(raw: string) {
    const valid = normalizeStageHexColor(raw);
    if (valid) {
      onChange(valid);
      setHexDraft(valid);
    } else {
      setHexDraft(normalizedValue);
    }
  }

  function handleHexInputChange(raw: string) {
    setHexDraft(raw);
    const valid = normalizeStageHexColor(raw);
    if (valid) {
      onChange(valid);
    }
  }

  const popover =
    open && box && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={popoverRef}
            id={popoverId}
            role="dialog"
            aria-label={t("crm.settingsModal.colorPickerAria")}
            style={{ top: box.top, left: box.left, width: POPOVER_WIDTH }}
            className="studio-ink fixed z-[120] rounded-xl border border-neutral-200 bg-[#ffffff] p-3 text-neutral-950 shadow-xl"
          >
            <div className="grid grid-cols-8 gap-1.5">
              {STAGE_COLOR_PALETTE.map((hex) => {
                const active = hex === normalizedValue;
                return (
                  <button
                    key={hex}
                    type="button"
                    title={hex}
                    aria-label={hex}
                    aria-pressed={active}
                    onClick={() => {
                      onChange(hex);
                      setHexDraft(hex);
                    }}
                    style={{ backgroundColor: hex }}
                    className={`h-5 w-5 cursor-pointer rounded-md border border-neutral-950/10 transition-transform hover:scale-110 ${
                      active ? "ring-2 ring-neutral-900 ring-offset-1" : ""
                    }`}
                  />
                );
              })}
            </div>

            <div className="mt-3 flex items-center gap-1.5 border-t border-neutral-100 pt-2.5">
              <div className="flex h-8 flex-1 items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50/70 px-2 focus-within:border-neutral-400 focus-within:bg-[#ffffff]">
                <span
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 rounded border border-neutral-950/10"
                  style={{ backgroundColor: normalizedValue }}
                />
                <input
                  value={hexDraft}
                  onChange={(e) => handleHexInputChange(e.target.value)}
                  onBlur={() => commitHex(hexDraft)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitHex(hexDraft);
                      setOpen(false);
                    }
                  }}
                  placeholder="#2563EB"
                  spellCheck={false}
                  autoCapitalize="characters"
                  className="studio-plain w-full min-w-0 border-0 bg-transparent font-mono text-xs uppercase text-neutral-900 outline-none placeholder:text-neutral-400"
                />
              </div>

              <label
                title={t("crm.settingsModal.colorCustomAria")}
                className="relative grid h-8 w-8 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50 text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
              >
                <Pipette className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                <input
                  ref={spectrumRef}
                  type="color"
                  aria-label={t("crm.settingsModal.colorCustomAria")}
                  value={normalizedValue}
                  onChange={(e) => {
                    const valid = normalizeStageHexColor(e.target.value);
                    if (valid) {
                      onChange(valid);
                      setHexDraft(valid);
                    }
                  }}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
              </label>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        title={normalizedValue}
        aria-label={t("crm.settingsModal.colorPickerAria")}
        aria-expanded={open}
        aria-controls={popoverId}
        onClick={() => {
          if (disabled) return;
          setHexDraft(normalizedValue);
          setOpen((prev) => !prev);
        }}
        style={{ backgroundColor: normalizedValue }}
        className="h-7 w-7 shrink-0 cursor-pointer rounded-lg border border-neutral-200 shadow-xs transition-transform hover:scale-105 disabled:cursor-not-allowed disabled:opacity-50"
      />
      {popover}
    </>
  );
}
