"use client";

import { Bot, FileText, Link2 } from "lucide-react";
import { useMemo } from "react";

import { useI18n } from "@/lib/i18n/locale-provider";
import {
  renderTelegramBroadcastText,
  type TelegramBotOption,
  type TelegramBroadcastButton,
  type TelegramBroadcastMediaType,
} from "@/lib/leads/telegram-marketing";

export function TelegramMessagePreview({
  bot,
  messageText,
  mediaType,
  mediaUrl,
  buttons,
}: {
  bot: TelegramBotOption;
  messageText: string;
  mediaType: TelegramBroadcastMediaType;
  mediaUrl: string;
  buttons: readonly TelegramBroadcastButton[];
}) {
  const { dict } = useI18n();

  const renderedText = useMemo(
    () =>
      renderTelegramBroadcastText(
        messageText,
        { first_name: "Александр", last_name: "Иванов", username: "client" },
        { html: false },
      ),
    [messageText],
  );

  const visibleButtons = buttons.filter((b) => b.text.trim());

  return (
    <div className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {dict.leadsTelegram.editor.previewTitle}
        </p>
        <span className="text-[11px] text-neutral-400">{dict.leadsTelegram.editor.previewSampleNote}</span>
      </div>

      <div className="mt-4 overflow-hidden rounded-2xl border border-gray-200 bg-neutral-100/90 p-4">
        <div className="mb-3 flex items-center gap-2.5 border-b border-gray-200/80 pb-2.5">
          <div className="flex size-8 items-center justify-center rounded-full bg-neutral-900 text-[#ffffff]">
            <Bot className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold text-neutral-900">{bot.name}</p>
            <p className="truncate text-[11px] text-neutral-500">
              {bot.username ? `@${bot.username}` : "Telegram Bot"}
            </p>
          </div>
        </div>

        <div className="max-w-[92%] space-y-1.5">
          <div className="overflow-hidden rounded-2xl rounded-tl-sm border border-gray-200/80 bg-[#ffffff] shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            {mediaType === "photo" && mediaUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={mediaUrl} alt="" className="max-h-56 w-full object-cover" />
            ) : mediaType === "document" && mediaUrl ? (
              <div className="flex items-center gap-2.5 border-b border-gray-200/80 bg-neutral-50 px-3.5 py-3">
                <FileText className="size-5 shrink-0 text-strike" aria-hidden="true" />
                <span className="truncate text-xs font-medium text-neutral-700">
                  {mediaUrl.split("/").pop()?.split("?")[0] || "document.pdf"}
                </span>
              </div>
            ) : null}

            <div className="px-3.5 py-2.5">
              {renderedText ? (
                <p className="whitespace-pre-wrap break-words text-[13.5px] leading-5 text-neutral-900">
                  {renderedText}
                </p>
              ) : (
                <p className="text-[13px] italic text-neutral-400">
                  {dict.leadsTelegram.editor.previewEmpty}
                </p>
              )}
              <p className="mt-1 text-right text-[10px] text-neutral-400">12:00</p>
            </div>
          </div>

          {visibleButtons.length > 0 ? (
            <div className="grid gap-1">
              {visibleButtons.map((btn, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-[#ffffff]/95 px-3 py-2 text-[12.5px] font-medium text-sky-700 shadow-[0_1px_1px_rgba(0,0,0,0.03)]"
                >
                  {btn.type === "url" ? (
                    <Link2 className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Bot className="size-3.5" aria-hidden="true" />
                  )}
                  <span className="truncate">{btn.text}</span>
                </div>
              ))}
              {visibleButtons.some((b) => b.type === "callback") ? (
                <p className="pt-1 text-center text-[11px] text-neutral-500">
                  {dict.leadsTelegram.editor.previewAiHint}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
