import "server-only";

import { AccountAccessError, getEffectiveUserId } from "@/lib/account-context";
import { canUseModule, readAccess } from "@/lib/access";
import { getAuthenticatedUserId } from "@/lib/auth-user";

export type CrmContext = {
  userId: string;
  sessionUserId: string;
  canManageSettings: boolean;
};

/** CRM открыт для всех авторизованных тарифов; доступ к настройкам ограничен владельцем аккаунта (canManageSettings). */
export async function requireCrmUser() {
  const userId = await getEffectiveUserId();
  const access = await readAccess(userId);
  if (!canUseModule(access, "crm")) {
    throw new AccountAccessError("Этот модуль недоступен в вашем тарифе.");
  }
  return userId;
}

/** Возвращает контекст рабочего пространства + флаг владельца аккаунта (без лишних auth-вызовов). */
export async function requireCrmContext(): Promise<CrmContext> {
  const [userId, sessionUserId] = await Promise.all([
    requireCrmUser(),
    getAuthenticatedUserId(),
  ]);
  return {
    userId,
    sessionUserId,
    canManageSettings: userId === sessionUserId,
  };
}
