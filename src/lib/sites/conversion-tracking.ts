export const THANK_YOU_QUERY_PARAM = "thank-you";
export const THANK_YOU_QUERY_VALUE = "1";

export type ConversionTrackingWindow = {
  location?: { href: string };
  history?: {
    replaceState?: (data: unknown, unused: string, url?: string | URL | null) => void;
  };
  fbq?: (...args: unknown[]) => void;
  gtag?: (...args: unknown[]) => void;
  ym?: (...args: unknown[]) => void;
  dataLayer?: unknown[];
};

export type ConversionTrackingDocument = {
  querySelector?: (
    selector: string,
  ) => { getAttribute: (name: string) => string | null } | null;
};

export type TrackLeadConversionOptions = {
  siteTitle?: string;
  eventId?: string;
  yandexMetrikaId?: string | number | null;
  win?: ConversionTrackingWindow;
  doc?: ConversionTrackingDocument;
};

export type TrackScheduleConversionOptions = {
  siteTitle?: string;
  eventId?: string;
  win?: ConversionTrackingWindow;
};

function resolveWindow(win?: ConversionTrackingWindow): ConversionTrackingWindow | undefined {
  if (win) return win;
  if (typeof window !== "undefined") return window as unknown as ConversionTrackingWindow;
  return undefined;
}

function resolveDocument(doc?: ConversionTrackingDocument): ConversionTrackingDocument | undefined {
  if (doc) return doc;
  if (typeof document !== "undefined") return document as unknown as ConversionTrackingDocument;
  return undefined;
}

/**
 * Добавляет `?thank-you=1` к URL экрана «Спасибо», сохраняя все UTM/click-ID параметры и `#hash`.
 * Идемпотентна: не дублирует параметр, если он уже есть.
 */
export function buildThankYouUrl(currentHref: string): string {
  try {
    const url = new URL(currentHref);
    url.searchParams.set(THANK_YOU_QUERY_PARAM, THANK_YOU_QUERY_VALUE);
    return url.toString();
  } catch {
    return currentHref;
  }
}

/**
 * Удаляет только query-параметр `thank-you`, сохраняя остальные параметры и `#hash`.
 */
export function stripThankYouParam(currentHref: string): { changed: boolean; url: string } {
  try {
    const url = new URL(currentHref);
    if (!url.searchParams.has(THANK_YOU_QUERY_PARAM)) {
      return { changed: false, url: currentHref };
    }
    url.searchParams.delete(THANK_YOU_QUERY_PARAM);
    return { changed: true, url: url.toString() };
  } catch {
    return { changed: false, url: currentHref };
  }
}

/**
 * Убирает устаревший `?thank-you=1` при старте квиза (например, после F5), не трогая UTM-метки.
 */
export function clearStaleThankYouParam(win?: ConversionTrackingWindow): boolean {
  const targetWin = resolveWindow(win);
  const currentHref = targetWin?.location?.href;
  if (!currentHref) return false;

  const stripped = stripThankYouParam(currentHref);
  if (!stripped.changed) return false;

  try {
    targetWin.history?.replaceState?.(null, "", stripped.url);
    return true;
  } catch {
    return false;
  }
}

/**
 * Обновляет URL на `?thank-you=1` через `history.replaceState` и синхронно отправляет
 * события конверсии в Meta Pixel (автоматический ID или ручной код), GA4, Яндекс.Метрику и GTM.
 * Все внешние вызовы изолированы в `try/catch`, чтобы блокировщики рекламы не ломали UI.
 */
export function trackLeadConversion(
  options: TrackLeadConversionOptions = {},
): { thankYouUrl: string } {
  const targetWin = resolveWindow(options.win);
  if (!targetWin) return { thankYouUrl: "" };
  const targetDoc = resolveDocument(options.doc);

  const currentHref = targetWin.location?.href ?? "";
  const thankYouUrl = currentHref ? buildThankYouUrl(currentHref) : "";

  if (thankYouUrl && thankYouUrl !== currentHref) {
    try {
      targetWin.history?.replaceState?.(null, "", thankYouUrl);
    } catch {
      // Игнорируем ограничения History API в сторонних webview/песочницах.
    }
  }

  const cleanTitle = (options.siteTitle ?? "").trim();
  const cleanEventId = (options.eventId ?? "").trim();

  // Meta Pixel: универсально работает и для Meta Pixel ID, и для ручного кода в Head/Footer.
  if (typeof targetWin.fbq === "function") {
    try {
      targetWin.fbq("track", "PageView");
    } catch {
      // noop
    }
    try {
      if (cleanEventId) {
        targetWin.fbq(
          "track",
          "Lead",
          cleanTitle ? { content_name: cleanTitle } : {},
          { eventID: cleanEventId },
        );
      } else if (cleanTitle) {
        targetWin.fbq("track", "Lead", { content_name: cleanTitle });
      } else {
        targetWin.fbq("track", "Lead");
      }
    } catch {
      // noop
    }
  }

  // GA4: виртуальный page_view + generate_lead с новым page_location.
  if (typeof targetWin.gtag === "function") {
    if (thankYouUrl) {
      try {
        targetWin.gtag("event", "page_view", {
          page_location: thankYouUrl,
          ...(cleanTitle ? { page_title: cleanTitle } : {}),
        });
      } catch {
        // noop
      }
    }
    try {
      targetWin.gtag("event", "generate_lead", {
        ...(thankYouUrl ? { page_location: thankYouUrl } : {}),
        ...(cleanTitle ? { content_name: cleanTitle } : {}),
      });
    } catch {
      // noop
    }
  }

  // Яндекс.Метрика: hit на URL экрана «Спасибо» + достижение цели quiz_lead.
  const metrikaRaw =
    options.yandexMetrikaId ??
    (() => {
      try {
        return targetDoc?.querySelector?.("script[data-metrika]")?.getAttribute("data-metrika");
      } catch {
        return null;
      }
    })();
  const metrikaId =
    metrikaRaw !== undefined && metrikaRaw !== null && String(metrikaRaw).trim() !== ""
      ? Number(metrikaRaw)
      : NaN;
  if (typeof targetWin.ym === "function" && Number.isFinite(metrikaId) && metrikaId > 0) {
    if (thankYouUrl) {
      try {
        targetWin.ym(metrikaId, "hit", thankYouUrl);
      } catch {
        // noop
      }
    }
    try {
      targetWin.ym(metrikaId, "reachGoal", "quiz_lead");
    } catch {
      // noop
    }
  }

  // Google Tag Manager (dataLayer).
  if (Array.isArray(targetWin.dataLayer)) {
    try {
      targetWin.dataLayer.push({
        event: "strike_lead",
        ...(thankYouUrl ? { page_location: thankYouUrl } : {}),
        ...(cleanTitle ? { site_title: cleanTitle } : {}),
      });
    } catch {
      // noop
    }
  }

  return { thankYouUrl };
}

/**
 * Отправляет событие `Schedule` в Meta Pixel с опциональным `eventID` для дедупликации с Web CAPI.
 */
export function trackScheduleConversion(options: TrackScheduleConversionOptions = {}): void {
  const targetWin = resolveWindow(options.win);
  if (!targetWin || typeof targetWin.fbq !== "function") return;

  const cleanTitle = (options.siteTitle ?? "").trim();
  const cleanEventId = (options.eventId ?? "").trim();

  try {
    if (cleanEventId) {
      targetWin.fbq(
        "track",
        "Schedule",
        cleanTitle ? { content_name: cleanTitle } : {},
        { eventID: cleanEventId },
      );
    } else if (cleanTitle) {
      targetWin.fbq("track", "Schedule", { content_name: cleanTitle });
    } else {
      targetWin.fbq("track", "Schedule");
    }
  } catch {
    // noop
  }
}
