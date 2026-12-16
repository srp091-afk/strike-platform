"use client";

import { Check, Copy, Loader2, Phone, PhoneIncoming, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import type { CrmTeamMember } from "@/lib/crm/phase3-types";
import type {
  CrmExtensionTarget,
  CrmTelephonyConfigPublic,
  CrmTelephonyCredentials,
  CrmTelephonyProvider,
} from "@/lib/crm/phase5-types";
import type { CrmPipeline } from "@/lib/crm/types";

const PROVIDER_OPTIONS: Array<{
  id: CrmTelephonyProvider;
  label: string;
  hint: string;
}> = [
  {
    id: "zadarma",
    label: "Zadarma",
    hint: "Укажите Webhook URL в Личном кабинете Zadarma → Настройки → Интеграции → Уведомления о событиях (поддерживает zd_echo).",
  },
  {
    id: "twilio",
    label: "Twilio",
    hint: "Укажите Webhook URL как Voice Status Callback URL (form-urlencoded) в настройках номера Twilio.",
  },
  {
    id: "binotel",
    label: "Binotel",
    hint: "Подключите Webhook URL в настройках API / Webhooks вашего кабинета Binotel.",
  },
  {
    id: "mango",
    label: "Mango Office",
    hint: "Укажите Webhook URL во внешней системе (API ВАТС Mango Office → события звонков).",
  },
  {
    id: "sipuni",
    label: "Sipuni",
    hint: "Добавьте Webhook URL в разделе Интеграции → Webhooks личного кабинета Sipuni.",
  },
  {
    id: "custom_sip",
    label: "Своя АТС / Asterisk / FreePBX Webhook",
    hint: "Отправляйте POST JSON { call_id, event, direction, status, from, to, extension, duration, recording_url } на Webhook URL.",
  },
];

type Props = {
  pipelines: CrmPipeline[];
  teamMembers: CrmTeamMember[];
  canManageSettings: boolean;
  onTelephonyChanged?: () => void;
};

function CopyBtn({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        if (!text) return;
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        });
      }}
      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50"
    >
      {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? "Скопировано" : "Копировать"}</span>
    </button>
  );
}

export function TelephonyTab({
  pipelines,
  teamMembers,
  canManageSettings,
  onTelephonyChanged,
}: Props) {
  const [configs, setConfigs] = useState<CrmTelephonyConfigPublic[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [origin, setOrigin] = useState("");
  const [error, setError] = useState("");

  // Create form
  const [newName, setNewName] = useState("");
  const [newProvider, setNewProvider] = useState<CrmTelephonyProvider>("zadarma");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void crmFetch<{ configs: CrmTelephonyConfigPublic[] }>("/api/crm/telephony/configs")
      .then((res) => {
        if (cancelled) return;
        if (typeof window !== "undefined") setOrigin(window.location.origin);
        setConfigs(res.configs);
        if (res.configs[0]) setSelectedId(res.configs[0].id);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Не удалось загрузить телефонию.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selected = configs.find((c) => c.id === selectedId) ?? null;

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim() || creating || !canManageSettings) return;
    setError("");
    setCreating(true);
    try {
      const firstPipe = pipelines[0];
      const firstStage =
        firstPipe?.stages.find((s) => s.stageType === "active") ?? firstPipe?.stages[0];
      const res = await crmFetch<{ config: CrmTelephonyConfigPublic }>(
        "/api/crm/telephony/configs",
        {
          method: "POST",
          body: JSON.stringify({
            name: newName.trim(),
            provider: newProvider,
            pipelineId: firstPipe?.id ?? null,
            stageId: firstStage?.id ?? null,
          }),
        },
      );
      setConfigs((prev) => [res.config, ...prev]);
      setSelectedId(res.config.id);
      setNewName("");
      onTelephonyChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать подключение.");
    } finally {
      setCreating(false);
    }
  }

  async function handleUpdate(
    configId: string,
    patch: Partial<{
      name: string;
      credentials: CrmTelephonyCredentials;
      extensionMap: Record<string, CrmExtensionTarget>;
      autoCreateDeal: boolean;
      pipelineId: string | null;
      stageId: string | null;
      autoTranscribe: boolean;
      isActive: boolean;
      regenerateToken: boolean;
    }>,
  ) {
    if (!canManageSettings) return;
    setError("");
    const res = await crmFetch<{ config: CrmTelephonyConfigPublic }>(
      `/api/crm/telephony/configs/${configId}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
    setConfigs((prev) => prev.map((c) => (c.id === configId ? res.config : c)));
    onTelephonyChanged?.();
  }

  async function handleDelete(configId: string) {
    if (!canManageSettings) return;
    setError("");
    try {
      await crmFetch(`/api/crm/telephony/configs/${configId}`, { method: "DELETE" });
      const next = configs.filter((c) => c.id !== configId);
      setConfigs(next);
      setSelectedId(next[0]?.id ?? "");
      onTelephonyChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить подключение.");
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 text-[13px] text-zinc-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Загружаем модуль телефонии…</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {canManageSettings ? (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="grid gap-2 rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 sm:grid-cols-[1.2fr_1fr_auto]"
        >
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Название АТС (напр. Zadarma Офис)"
            className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] outline-none"
          />
          <select
            value={newProvider}
            onChange={(e) => setNewProvider(e.target.value as CrmTelephonyProvider)}
            className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[13px] outline-none"
          >
            {PROVIDER_OPTIONS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={creating || !newName.trim()}
            className="inline-flex h-9 items-center justify-center gap-1 rounded-xl bg-[#cf0234] px-3.5 text-[13px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Подключить</span>
          </button>
        </form>
      ) : null}

      {configs.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-200 px-4 py-6 text-center text-[13px] text-zinc-500">
          <span>Подключите Zadarma, Twilio, Binotel, Mango Office, Sipuni или свой Asterisk для приёма звонков, Click-to-Call и ИИ-разбора записей.</span>
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
          <div className="space-y-1.5">
            {configs.map((cfg) => {
              const label =
                PROVIDER_OPTIONS.find((p) => p.id === cfg.provider)?.label ?? cfg.provider;
              return (
                <button
                  key={cfg.id}
                  type="button"
                  onClick={() => setSelectedId(cfg.id)}
                  className={`flex w-full items-start justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${
                    selected?.id === cfg.id
                      ? "border-zinc-900 bg-zinc-900 text-white"
                      : "border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium">
                      <span>{cfg.name}</span>
                    </p>
                    <p
                      className={`text-[11px] ${
                        selected?.id === cfg.id ? "text-zinc-300" : "text-zinc-500"
                      }`}
                    >
                      <span>{label}</span>
                    </p>
                  </div>
                  <span
                    className={`mt-1 h-2 w-2 rounded-full ${
                      cfg.isActive ? "bg-emerald-500" : "bg-zinc-400"
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {selected ? (
            <TelephonyConfigDetails
              key={selected.id}
              origin={origin}
              config={selected}
              pipelines={pipelines}
              teamMembers={teamMembers}
              canManageSettings={canManageSettings}
              onUpdate={(patch) => handleUpdate(selected.id, patch)}
              onDelete={() => void handleDelete(selected.id)}
              onError={setError}
            />
          ) : null}
        </div>
      )}

      {error ? <p className="text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}
    </div>
  );
}

function TelephonyConfigDetails({
  origin,
  config,
  pipelines,
  teamMembers,
  canManageSettings,
  onUpdate,
  onDelete,
  onError,
}: {
  origin: string;
  config: CrmTelephonyConfigPublic;
  pipelines: CrmPipeline[];
  teamMembers: CrmTeamMember[];
  canManageSettings: boolean;
  onUpdate: (
    patch: Partial<{
      credentials: CrmTelephonyCredentials;
      extensionMap: Record<string, CrmExtensionTarget>;
      autoCreateDeal: boolean;
      pipelineId: string | null;
      stageId: string | null;
      autoTranscribe: boolean;
      isActive: boolean;
      regenerateToken: boolean;
    }>,
  ) => Promise<void>;
  onDelete: () => void;
  onError: (msg: string) => void;
}) {
  const [callerNumber, setCallerNumber] = useState(config.callerNumber ?? "");
  const [clickToCallUrl, setClickToCallUrl] = useState(config.clickToCallUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [accountSid, setAccountSid] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [extEntries, setExtEntries] = useState<Array<{ ext: string; userId: string }>>(() =>
    Object.entries(config.extensionMap).map(([ext, target]) => ({
      ext,
      userId: target.userId,
    })),
  );
  const [saving, setSaving] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [simResult, setSimResult] = useState("");

  const providerMeta = PROVIDER_OPTIONS.find((p) => p.id === config.provider);
  const webhookUrl = `${origin}/api/crm/telephony/webhook/${config.publicToken}`;
  const pipe = pipelines.find((p) => p.id === config.pipelineId) ?? pipelines[0];

  async function saveCredentialsAndMap() {
    if (!canManageSettings || saving) return;
    onError("");
    setSaving(true);
    try {
      const credentials: CrmTelephonyCredentials = {
        callerNumber: callerNumber.trim() || undefined,
        clickToCallUrl: clickToCallUrl.trim() || undefined,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(apiSecret.trim() ? { apiSecret: apiSecret.trim() } : {}),
        ...(accountSid.trim() ? { accountSid: accountSid.trim() } : {}),
        ...(authToken.trim() ? { authToken: authToken.trim() } : {}),
        ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}),
      };
      const extensionMap: Record<string, CrmExtensionTarget> = {};
      for (const item of extEntries) {
        const ext = item.ext.trim();
        const member = teamMembers.find((m) => m.userId === item.userId);
        if (ext && member) {
          extensionMap[ext] = { userId: member.userId, name: member.name };
        }
      }
      await onUpdate({ credentials, extensionMap });
      setApiKey("");
      setApiSecret("");
      setAccountSid("");
      setAuthToken("");
      setWebhookSecret("");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Не удалось сохранить настройки АТС.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSimulateCall(mode: "ringing" | "completed") {
    if (!canManageSettings || simulating) return;
    onError("");
    setSimResult("");
    setSimulating(true);
    try {
      const res = await crmFetch<{ ok: boolean; call: { dealId: string | null } }>(
        `/api/crm/telephony/configs/${config.id}/test-event`,
        {
          method: "POST",
          body: JSON.stringify({ mode }),
        },
      );
      setSimResult(
        mode === "ringing"
          ? "Входящий звонок отправлен — проверьте всплывающую карточку справа внизу."
          : `Завершённый звонок записан${res.call.dealId ? " и прикреплён к сделке." : "."}`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Ошибка симуляции звонка.");
    } finally {
      setSimulating(false);
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-zinc-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="flex items-center gap-1.5 text-[14px] font-semibold text-zinc-950">
            <Phone className="h-3.5 w-3.5 text-[#cf0234]" />
            <span>{config.name}</span>
          </h4>
          <p className="text-[11.5px] text-zinc-500">
            <span>
              {config.lastEventAt
                ? `Последнее событие: ${new Date(config.lastEventAt).toLocaleString("ru-RU")}`
                : "Событий пока не было"}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!canManageSettings}
            onClick={() => void onUpdate({ isActive: !config.isActive })}
            className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium ${
              config.isActive
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-zinc-200 bg-zinc-50 text-zinc-600"
            }`}
          >
            <span>{config.isActive ? "Активно" : "Выключено"}</span>
          </button>
          {canManageSettings ? (
            <button
              type="button"
              onClick={onDelete}
              className="grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-[#cf0234]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Webhook URL + инструкция */}
      <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-zinc-700">Webhook URL для АТС:</span>
          <div className="flex items-center gap-1.5">
            <CopyBtn text={webhookUrl} />
            {canManageSettings ? (
              <button
                type="button"
                title="Перегенерировать токен"
                onClick={() => void onUpdate({ regenerateToken: true })}
                className="grid h-7 w-7 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-500 hover:text-zinc-900"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            ) : null}
          </div>
        </div>
        <code className="block break-all rounded-lg bg-white px-2.5 py-2 text-[11.5px] text-zinc-900">
          {webhookUrl}
        </code>
        {providerMeta ? (
          <p className="text-[11.5px] leading-snug text-zinc-500">
            <span>{providerMeta.hint}</span>
          </p>
        ) : null}
      </div>

      {/* Учётные данные для Click-to-Call (маскированные) */}
      <div className="space-y-2.5 border-t border-zinc-100 pt-3">
        <div className="flex items-center justify-between">
          <p className="text-[12px] font-semibold text-zinc-900">
            <span>Параметры API / Click-to-Call</span>
          </p>
          {config.hasCredentials ? (
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700">
              <span>Ключи сохранены (скрыты)</span>
            </span>
          ) : null}
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <input
            disabled={!canManageSettings}
            value={callerNumber}
            onChange={(e) => setCallerNumber(e.target.value)}
            placeholder="Номер АТС / From (напр. +74951234567)"
            className="h-8 rounded-lg border border-zinc-200 px-2.5 text-[12.5px] outline-none"
          />

          {config.provider === "zadarma" ? (
            <>
              <input
                disabled={!canManageSettings}
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Zadarma Key (оставьте пустым, чтобы не менять)"
                className="h-8 rounded-lg border border-zinc-200 px-2.5 text-[12.5px] outline-none"
              />
              <input
                disabled={!canManageSettings}
                type="password"
                value={apiSecret}
                onChange={(e) => setApiSecret(e.target.value)}
                placeholder="Zadarma Secret"
                className="h-8 rounded-lg border border-zinc-200 px-2.5 text-[12.5px] outline-none"
              />
            </>
          ) : config.provider === "twilio" ? (
            <>
              <input
                disabled={!canManageSettings}
                value={accountSid}
                onChange={(e) => setAccountSid(e.target.value)}
                placeholder="Twilio Account SID (AC...)"
                className="h-8 rounded-lg border border-zinc-200 px-2.5 text-[12.5px] outline-none"
              />
              <input
                disabled={!canManageSettings}
                type="password"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
                placeholder="Twilio Auth Token"
                className="h-8 rounded-lg border border-zinc-200 px-2.5 text-[12.5px] outline-none"
              />
            </>
          ) : (
            <input
              disabled={!canManageSettings}
              value={clickToCallUrl}
              onChange={(e) => setClickToCallUrl(e.target.value)}
              placeholder="URL для Click-to-Call (https://...)"
              className="h-8 rounded-lg border border-zinc-200 px-2.5 text-[12.5px] outline-none"
            />
          )}

          <input
            disabled={!canManageSettings}
            type="password"
            value={webhookSecret}
            onChange={(e) => setWebhookSecret(e.target.value)}
            placeholder="Секрет подписи входящего webhook (опц.)"
            className="h-8 rounded-lg border border-zinc-200 px-2.5 text-[12.5px] outline-none"
          />
        </div>
      </div>

      {/* Маппинг внутренних номеров SIP -> менеджеры */}
      <div className="space-y-2 border-t border-zinc-100 pt-3">
        <div className="flex items-center justify-between">
          <p className="text-[12px] font-semibold text-zinc-900">
            <span>Внутренние номера (SIP-линии команды)</span>
          </p>
          {canManageSettings ? (
            <button
              type="button"
              onClick={() =>
                setExtEntries((prev) => [
                  ...prev,
                  { ext: "", userId: teamMembers[0]?.userId ?? "" },
                ])
              }
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-zinc-200 px-2 text-[11.5px] text-zinc-700 hover:bg-zinc-50"
            >
              <Plus className="h-3 w-3" />
              <span>Линия</span>
            </button>
          ) : null}
        </div>

        {extEntries.map((item, idx) => (
          <div key={idx} className="flex items-center gap-2">
            <input
              disabled={!canManageSettings}
              value={item.ext}
              onChange={(e) => {
                const v = e.target.value;
                setExtEntries((prev) => prev.map((it, i) => (i === idx ? { ...it, ext: v } : it)));
              }}
              placeholder="№ (напр. 101)"
              className="h-8 w-28 rounded-lg border border-zinc-200 px-2.5 text-[12.5px] outline-none"
            />
            <select
              disabled={!canManageSettings}
              value={item.userId}
              onChange={(e) => {
                const v = e.target.value;
                setExtEntries((prev) =>
                  prev.map((it, i) => (i === idx ? { ...it, userId: v } : it)),
                );
              }}
              className="h-8 flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
            >
              {teamMembers.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </select>
            {canManageSettings ? (
              <button
                type="button"
                onClick={() => setExtEntries((prev) => prev.filter((_, i) => i !== idx))}
                className="grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:text-[#cf0234]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        ))}
      </div>

      {/* Воронка + тумблеры */}
      <div className="space-y-2.5 border-t border-zinc-100 pt-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <select
            disabled={!canManageSettings}
            value={config.pipelineId ?? ""}
            onChange={(e) => {
              const pid = e.target.value;
              const p = pipelines.find((x) => x.id === pid);
              const firstStage = p?.stages.find((s) => s.stageType === "active") ?? p?.stages[0];
              void onUpdate({ pipelineId: pid || null, stageId: firstStage?.id ?? null });
            }}
            className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
          >
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            disabled={!canManageSettings}
            value={config.stageId ?? ""}
            onChange={(e) => void onUpdate({ stageId: e.target.value || null })}
            className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] outline-none"
          >
            {(pipe?.stages ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-center gap-2 text-[12.5px] text-zinc-700">
          <input
            type="checkbox"
            disabled={!canManageSettings}
            checked={config.autoCreateDeal}
            onChange={(e) => void onUpdate({ autoCreateDeal: e.target.checked })}
            className="h-4 w-4 accent-[#cf0234]"
          />
          <span>Автоматически создавать сделку при новом входящем звонке</span>
        </label>

        <label className="flex items-center gap-2 text-[12.5px] text-zinc-700">
          <input
            type="checkbox"
            disabled={!canManageSettings}
            checked={config.autoTranscribe}
            onChange={(e) => void onUpdate({ autoTranscribe: e.target.checked })}
            className="h-4 w-4 accent-[#cf0234]"
          />
          <span>Сохранять записи в CRM и делать ИИ-разбор разговора (STT + сводка)</span>
        </label>
      </div>

      {/* Действия */}
      {canManageSettings ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-3">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={simulating}
              onClick={() => void handleSimulateCall("ringing")}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
            >
              <PhoneIncoming className="h-3.5 w-3.5 text-[#cf0234]" />
              <span>Симулировать входящий</span>
            </button>
            <button
              type="button"
              disabled={simulating}
              onClick={() => void handleSimulateCall("completed")}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
            >
              <span>Записать завершённый тест</span>
            </button>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void saveCredentialsAndMap()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-zinc-900 px-3 text-[12px] font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
            <span>Сохранить параметры АТС</span>
          </button>
        </div>
      ) : null}

      {simResult ? (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-[12px] text-emerald-800">
          <span>{simResult}</span>
        </p>
      ) : null}
    </div>
  );
}
