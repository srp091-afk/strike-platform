"use client";

import { AlertCircle, CheckCircle2, X } from "lucide-react";
import { useEffect, useState } from "react";

type ToastKind = "success" | "error";

export type ToastAction = {
  label: string;
  onClick: () => void;
};

type ToastItem = {
  id: string;
  kind: ToastKind;
  message: string;
  action?: ToastAction;
  expiresAt: number;
};

const eventName = "strike-toast";
const TOAST_DURATION_MS = 3600;
const TOAST_ACTION_DURATION_MS = 6000;

function queue(): ToastItem[] {
  const host = window as Window & { __strikeToasts?: ToastItem[] };
  host.__strikeToasts ??= [];
  return host.__strikeToasts;
}

function dismissToast(id: string) {
  if (typeof window === "undefined") return;
  const list = queue();
  const index = list.findIndex((entry) => entry.id === id);
  if (index >= 0) {
    list.splice(index, 1);
    window.dispatchEvent(new CustomEvent(eventName));
  }
}

function emit(
  kind: ToastKind,
  message: string,
  options?: { action?: ToastAction; durationMs?: number },
) {
  if (typeof window === "undefined") return;
  const duration =
    options?.durationMs ?? (options?.action ? TOAST_ACTION_DURATION_MS : TOAST_DURATION_MS);
  const item: ToastItem = {
    id: crypto.randomUUID(),
    kind,
    message,
    action: options?.action,
    expiresAt: Date.now() + duration,
  };
  queue().push(item);
  window.dispatchEvent(new CustomEvent(eventName));
  window.setTimeout(() => {
    dismissToast(item.id);
  }, duration);
}

export const toast = {
  success(message: string, options?: { action?: ToastAction; durationMs?: number }) {
    emit("success", message, options);
  },
  error(message: string, options?: { action?: ToastAction; durationMs?: number }) {
    emit("error", message, options);
  },
};

export function Toaster() {
  const [visible, setVisible] = useState<ToastItem[]>([]);

  useEffect(() => {
    function sync() {
      setVisible(queue().filter((item) => item.expiresAt > Date.now()));
    }

    window.addEventListener(eventName, sync);
    sync();
    return () => window.removeEventListener(eventName, sync);
  }, []);

  if (visible.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-4 z-[110] flex flex-col items-end gap-2 sm:inset-x-auto sm:bottom-5 sm:right-5">
      {visible.map((item) => (
        <div
          key={item.id}
          role="status"
          aria-live={item.kind === "error" ? "assertive" : "polite"}
          className={
            item.kind === "error"
              ? "animate-in pointer-events-auto flex w-full max-w-sm items-center gap-2.5 rounded-xl border border-[#7f1d1d]/70 bg-[#2a0a0d] px-4 py-3 text-[13.5px] font-medium text-[#fecaca] shadow-[0_12px_32px_-8px_rgba(0,0,0,0.45)] sm:w-auto"
              : "animate-in pointer-events-auto flex w-full max-w-sm items-center gap-2.5 rounded-xl border border-[#27272a] bg-[#18181b] px-4 py-3 text-[13.5px] font-medium text-[#ffffff] shadow-[0_12px_32px_-8px_rgba(0,0,0,0.4)] sm:w-auto"
          }
        >
          {item.kind === "error" ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-[#f87171]" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34d399]" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1 break-words">{item.message}</span>
          {item.action ? (
            <button
              type="button"
              onClick={() => {
                const fn = item.action?.onClick;
                dismissToast(item.id);
                fn?.();
              }}
              className="shrink-0 cursor-pointer whitespace-nowrap rounded-lg bg-[#27272a] px-2.5 py-1 text-[12px] font-medium text-[#ffffff] transition hover:bg-[#3f3f46]"
            >
              {item.action.label}
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Закрыть уведомление"
            onClick={() => dismissToast(item.id)}
            className="grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-md text-[#a1a1aa] transition hover:bg-[#27272a] hover:text-[#ffffff]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
