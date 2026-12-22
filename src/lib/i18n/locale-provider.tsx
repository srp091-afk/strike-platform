"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { toast } from "@/components/ui/toaster";
import {
  DEFAULT_APP_LOCALE,
  LOCALE_COOKIE_MAX_AGE,
  LOCALE_COOKIE_NAME,
  createTranslator,
  getDictionary,
  getIntlLocale,
  normalizeAppLocale,
  type AppDictionary,
  type AppLocale,
  type TranslationKey,
  type TranslationParams,
} from "@/lib/i18n";

type I18nContextValue = {
  locale: AppLocale;
  intlLocale: string;
  dict: AppDictionary;
  t: (key: TranslationKey, params?: TranslationParams) => string;
  setLocale: (next: AppLocale) => Promise<void>;
  pending: boolean;
};

const defaultValue: I18nContextValue = {
  locale: DEFAULT_APP_LOCALE,
  intlLocale: getIntlLocale(DEFAULT_APP_LOCALE),
  dict: getDictionary(DEFAULT_APP_LOCALE),
  t: createTranslator(DEFAULT_APP_LOCALE),
  setLocale: async () => {},
  pending: false,
};

const I18nContext = createContext<I18nContextValue>(defaultValue);

function writeLocaleCookieClient(locale: AppLocale) {
  if (typeof document === "undefined") return;
  document.cookie = `${LOCALE_COOKIE_NAME}=${locale}; Max-Age=${LOCALE_COOKIE_MAX_AGE}; Path=/; SameSite=Lax`;
}

export function clearLocaleCookieClient() {
  if (typeof document === "undefined") return;
  document.cookie = `${LOCALE_COOKIE_NAME}=; Max-Age=0; Path=/; SameSite=Lax`;
}

export function LocaleProvider({
  initialLocale = DEFAULT_APP_LOCALE,
  children,
}: {
  initialLocale?: AppLocale;
  children: ReactNode;
}) {
  const router = useRouter();
  const [locale, setLocaleState] = useState<AppLocale>(() => normalizeAppLocale(initialLocale));
  const [pending, setPending] = useState(false);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback(
    async (rawNext: AppLocale) => {
      const next = normalizeAppLocale(rawNext);
      const prev = locale;
      if (next === prev && !pending) return;

      setLocaleState(next);
      writeLocaleCookieClient(next);
      try {
        window.localStorage.setItem(LOCALE_COOKIE_NAME, next);
      } catch {
        // Ignore storage errors (e.g. private browsing).
      }
      document.documentElement.lang = next;
      setPending(true);

      const nextDict = getDictionary(next);
      try {
        const res = await fetch("/api/settings/locale", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ locale: next }),
        });
        if (res.status === 401) {
          router.refresh();
          return;
        }
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          toast.error(data.error || nextDict.settings.language.error);
          return;
        }
        toast.success(nextDict.settings.language.saved);
        router.refresh();
      } catch {
        toast.error(nextDict.settings.language.error);
      } finally {
        setPending(false);
      }
    },
    [locale, pending, router],
  );

  const value = useMemo<I18nContextValue>(() => {
    return {
      locale,
      intlLocale: getIntlLocale(locale),
      dict: getDictionary(locale),
      t: createTranslator(locale),
      setLocale,
      pending,
    };
  }, [locale, setLocale, pending]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
