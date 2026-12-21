import { CONTACT_CHANNEL_ICON_KEYS } from "@/lib/sites/contact-channel-icons";
import { normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";

export const MAX_THANK_YOU_ACTIONS = 4;
export const MAX_THANK_YOU_NEXT_STEPS = 4;
export const MAX_THANK_YOU_SOCIAL_LINKS = 7;
export const MIN_AUTO_REDIRECT_DELAY_SEC = 3;
export const MAX_AUTO_REDIRECT_DELAY_SEC = 30;
export const DEFAULT_AUTO_REDIRECT_DELAY_SEC = 6;

export type ThankYouAlignment = "center" | "left";
export type ThankYouActionType = "whatsapp" | "telegram" | "instagram" | "website" | "custom";
export type ThankYouActionStyle = "primary" | "secondary";

export const THANK_YOU_EXTRA_ICON_KEYS = ["globe", "external-link", "facebook", "tiktok", "youtube", "calendar"] as const;
export const THANK_YOU_ACTION_ICON_KEYS = [...CONTACT_CHANNEL_ICON_KEYS, ...THANK_YOU_EXTRA_ICON_KEYS] as const;
export type ThankYouActionIconKey = (typeof THANK_YOU_ACTION_ICON_KEYS)[number];

export const THANK_YOU_ACTION_ICON_OPTIONS: readonly { key: ThankYouActionIconKey; label: string }[] = [
  { key: "whatsapp", label: "WhatsApp" },
  { key: "telegram", label: "Telegram" },
  { key: "instagram", label: "Instagram" },
  { key: "facebook", label: "Facebook" },
  { key: "tiktok", label: "TikTok" },
  { key: "youtube", label: "YouTube" },
  { key: "viber", label: "Viber" },
  { key: "messenger", label: "Messenger" },
  { key: "phone", label: "Звонок" },
  { key: "email", label: "Email" },
  { key: "calendar", label: "Календарь" },
  { key: "globe", label: "Сайт" },
  { key: "external-link", label: "Ссылка" },
  { key: "none", label: "Без иконки" },
];

const ICON_SET = new Set<string>(THANK_YOU_ACTION_ICON_KEYS);
export function isThankYouActionIconKey(value: unknown): value is ThankYouActionIconKey {
  return typeof value === "string" && ICON_SET.has(value);
}

export type ThankYouAction = {
  id: string;
  type: ThankYouActionType;
  label: string;
  style: ThankYouActionStyle;
  icon?: ThankYouActionIconKey;
  url?: string;
  whatsappPhone?: string;
  whatsappMessage?: string;
  telegramUsername?: string;
};

export const THANK_YOU_SOCIAL_NETWORKS = ["instagram", "facebook", "tiktok", "youtube", "website", "telegram", "whatsapp"] as const;
export type ThankYouSocialNetwork = (typeof THANK_YOU_SOCIAL_NETWORKS)[number];
export type ThankYouSocialLink = { id: string; network: ThankYouSocialNetwork; url: string };

/** Контрол «Способ выдачи» нужен только когда бонусы выдаются на экране «Спасибо» и они есть. */
export function shouldShowDeliveryFields(gifts: { showOnThankYou: boolean; items: readonly unknown[] }): boolean {
  return gifts.showOnThankYou === true && gifts.items.length > 0;
}

export const MAX_SUBMITTED_BONUS_LENGTH = 240;

export type BonusConfigLike = {
  enabled?: boolean;
  showOnStart?: boolean;
  showInProgress?: boolean;
  showOnContact?: boolean;
  showOnThankYou?: boolean;
  items?: readonly { title?: unknown }[] | null;
};

export type BonusSchemaLike = {
  giftsConfig?: BonusConfigLike | null;
  gifts?: BonusConfigLike | null;
  leadScreen?: { bonusText?: string } | null;
  bonus?: unknown;
  discount?: unknown;
  leadMagnet?: unknown;
};

function activeBonusTitles(gifts: BonusConfigLike | null | undefined): string[] {
  if (!gifts || !Array.isArray(gifts.items)) return [];
  return gifts.items
    .map((item) => (typeof item?.title === "string" ? item.title.trim() : ""))
    .filter(Boolean);
}

/** Проверяет, активен ли блок бонусов и действительно ли есть хотя бы один видимый бонус. */
export function isBonusActive(schema: BonusSchemaLike | null | undefined): boolean {
  const gifts = schema?.giftsConfig ?? schema?.gifts;
  if (!gifts || gifts.enabled === false) return false;
  const hasVisiblePlacement =
    gifts.showOnStart === true ||
    gifts.showInProgress === true ||
    gifts.showOnContact === true ||
    gifts.showOnThankYou === true;
  if (!hasVisiblePlacement) return false;
  return activeBonusTitles(gifts).length > 0;
}

/** Возвращает строку бонуса только если бонусы включены, показаны посетителю и содержат непустые пункты. */
export function resolveSubmittedBonus(
  schema: BonusSchemaLike | null | undefined,
  _runtimeBonus?: string | null,
): string {
  void _runtimeBonus;
  if (!isBonusActive(schema)) return "";
  const gifts = schema?.giftsConfig ?? schema?.gifts;
  return activeBonusTitles(gifts).join(", ").slice(0, MAX_SUBMITTED_BONUS_LENGTH);
}

const ALLOWED_PROTOCOLS = new Set(["https:", "http:", "tel:", "mailto:"]);

export function sanitizeExternalUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value || /[\u0000-\u001f\u007f]/.test(value)) return null;

  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  if (scheme) {
    const protocol = `${scheme[1].toLowerCase()}:`;
    if (!ALLOWED_PROTOCOLS.has(protocol)) return null;
    if (protocol === "tel:") {
      const rest = value.slice(4).replace(/\s+/g, "");
      return /\d{3,}/.test(rest) ? `tel:${rest}` : null;
    }
    if (protocol === "mailto:") {
      const rest = value.slice(7);
      return rest.includes("@") && !/\s/.test(rest) ? `mailto:${rest}` : null;
    }
    try {
      const url = new URL(value);
      return url.hostname ? url.toString() : null;
    } catch {
      return null;
    }
  }

  const candidate = value.startsWith("//") ? `https:${value}` : value;
  if (/\s/.test(candidate)) return null;
  const withScheme = candidate.startsWith("https:") ? candidate : `https://${candidate}`;
  const host = withScheme.slice(8).split(/[/?#]/)[0] ?? "";
  if (!host.includes(".")) return null;
  try {
    const url = new URL(withScheme);
    return url.hostname ? url.toString() : null;
  } catch {
    return null;
  }
}

function looksLikeUrl(value: string): boolean {
  return /^(https?:\/\/|wa\.me\/|api\.whatsapp\.com\/|www\.)/i.test(value);
}

function withWhatsappText(href: string, message: string): string {
  if (!message) return href;
  try {
    const url = new URL(href);
    if (!url.searchParams.has("text")) url.searchParams.set("text", message);
    return url.toString();
  } catch {
    return href;
  }
}

function buildWhatsappHref(phoneOrUrl: string, message: string): string | null {
  const raw = phoneOrUrl.trim();
  if (!raw) return null;
  if (looksLikeUrl(raw)) {
    const safe = sanitizeExternalUrl(raw);
    return safe ? withWhatsappText(safe, message) : null;
  }
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 16) return null;
  return `https://wa.me/${digits}${message ? `?text=${encodeURIComponent(message)}` : ""}`;
}

function buildHandleHref(raw: string, base: string, handlePattern: RegExp): string | null {
  const value = raw.trim();
  if (!value) return null;
  const withAt = /^@(.+)$/.exec(value);
  if (withAt && handlePattern.test(withAt[1])) return `${base}${withAt[1]}`;
  if (handlePattern.test(value)) return `${base}${value}`;
  return sanitizeExternalUrl(value);
}

export function buildThankYouActionHref(action: Pick<ThankYouAction, "type" | "url" | "whatsappPhone" | "whatsappMessage" | "telegramUsername">): string | null {
  const url = action.url?.trim() ?? "";
  switch (action.type) {
    case "whatsapp": {
      const message = action.whatsappMessage?.trim() ?? "";
      const source = action.whatsappPhone?.trim() || url;
      return buildWhatsappHref(source, message) ?? (url ? sanitizeExternalUrl(url) : null);
    }
    case "telegram": {
      const source = action.telegramUsername?.trim() || url;
      return buildHandleHref(source, "https://t.me/", /^[A-Za-z][A-Za-z0-9_]{3,63}$/);
    }
    case "instagram":
      return buildHandleHref(url, "https://instagram.com/", /^[A-Za-z0-9._]{1,30}$/);
    default:
      return sanitizeExternalUrl(url);
  }
}

export function buildSocialLinkHref(link: Pick<ThankYouSocialLink, "network" | "url">): string | null {
  const value = link.url.trim();
  switch (link.network) {
    case "instagram":
      return buildHandleHref(value, "https://instagram.com/", /^[A-Za-z0-9._]{1,30}$/);
    case "telegram":
      return buildHandleHref(value, "https://t.me/", /^[A-Za-z][A-Za-z0-9_]{3,63}$/);
    case "tiktok":
      return buildHandleHref(value, "https://www.tiktok.com/@", /^[A-Za-z0-9._]{1,40}$/);
    case "youtube":
      return /^@[A-Za-z0-9._-]{1,50}$/.test(value) ? `https://www.youtube.com/${value}` : sanitizeExternalUrl(value);
    case "facebook":
      return buildHandleHref(value, "https://facebook.com/", /^[A-Za-z0-9.]{3,60}$/);
    case "whatsapp":
      return buildWhatsappHref(value, "");
    default:
      return sanitizeExternalUrl(value);
  }
}

export function defaultIconForActionType(type: ThankYouActionType): ThankYouActionIconKey {
  if (type === "whatsapp") return "whatsapp";
  if (type === "telegram") return "telegram";
  if (type === "instagram") return "instagram";
  if (type === "website") return "globe";
  return "external-link";
}

export function clampAutoRedirectDelay(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_AUTO_REDIRECT_DELAY_SEC;
  return Math.min(MAX_AUTO_REDIRECT_DELAY_SEC, Math.max(MIN_AUTO_REDIRECT_DELAY_SEC, Math.round(parsed)));
}

export function formatDisplayHost(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    const text = `${parsed.hostname.replace(/^www\./, "")}${path}`;
    return text.length > 40 ? `${text.slice(0, 39)}…` : text;
  } catch {
    return url.slice(0, 40);
  }
}

const PRESET_LABELS: Record<ThankYouActionType, string> = {
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  instagram: "Instagram",
  website: "Портфолио",
  custom: "Открыть",
};

export function createActionPreset(type: ThankYouActionType, isFirst: boolean): ThankYouAction {
  return {
    id: `ty-${Math.random().toString(36).slice(2, 8)}`,
    type,
    label: PRESET_LABELS[type],
    style: isFirst ? "primary" : "secondary",
    icon: defaultIconForActionType(type),
    url: "",
    ...(type === "whatsapp" ? { whatsappPhone: "", whatsappMessage: "" } : {}),
    ...(type === "telegram" ? { telegramUsername: "" } : {}),
  };
}

export function createSocialLink(network: ThankYouSocialNetwork): ThankYouSocialLink {
  return { id: `sl-${Math.random().toString(36).slice(2, 7)}`, network, url: "" };
}

export type ThankYouStrings = {
  channelHintTemplate: string;
  channelHintGeneric: string;
  nextStepsDefaultTitle: string;
  defaultNextSteps: readonly [string, string, string];
  socialDefaultTitle: string;
  redirectCountdownTemplate: string;
  redirectOpenNow: string;
  redirectCancel: string;
  redirectEditorPreviewTemplate: string;
  successBadgeAria: string;
};

export const THANK_YOU_I18N: Record<SiteLanguage, ThankYouStrings> = {
  ru: {
    channelHintTemplate: "Проверьте {channel} — детали уже отправляются",
    channelHintGeneric: "Детали уже отправляются вам",
    nextStepsDefaultTitle: "Что будет дальше",
    defaultNextSteps: ["Мы изучим вашу заявку", "Свяжемся с вами в ближайшее время", "Обсудим детали и предложим решение"],
    socialDefaultTitle: "Пока ждёте — загляните к нам",
    redirectCountdownTemplate: "Переход через {sec} сек…",
    redirectOpenNow: "Перейти сейчас",
    redirectCancel: "Отменить",
    redirectEditorPreviewTemplate: "Автопереход через {sec} сек → {host}",
    successBadgeAria: "Заявка отправлена",
  },
  en: {
    channelHintTemplate: "Check {channel} — details are on their way",
    channelHintGeneric: "Details are on their way to you",
    nextStepsDefaultTitle: "What happens next",
    defaultNextSteps: ["We review your request", "We contact you shortly", "We discuss details and propose a solution"],
    socialDefaultTitle: "While you wait, take a look at us",
    redirectCountdownTemplate: "Redirecting in {sec}s…",
    redirectOpenNow: "Go now",
    redirectCancel: "Cancel",
    redirectEditorPreviewTemplate: "Auto-redirect in {sec}s → {host}",
    successBadgeAria: "Request sent",
  },
  ka: {
    channelHintTemplate: "შეამოწმეთ {channel} — დეტალები უკვე იგზავნება",
    channelHintGeneric: "დეტალები უკვე იგზავნება თქვენთან",
    nextStepsDefaultTitle: "რა მოხდება შემდეგ",
    defaultNextSteps: ["განვიხილავთ თქვენს განაცხადს", "მალე დაგიკავშირდებით", "განვიხილავთ დეტალებს და შემოგთავაზებთ გადაწყვეტას"],
    socialDefaultTitle: "სანამ ელოდებით, ესტუმრეთ ჩვენს გვერდებს",
    redirectCountdownTemplate: "გადამისამართება {sec} წმ-ში…",
    redirectOpenNow: "ახლავე გადასვლა",
    redirectCancel: "გაუქმება",
    redirectEditorPreviewTemplate: "ავტომატური გადასვლა {sec} წმ-ში → {host}",
    successBadgeAria: "განაცხადი გაგზავნილია",
  },
  uk: {
    channelHintTemplate: "Перевірте {channel} — деталі вже надсилаються",
    channelHintGeneric: "Деталі вже надсилаються вам",
    nextStepsDefaultTitle: "Що буде далі",
    defaultNextSteps: ["Ми вивчимо вашу заявку", "Зв'яжемося з вами найближчим часом", "Обговоримо деталі та запропонуємо рішення"],
    socialDefaultTitle: "Поки чекаєте — завітайте до нас",
    redirectCountdownTemplate: "Перехід через {sec} с…",
    redirectOpenNow: "Перейти зараз",
    redirectCancel: "Скасувати",
    redirectEditorPreviewTemplate: "Автоперехід через {sec} с → {host}",
    successBadgeAria: "Заявку надіслано",
  },
  de: {
    channelHintTemplate: "Prüfen Sie {channel} — die Details sind unterwegs",
    channelHintGeneric: "Die Details sind unterwegs zu Ihnen",
    nextStepsDefaultTitle: "Wie es weitergeht",
    defaultNextSteps: ["Wir prüfen Ihre Anfrage", "Wir melden uns in Kürze bei Ihnen", "Wir besprechen Details und schlagen eine Lösung vor"],
    socialDefaultTitle: "Schauen Sie sich in der Zwischenzeit bei uns um",
    redirectCountdownTemplate: "Weiterleitung in {sec} s…",
    redirectOpenNow: "Jetzt öffnen",
    redirectCancel: "Abbrechen",
    redirectEditorPreviewTemplate: "Automatische Weiterleitung in {sec} s → {host}",
    successBadgeAria: "Anfrage gesendet",
  },
  es: {
    channelHintTemplate: "Revisa {channel} — los detalles ya van en camino",
    channelHintGeneric: "Los detalles ya van en camino",
    nextStepsDefaultTitle: "Qué sucede a continuación",
    defaultNextSteps: ["Revisamos tu solicitud", "Te contactamos en breve", "Hablamos de los detalles y proponemos una solución"],
    socialDefaultTitle: "Mientras esperas, échanos un vistazo",
    redirectCountdownTemplate: "Redirigiendo en {sec} s…",
    redirectOpenNow: "Ir ahora",
    redirectCancel: "Cancelar",
    redirectEditorPreviewTemplate: "Redirección automática en {sec} s → {host}",
    successBadgeAria: "Solicitud enviada",
  },
  fr: {
    channelHintTemplate: "Vérifiez {channel} — les détails sont en route",
    channelHintGeneric: "Les détails sont en route",
    nextStepsDefaultTitle: "La suite",
    defaultNextSteps: ["Nous étudions votre demande", "Nous vous contactons très bientôt", "Nous discutons des détails et proposons une solution"],
    socialDefaultTitle: "En attendant, découvrez-nous",
    redirectCountdownTemplate: "Redirection dans {sec} s…",
    redirectOpenNow: "Y aller maintenant",
    redirectCancel: "Annuler",
    redirectEditorPreviewTemplate: "Redirection automatique dans {sec} s → {host}",
    successBadgeAria: "Demande envoyée",
  },
  tr: {
    channelHintTemplate: "{channel} kutunuzu kontrol edin — detaylar yolda",
    channelHintGeneric: "Detaylar size gönderiliyor",
    nextStepsDefaultTitle: "Sırada ne var",
    defaultNextSteps: ["Talebinizi inceliyoruz", "Kısa süre içinde sizinle iletişime geçeceğiz", "Detayları konuşup çözüm önereceğiz"],
    socialDefaultTitle: "Beklerken bize göz atın",
    redirectCountdownTemplate: "{sec} sn içinde yönlendiriliyorsunuz…",
    redirectOpenNow: "Şimdi git",
    redirectCancel: "İptal",
    redirectEditorPreviewTemplate: "{sec} sn sonra otomatik yönlendirme → {host}",
    successBadgeAria: "Talep gönderildi",
  },
  pl: {
    channelHintTemplate: "Sprawdź {channel} — szczegóły już wysyłamy",
    channelHintGeneric: "Szczegóły są już w drodze",
    nextStepsDefaultTitle: "Co dalej",
    defaultNextSteps: ["Analizujemy Twoje zgłoszenie", "Wkrótce się z Tobą skontaktujemy", "Omówimy szczegóły i zaproponujemy rozwiązanie"],
    socialDefaultTitle: "W międzyczasie zajrzyj do nas",
    redirectCountdownTemplate: "Przekierowanie za {sec} s…",
    redirectOpenNow: "Przejdź teraz",
    redirectCancel: "Anuluj",
    redirectEditorPreviewTemplate: "Automatyczne przekierowanie za {sec} s → {host}",
    successBadgeAria: "Zgłoszenie wysłane",
  },
  it: {
    channelHintTemplate: "Controlla {channel} — i dettagli sono in arrivo",
    channelHintGeneric: "I dettagli sono in arrivo",
    nextStepsDefaultTitle: "Cosa succede ora",
    defaultNextSteps: ["Esaminiamo la tua richiesta", "Ti contatteremo a breve", "Discuteremo i dettagli e proporremo una soluzione"],
    socialDefaultTitle: "Nell'attesa, dai un'occhiata a noi",
    redirectCountdownTemplate: "Reindirizzamento tra {sec} s…",
    redirectOpenNow: "Vai ora",
    redirectCancel: "Annulla",
    redirectEditorPreviewTemplate: "Reindirizzamento automatico tra {sec} s → {host}",
    successBadgeAria: "Richiesta inviata",
  },
  sk: {
    channelHintTemplate: "Skontrolujte {channel} — podrobnosti už posielame",
    channelHintGeneric: "Podrobnosti už posielame",
    nextStepsDefaultTitle: "Čo bude ďalej",
    defaultNextSteps: ["Preštudujeme vašu požiadavku", "Čoskoro vás budeme kontaktovať", "Prediskutujeme detaily a navrhneme riešenie"],
    socialDefaultTitle: "Kým čakáte, pozrite sa k nám",
    redirectCountdownTemplate: "Presmerovanie o {sec} s…",
    redirectOpenNow: "Prejsť teraz",
    redirectCancel: "Zrušiť",
    redirectEditorPreviewTemplate: "Automatické presmerovanie o {sec} s → {host}",
    successBadgeAria: "Požiadavka odoslaná",
  },
  cs: {
    channelHintTemplate: "Zkontrolujte {channel} — podrobnosti už posíláme",
    channelHintGeneric: "Podrobnosti už posíláme",
    nextStepsDefaultTitle: "Co bude dál",
    defaultNextSteps: ["Prostudujeme váš požadavek", "Brzy se vám ozveme", "Probereme detaily a navrhneme řešení"],
    socialDefaultTitle: "Než se ozveme, mrkněte na nás",
    redirectCountdownTemplate: "Přesměrování za {sec} s…",
    redirectOpenNow: "Přejít nyní",
    redirectCancel: "Zrušit",
    redirectEditorPreviewTemplate: "Automatické přesměrování za {sec} s → {host}",
    successBadgeAria: "Požadavek odeslán",
  },
  pt: {
    channelHintTemplate: "Verifique {channel} — os detalhes já estão a caminho",
    channelHintGeneric: "Os detalhes já estão a caminho",
    nextStepsDefaultTitle: "O que acontece a seguir",
    defaultNextSteps: ["Analisamos o seu pedido", "Entramos em contacto em breve", "Conversamos sobre os detalhes e propomos uma solução"],
    socialDefaultTitle: "Enquanto espera, conheça-nos melhor",
    redirectCountdownTemplate: "Redirecionamento em {sec} s…",
    redirectOpenNow: "Ir agora",
    redirectCancel: "Cancelar",
    redirectEditorPreviewTemplate: "Redirecionamento automático em {sec} s → {host}",
    successBadgeAria: "Pedido enviado",
  },
  ar: {
    channelHintTemplate: "تحقق من {channel} — التفاصيل في الطريق إليك",
    channelHintGeneric: "التفاصيل في الطريق إليك",
    nextStepsDefaultTitle: "ماذا بعد",
    defaultNextSteps: ["نراجع طلبك", "سنتواصل معك قريبًا", "نناقش التفاصيل ونقترح الحل المناسب"],
    socialDefaultTitle: "في الأثناء، تعرّف علينا أكثر",
    redirectCountdownTemplate: "إعادة التوجيه خلال {sec} ث…",
    redirectOpenNow: "انتقل الآن",
    redirectCancel: "إلغاء",
    redirectEditorPreviewTemplate: "إعادة توجيه تلقائية خلال {sec} ث ← {host}",
    successBadgeAria: "تم إرسال الطلب",
  },
  nl: {
    channelHintTemplate: "Check {channel} — de details zijn onderweg",
    channelHintGeneric: "De details zijn onderweg",
    nextStepsDefaultTitle: "Wat gebeurt er nu",
    defaultNextSteps: ["We bekijken je aanvraag", "We nemen binnenkort contact op", "We bespreken de details en doen een voorstel"],
    socialDefaultTitle: "Kijk alvast even bij ons rond",
    redirectCountdownTemplate: "Doorsturen over {sec} s…",
    redirectOpenNow: "Nu openen",
    redirectCancel: "Annuleren",
    redirectEditorPreviewTemplate: "Automatisch doorsturen over {sec} s → {host}",
    successBadgeAria: "Aanvraag verzonden",
  },
  sv: {
    channelHintTemplate: "Kolla {channel} — detaljerna är på väg",
    channelHintGeneric: "Detaljerna är på väg till dig",
    nextStepsDefaultTitle: "Vad händer härnäst",
    defaultNextSteps: ["Vi går igenom din förfrågan", "Vi kontaktar dig inom kort", "Vi går igenom detaljerna och föreslår en lösning"],
    socialDefaultTitle: "Ta en titt på oss medan du väntar",
    redirectCountdownTemplate: "Omdirigerar om {sec} s…",
    redirectOpenNow: "Gå nu",
    redirectCancel: "Avbryt",
    redirectEditorPreviewTemplate: "Automatisk omdirigering om {sec} s → {host}",
    successBadgeAria: "Förfrågan skickad",
  },
};

export function getThankYouStrings(language?: unknown): ThankYouStrings {
  return THANK_YOU_I18N[normalizeSiteLanguage(language)];
}

export function formatChannelHintText(template: string | undefined, channelLabel: string | undefined | null, language?: unknown): string {
  const strings = getThankYouStrings(language);
  const custom = template?.trim() ?? "";
  const channel = channelLabel?.trim() ?? "";
  if (channel) return (custom || strings.channelHintTemplate).replace(/\{channel\}/gi, channel);
  if (custom && !/\{channel\}/i.test(custom)) return custom;
  return strings.channelHintGeneric;
}

export function formatRedirectCountdown(seconds: number, language?: unknown): string {
  return getThankYouStrings(language).redirectCountdownTemplate.replace("{sec}", String(Math.max(0, Math.round(seconds))));
}

export function formatRedirectEditorPreview(seconds: number, url: string, language?: unknown): string {
  return getThankYouStrings(language)
    .redirectEditorPreviewTemplate.replace("{sec}", String(Math.round(seconds)))
    .replace("{host}", formatDisplayHost(url));
}
