"use client";

import { Bell, Coins, Database, ShieldAlert } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import type { VoiceAgentConfig } from "@/lib/voice/types";

const fieldClass =
  "w-full rounded-xl border border-zinc-800 bg-black px-4 py-3 text-sm text-white outline-none transition-colors duration-200 placeholder:text-zinc-600 hover:border-zinc-700 focus:border-white";
const labelClass = "text-[10px] font-semibold uppercase tracking-widest text-zinc-400";
const cardClass = "grid gap-5 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-sm";

const DURATION_PRESETS = [
  { seconds: 60, label: "1 мин" },
  { seconds: 180, label: "3 мин" },
  { seconds: 300, label: "5 мин" },
  { seconds: 600, label: "10 мин" },
  { seconds: 900, label: "15 мин" },
] as const;

export function VoiceLimitsTab({
  config,
  telegramChatId,
  notifyEmailEnabled,
  notifyEmailAddress,
  onConfigChange,
  onNotifyChange,
}: {
  config: VoiceAgentConfig;
  telegramChatId: string;
  notifyEmailEnabled: boolean;
  notifyEmailAddress: string;
  onConfigChange: (patch: Partial<VoiceAgentConfig>) => void;
  onNotifyChange: (patch: {
    telegram_chat_id?: string;
    notify_email_enabled?: boolean;
    notify_email_address?: string;
  }) => void;
}) {
  return (
    <div className="grid gap-4">
      <section className={cardClass}>
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-zinc-800 bg-black text-strike">
            <ShieldAlert className="size-4" />
          </span>
          <div>
            <h3 className="text-base font-semibold text-white">Лимиты длительности</h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Жёсткое ограничение одного разговора и суточного бюджета минут защищает баланс от скликивания.
            </p>
          </div>
        </div>

        <div className="grid gap-2">
          <span className={labelClass}>Максимальная длительность одной сессии</span>
          <div className="flex flex-wrap gap-2">
            {DURATION_PRESETS.map((preset) => {
              const active = config.max_session_seconds === preset.seconds;
              return (
                <button
                  key={preset.seconds}
                  type="button"
                  onClick={() => onConfigChange({ max_session_seconds: preset.seconds })}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                    active
                      ? "border-white bg-white text-black"
                      : "border-zinc-800 bg-black text-zinc-300 hover:border-zinc-700 hover:text-white"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div className="mt-1 grid gap-1.5 sm:max-w-xs">
            <span className="text-xs text-zinc-400">Точное значение (30–1800 сек)</span>
            <input
              type="number"
              min={30}
              max={1800}
              step={15}
              value={config.max_session_seconds}
              onChange={(event) =>
                onConfigChange({
                  max_session_seconds: Math.min(1800, Math.max(30, Math.round(Number(event.target.value) || 300))),
                })
              }
              className={fieldClass}
            />
          </div>
        </div>

        <label className="grid gap-2 sm:max-w-xs">
          <span className={labelClass}>Дневной лимит минут (UTC)</span>
          <input
            type="number"
            min={0}
            max={100000}
            step={5}
            value={config.daily_minutes_limit}
            onChange={(event) =>
              onConfigChange({
                daily_minutes_limit: Math.min(100000, Math.max(0, Math.round(Number(event.target.value) || 0))),
              })
            }
            className={fieldClass}
          />
          <span className="text-xs text-zinc-500">Укажите 0, чтобы отключить суточный лимит минут.</span>
        </label>
      </section>

      <section className={cardClass}>
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-zinc-800 bg-black text-amber-400">
            <Coins className="size-4" />
          </span>
          <div>
            <h3 className="text-base font-semibold text-white">Тарификация STRIKE Credits (SC)</h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Списание идёт с баланса владельца пропорционально фактической длительности разговора.
            </p>
          </div>
        </div>

        <label className="grid gap-2 sm:max-w-xs">
          <span className={labelClass}>Стоимость минуты разговора (SC / мин)</span>
          <input
            type="number"
            min={1}
            max={1000}
            step={1}
            value={config.sc_per_minute}
            onChange={(event) =>
              onConfigChange({
                sc_per_minute: Math.min(1000, Math.max(1, Math.round(Number(event.target.value) || 10))),
              })
            }
            className={fieldClass}
          />
        </label>

        <p className="rounded-xl border border-zinc-800 bg-black px-4 py-3 text-xs leading-5 text-zinc-400">
          Перед стартом каждой голосовой сессии проверяется минимальный остаток на балансе — не менее{" "}
          <span className="font-semibold text-white">{config.sc_per_minute} SC</span> (1 минута разговора). Короткие случайные открытия без реплик (менее 5 сек) не списывают кредиты.
        </p>
      </section>

      <section className={cardClass}>
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-zinc-800 bg-black text-emerald-400">
            <Database className="size-4" />
          </span>
          <div>
            <h3 className="text-base font-semibold text-white">Интеграция с CRM и уведомления менеджера</h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Когда клиент оставляет телефон, email или просит связаться, агент вызывает инструмент{" "}
              <code className="text-zinc-200">notify_manager</code>.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-b border-zinc-800 pb-4">
          <div>
            <p className="text-sm font-medium text-white">Сохранять лиды в раздел CRM</p>
            <p className="text-xs text-zinc-400">
              Создаёт новую заявку в разделе «CRM» с источником «Голосовой агент» и транскриптом.
            </p>
          </div>
          <Switch
            checked={config.crm_leads_enabled}
            onCheckedChange={(crm_leads_enabled) => onConfigChange({ crm_leads_enabled })}
            aria-label="Сохранять лиды в CRM"
          />
        </div>

        <div className="flex items-center justify-between gap-4 border-b border-zinc-800 pb-4">
          <div>
            <p className="text-sm font-medium text-white">Уведомлять менеджера о новом лиде</p>
            <p className="text-xs text-zinc-400">Отправляет карточку контакта и транскрипт в Telegram и/или на Email.</p>
          </div>
          <Switch
            checked={config.notify_on_lead}
            onCheckedChange={(notify_on_lead) => onConfigChange({ notify_on_lead })}
            aria-label="Уведомлять менеджера"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-2">
            <span className={`${labelClass} flex items-center gap-1.5`}>
              <Bell className="size-3" />
              Telegram Chat ID
            </span>
            <input
              className={fieldClass}
              value={telegramChatId}
              maxLength={64}
              disabled={!config.notify_on_lead}
              placeholder="-1001234567890"
              onChange={(event) => onNotifyChange({ telegram_chat_id: event.target.value })}
            />
            <span className="text-[11px] text-zinc-500">Числовой ID чата или группы Telegram для лидов.</span>
          </label>

          <div className="grid content-start gap-3">
            <div className="flex items-center justify-between gap-3">
              <span className={labelClass}>Дублировать лиды на Email</span>
              <Switch
                checked={notifyEmailEnabled}
                disabled={!config.notify_on_lead}
                onCheckedChange={(checked) => onNotifyChange({ notify_email_enabled: checked })}
                aria-label="Уведомления на Email"
              />
            </div>
            <input
              type="email"
              className={fieldClass}
              value={notifyEmailAddress}
              maxLength={320}
              disabled={!config.notify_on_lead || !notifyEmailEnabled}
              placeholder="manager@company.ru"
              onChange={(event) => onNotifyChange({ notify_email_address: event.target.value })}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
