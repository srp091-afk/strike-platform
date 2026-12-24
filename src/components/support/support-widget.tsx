"use client";

import { Loader2, MessageSquare, RotateCcw, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { SupportAiTab } from "@/components/support/support-ai-tab";
import { SupportHumanTab } from "@/components/support/support-human-tab";
import { useIsSupportWidgetHidden } from "@/components/support/use-hide-support-widget";
import {
  DEFAULT_RESPONSE_TIME_HINT,
  DEFAULT_TELEGRAM_BOT_USERNAME,
  DEFAULT_WELCOME_MESSAGE,
  resolveQuickPrompts,
  type SupportMessageRecord,
  type SupportTicketSummary,
} from "@/lib/support/pure";
import { shouldShowSupportWidgetOnRoute } from "@/lib/ui/support-widget-visibility";
import { cn } from "@/lib/utils";

type SupportConfigPayload = {
  enabled: boolean;
  isAdmin: boolean;
  telegramBotUsername: string;
  telegramDeepLink: string;
  welcomeMessage: string;
  responseTimeHint: string;
  quickPrompts: string[];
  profile: { name: string; email: string };
  thread: { id: string | null; mode: "ai" | "operator"; messages: SupportMessageRecord[] };
  recentTickets: SupportTicketSummary[];
};

type TabKey = "ai" | "human";

function detectUiLanguage(): "ru" | "en" {
  if (typeof document === "undefined") return "ru";
  const lang = document.documentElement.lang?.toLowerCase() ?? "";
  return lang.startsWith("en") ? "en" : "ru";
}

export function SupportWidget({
  isAdmin,
  widgetEnabled,
}: {
  isAdmin: boolean;
  widgetEnabled: boolean;
}) {
  const pathname = usePathname() || "/";
  const routeAllowed = shouldShowSupportWidgetOnRoute(pathname);
  const hiddenByOverlay = useIsSupportWidgetHidden();
  const visible = routeAllowed && !hiddenByOverlay;
  const [open, setOpen] = useState(false);
  const [prevVisible, setPrevVisible] = useState(visible);
  if (prevVisible !== visible) {
    setPrevVisible(visible);
    if (!visible && open) {
      setOpen(false);
    }
  }
  const [tab, setTab] = useState<TabKey>("ai");
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [config, setConfig] = useState<SupportConfigPayload | null>(null);
  const [messages, setMessages] = useState<SupportMessageRecord[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [recentTickets, setRecentTickets] = useState<SupportTicketSummary[]>([]);
  const [sending, setSending] = useState(false);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [attachAiContext, setAttachAiContext] = useState(true);
  const abortRef = useRef<AbortController | null>(null);

  const fetchConfig = useCallback(async (currentPath: string) => {
    try {
      const lang = detectUiLanguage();
      const response = await fetch(
        `/api/support/config?pathname=${encodeURIComponent(currentPath)}&lang=${lang}`,
        { credentials: "same-origin" },
      );
      const payload = (await response.json().catch(() => null)) as (SupportConfigPayload & { error?: string }) | null;
      if (!response.ok || !payload) {
        setConfigError(payload?.error || "Не удалось загрузить виджет поддержки.");
        return;
      }
      setConfig(payload);
      setThreadId(payload.thread.id);
      setMessages(payload.thread.messages);
      setRecentTickets(payload.recentTickets);
      setConfigError(null);
    } catch {
      setConfigError("Не удалось подключиться к службе поддержки.");
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  useEffect(() => {
    if (!visible || !open) return;
    let active = true;
    void (async () => {
      if (active) await fetchConfig(pathname);
    })();
    return () => {
      active = false;
    };
  }, [visible, open, pathname, fetchConfig]);

  useEffect(() => {
    if (!visible || !open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visible, open]);

  useEffect(() => {
    if (!visible) {
      abortRef.current?.abort();
    }
  }, [visible]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  async function handleSendMessage(text: string) {
    if (sending) return;
    setChatError(null);
    setSending(true);
    setAttachAiContext(true);

    const tempUserId = `user-${Date.now()}`;
    const tempAssistantId = `assistant-${Date.now()}`;
    const nowIso = new Date().toISOString();

    setMessages((prev) => [
      ...prev,
      { id: tempUserId, role: "user", content: text, createdAt: nowIso },
      { id: tempAssistantId, role: "assistant", content: "", createdAt: nowIso },
    ]);
    setStreamingId(tempAssistantId);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch("/api/support/chat", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          pathname,
          uiLanguage: detectUiLanguage(),
        }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const errPayload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errPayload?.error || "Не удалось получить ответ.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary).trim();
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf("\n\n");

          if (!frame.startsWith("data:")) continue;
          const jsonStr = frame.slice(5).trim();
          if (!jsonStr) continue;

          const event = JSON.parse(jsonStr) as {
            type?: string;
            threadId?: string;
            delta?: string;
            messageId?: string;
            content?: string;
            shouldEscalate?: boolean;
            message?: string;
          };

          if (event.type === "thread" && event.threadId) {
            setThreadId(event.threadId);
          } else if (event.type === "delta" && typeof event.delta === "string") {
            setMessages((prev) =>
              prev.map((m) => (m.id === tempAssistantId ? { ...m, content: `${m.content}${event.delta}` } : m)),
            );
          } else if (event.type === "done") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? {
                      ...m,
                      id: event.messageId || tempAssistantId,
                      content: typeof event.content === "string" ? event.content : m.content,
                      shouldEscalate: event.shouldEscalate === true,
                    }
                  : m,
              ),
            );
          } else if (event.type === "error") {
            throw new Error(event.message || "Ошибка генерации ответа.");
          }
        }
      }
    } catch (error) {
      if ((error as Error)?.name === "AbortError") return;
      const msg = error instanceof Error ? error.message : "Не удалось получить ответ.";
      setChatError(msg);
      setMessages((prev) => prev.filter((m) => m.id !== tempAssistantId || m.content.trim().length > 0));
    } finally {
      setSending(false);
      setStreamingId(null);
      abortRef.current = null;
    }
  }

  async function handleResetThread() {
    if (resetting || sending) return;
    setResetting(true);
    setChatError(null);
    try {
      const response = await fetch("/api/support/chat/reset", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pathname }),
      });
      const payload = (await response.json().catch(() => null)) as { threadId?: string; error?: string } | null;
      if (!response.ok) {
        setChatError(payload?.error || "Не удалось начать новый диалог.");
        return;
      }
      setThreadId(payload?.threadId ?? null);
      setMessages([]);
      setAttachAiContext(false);
    } catch {
      setChatError("Не удалось сбросить диалог.");
    } finally {
      setResetting(false);
    }
  }

  const quickPrompts = config?.quickPrompts ?? resolveQuickPrompts(pathname, null, detectUiLanguage());
  const welcomeMessage = config?.welcomeMessage ?? DEFAULT_WELCOME_MESSAGE;
  const telegramBotUsername = config?.telegramBotUsername ?? DEFAULT_TELEGRAM_BOT_USERNAME;
  const telegramDeepLink = config?.telegramDeepLink ?? `https://t.me/${telegramBotUsername}`;
  const responseTimeHint = config?.responseTimeHint ?? DEFAULT_RESPONSE_TIME_HINT;

  if (!visible) return null;

  return (
    <>
      {/* Плавающая кнопка запуска — строго правый нижний угол */}
      <button
        type="button"
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next && !config) setLoadingConfig(true);
            return next;
          });
        }}
        aria-label={open ? "Закрыть поддержку" : "Открыть поддержку STRIKE"}
        aria-expanded={open}
        className={cn(
          "group fixed bottom-4 right-4 z-40 flex h-11 items-center gap-2 rounded-full border border-[rgba(255,255,255,0.12)] bg-[#111113] px-3.5 text-[#ffffff] shadow-[0_8px_24px_rgba(0,0,0,0.18)] transition-all duration-200 hover:border-[rgba(255,255,255,0.22)] hover:bg-[#18181b] sm:bottom-5 sm:right-5",
          open && "ring-1 ring-[#cf0234]/50",
        )}
      >
        <span className="relative grid size-5 place-items-center">
          <MessageSquare className="size-[17px] text-[#ffffff]" strokeWidth={1.75} />
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -top-0.5 size-2 rounded-full border border-[#111113] bg-[#cf0234]"
          />
        </span>
        <span className="hidden max-w-0 overflow-hidden whitespace-nowrap text-[13px] font-medium tracking-tight text-[#ffffff] transition-all duration-200 sm:inline-block sm:group-hover:max-w-[96px] sm:group-hover:pr-0.5">
          <span>Поддержка</span>
        </span>
      </button>

      {/* Окно виджета STRIKE Concierge */}
      {open ? (
        <div
          role="dialog"
          aria-label="STRIKE Поддержка"
          className="studio-ink fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#ffffff] sm:inset-auto sm:bottom-[72px] sm:right-5 sm:h-[min(640px,calc(100dvh-104px))] sm:w-[410px] sm:rounded-2xl sm:border sm:border-[#e4e4e7] sm:shadow-[0_24px_60px_rgba(9,9,11,0.18)]"
        >
          {/* Контрастная тёмная шапка #111113 */}
          <header className="flex shrink-0 items-center justify-between border-b border-[rgba(255,255,255,0.08)] bg-[#111113] px-4 py-3.5 text-[#ffffff]">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-heading text-[15px] font-bold tracking-tight text-[#ffffff]">
                  STRIKE<span className="text-[#cf0234]">.</span>
                </span>
                <span className="text-[13px] font-medium text-[#e4e4e7]">
                  <span>Поддержка</span>
                </span>
                {isAdmin && !widgetEnabled ? (
                  <span className="rounded border border-[#cf0234]/40 bg-[#cf0234]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#ff8aa1]">
                    <span>Превью</span>
                  </span>
                ) : null}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-[#a1a1aa]">
                <span className="inline-block size-1.5 rounded-full bg-[#22c55e]" aria-hidden="true" />
                <span>ИИ онлайн</span>
              </div>
            </div>

            <div className="flex items-center gap-1">
              {tab === "ai" ? (
                <button
                  type="button"
                  disabled={resetting || sending || messages.length === 0}
                  onClick={() => void handleResetThread()}
                  title="Новый диалог"
                  aria-label="Новый диалог"
                  className="grid size-8 place-items-center rounded-lg text-[#a1a1aa] transition-colors hover:bg-[rgba(255,255,255,0.08)] hover:text-[#ffffff] disabled:opacity-35"
                >
                  {resetting ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" strokeWidth={1.75} />}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setOpen(false)}
                title="Закрыть (Esc)"
                aria-label="Закрыть поддержку"
                className="grid size-8 place-items-center rounded-lg text-[#a1a1aa] transition-colors hover:bg-[rgba(255,255,255,0.08)] hover:text-[#ffffff]"
              >
                <X className="size-4" strokeWidth={1.75} />
              </button>
            </div>
          </header>

          {/* Сегментный переключатель прямо под шапкой */}
          <div className="shrink-0 border-b border-[#e4e4e7] bg-[#fafafa] px-4 py-2">
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#e4e4e7] bg-[#f4f4f5] p-0.5">
              <button
                type="button"
                onClick={() => setTab("ai")}
                className={cn(
                  "rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
                  tab === "ai"
                    ? "bg-[#ffffff] text-[#111113] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-[#71717a] hover:text-[#111113]",
                )}
              >
                <span>ИИ-помощник</span>
              </button>
              <button
                type="button"
                onClick={() => setTab("human")}
                className={cn(
                  "rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
                  tab === "human"
                    ? "bg-[#ffffff] text-[#111113] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-[#71717a] hover:text-[#111113]",
                )}
              >
                <span>Живая поддержка</span>
              </button>
            </div>
          </div>

          {loadingConfig && !config ? (
            <div className="flex flex-1 items-center justify-center bg-[#ffffff] text-[13px] text-[#71717a]">
              <Loader2 className="mr-2 size-4 animate-spin text-[#cf0234]" />
              <span>Загрузка…</span>
            </div>
          ) : configError && !config ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-[#ffffff] px-6 text-center">
              <p className="text-[13px] text-[#52525b]">
                <span>{configError}</span>
              </p>
              <button
                type="button"
                onClick={() => {
                  setLoadingConfig(true);
                  setConfigError(null);
                  void fetchConfig(pathname);
                }}
                className="rounded-lg border border-[#e4e4e7] px-3 py-1.5 text-[12.5px] font-medium text-[#111113] hover:bg-[#fafafa]"
              >
                <span>Повторить</span>
              </button>
            </div>
          ) : tab === "ai" ? (
            <SupportAiTab
              messages={messages}
              welcomeMessage={welcomeMessage}
              quickPrompts={quickPrompts}
              sending={sending}
              streamingId={streamingId}
              error={chatError}
              onSend={(text) => void handleSendMessage(text)}
              onEscalateToHuman={(attach) => {
                setAttachAiContext(attach);
                setTab("human");
              }}
              onNavigate={() => setOpen(false)}
            />
          ) : (
            <SupportHumanTab
              mode="ticket"
              telegramDeepLink={telegramDeepLink}
              telegramBotUsername={telegramBotUsername}
              responseTimeHint={responseTimeHint}
              defaultName={config?.profile.name ?? ""}
              defaultEmail={config?.profile.email ?? ""}
              pathname={pathname}
              hasAiThread={Boolean(threadId && messages.length > 0)}
              attachAiContext={attachAiContext}
              onToggleAiContext={setAttachAiContext}
              recentTickets={recentTickets}
              onTicketCreated={(ticket) => setRecentTickets((prev) => [ticket, ...prev.slice(0, 4)])}
            />
          )}
        </div>
      ) : null}
    </>
  );
}
