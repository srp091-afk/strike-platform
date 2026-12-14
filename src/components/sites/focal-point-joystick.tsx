"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { RotateCcw } from "lucide-react";

import {
  FOCAL_POINTS,
  focalPointFromNormalizedCoords,
  focalPointToNormalizedCoords,
  getFocalPointLabel,
  normalizeFocalPoint,
  stepFocalPoint,
  type FocalPoint,
} from "@/lib/media/media-library";

type Props = {
  value: FocalPoint;
  previewUrl?: string | null;
  previewType?: "none" | "image" | "video";
  onChange: (next: FocalPoint) => void;
};

const PAD_INSET = 0.16;
const PAD_SPAN = 1 - PAD_INSET * 2; // 0.68

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function toPadPercent(norm: number): string {
  return `${(PAD_INSET + clamp01(norm) * PAD_SPAN) * 100}%`;
}

export function FocalPointJoystick({ value, previewUrl, previewType, onChange }: Props) {
  const active = normalizeFocalPoint(value);
  const activeLabel = getFocalPointLabel(active);
  const padRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const dragOriginRef = useRef<{ x: number; y: number; active: boolean; startedOnButton: boolean } | null>(null);
  const [dragCoords, setDragCoords] = useState<{ x: number; y: number } | null>(null);

  const anchorCoords = focalPointToNormalizedCoords(active);
  const displayCoords = dragCoords ?? anchorCoords;

  function readNormalizedCoords(clientX: number, clientY: number): { x: number; y: number } {
    const rect = padRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return anchorCoords;
    const rawX = (clientX - rect.left) / rect.width;
    const rawY = (clientY - rect.top) / rect.height;
    return {
      x: clamp01((rawX - PAD_INSET) / PAD_SPAN),
      y: clamp01((rawY - PAD_INSET) / PAD_SPAN),
    };
  }

  function applyCoords(coords: { x: number; y: number }) {
    const next = focalPointFromNormalizedCoords(coords.x, coords.y);
    if (next !== active) {
      onChange(next);
    }
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const startedOnButton = event.target instanceof HTMLElement && Boolean(event.target.closest("button"));
    dragOriginRef.current = {
      x: event.clientX,
      y: event.clientY,
      active: !startedOnButton,
      startedOnButton,
    };

    if (!startedOnButton) {
      event.currentTarget.setPointerCapture(event.pointerId);
      const coords = readNormalizedCoords(event.clientX, event.clientY);
      setDragCoords(coords);
      applyCoords(coords);
    }
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const origin = dragOriginRef.current;
    if (!origin) return;

    if (!origin.active) {
      const dist = Math.hypot(event.clientX - origin.x, event.clientY - origin.y);
      if (dist < 4) return;
      origin.active = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }

    const coords = readNormalizedCoords(event.clientX, event.clientY);
    setDragCoords(coords);
    applyCoords(coords);
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const origin = dragOriginRef.current;
    if (!origin) return;
    if (origin.active && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragOriginRef.current = null;
    setDragCoords(null);
  }

  function handleAnchorKeyDown(event: KeyboardEvent<HTMLButtonElement>, pointId: FocalPoint) {
    let next: FocalPoint | null = null;
    if (event.key === "ArrowLeft") next = stepFocalPoint(pointId, -1, 0);
    else if (event.key === "ArrowRight") next = stepFocalPoint(pointId, 1, 0);
    else if (event.key === "ArrowUp") next = stepFocalPoint(pointId, 0, -1);
    else if (event.key === "ArrowDown") next = stepFocalPoint(pointId, 0, 1);
    else if (event.key === "Home") next = "center";

    if (!next) return;
    event.preventDefault();
    onChange(next);
    buttonRefs.current[next]?.focus();
  }

  return (
    <div className="flex items-center gap-3 rounded-xl border border-[#e4e4e7] bg-[#fafafa] p-2.5">
      <div
        ref={padRef}
        role="group"
        aria-label="Позиция фона"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onDoubleClick={() => onChange("center")}
        className="relative h-[92px] w-[92px] shrink-0 cursor-grab touch-none select-none overflow-hidden rounded-xl border border-[#d4d4d8] bg-[#ffffff] shadow-[inset_0_1px_2px_rgba(0,0,0,0.04)] active:cursor-grabbing"
      >
        {previewUrl && previewType === "image" ? (
          <>
            <img
              src={previewUrl}
              alt=""
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-20"
            />
            <div className="pointer-events-none absolute inset-0 bg-white/40" aria-hidden />
          </>
        ) : null}

        {/* Направляющие оси центра */}
        <div
          className="pointer-events-none absolute inset-x-3 top-1/2 h-px -translate-y-1/2 bg-[#e4e4e7]"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute inset-y-3 left-1/2 w-px -translate-x-1/2 bg-[#e4e4e7]"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute inset-[16%] rounded-lg border border-dashed border-[#e4e4e7]"
          aria-hidden
        />

        {/* Сетка 3x3 кликабельных точек привязки */}
        {FOCAL_POINTS.map((point) => {
          const isSelected = active === point.id;
          return (
            <button
              key={point.id}
              ref={(el) => {
                buttonRefs.current[point.id] = el;
              }}
              type="button"
              aria-label={`Позиция фона: ${point.label}`}
              aria-pressed={isSelected}
              title={point.label}
              style={{
                left: toPadPercent(point.x),
                top: toPadPercent(point.y),
              }}
              onClick={() => onChange(point.id)}
              onKeyDown={(event) => handleAnchorKeyDown(event, point.id)}
              className="group/dot absolute z-10 grid h-5 w-5 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#cf0234]/50"
            >
              <span
                className={`block rounded-full transition-all ${
                  isSelected
                    ? "h-2 w-2 bg-[#09090b]/20"
                    : "h-1.5 w-1.5 bg-[#a1a1aa] group-hover/dot:h-2 group-hover/dot:w-2 group-hover/dot:bg-[#52525b]"
                }`}
              />
            </button>
          );
        })}

        {/* Ручка-джойстик активной позиции */}
        <span
          aria-hidden
          style={{
            left: toPadPercent(displayCoords.x),
            top: toPadPercent(displayCoords.y),
          }}
          className={`pointer-events-none absolute z-20 grid h-5 w-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-[#ffffff] bg-[#09090b] shadow-[0_2px_8px_rgba(0,0,0,0.28)] ${
            dragCoords ? "scale-110 transition-none" : "transition-[left,top,transform] duration-150 ease-out"
          }`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-[#cf0234]" />
        </span>
      </div>

      <div className="grid min-w-0 flex-1 gap-1.5">
        <p className="text-xs font-medium text-[#52525b]">
          <span>Позиция фона</span>
        </p>
        <div className="inline-flex w-fit max-w-full items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-[#ffffff] px-2 py-0.5 text-[11.5px] font-medium text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#cf0234]" aria-hidden />
          <span className="truncate">{activeLabel}</span>
        </div>
        <p className="text-[10.5px] leading-snug text-[#71717a]">
          <span>Тяните точку или кликните по сетке</span>
        </p>
        {active !== "center" ? (
          <button
            type="button"
            onClick={() => onChange("center")}
            className="inline-flex w-fit cursor-pointer items-center gap-1 text-[11px] font-medium text-[#71717a] transition hover:text-[#09090b]"
          >
            <RotateCcw className="h-3 w-3" />
            <span>В центр</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
