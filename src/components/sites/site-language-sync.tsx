"use client";

import { useEffect } from "react";

import type { SiteLanguage } from "@/lib/sites/i18n";

/** Синхронизирует `<html lang="...">` на публичных страницах сайта с выбранным языком. */
export function SiteLanguageSync({ lang }: { lang: SiteLanguage }) {
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.lang;
    root.lang = lang;
    return () => {
      root.lang = previous || "ru";
    };
  }, [lang]);

  return null;
}
