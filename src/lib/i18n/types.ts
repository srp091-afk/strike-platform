export const APP_LOCALES = ["ru", "en", "sk"] as const;
export type AppLocale = (typeof APP_LOCALES)[number];

export const DEFAULT_APP_LOCALE: AppLocale = "ru";
export const LOCALE_COOKIE_NAME = "strike_locale";
export const LOCALE_COOKIE_MAX_AGE = 31536000; // 1 year

export type AppLocaleMeta = {
  code: AppLocale;
  nativeName: string;
  shortLabel: string;
  intlLocale: string;
};

export const APP_LOCALE_META: Record<AppLocale, AppLocaleMeta> = {
  ru: {
    code: "ru",
    nativeName: "Русский",
    shortLabel: "RU",
    intlLocale: "ru-RU",
  },
  en: {
    code: "en",
    nativeName: "English",
    shortLabel: "EN",
    intlLocale: "en-US",
  },
  sk: {
    code: "sk",
    nativeName: "Slovenčina",
    shortLabel: "SK",
    intlLocale: "sk-SK",
  },
};

export type TranslationParams = Record<string, string | number>;

const LOCALE_SET = new Set<string>(APP_LOCALES);

export function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === "string" && LOCALE_SET.has(value.trim().toLowerCase());
}

export function normalizeAppLocale(value: unknown): AppLocale {
  if (typeof value !== "string") return DEFAULT_APP_LOCALE;
  const normalized = value.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  return isAppLocale(normalized) ? normalized : DEFAULT_APP_LOCALE;
}
