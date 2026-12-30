"use server";

import { revalidatePath } from "next/cache";

import { getWorkspaceContext } from "@/lib/account-context";
import { getAuthenticatedUserId, type NotificationSettings } from "@/lib/auth-user";
import { getDictionary, type AppDictionary } from "@/lib/i18n";
import { getServerLocale } from "@/lib/i18n/server";
import { serializeNotificationSettings } from "@/lib/notifications/preferences";
import { readTimeZone } from "@/lib/outreach-schedule";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export type NameState = {
  ok: boolean;
  error: string | null;
  savedName: string | null;
};

export async function updateDisplayName(_prev: NameState, formData: FormData): Promise<NameState> {
  const dict = getDictionary(await getServerLocale());
  const displayName = String(formData.get("display_name") ?? "").trim();
  if (!displayName) {
    return { ok: false, error: dict.settings.profile.errNameRequired, savedName: null };
  }
  if (displayName.length > 80) {
    return { ok: false, error: dict.settings.profile.errNameTooLong, savedName: null };
  }

  try {
    const userId = await getAuthenticatedUserId();
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase.from("profiles").update({ full_name: displayName }).eq("id", userId);
    if (error) {
      return { ok: false, error: error.message, savedName: null };
    }
    const metadata = await supabase.auth.admin.updateUserById(userId, { user_metadata: { full_name: displayName } });
    if (metadata.error) {
      return { ok: false, error: metadata.error.message, savedName: null };
    }

    revalidatePath("/settings");
    revalidatePath("/", "layout");
    return { ok: true, error: null, savedName: displayName };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : dict.settings.profile.errNameSaveFailed,
      savedName: null,
    };
  }
}

export type NoticeState = {
  ok: boolean;
  error: string | null;
  notice: string | null;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const savedNotice: NoticeState = { ok: false, error: null, notice: null };

export async function requestEmailChange(_prev: NoticeState, formData: FormData): Promise<NoticeState> {
  const dict = getDictionary(await getServerLocale());
  const nextEmail = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!EMAIL_PATTERN.test(nextEmail) || nextEmail.length > 254) {
    return { ...savedNotice, error: dict.settings.profile.errEmailInvalid };
  }

  try {
    const session = await signedInClient();
    if (!session) return { ...savedNotice, error: dict.common.authRequired };
    if (session.user.email?.trim().toLowerCase() === nextEmail) {
      return { ...savedNotice, error: dict.settings.profile.errEmailSame };
    }
    const redirectTo = `${appOrigin()}/auth/confirm?next=/settings`;
    const { error } = await session.supabase.auth.updateUser({ email: nextEmail }, { emailRedirectTo: redirectTo });
    if (error) return { ...savedNotice, error: authMessage(error.message, dict) };
    revalidatePath("/settings");
    return {
      ok: true,
      error: null,
      notice: dict.settings.profile.emailConfirmationSent,
    };
  } catch (error) {
    return { ...savedNotice, error: error instanceof Error ? error.message : dict.settings.profile.errEmailUpdateFailed };
  }
}

export async function updatePassword(_prev: NoticeState, formData: FormData): Promise<NoticeState> {
  const dict = getDictionary(await getServerLocale());
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password.length < 8) return { ...savedNotice, error: dict.settings.security.errPasswordTooShort };
  if (password.length > 72) return { ...savedNotice, error: dict.settings.security.errPasswordTooLong };
  if (password !== confirm) return { ...savedNotice, error: dict.settings.security.errPasswordMismatch };

  try {
    const ctx = await getWorkspaceContext();
    if (ctx.sessionUserId !== ctx.effectiveUserId) {
      return {
        ...savedNotice,
        error: dict.settings.security.delegatedTitle,
      };
    }
    const session = await signedInClient();
    if (!session) return { ...savedNotice, error: dict.common.authRequired };
    const { error } = await session.supabase.auth.updateUser({ password });
    if (error) return { ...savedNotice, error: authMessage(error.message, dict) };
    revalidatePath("/settings");
    return { ok: true, error: null, notice: dict.settings.security.passwordSaved };
  } catch (error) {
    return { ...savedNotice, error: error instanceof Error ? error.message : dict.settings.security.errPasswordSaveFailed };
  }
}

export async function saveWorkspace(
  _prev: NoticeState,
  formData: FormData,
): Promise<NoticeState> {
  const dict = getDictionary(await getServerLocale());
  const notifications: NotificationSettings = {
    lowBalance: formData.get("low_balance") === "on",
    subscription: formData.get("subscription") === "on",
    channelAlerts: formData.get("channel_alerts") === "on",
    crmAiMeetings: formData.get("crm_ai_meetings") === "on",
    crmHandoff: formData.get("crm_handoff") === "on",
    crmAutoMessages: formData.get("crm_auto_messages") === "on",
  };
  const requested = String(formData.get("timezone") ?? "").trim();
  const timezone = readTimeZone(requested);
  if (!requested || timezone !== requested) {
    return { ...savedNotice, error: dict.settings.notifications.errInvalidTimezone };
  }

  try {
    const userId = await getAuthenticatedUserId();
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase
      .from("profiles")
      .update({
        notification_settings: serializeNotificationSettings(notifications),
        timezone,
      })
      .eq("id", userId);
    if (error) {
      const missing = /notification_settings|timezone/.test(error.message);
      return {
        ...savedNotice,
        error: missing ? dict.settings.notifications.errMigrationMissing : error.message,
      };
    }
    revalidatePath("/settings");
    revalidatePath("/", "layout");
    return { ok: true, error: null, notice: dict.settings.notifications.saved };
  } catch (error) {
    return { ...savedNotice, error: error instanceof Error ? error.message : dict.settings.notifications.errSaveFailed };
  }
}

async function signedInClient() {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return { supabase, user: data.user };
}

function appOrigin() {
  return (process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://www.strikeplatform.io").replace(/\/$/, "");
}

function authMessage(message: string, dict: AppDictionary) {
  const text = message.toLowerCase();
  if (text.includes("already") || text.includes("registered")) return dict.settings.profile.errEmailAlreadyUsed;
  if (text.includes("email")) return dict.settings.profile.errEmailUpdateFailed;
  if (text.includes("reauth") || text.includes("recent login") || text.includes("session")) {
    return dict.settings.security.errSessionExpired;
  }
  if (text.includes("different")) return dict.settings.security.errPasswordSame;
  return message;
}
