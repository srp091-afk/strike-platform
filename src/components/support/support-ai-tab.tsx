"use client";

import { ArrowRight, ArrowUp, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { SupportMarkdown } from "@/components/support/support-markdown";
import type { SupportMessageRecord } from "@/lib/support/pure";
import { cn } from "@/lib/utils";

export function SupportAiTab({
  messages,
  welcomeMessage,
  quickPrompts,
  sending,
  streamingId,
  error,
  onSend,
  onEscalateToHuman,
  onNavigate,
}: {
  messages: SupportMessageRecord[];
  welcomeMessage: string;
  quickPrompts: string[];
  sending: boolean;
  streamingId: string | null;
  error: string | null;
  onSend: (text: string) => void;
  onEscalateToHuman: (attachContext: boolean) => void;
  onNavigate?: () => void;
}) {
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 112)}px`;
  }, [draft]);

  function submit() {
    const clean = draft.trim();
    if (!clean || sending) return;
    setDraft("");
    onSend(clean);
  }

  const visibleMessages = messages.filter((item) => item.role !== "system");
  const lastAssistantIdx = visibleMessages.reduce((acc, m, i) => (m.role === "assistant" ? i : acc), -1);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#ffffff]">
      <div ref={scrollRef} className="scrollbar-studio min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {visibleMessages.length === 0 ? (
          <div className="flex h-full flex-col justify-between gap-6">
            <div className="pt-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#71717a]">
                <span>STRIKE Concierge</span>
              </p>
              <p className="mt-2.5 text-[15px] font-medium leading-[1.55] text-[#111113]">
                <span>{welcomeMessage}</span>
              </p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[#71717a]">
                <span>Спросите о настройке агентов, интеграций, тарифов или выберите быстрый вопрос ниже.</span>
              </p>
            </div>

            <div className="space-y-2 pb-1">
              <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-[#a1a1aa]">
                <span>Частые вопросы по разделу</span>
              </p>
              <div className="grid gap-1.5">
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={sending}
                    onClick={() => onSend(prompt)}
                    className="group flex items-center justify-between gap-3 rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3.5 py-2.5 text-left text-[13px] font-medium text-[#18181b] transition-colors hover:border-[#111113]/30 hover:bg-[#fafafa] disabled:opacity-50"
                  >
                    <span className="leading-snug">{prompt}</span>
                    <ArrowRight
                      className="size-3.5 shrink-0 text-[#a1a1aa] transition-transform group-hover:translate-x-0.5 group-hover:text-[#111113]"
                      strokeWidth={1.75}
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {visibleMessages.map((msg, idx) => {
              const isUser = msg.role === "user";
              const isStreaming = msg.id === streamingId;
              const showEscalate = !isUser && !isStreaming && (msg.shouldEscalate || idx === lastAssistantIdx);

              if (isUser) {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-xl border border-[#e4e4e7] bg-[#f4f4f5] px-3.5 py-2.5 text-[13.5px] leading-[1.55] text-[#111113]">
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-block size-1.5 rounded-full bg-[#cf0234]" aria-hidden="true" />
                    <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#71717a]">
                      Concierge
                    </span>
                  </div>

                  {msg.content ? (
                    <div className="pl-3.5">
                      <SupportMarkdown content={msg.content} onNavigate={onNavigate} />
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 pl-3.5 text-[13px] text-[#71717a]">
                      <Loader2 className="size-3.5 animate-spin text-[#cf0234]" />
                      <span>Ищу ответ в базе знаний…</span>
                    </div>
                  )}

                  {showEscalate ? (
                    <div className="pl-3.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onEscalateToHuman(true)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors",
                          msg.shouldEscalate
                            ? "border-[#cf0234]/25 bg-[#cf0234]/[0.05] text-[#cf0234] hover:border-[#cf0234]/45 hover:bg-[#cf0234]/[0.09]"
                            : "border-[#e4e4e7] bg-[#ffffff] text-[#52525b] hover:border-[#d4d4d8] hover:text-[#111113]",
                        )}
                      >
                        <span>Передать команде</span>
                        <ArrowRight className="size-3" strokeWidth={1.75} />
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {error ? (
        <div className="mx-5 mb-2 rounded-lg border border-[#cf0234]/25 bg-[#cf0234]/[0.06] px-3 py-2 text-[12px] text-[#a30128]">
          <span>{error}</span>
        </div>
      ) : null}

      <div className="shrink-0 border-t border-[#e4e4e7] bg-[#ffffff] px-4 py-3">
        <div className="flex items-end gap-2 rounded-xl border border-[#e4e4e7] bg-[#fafafa] px-3 py-2 focus-within:border-[#111113]/40 focus-within:bg-[#ffffff]">
          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            disabled={sending}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            placeholder="Задайте вопрос по STRIKE…"
            className="max-h-28 min-h-[24px] flex-1 resize-none border-0 bg-transparent p-0 text-[13.5px] leading-6 text-[#111113] placeholder:text-[#a1a1aa] focus:outline-none focus:ring-0"
          />
          <button
            type="button"
            disabled={sending || !draft.trim()}
            onClick={submit}
            aria-label="Отправить сообщение"
            className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#cf0234] text-[#ffffff] transition-colors hover:bg-[#a30128] disabled:cursor-not-allowed disabled:bg-[#e4e4e7] disabled:text-[#a1a1aa]"
          >
            {sending ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" strokeWidth={2} />}
          </button>
        </div>
        <p className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-[#a1a1aa]">
          <span>Enter — отправить · Shift+Enter — перенос</span>
          <span>Бесплатно · без списания SC</span>
        </p>
      </div>
    </div>
  );
}
