"use client";

import { AlertCircle, CheckCircle2, X } from "lucide-react";
import { useEffect, useState } from "react";

type ToastKind = "success" | "error";

type ToastItem = {
  id: string;
  kind: ToastKind;
  message: string;
  expiresAt: number;
};

const eventName = "strike-toast";
const TOAST_DURATION_MS = 3600;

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

function emit(kind: ToastKind, message: string) {
  if (typeof window === "undefined") return;
  const item: ToastItem = {
    id: crypto.randomUUID(),
    kind,
    message,
    expiresAt: Date.now() + TOAST_DURATION_MS,
  };
  queue().push(item);
  window.dispatchEvent(new CustomEvent(eventName));
  window.setTimeout(() => {
    dismissToast(item.id);
  }, TOAST_DURATION_MS);
}

export const toast = {
  success(message: string) {
    emit("success", message);
  },
  error(message: string) {
    emit("error", message);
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
