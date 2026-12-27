"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";

import { Switch } from "@/components/ui/switch";
import { getCookieConsentCopy } from "@/lib/sites/cookie-consent-i18n";
import { isCustomSiteHost, subdomainFromHost } from "@/lib/sites/domains";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "strike-cookie-consent";
const CHANGE_EVENT = "strike-cookie-consent-change";
/** Адрес политики платформы для баннера на опубликованных сайтах (на их домене `/privacy` — путь самого сайта). */
const PLATFORM_PRIVACY_URL = "https://strikeplatform.io/privacy";

type Consent = { necessary: true; analytics: boolean; marketing: boolean; savedAt: string };

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

/** Строка из localStorage (null — выбор ещё не сделан или значение повреждено). На сервере считаем, что выбор сделан: баннер не рендерится. */
function readStored() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    if (!raw.trim()) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return raw;
  } catch {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage failures
    }
    return null;
  }
}

const noopSubscribe = () => () => {};
function readHostname() {
  return window.location.hostname;
}

/** Язык опубликованного сайта (`data-site-lang` на <html> ставит SiteLanguageSync). Пустая строка — платформа STRIKE. */
function subscribeSiteLang(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-site-lang"] });
  return () => observer.disconnect();
}

function readSiteLang() {
  return document.documentElement.dataset.siteLang ?? "";
}

function save(choice: { analytics: boolean; marketing: boolean }) {
  const consent: Consent = { necessary: true, ...choice, savedAt: new Date().toISOString() };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(consent));
  } catch {
    // localStorage недоступен (приватный режим): баннер просто закроется до перезагрузки.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function CookieConsent() {
  const pathname = usePathname();
  const stored = useSyncExternalStore(subscribe, readStored, () => "server");
  const siteLang = useSyncExternalStore(subscribeSiteLang, readSiteLang, () => "");
  const hostname = useSyncExternalStore(noopSubscribe, readHostname, () => "");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [marketing, setMarketing] = useState(false);
  // Сохранение могло не пройти (нет localStorage) — тогда прячем баннер локально.
  const [dismissed, setDismissed] = useState(false);

  // Виджет встраивается на чужие сайты — баннер платформы там не нужен.
  if (pathname.startsWith("/widget/")) return null;
  // На сервере и при гидратации stored = "server" → баннер не рендерится, поэтому языкового мигания нет.
  if (stored !== null || dismissed) return null;

  const isSiteHost = Boolean(hostname && (subdomainFromHost(hostname) || isCustomSiteHost(hostname)));
  const onSite = siteLang !== "" || isSiteHost;
  const t = getCookieConsentCopy(onSite ? siteLang || undefined : null);
  const dir = onSite ? (siteLang.toLowerCase().startsWith("ar") ? "rtl" : "ltr") : "ltr";
  const btn = "max-w-full whitespace-normal break-words text-center leading-tight";

  function choose(choice: { analytics: boolean; marketing: boolean }) {
    save(choice);
    setDismissed(true);
  }

  return (
    <div
      role="dialog"
      aria-label={t.ariaLabel}
      dir={dir}
      lang={onSite ? siteLang : "ru"}
      className="theme-dark animate-in fixed bottom-4 left-4 z-[100] w-[calc(100%-2rem)] max-w-md break-words rounded-2xl border border-white/10 bg-[#0a0a0a]/95 p-5 shadow-[0_20px_60px_-10px_rgba(0,0,0,0.8)] backdrop-blur-xl"
    >
      <p className="text-sm leading-6 text-zinc-300">
        {t.intro}{" "}
        {onSite ? (
          <a
            href={PLATFORM_PRIVACY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-white underline underline-offset-4 transition-colors hover:text-strike-soft"
          >
            {t.privacyLink}
          </a>
        ) : (
          <Link href="/privacy" className="text-white underline underline-offset-4 transition-colors hover:text-strike-soft">
            {t.privacyLink}
          </Link>
        )}
        .
      </p>

      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none",
          settingsOpen ? "mt-4 grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
        aria-hidden={!settingsOpen}
      >
        <div className="overflow-hidden">
          <ul className="grid gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm">
            <li className="flex items-center justify-between gap-4">
              <span className="min-w-0">
                <span className="block font-medium text-white">{t.necessaryTitle}</span>
                <span className="block text-xs text-zinc-500">{t.necessaryDesc}</span>
              </span>
              <Switch checked disabled aria-label={t.necessaryAria} className="shrink-0" />
            </li>
            <li className="flex items-center justify-between gap-4">
              <span className="min-w-0">
                <span className="block font-medium text-white">{t.analyticsTitle}</span>
                <span className="block text-xs text-zinc-500">{t.analyticsDesc}</span>
              </span>
              <Switch
                checked={analytics}
                onCheckedChange={setAnalytics}
                tabIndex={settingsOpen ? 0 : -1}
                aria-label={t.analyticsAria}
                className="shrink-0"
              />
            </li>
            <li className="flex items-center justify-between gap-4">
              <span className="min-w-0">
                <span className="block font-medium text-white">{t.marketingTitle}</span>
                <span className="block text-xs text-zinc-500">{t.marketingDesc}</span>
              </span>
              <Switch
                checked={marketing}
                onCheckedChange={setMarketing}
                tabIndex={settingsOpen ? 0 : -1}
                aria-label={t.marketingAria}
                className="shrink-0"
              />
            </li>
          </ul>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => choose({ analytics: true, marketing: true })}
          className={cn(
            btn,
            "inline-flex min-h-10 items-center justify-center rounded-xl bg-strike px-5 py-2 text-sm font-semibold text-white shadow-[0_0_24px_-6px_rgba(207,2,52,0.7)] transition-all duration-200 hover:brightness-110 active:scale-[0.98]",
          )}
        >
          <span>{t.acceptAll}</span>
        </button>
        {settingsOpen ? (
          <button
            type="button"
            onClick={() => choose({ analytics, marketing })}
            className={cn(
              btn,
              "inline-flex min-h-10 items-center justify-center rounded-xl border border-white/15 px-4 py-2 text-sm font-semibold text-white transition-colors hover:border-white/30 hover:bg-white/5",
            )}
          >
            <span>{t.saveChoice}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className={cn(
              btn,
              "inline-flex min-h-10 items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold text-zinc-300 transition-colors hover:bg-white/5 hover:text-white",
            )}
          >
            <span>{t.customize}</span>
          </button>
        )}
      </div>
    </div>
  );
}
