import "server-only";

import { cookies } from "next/headers";

import { getAccountProfile } from "@/lib/auth-user";
import { DEFAULT_APP_LOCALE, LOCALE_COOKIE_NAME, isAppLocale, type AppLocale } from "@/lib/i18n/types";

/**
 * Определяет язык интерфейса строго для текущего авторизованного пользователя (`auth.uid()`),
 * НЕ для `effectiveUserId` делегированного кабинета.
 */
export async function getServerLocale(): Promise<AppLocale> {
  try {
    const cookieStore = await cookies();
    const fromCookie = cookieStore.get(LOCALE_COOKIE_NAME)?.value;
    if (isAppLocale(fromCookie)) {
      return fromCookie;
    }
  } catch {
    // Ignore cookie access errors during prerender fallbacks.
  }

  try {
    const account = await getAccountProfile();
    if (account && isAppLocale(account.locale)) {
      return account.locale;
    }
  } catch {
    // Fall back to default locale if unauthenticated or DB unreachable.
  }

  return DEFAULT_APP_LOCALE;
}
