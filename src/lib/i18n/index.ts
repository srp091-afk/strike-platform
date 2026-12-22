import { en } from "@/lib/i18n/dictionaries/en";
import { ru, type AppDictionary, type TranslationKey } from "@/lib/i18n/dictionaries/ru";
import { sk } from "@/lib/i18n/dictionaries/sk";
import {
  APP_LOCALES,
  APP_LOCALE_META,
  DEFAULT_APP_LOCALE,
  LOCALE_COOKIE_MAX_AGE,
  LOCALE_COOKIE_NAME,
  isAppLocale,
  normalizeAppLocale,
  type AppLocale,
  type AppLocaleMeta,
  type TranslationParams,
} from "@/lib/i18n/types";

export {
  APP_LOCALES,
  APP_LOCALE_META,
  DEFAULT_APP_LOCALE,
  LOCALE_COOKIE_MAX_AGE,
  LOCALE_COOKIE_NAME,
  isAppLocale,
  normalizeAppLocale,
  type AppDictionary,
  type AppLocale,
  type AppLocaleMeta,
  type TranslationKey,
  type TranslationParams,
};

export const APP_DICTIONARIES: Record<AppLocale, AppDictionary> = { ru, en, sk };

export function getDictionary(locale?: unknown): AppDictionary {
  return APP_DICTIONARIES[normalizeAppLocale(locale)];
}

export function getIntlLocale(locale?: unknown): string {
  return APP_LOCALE_META[normalizeAppLocale(locale)].intlLocale;
}

export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    const value = params[key];
    return value === undefined ? match : String(value);
  });
}

function lookupPath(obj: unknown, key: string): string | null {
  const parts = key.split(".");
  let current: unknown = obj;
  for (const part of parts) {
    if (!current || typeof current !== "object" || !(part in current)) return null;
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === "string" ? current : null;
}

export function translate(locale: AppLocale, key: TranslationKey, params?: TranslationParams): string {
  const dict = getDictionary(locale);
  const resolved = lookupPath(dict, key) ?? lookupPath(APP_DICTIONARIES.ru, key) ?? key;
  return interpolate(resolved, params);
}

export function createTranslator(locale: AppLocale) {
  return (key: TranslationKey, params?: TranslationParams) => translate(locale, key, params);
}

export function formatRelativeDate(
  iso: string,
  locale: AppLocale,
  nowMs?: number | null,
  mode: "past" | "future" = "past",
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const intl = getIntlLocale(locale);
  const dict = getDictionary(locale);
  const time = date.toLocaleTimeString(intl, { hour: "2-digit", minute: "2-digit", hour12: false });

  if (nowMs !== null && nowMs !== undefined) {
    const now = new Date(nowMs);
    if (date.toDateString() === now.toDateString()) {
      return `${dict.common.today}, ${time}`;
    }
    const adjacent = new Date(now);
    adjacent.setDate(now.getDate() + (mode === "future" ? 1 : -1));
    if (date.toDateString() === adjacent.toDateString()) {
      return `${mode === "future" ? dict.common.tomorrow : dict.common.yesterday}, ${time}`;
    }
  }

  const day = date.toLocaleDateString(intl, { day: "numeric", month: "short" }).replace(/\.$/, "");
  return `${day}, ${time}`;
}

export function formatDealDate(iso: string | null | undefined, locale: AppLocale = "ru"): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const intl = getIntlLocale(locale);
  const isUtcMidnight =
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0;

  if (isUtcMidnight) {
    return new Intl.DateTimeFormat(intl, {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    })
      .format(date)
      .replace(/\sг\.$/, "");
  }

  const day = new Intl.DateTimeFormat(intl, {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
    .format(date)
    .replace(/\sг\.$/, "");
  const time = new Intl.DateTimeFormat(intl, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${day}, ${time}`;
}

export function formatChatTimestamp(iso: string | null, locale: AppLocale = "ru"): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const intl = getIntlLocale(locale);
  // Retain the workspace UTC+4 visual display consistency with existing chat inbox stamps.
  const shifted = new Date(time + 4 * 60 * 60 * 1000);
  const hours = String(shifted.getUTCHours()).padStart(2, "0");
  const minutes = String(shifted.getUTCMinutes()).padStart(2, "0");
  const day = new Intl.DateTimeFormat(intl, { day: "numeric", month: "short", timeZone: "UTC" })
    .format(shifted)
    .replace(/\.$/, "");
  return `${day}, ${hours}:${minutes}`;
}

const DEFAULT_CRM_LABEL_KEYS: Readonly<Record<string, TranslationKey>> = {
  "основные продажи": "crm.defaults.pipelineMain",
  "новая": "crm.defaults.stages.new",
  "в работе": "crm.defaults.stages.inProgress",
  "квалифицирован": "crm.defaults.stages.qualified",
  "предложение / кп": "crm.defaults.stages.proposal",
  "сделка (успешно)": "crm.defaults.stages.won",
  "отказ": "crm.defaults.stages.lost",
  "дорого": "crm.defaults.lostReasons.expensive",
  "выбрали конкурента": "crm.defaults.lostReasons.competitor",
  "не отвечает": "crm.defaults.lostReasons.noAnswer",
  "нецелевой лид": "crm.defaults.lostReasons.unqualified",
  "отложили покупку": "crm.defaults.lostReasons.postponed",
};

/**
 * Локализует стандартные названия воронки, этапов и причин отказа из БД.
 * Пользовательские (переименованные) названия возвращаются без изменений.
 */
export function localizeDefaultCrmLabel(name: string, locale: AppLocale): string {
  const trimmed = name.trim();
  if (!trimmed) return name;
  const key = DEFAULT_CRM_LABEL_KEYS[trimmed.toLowerCase()];
  if (!key) return name;
  return translate(locale, key);
}
