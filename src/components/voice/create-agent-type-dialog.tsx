"use client";

import { Lock, MessageSquareText, Mic, X } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { createPortal } from "react-dom";

import { lockBodyScroll } from "@/lib/scroll-lock";
import type { AgentType } from "@/lib/agent-models";

export function CreateAgentTypeDialog({
  allowVoiceAgents = true,
  onSelect,
  onClose,
}: {
  allowVoiceAgents?: boolean;
  onSelect: (type: AgentType) => void;
  onClose: () => void;
}) {
  useEffect(() => lockBodyScroll(), []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-agent-type-title"
        className="w-full max-w-2xl rounded-2xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400">Новый агент</p>
            <h2 id="create-agent-type-title" className="mt-1 text-2xl font-semibold text-white">
              Выберите тип агента
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть выбор типа агента"
            className="grid size-9 shrink-0 place-items-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onSelect("text")}
            className="group flex flex-col items-start rounded-2xl border border-zinc-800 bg-black p-5 text-left transition-all hover:border-white/40 hover:bg-zinc-900/70"
          >
            <span className="grid size-11 place-items-center rounded-xl border border-zinc-800 bg-zinc-900 text-white transition-colors group-hover:border-zinc-700">
              <MessageSquareText className="size-5" strokeWidth={1.75} />
            </span>
            <span className="mt-4 text-lg font-semibold text-white">Текстовый агент</span>
            <span className="mt-1.5 text-sm leading-5 text-zinc-400">
              Переписка с клиентами в WhatsApp, Telegram, Instagram, Viber, Email и текстовом веб-виджете.
            </span>
          </button>

          {allowVoiceAgents ? (
            <button
              type="button"
              onClick={() => onSelect("voice")}
              className="group flex flex-col items-start rounded-2xl border border-zinc-800 bg-black p-5 text-left transition-all hover:border-strike/70 hover:bg-zinc-900/70"
            >
              <span className="grid size-11 place-items-center rounded-xl border border-strike/40 bg-strike/15 text-strike transition-colors group-hover:bg-strike/25">
                <Mic className="size-5" strokeWidth={1.75} />
              </span>
              <span className="mt-4 flex items-center gap-2 text-lg font-semibold text-white">
                <span>Голосовой агент</span>
                <span className="rounded-full bg-strike/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-strike">
                  Voice
                </span>
              </span>
              <span className="mt-1.5 text-sm leading-5 text-zinc-400">
                <span>Встраиваемый голосовой виджет на сайт с 3D-сферой, живой речью, базой знаний и лидами в CRM.</span>
              </span>
            </button>
          ) : (
            <div className="flex flex-col items-start justify-between rounded-2xl border border-zinc-800/90 bg-black/70 p-5 text-left">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="grid size-11 place-items-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-400">
                    <Lock className="size-5" strokeWidth={1.75} />
                  </span>
                  <span className="rounded-full border border-strike/40 bg-strike/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-strike">
                    Pro
                  </span>
                </div>
                <p className="mt-4 text-lg font-semibold text-white">
                  <span>Голосовой агент</span>
                </p>
                <p className="mt-1.5 text-sm leading-5 text-zinc-400">
                  <span>Голосовые агенты доступны начиная с тарифа Pro</span>
                </p>
              </div>
              <Link
                href="/dashboard/billing"
                onClick={onClose}
                className="mt-4 inline-flex items-center justify-center rounded-xl bg-strike px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-strike/90"
              >
                <span>Перейти на Pro</span>
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
