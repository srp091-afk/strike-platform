"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import { useEffect } from "react";

type DeleteDealModalProps = {
  dealTitle: string;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

export function DeleteDealModal({
  dealTitle,
  deleting,
  onCancel,
  onConfirm,
}: DeleteDealModalProps) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (!deleting) onCancel();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [deleting, onCancel]);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-deal-modal-title"
    >
      <button
        type="button"
        aria-label="Закрыть окно подтверждения"
        disabled={deleting}
        onClick={() => {
          if (!deleting) onCancel();
        }}
        className="absolute inset-0 bg-zinc-950/40 backdrop-blur-[2px] disabled:cursor-default"
      />

      <div className="studio-ink animate-in relative w-full max-w-md rounded-2xl border border-zinc-200/80 bg-white p-6 text-zinc-950 shadow-2xl">
        <div className="flex items-start gap-4">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-red-50 text-red-600">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h3
              id="delete-deal-modal-title"
              className="text-[16px] font-semibold tracking-tight text-zinc-950"
            >
              <span>Удалить сделку?</span>
            </h3>
            <p className="mt-1.5 break-words text-[13.5px] leading-5 text-zinc-600">
              <span>
                Сделка <strong className="font-semibold text-zinc-900">«{dealTitle}»</strong>, все
                заметки и история событий будут удалены без возможности восстановления.
              </span>
            </p>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="h-9 cursor-pointer rounded-xl border border-zinc-200 bg-white px-4 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-50 hover:text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>Отмена</span>
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-xl bg-red-600 px-4 text-[13px] font-medium text-white shadow-xs transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-75"
          >
            {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
            <span>{deleting ? "Удаление…" : "Удалить сделку"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
