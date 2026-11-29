import "server-only";

import { AccountAccessError, getEffectiveUserId } from "@/lib/account-context";
import { canUseModule, readAccess } from "@/lib/access";

/** CRM открыт только кабинету с is_admin. Остальным — 403, как у Сайтов, Ads и SMM. */
export async function requireCrmUser() {
  const userId = await getEffectiveUserId();
  const access = await readAccess(userId);
  if (!canUseModule(access, "crm")) throw new AccountAccessError("Этот модуль недоступен в вашем тарифе.");
  return userId;
}
