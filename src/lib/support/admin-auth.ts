import "server-only";

import { cache } from "react";

import { getAccountProfile } from "@/lib/auth-user";
import { isPlatformAdminUser } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export class PlatformAdminError extends Error {
  readonly status: 401 | 403;

  constructor(status: 401 | 403, message?: string) {
    super(message ?? (status === 401 ? "Требуется авторизация." : "Доступ разрешён только администраторам платформы."));
    this.name = "PlatformAdminError";
    this.status = status;
  }
}

export type PlatformAdminStatus = {
  authenticated: boolean;
  isAdmin: boolean;
  userId: string | null;
  email: string;
  displayName: string;
};

async function readProfileAdminFlags(userId: string): Promise<{ isAdmin: boolean; role: string | null }> {
  const admin = createSupabaseAdminClient();
  const full = await admin.from("profiles").select("is_admin, role").eq("id", userId).maybeSingle();
  if (!full.error && full.data) {
    return {
      isAdmin: Boolean((full.data as { is_admin?: unknown }).is_admin),
      role: typeof (full.data as { role?: unknown }).role === "string" ? String((full.data as { role?: unknown }).role) : null,
    };
  }

  if (full.error && /role|is_admin/i.test(full.error.message)) {
    const basic = await admin.from("profiles").select("is_admin").eq("id", userId).maybeSingle();
    if (!basic.error && basic.data) {
      return {
        isAdmin: Boolean((basic.data as { is_admin?: unknown }).is_admin),
        role: null,
      };
    }
  }

  return { isAdmin: false, role: null };
}

function readAdminEmailsEnv(): string {
  return [process.env.PLATFORM_ADMIN_EMAILS, process.env.ADMIN_EMAILS].filter(Boolean).join(",");
}

/**
 * Проверяет права администратора строго по текущему авторизованному пользователю сессии
 * (не по делегированному клиентскому кабинету). Fail-closed.
 */
export const getPlatformAdminStatus = cache(async (): Promise<PlatformAdminStatus> => {
  const account = await getAccountProfile();
  if (!account) {
    return {
      authenticated: false,
      isAdmin: false,
      userId: null,
      email: "",
      displayName: "",
    };
  }

  const flags = await readProfileAdminFlags(account.id).catch(() => ({ isAdmin: false, role: null }));
  const isAdmin = isPlatformAdminUser(
    {
      email: account.email,
      isAdmin: flags.isAdmin,
      role: flags.role,
    },
    readAdminEmailsEnv(),
  );

  return {
    authenticated: true,
    isAdmin,
    userId: account.id,
    email: account.email,
    displayName: account.displayName,
  };
});

export async function requirePlatformAdmin(): Promise<PlatformAdminStatus & { userId: string }> {
  const status = await getPlatformAdminStatus();
  if (!status.authenticated || !status.userId) {
    throw new PlatformAdminError(401);
  }
  if (!status.isAdmin) {
    throw new PlatformAdminError(403);
  }
  return { ...status, userId: status.userId };
}
