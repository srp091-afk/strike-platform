"use client";

import { CheckCircle2, ChevronDown, ExternalLink, Loader2, Paperclip, Sparkles, X } from "lucide-react";
import { useRef, useState } from "react";

import {
  MAX_SUPPORT_ATTACHMENTS,
  MAX_SUPPORT_ATTACHMENT_BYTES,
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_STATUS_LABELS,
  type SupportCategory,
  type SupportTicketSummary,
} from "@/lib/support/pure";
import { cn } from "@/lib/utils";

function TelegramIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M21.2 4.6 2.9 11.7c-1.2.5-1.2 1.2-.2 1.5l4.7 1.5 10.9-6.9c.5-.3 1-.1.6.2l-8.8 8-.3 4.8c.5 0 .7-.2 1-.5l2.3-2.2 4.8 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.9-1.5-1.6Z"
        fill="currentColor"
      />
    </svg>
  );
}

const DATE_FORMAT = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export type SupportHumanTabMode = "ticket" | "operator";

export function SupportHumanTab({
  mode = "ticket",
  telegramDeepLink,
  telegramBotUsername,
  responseTimeHint,
  defaultName,
  defaultEmail,
  pathname,
  hasAiThread,
  attachAiContext,
  onToggleAiContext,
  recentTickets,
  onTicketCreated,
}: {
  mode?: SupportHumanTabMode;
  telegramDeepLink: string;
  telegramBotUsername: string;
  responseTimeHint: string;
  defaultName: string;
  defaultEmail: string;
  pathname: string;
  hasAiThread: boolean;
  attachAiContext: boolean;
  onToggleAiContext: (next: boolean) => void;
  recentTickets: SupportTicketSummary[];
  onTicketCreated: (ticket: SupportTicketSummary) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(defaultName);
  const [email, setEmail] = useState(defaultEmail);
  const [category, setCategory] = useState<SupportCategory>("technical");
  const [message, setMessage] = useState("");
  const [telegramUsername, setTelegramUsername] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdTicket, setCreatedTicket] = useState<SupportTicketSummary | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Резерв под будущий real-time live-chat с операторами (mode === "operator") без переписывания оболочки виджета
  void mode;

  function onSelectFiles(fileList: FileList | null) {
    if (!fileList) return;
    setError(null);
    const next: File[] = [...files];
    for (const file of Array.from(fileList)) {
      if (next.length >= MAX_SUPPORT_ATTACHMENTS) {
        setError(`Можно прикрепить максимум ${MAX_SUPPORT_ATTACHMENTS} скриншота.`);
        break;
      }
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
        setError("Поддерживаются только изображения PNG, JPG или WebP.");
        continue;
      }
      if (file.size > MAX_SUPPORT_ATTACHMENT_BYTES) {
        setError(`Файл «${file.name}» больше 5 МБ.`);
        continue;
      }
      next.push(file);
    }
    setFiles(next);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    try {
      const form = new FormData();
      form.set("name", name.trim());
      form.set("email", email.trim());
      form.set("category", category);
      form.set("message", message.trim());
      form.set("telegramUsername", telegramUsername.trim());
      form.set("includeAiContext", String(hasAiThread && attachAiContext));
      form.set("pageUrl", pathname);
      form.set("language", typeof document !== "undefined" && document.documentElement.lang === "en" ? "en" : "ru");
      if (typeof window !== "undefined") {
        form.set("viewport", `${window.innerWidth}x${window.innerHeight}`);
      }
      for (const file of files) {
        form.append("files", file);
      }

      const response = await fetch("/api/support/tickets", {
        method: "POST",
        credentials: "same-origin",
        body: form,
      });
      const payload = (await response.json().catch(() => null)) as
        | { ticket?: SupportTicketSummary; error?: string }
        | null;

      if (!response.ok || !payload?.ticket) {
        setError(payload?.error || "Не удалось отправить обращение.");
        return;
      }

      setCreatedTicket(payload.ticket);
      setMessage("");
      setFiles([]);
      onTicketCreated(payload.ticket);
    } catch {
      setError("Сетевая ошибка при отправке обращения.");
    } finally {
      setSubmitting(false);
    }
  }

  if (createdTicket) {
    return (
      <div className="scrollbar-studio flex min-h-0 flex-1 flex-col justify-between overflow-y-auto bg-[#ffffff] p-5">
        <div className="rounded-xl border border-[#e4e4e7] bg-[#fafafa] p-5">
          <div className="flex items-center gap-2.5 text-[#111113]">
            <CheckCircle2 className="size-5 shrink-0 text-[#cf0234]" strokeWidth={1.75} />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#71717a]">
                <span>Обращение принято</span>
              </p>
              <p className="text-[16px] font-semibold tracking-tight text-[#111113]">
                <span>#{createdTicket.ticketNumber}</span>
              </p>
            </div>
          </div>
          <p className="mt-3 text-[13.5px] leading-relaxed text-[#3f3f46]">
            <span>
              Мы получили ваш запрос и технический контекст. Ответ придёт на{" "}
              <strong className="font-medium text-[#111113]">{email}</strong>
              {telegramUsername.trim() ? ` или в Telegram (${telegramUsername.trim()})` : ""}.
            </span>
          </p>
          <p className="mt-2 text-[12px] text-[#71717a]">
            <span>{responseTimeHint}</span>
          </p>
        </div>

        <div className="mt-5 flex flex-col gap-2">
          <a
            href={telegramDeepLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#111113] px-4 text-[13.5px] font-medium text-[#ffffff] transition-colors hover:bg-[#27272a]"
          >
            <TelegramIcon className="size-4" />
            <span>Написать в Telegram</span>
            <ExternalLink className="size-3.5 opacity-70" />
          </a>
          <button
            type="button"
            onClick={() => setCreatedTicket(null)}
            className="inline-flex h-10 w-full items-center justify-center rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-4 text-[13.5px] font-medium text-[#111113] transition-colors hover:bg-[#fafafa]"
          >
            <span>Вернуться</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="scrollbar-studio min-h-0 flex-1 overflow-y-auto bg-[#ffffff] px-5 py-4">
      {/* Вариант А: быстрый переход в Telegram */}
      <div className="rounded-xl border border-[#e4e4e7] bg-[#fafafa] p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-[#e4e4e7] bg-[#ffffff] text-[#111113]">
              <TelegramIcon className="size-4" />
            </span>
            <div>
              <p className="text-[13.5px] font-semibold text-[#111113]">
                <span>Быстрый ответ в Telegram</span>
              </p>
              <p className="mt-0.5 text-[12px] leading-snug text-[#71717a]">
                <span>@{telegramBotUsername} · {responseTimeHint}</span>
              </p>
            </div>
          </div>
        </div>
        <a
          href={telegramDeepLink}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-[#111113] px-3.5 text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-[#27272a]"
        >
          <TelegramIcon className="size-3.5" />
          <span>Написать в Telegram</span>
          <ExternalLink className="size-3 opacity-65" />
        </a>
      </div>

      {/* Вариант Б: форма тикета внутри виджета */}
      <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#71717a]">
            <span>Оставить запрос здесь</span>
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="block text-[11.5px] font-medium text-[#52525b]">Имя</span>
            <input
              type="text"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Ваше имя"
              className="h-9 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-[13px] text-[#111113] placeholder:text-[#a1a1aa] focus:outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="block text-[11.5px] font-medium text-[#52525b]">Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@company.com"
              className="h-9 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-[13px] text-[#111113] placeholder:text-[#a1a1aa] focus:outline-none"
            />
          </label>
        </div>

        <div className="space-y-1.5">
          <span className="block text-[11.5px] font-medium text-[#52525b]">Категория</span>
          <div className="flex flex-wrap gap-1.5">
            {SUPPORT_CATEGORIES.map((item) => {
              const active = category === item;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setCategory(item)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors",
                    active
                      ? "border-[#111113] bg-[#111113] text-[#ffffff]"
                      : "border-[#e4e4e7] bg-[#ffffff] text-[#52525b] hover:border-[#d4d4d8] hover:text-[#111113]",
                  )}
                >
                  <span>{SUPPORT_CATEGORY_LABELS[item].ru}</span>
                </button>
              );
            })}
          </div>
        </div>

        {hasAiThread && attachAiContext ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1.5 text-[12px] text-[#3f3f46]">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="size-3.5 text-[#cf0234]" strokeWidth={1.75} />
              <span>Контекст диалога с ИИ будет прикреплён</span>
            </span>
            <button
              type="button"
              onClick={() => onToggleAiContext(false)}
              aria-label="Убрать контекст диалога с ИИ"
              className="rounded p-0.5 text-[#71717a] transition-colors hover:bg-[#e4e4e7] hover:text-[#111113]"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ) : null}

        <label className="block space-y-1">
          <span className="block text-[11.5px] font-medium text-[#52525b]">Описание вопроса</span>
          <textarea
            rows={3}
            required
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Опишите задачу или проблему — профиль и раздел кабинета прикрепятся автоматически."
            className="w-full resize-none rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 py-2 text-[13px] leading-relaxed text-[#111113] placeholder:text-[#a1a1aa] focus:outline-none"
          />
        </label>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
          <label className="block space-y-1">
            <span className="block text-[11.5px] font-medium text-[#52525b]">Telegram @username (опционально)</span>
            <input
              type="text"
              value={telegramUsername}
              onChange={(event) => setTelegramUsername(event.target.value)}
              placeholder="@username"
              className="h-9 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-[13px] text-[#111113] placeholder:text-[#a1a1aa] focus:outline-none"
            />
          </label>

          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              className="sr-only"
              onChange={(event) => onSelectFiles(event.target.files)}
            />
            <button
              type="button"
              disabled={files.length >= MAX_SUPPORT_ATTACHMENTS}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-[12.5px] font-medium text-[#3f3f46] transition-colors hover:bg-[#fafafa] hover:text-[#111113] disabled:opacity-45"
            >
              <Paperclip className="size-3.5" strokeWidth={1.75} />
              <span>Скриншот ({files.length}/{MAX_SUPPORT_ATTACHMENTS})</span>
            </button>
          </div>
        </div>

        {files.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {files.map((file, idx) => (
              <span
                key={`${file.name}-${idx}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2 py-1 text-[11.5px] text-[#3f3f46]"
              >
                <span className="max-w-[160px] truncate">{file.name}</span>
                <button
                  type="button"
                  onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-[#71717a] hover:text-[#111113]"
                  aria-label={`Удалить ${file.name}`}
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {error ? (
          <div className="rounded-lg border border-[#cf0234]/25 bg-[#cf0234]/[0.06] px-3 py-2 text-[12px] text-[#a30128]">
            <span>{error}</span>
          </div>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#cf0234] px-4 text-[13.5px] font-medium text-[#ffffff] transition-colors hover:bg-[#a30128] disabled:opacity-50"
        >
          {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
          <span>{submitting ? "Отправляем…" : "Отправить запрос"}</span>
        </button>
      </form>

      {/* Последние обращения */}
      {recentTickets.length > 0 ? (
        <div className="mt-5 border-t border-[#e4e4e7] pt-3.5">
          <button
            type="button"
            onClick={() => setHistoryOpen((prev) => !prev)}
            className="flex w-full items-center justify-between text-left text-[12px] font-medium text-[#52525b] hover:text-[#111113]"
          >
            <span>Мои обращения ({recentTickets.length})</span>
            <ChevronDown className={cn("size-3.5 transition-transform", historyOpen && "rotate-180")} />
          </button>

          {historyOpen ? (
            <ul className="mt-2.5 space-y-2">
              {recentTickets.map((ticket) => (
                <li
                  key={ticket.id}
                  className="rounded-lg border border-[#e4e4e7] bg-[#fafafa] px-3 py-2 text-[12px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#111113]">#{ticket.ticketNumber}</span>
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[10.5px] font-medium",
                        ticket.status === "resolved"
                          ? "bg-[#e4e4e7] text-[#3f3f46]"
                          : ticket.status === "in_progress"
                            ? "bg-[#111113] text-[#ffffff]"
                            : "bg-[#cf0234]/10 text-[#cf0234]",
                      )}
                    >
                      <span>{SUPPORT_STATUS_LABELS[ticket.status]?.ru ?? ticket.status}</span>
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[#52525b]">{ticket.message}</p>
                  <p className="mt-1 text-[11px] text-[#a1a1aa]">
                    <span>
                      {SUPPORT_CATEGORY_LABELS[ticket.category]?.ru ?? ticket.category} ·{" "}
                      {DATE_FORMAT.format(new Date(ticket.createdAt))}
                    </span>
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
