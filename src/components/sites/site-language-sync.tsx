"use client";

import { useLayoutEffect } from "react";

import { getSiteDirection, type SiteLanguage } from "@/lib/sites/i18n";

/**
 * Синхронизирует `<html lang="...">`, `dir` (`ltr`/`rtl`) и `data-site-lang` на публичных страницах сайта.
 * `data-site-lang` читает баннер cookie (CookieConsent), чтобы показываться на языке сайта.
 */
export function SiteLanguageSync({ lang }: { lang: SiteLanguage }) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const previousLang = root.lang;
    const previousDir = root.dir;
    root.lang = lang;
    root.dir = getSiteDirection(lang);
    root.dataset.siteLang = lang;
    return () => {
      root.lang = previousLang || "ru";
      root.dir = previousDir || "ltr";
      delete root.dataset.siteLang;
    };
  }, [lang]);

  return null;
}
