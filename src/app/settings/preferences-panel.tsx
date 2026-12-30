"use client";

import { useActionState, useState } from "react";

import { saveWorkspace, type NoticeState } from "@/app/settings/actions";
import { TimeZoneField, useEffectiveTimeZone } from "@/components/outreach/timezone-field";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/lib/i18n/locale-provider";
import type { NotificationSettings } from "@/lib/notifications/preferences";

import { SettingsStatus } from "./settings-ui";

const initialState: NoticeState = { ok: false, error: null, notice: null };

export function PreferencesPanel({
  notifications,
  timezone,
}: {
  notifications: NotificationSettings;
  timezone: string | null;
}) {
  const { t } = useI18n();
  const detected = useEffectiveTimeZone(timezone, timezone == null);
  const [zone, setZone] = useState<string | null>(null);
  const [lowBalance, setLowBalance] = useState(notifications.lowBalance);
  const [subscription, setSubscription] = useState(notifications.subscription);
  const [channelAlerts, setChannelAlerts] = useState(notifications.channelAlerts);
  const [crmAiMeetings, setCrmAiMeetings] = useState(notifications.crmAiMeetings);
  const [crmHandoff, setCrmHandoff] = useState(notifications.crmHandoff);
  const [crmAutoMessages, setCrmAutoMessages] = useState(notifications.crmAutoMessages);
  const [state, action, pending] = useActionState(saveWorkspace, initialState);
  const selectedZone = zone ?? detected;

  return (
    <form
      action={action}
      className="space-y-6 rounded-2xl border border-neutral-200 bg-[#ffffff] p-6 shadow-sm"
    >
      <div>
        <p className="font-sans text-sm font-semibold text-neutral-900">
          <span>{t("settings.notifications.title")}</span>
        </p>
        <p className="mt-1 font-sans text-sm text-neutral-500">
          <span>{t("settings.notifications.description")}</span>
        </p>
      </div>

      <input type="hidden" name="low_balance" value={lowBalance ? "on" : ""} />
      <input type="hidden" name="subscription" value={subscription ? "on" : ""} />
      <input type="hidden" name="channel_alerts" value={channelAlerts ? "on" : ""} />
      <input type="hidden" name="crm_ai_meetings" value={crmAiMeetings ? "on" : ""} />
      <input type="hidden" name="crm_handoff" value={crmHandoff ? "on" : ""} />
      <input type="hidden" name="crm_auto_messages" value={crmAutoMessages ? "on" : ""} />
      <input type="hidden" name="timezone" value={selectedZone} />

      <div className="space-y-4">
        <p className="text-[11px] font-medium uppercase tracking-wider text-neutral-400">
          <span>{t("settings.notifications.groupSystem")}</span>
        </p>
        <Toggle
          label={t("settings.notifications.lowBalanceLabel")}
          hint={t("settings.notifications.lowBalanceHint")}
          checked={lowBalance}
          onChange={setLowBalance}
        />
        <Toggle
          label={t("settings.notifications.subscriptionLabel")}
          hint={t("settings.notifications.subscriptionHint")}
          checked={subscription}
          onChange={setSubscription}
        />
        <Toggle
          label={t("settings.notifications.channelsLabel")}
          hint={t("settings.notifications.channelsHint")}
          checked={channelAlerts}
          onChange={setChannelAlerts}
        />
        <Toggle
          label={t("settings.notifications.crmAiMeetingsLabel")}
          hint={t("settings.notifications.crmAiMeetingsHint")}
          checked={crmAiMeetings}
          onChange={setCrmAiMeetings}
        />
      </div>

      <div className="space-y-4 border-t border-neutral-100 pt-5">
        <p className="text-[11px] font-medium uppercase tracking-wider text-neutral-400">
          <span>{t("settings.notifications.groupAutomation")}</span>
        </p>
        <Toggle
          label={t("settings.notifications.crmHandoffLabel")}
          hint={t("settings.notifications.crmHandoffHint")}
          checked={crmHandoff}
          onChange={setCrmHandoff}
        />
        <Toggle
          label={t("settings.notifications.crmAutoMessagesLabel")}
          hint={t("settings.notifications.crmAutoMessagesHint")}
          checked={crmAutoMessages}
          onChange={setCrmAutoMessages}
        />
      </div>

      <div className="space-y-2 border-t border-neutral-100 pt-5">
        <span className="block font-sans text-sm font-medium text-neutral-700">
          {t("settings.notifications.timezoneLabel")}
        </span>
        <TimeZoneField value={selectedZone} disabled={pending} onChange={setZone} />
        <p className="font-sans text-xs text-neutral-500">
          <span>
            {timezone
              ? t("settings.notifications.timezoneSavedHint")
              : t("settings.notifications.timezoneAutoHint")}
          </span>
        </p>
      </div>

      <SettingsStatus error={state.error} notice={state.notice} />
      <Button type="submit" disabled={pending}>
        <span>
          {pending ? t("settings.notifications.saving") : t("settings.notifications.save")}
        </span>
      </Button>
    </form>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="min-w-0">
        <span className="block font-sans text-sm font-medium text-neutral-900">{label}</span>
        <span className="mt-0.5 block font-sans text-sm text-neutral-500">{hint}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </div>
  );
}
