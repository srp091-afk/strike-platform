"use client";

import { useEffect } from "react";

import { getSiteDirection, type SiteLanguage } from "@/lib/sites/i18n";

/** Синхронизирует `<html lang="...">` и `dir` (`ltr`/`rtl`) на публичных страницах сайта. */
export function SiteLanguageSync({ lang }: { lang: SiteLanguage }) {
  useEffect(() => {
    const root = document.documentElement;
    const previousLang = root.lang;
    const previousDir = root.dir;
    root.lang = lang;
    root.dir = getSiteDirection(lang);
    return () => {
      root.lang = previousLang || "ru";
      root.dir = previousDir || "ltr";
    };
  }, [lang]);

  return null;
}
