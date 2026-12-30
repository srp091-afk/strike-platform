import { MAX_CUSTOM_CODE_LENGTH } from "@/lib/sites/custom-code";
import {
  MAX_THANK_YOU_ACTIONS,
  MAX_THANK_YOU_NEXT_STEPS,
  MAX_THANK_YOU_SOCIAL_LINKS,
  THANK_YOU_SOCIAL_NETWORKS,
  clampAutoRedirectDelay,
  isThankYouActionIconKey,
  type ThankYouAction,
  type ThankYouActionStyle,
  type ThankYouActionType,
  type ThankYouAlignment,
  type ThankYouSocialLink,
} from "@/lib/sites/thank-you";
import type { MessengerOption } from "@/lib/sites/contact-channels";
import { isContactChannelIconKey } from "@/lib/sites/contact-channel-icons";
import {
  MAX_CONTACT_BENEFITS,
  MAX_CONTACT_BENEFIT_LENGTH,
  MAX_CONTACT_BENEFITS_TITLE_LENGTH,
  type ContactBenefitsStyle,
} from "@/lib/sites/contact-benefits";
import { normalizeFocalPoint, type FocalPoint } from "@/lib/media/media-library";
import { formatQuizMicroText, getSiteDictionary, getSiteLanguageConfig, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import { normalizePhoneCountryIso } from "@/lib/sites/phone-mask";
import { normalizeCalendarBookingConfig, type FunnelCalendarBookingConfig } from "@/lib/funnels/calendar-booking";
import { normalizeLeadWhatsAppConfig, type LeadWhatsAppConfig } from "@/lib/lead-whatsapp/config";
import type { GoogleSheetsMode } from "@/lib/sites/sheets-apps-script";

export { MAX_CUSTOM_CODE_LENGTH };
export type { MessengerOption, SiteLanguage };

export type ThemePreset = "dark_premium" | "light_minimal" | "editorial_warm";

export type QuizOption = {
  id: string;
  label: string;
  description: string;
  imageUrl: string;
  nextStepId: string | null;
  priceImpact: number;
  numericValue?: number;
};

export type SliderConfig = {
  min: number;
  max: number;
  step: number;
  unit: string;
  defaultValue: number;
};

export type QuizStepType = "single_choice" | "multi_choice" | "image_cards" | "range_slider" | "text_input" | "file" | "date";

export type FileAccept = "any" | "images" | "documents";
export type DateMode = "single" | "range";

export type ConsultantMode = "text" | "ai_avatar" | "custom_video";
export type HelperMode = "inherit" | ConsultantMode;
export type VoiceStyle = "calm" | "confident" | "friendly";
export type AvatarJobStatus = "idle" | "queued" | "ready" | "provider_pending";
export type VoiceLocale = "ru" | "en" | "es" | "de";

export type QuizConsultant = {
  enabled: boolean;
  defaultMode: ConsultantMode;
  name: string;
  role: string;
  avatarUrl: string | null;
  aiAvatarId: string | null;
  aiVoiceLocale: VoiceLocale;
  showOnLeadScreen: boolean;
};

export type StepHelper = {
  enabled: boolean;
  mode: HelperMode;
  text: string;
  customVideoUrl: string | null;
  customVideoPosterUrl: string | null;
  aiAvatar: {
    avatarId: string | null;
    script: string;
    voiceStyle: VoiceStyle;
    status: AvatarJobStatus;
    videoUrl: string | null;
  };
};

export type QuizStep = {
  id: string;
  order: number;
  title: string;
  subtitle: string;
  required: boolean;
  type: QuizStepType;
  /** Несколько ответов у карточек. Для списка это выражено типом `multi_choice`. */
  allowMultiple?: boolean;
  options: QuizOption[];
  sliderConfig: SliderConfig;
  /** Цвет шкалы. Пусто — берётся акцент темы. */
  sliderColor?: string;
  /** Подпись в зоне загрузки файла. Пусто — стандартная подсказка. */
  fileHint?: string;
  /** Какие файлы принимает шаг. Пусто — документы и фото. */
  fileAccept?: FileAccept;
  /** Одна дата или период. Пусто — одна дата. */
  dateMode?: DateMode;
  /** Запрет прошедших дат. Пусто — только будущие. */
  dateMinToday?: boolean;
  placeholder: string;
  expertTip: string;
  helper: StepHelper;
  variableKey?: string;
  defaultNumericValue?: number;
};

export type StartLayout = "cinematic_hero" | "editorial_split" | "spotlight_center" | "swiss_minimal";
export type HighlightStyle = "badge" | "accent_text" | "underline";
export type BulletIconStyle = "check" | "icon" | "number";
export type BulletLayout = "auto" | "grid_2" | "stack";
export type GiftType = "file" | "link" | "discount";
export type DeliveryChannel = "page" | "messenger" | "email";

export type StartBullet = { id: string; text: string; icon?: string };

export type QuizGift = {
  id: string;
  type: GiftType;
  title: string;
  subtitle: string;
  coverUrl: string | null;
  coverFileName?: string | null;
  fileUrl: string | null;
  fileName: string | null;
  actionUrl: string | null;
  actionLabel: string;
};

export type GiftsConfig = {
  showOnStart: boolean;
  showInProgress: boolean;
  showOnThankYou: boolean;
  sectionLabel: string;
  items: QuizGift[];
  deliveryChannel: DeliveryChannel;
  messengerUrl?: string | null;
  emailNote?: string | null;
};

export type TrustBadgeVariant = "avatars" | "brands" | "rating" | "dot";
export type TrustBadgePosition = "below_cta" | "top_header";
export type HeroContrastMode = "theme" | "dark" | "light";
export type CtaAnimation = "sheen" | "glow" | "pulse" | "beam" | "none";

export function resolveCtaAnimation(value: unknown): CtaAnimation {
  if (value === "sheen" || value === "glow" || value === "pulse" || value === "beam" || value === "none") return value;
  return "sheen";
}

export type QuizFooterLink = {
  id: string;
  label: string;
  mode: "url" | "modal";
  url?: string;
  content?: string;
};

export type QuizFooterConfig = {
  enabled: boolean;
  companyName?: string;
  legalDetails?: string;
  contactInfo?: string;
  disclaimer?: string;
  links?: QuizFooterLink[];
};

export type StartScreen = {
  enabled: boolean;
  layout: StartLayout;
  brand: { show: boolean; name?: string; logoUrl?: string };
  eyebrow: { show: boolean; text: string };
  trustBadge: { show: boolean; primaryText: string; secondaryText?: string };
  trustBadgePosition: TrustBadgePosition;
  trustBadgeVariant: TrustBadgeVariant;
  trustBadgeRating: string;
  trustBadgeAvatars: string[];
  heroContrastMode: HeroContrastMode;
  headline: string;
  highlightStyle: HighlightStyle;
  subheadline: { show: boolean; text: string };
  bullets: { show: boolean; iconStyle: BulletIconStyle; layout: BulletLayout; items: StartBullet[] };
  ctaText: string;
  /** Отсутствует у старых квизов: на экране это «Блик», пока пользователь явно не выберет «Выкл». */
  ctaAnimation?: CtaAnimation;
  ctaMicroText: { show: boolean; text: string };
  media: {
    type: "none" | "image" | "video";
    url: string | null;
    overlayOpacity: number;
    focalPoint: FocalPoint;
  };
};

export type ResultTemplate = "financial_forecast" | "estimate_breakdown" | "curated_match" | "diagnostic_audit";
export type ValueFormat = "currency" | "percent" | "number" | "text";
export type CompareOp = "lt" | "lte" | "gt" | "gte" | "eq";

export type ResultRule = {
  id: string;
  variable: string;
  operator: CompareOp;
  value: number;
  headline: string;
  description: string;
  eyebrow?: string;
  overrideVariables?: Record<string, number>;
};

export type ResultPreview = {
  enabled: boolean;
  template: ResultTemplate;
  presetId?: string | null;
  loader: { enabled: boolean; durationMs: number; steps: string[] };
  currency: { symbol: string; position: "before" | "after"; decimals: number };
  eyebrow: string;
  defaultHeadline: string;
  defaultDescription: string;
  rules: ResultRule[];
  kpis: Array<{ id: string; valueExpr: string; label: string; format: ValueFormat; accent?: boolean }>;
  table: {
    columns: Array<{ key: string; label: string; format: ValueFormat; align?: "left" | "right" }>;
    rows: Array<{ id: string; cells: Record<string, string>; locked: boolean }>;
  } | null;
  matches: {
    badgeText: string;
    items: Array<{ id: string; title: string; subtitle: string; priceExpr: string; metricText: string; imageUrl?: string | null; locked: boolean }>;
  } | null;
  audit: {
    scoreExpr: string;
    scoreLabel: string;
    impactExpr: string;
    insights: Array<{ id: string; title: string; detail: string; locked: boolean }>;
  } | null;
  lockBadgeText: string;
  footnote: string;
  revealFullResultOnThankYou: boolean;
  sampleDefaults?: Record<string, number>;
};

export type CalcDuration = 1500 | 2500 | 4000;

export type QuizCalculatingConfig = {
  enabled: boolean;
  title?: string;
  steps?: string[];
  durationMs?: CalcDuration;
};

export const DEFAULT_CALC_TITLE = "Готовим ваш персональный расчёт…";
export const DEFAULT_CALC_STEPS = ["Анализируем ваши ответы", "Подбираем подходящие варианты", "Формируем расчёт и бонус"];

export function resolveCalculating(config?: QuizCalculatingConfig, language: SiteLanguage = "ru") {
  const dict = getSiteDictionary(language);
  const steps = (config?.steps ?? []).map((item) => item.trim()).filter(Boolean).slice(0, 4);
  const duration: CalcDuration = config?.durationMs === 1500 || config?.durationMs === 4000 ? config.durationMs : 2500;
  return {
    enabled: config?.enabled === true,
    title: config?.title?.trim() || dict.calculatingTitle,
    steps: steps.length > 0 ? steps : [...dict.calculatingSteps],
    durationMs: duration,
  };
}

export type QuizSchema = {
  language?: SiteLanguage;
  startScreen: StartScreen;
  giftsConfig: GiftsConfig;
  steps: QuizStep[];
  calculator: { enabled: boolean; basePrice: number; currency: string; label: string };
  /** Экран перед контактом. Нет объекта — старые квизы ведут себя как раньше. */
  calculatingScreen?: QuizCalculatingConfig;
  leadScreen: {
    headline: string;
    subheadline: string;
    bonusText: string;
    ctaText: string;
    askName: boolean;
    nameRequired: boolean;
    askPhone: boolean;
    phoneRequired: boolean;
    phoneMaskEnabled?: boolean;
    phoneDefaultCountry?: string;
    askEmail: boolean;
    emailRequired: boolean;
    askMessenger: boolean;
    contactChannelIconsEnabled?: boolean;
    messengers: string[];
    /** Свой набор способов связи. Нет массива — на форме WhatsApp, Telegram и Звонок. */
    messengerOptions?: MessengerOption[];
    privacyText: string;
    benefitsEnabled?: boolean;
    benefitsStyle?: ContactBenefitsStyle;
    benefitsTitle?: string;
    benefits?: string[];
    calendarBooking?: FunnelCalendarBookingConfig;
  };
  thankYouScreen: {
    headline: string;
    subheadline: string;
    showSummary: boolean;
    primaryAction: { label: string; url: string; type: "whatsapp" | "telegram" | "link" | "none" };
    showSuccessBadge?: boolean;
    alignment?: ThankYouAlignment;
    actions?: ThankYouAction[];
    nextStepsEnabled?: boolean;
    nextStepsTitle?: string;
    nextSteps?: string[];
    channelHintEnabled?: boolean;
    channelHintTemplate?: string;
    showExpert?: boolean;
    expertMessage?: string;
    socialLinksEnabled?: boolean;
    socialLinksTitle?: string;
    socialLinks?: ThankYouSocialLink[];
    autoRedirectEnabled?: boolean;
    autoRedirectUrl?: string;
    autoRedirectDelaySec?: number;
  };
  resultPreview: ResultPreview;
  consultant: QuizConsultant;
  hideBranding: boolean;
  hideStrikeBadge?: boolean;
  footer: QuizFooterConfig;
  /** Уведомления о заявке. Нет объекта — старые квизы просто сохраняют лид в CRM. */
  integrations?: QuizIntegrations;
  /** Произвольный HTML/JS/CSS-код для вставки в `<head>` опубликованной страницы. */
  customHeadCode?: string;
  /** Произвольный HTML/JS-код для вставки перед `</body>` опубликованной страницы. */
  customFooterCode?: string;
};

export type QuizIntegrations = {
  telegram?: { enabled: boolean; chatId: string; template?: string };
  googleSheets?: { enabled: boolean; webhookUrl: string; mode?: GoogleSheetsMode; sheetName?: string };
  email?: { enabled: boolean; recipients: string; subject?: string; template?: string };
  whatsapp_auto_followup?: LeadWhatsAppConfig;
};

export type ThemeConfig = {
  preset: ThemePreset;
  accentColor: string;
  fontFamily: string;
  borderRadius: number;
  logoUrl: string;
};

export type AnalyticsConfig = {
  metaPixelId: string;
  ga4Id: string;
  yandexMetrikaId: string;
  tiktokPixelId: string;
  headCode: string;
  customHeadCode?: string;
  customFooterCode?: string;
  syncLeads: boolean;
  whatsapp: string;
  telegram: string;
};

export type SeoConfig = {
  title: string;
  description: string;
  ogImageUrl: string;
  faviconUrl: string;
};

export function stepAllowsMultiple(step: { type: QuizStepType; allowMultiple?: boolean }) {
  return step.type === "multi_choice" || step.allowMultiple === true;
}

export function stepShowsCards(step: { type: QuizStepType }) {
  return step.type === "image_cards";
}

export function defaultTheme(preset: ThemePreset = "dark_premium"): ThemeConfig {
  return { preset, accentColor: "#cf0234", fontFamily: "Inter", borderRadius: 16, logoUrl: "" };
}

export function emptyAnalytics(): AnalyticsConfig {
  return {
    metaPixelId: "",
    ga4Id: "",
    yandexMetrikaId: "",
    tiktokPixelId: "",
    headCode: "",
    customHeadCode: "",
    customFooterCode: "",
    syncLeads: true,
    whatsapp: "",
    telegram: "",
  };
}

export function emptySeo(title = ""): SeoConfig {
  return { title, description: "", ogImageUrl: "", faviconUrl: "" };
}

export function blankQuiz(title?: string, language: SiteLanguage = "ru"): QuizSchema {
  const lang = normalizeSiteLanguage(language);
  const dict = getSiteDictionary(lang);
  const langConfig = getSiteLanguageConfig(lang);
  const resolvedTitle = title?.trim() || dict.blankQuizTitle;
  const starterSteps = dict.blankSteps.map((item, order) => step(item.id, order, item.title, "single_choice", [...item.options]));
  return {
    language: lang,
    startScreen: {
      enabled: true,
      layout: "cinematic_hero",
      brand: { show: true, name: "", logoUrl: "" },
      eyebrow: { show: true, text: dict.blankEyebrow },
      trustBadge: { show: true, primaryText: dict.trustNoObligation, secondaryText: "" },
      trustBadgePosition: "below_cta",
      trustBadgeVariant: "avatars",
      trustBadgeRating: "4.9",
      trustBadgeAvatars: [],
      heroContrastMode: "theme",
      headline: resolvedTitle,
      highlightStyle: "badge",
      subheadline: { show: true, text: dict.blankSubheadline },
      bullets: {
        show: true,
        iconStyle: "check",
        layout: "auto",
        items: dict.blankBullets.map((textValue, index) => bullet(`b${index + 1}`, textValue)),
      },
      ctaText: dict.startCta,
      ctaAnimation: "sheen",
      ctaMicroText: { show: true, text: formatQuizMicroText(starterSteps.length, lang) },
      media: { type: "none", url: null, overlayOpacity: 60, focalPoint: "center" },
    },
    giftsConfig: {
      showOnStart: true,
      showInProgress: true,
      showOnThankYou: true,
      sectionLabel: dict.bonusSectionLabel,
      deliveryChannel: "page",
      messengerUrl: null,
      emailNote: null,
      items: [gift("gift-1", "file", dict.blankGiftTitle, dict.blankGiftSubtitle, dict.downloadFile)],
    },
    steps: starterSteps,
    calculator: { enabled: false, basePrice: 0, currency: langConfig.defaultCurrency.symbol, label: dict.blankCalculatorLabel },
    leadScreen: {
      headline: dict.blankLeadHeadline,
      subheadline: dict.blankLeadSubheadline,
      bonusText: "",
      ctaText: dict.blankLeadCta,
      askName: true,
      nameRequired: false,
      askPhone: true,
      phoneRequired: true,
      phoneMaskEnabled: false,
      askEmail: false,
      emailRequired: false,
      askMessenger: true,
      contactChannelIconsEnabled: false,
      messengers: ["whatsapp", "telegram", "phone"],
      privacyText: dict.privacyDefault,
    },
    thankYouScreen: {
      headline: dict.thanksDefaultHeadline,
      subheadline: dict.thanksDefaultSubheadline,
      showSummary: true,
      primaryAction: { label: "", url: "", type: "none" },
      showSuccessBadge: true,
      alignment: "center",
    },
    hideBranding: false,
    hideStrikeBadge: false,
    footer: emptyFooter(),
    resultPreview: disabledResult(lang),
    consultant: defaultConsultant(false, lang),
  };
}

function step(id: string, order: number, title: string, type: QuizStepType, labels: string[]): QuizStep {
  return {
    id,
    order,
    title,
    subtitle: "",
    required: true,
    type,
    options: labels.map((label, index) => option(`${id}-${index + 1}`, label)),
    sliderConfig: { min: 0, max: 100, step: 1, unit: "", defaultValue: 20 },
    placeholder: "",
    expertTip: "",
    helper: emptyHelper(),
  };
}

function option(id: string, label: string): QuizOption {
  return { id, label, description: "", imageUrl: "", nextStepId: null, priceImpact: 0 };
}

function bullet(id: string, textValue: string): StartBullet {
  return { id, text: textValue, icon: "check" };
}

function gift(id: string, type: GiftType, title: string, subtitle: string, actionLabel: string): QuizGift {
  return { id, type, title, subtitle, coverUrl: null, coverFileName: null, fileUrl: null, fileName: null, actionUrl: null, actionLabel };
}

export const MIN_STEP_OPTIONS = 2;
export const MAX_STEP_OPTIONS = 20;
export const MAX_OPTION_DESCRIPTION_LENGTH = 200;

export function newStep(order: number, language: SiteLanguage = "ru"): QuizStep {
  const dict = getSiteDictionary(language);
  const id = `q-${Math.random().toString(36).slice(2, 8)}`;
  return step(id, order, dict.newQuestionTitle, "single_choice", [
    `${dict.optionPlaceholderPrefix} 1`,
    `${dict.optionPlaceholderPrefix} 2`,
    `${dict.optionPlaceholderPrefix} 3`,
  ]);
}

export function parseQuizSchema(value: unknown, fallbackLanguage?: SiteLanguage): QuizSchema {
  const defaultLang = normalizeSiteLanguage(fallbackLanguage);
  if (!value || typeof value !== "object" || Array.isArray(value)) return blankQuiz(undefined, defaultLang);
  const record = value as Record<string, unknown>;
  const language = normalizeSiteLanguage(record.language ?? defaultLang);
  const fallback = blankQuiz(undefined, language);
  const steps = Array.isArray(record.steps)
    ? record.steps.map((item) => readStep(item, language)).filter((item): item is QuizStep => item !== null)
    : [];
  const startScreen = readStart(record.startScreen, fallback.startScreen);
  return {
    language,
    startScreen,
    giftsConfig: readGifts(record.giftsConfig, legacyBonus(record.startScreen), language),
    steps: (steps.length > 0 ? steps : fallback.steps).slice(0, 12).map((item, index) => ({ ...item, order: index })),
    calculator: readCalculator(record.calculator, language),
    ...optionalCalculating(record.calculatingScreen),
    leadScreen: readLead(record.leadScreen, fallback.leadScreen),
    thankYouScreen: readThanks(record.thankYouScreen, fallback.thankYouScreen),
    resultPreview: readResult(record.resultPreview, language),
    consultant: readConsultant(record.consultant, language),
    hideBranding: record.hideBranding === true || record.hideStrikeBadge === true,
    hideStrikeBadge: record.hideBranding === true || record.hideStrikeBadge === true,
    footer: readFooter(record.footer, language),
    ...optionalIntegrations(record.integrations),
    ...optionalCustomCode("customHeadCode", record.customHeadCode),
    ...optionalCustomCode("customFooterCode", record.customFooterCode),
  };
}

function optionalIntegrations(value: unknown): { integrations: QuizIntegrations } | Record<string, never> {
  const record = asRecord(value);
  const telegram = asRecord(record.telegram);
  const sheets = asRecord(record.googleSheets);
  const email = asRecord(record.email);
  const chatId = text(telegram.chatId, "").replace(/[^\d-]/g, "").slice(0, 24);
  const webhookUrl = text(sheets.webhookUrl, "").slice(0, 300);
  const template = text(telegram.template, "").slice(0, 2000);
  const sheetMode: GoogleSheetsMode | undefined =
    sheets.mode === "existing_sheet" ? "existing_sheet" : sheets.mode === "new_sheet" ? "new_sheet" : undefined;
  const sheetName = text(sheets.sheetName, "").slice(0, 100);
  const recipients = text(email.recipients, "").slice(0, 1000);
  const emailSubject = text(email.subject, "").slice(0, 200);
  const emailTemplate = text(email.template, "").slice(0, 4000);
  const hasEmail = email.enabled === true || Boolean(recipients || emailSubject || emailTemplate);
  const rawWhatsapp = record.whatsapp_auto_followup ?? record.whatsappAutoFollowup;
  const hasWhatsapp = rawWhatsapp !== undefined && rawWhatsapp !== null && typeof rawWhatsapp === "object" && !Array.isArray(rawWhatsapp);
  const whatsapp_auto_followup = hasWhatsapp ? normalizeLeadWhatsAppConfig(rawWhatsapp) : undefined;
  if (telegram.enabled !== true && sheets.enabled !== true && !chatId && !webhookUrl && !template && !sheetMode && !sheetName && !hasEmail && !hasWhatsapp) return {};
  return {
    integrations: {
      telegram: { enabled: telegram.enabled === true, chatId, ...(template ? { template } : {}) },
      googleSheets: {
        enabled: sheets.enabled === true,
        webhookUrl,
        ...(sheetMode ? { mode: sheetMode } : {}),
        ...(sheetName ? { sheetName } : {}),
      },
      ...(hasEmail
        ? {
            email: {
              enabled: email.enabled === true,
              recipients,
              ...(emailSubject ? { subject: emailSubject } : {}),
              ...(emailTemplate ? { template: emailTemplate } : {}),
            },
          }
        : {}),
      ...(whatsapp_auto_followup ? { whatsapp_auto_followup } : {}),
    },
  };
}

export function emptyFooter(): QuizFooterConfig {
  return { enabled: false, companyName: "", legalDetails: "", contactInfo: "", disclaimer: "", links: [] };
}

export function footerLink(label = "Новый документ"): QuizFooterLink {
  return { id: `doc-${Math.random().toString(36).slice(2, 8)}`, label, mode: "modal", url: "", content: "" };
}

function legacyBonus(value: unknown) {
  return text(asRecord(value).bonusBadge, "");
}

function readStart(value: unknown, fallback: StartScreen): StartScreen {
  const record = asRecord(value);
  const legacyImage = text(record.imageUrl, "");
  return {
    enabled: record.enabled !== false,
    layout: readLayout(record.layout),
    brand: readBrand(record.brand),
    eyebrow: readToggleText(record.eyebrow, fallback.eyebrow.text),
    trustBadge: readTrust(record.trustBadge, text(record.trustLine, ""), text(record.trustBadgeSubtext, "")),
    trustBadgePosition: readTrustPosition(record.trustBadgePosition, asRecord(record.trustBadge).position),
    trustBadgeVariant: readTrustVariant(record.trustBadgeVariant, asRecord(record.trustBadge).variant),
    trustBadgeRating: text(record.trustBadgeRating, text(asRecord(record.trustBadge).rating, "4.9")).slice(0, 8) || "4.9",
    trustBadgeAvatars: readTrustAvatars(record.trustBadgeAvatars ?? asRecord(record.trustBadge).avatars),
    heroContrastMode: readContrast(record.heroContrastMode ?? record.heroOverlayMode ?? asRecord(record.media).contrastMode),
    headline: text(record.headline, fallback.headline).slice(0, 180),
    highlightStyle: readHighlight(record.highlightStyle),
    subheadline: readToggleText(record.subheadline, fallback.subheadline.text),
    bullets: readBullets(record.bullets),
    ctaText: text(record.ctaText, fallback.ctaText).slice(0, 40),
    ctaAnimation: resolveCtaAnimation(record.ctaAnimation),
    ctaMicroText: readMicro(record.ctaMicroText),
    media: readMedia(record.media, legacyImage),
  };
}

function readLayout(value: unknown): StartLayout {
  if (value === "editorial_split" || value === "split_image") return "editorial_split";
  if (value === "spotlight_center") return "spotlight_center";
  if (value === "swiss_minimal") return "swiss_minimal";
  return "cinematic_hero";
}

function readHighlight(value: unknown): HighlightStyle {
  if (value === "accent_text" || value === "underline") return value;
  return "badge";
}

function readBrand(value: unknown): StartScreen["brand"] {
  const record = asRecord(value);
  const name = text(record.name, "");
  const logoUrl = text(record.logoUrl, "");
  return { show: record.show !== false, ...(name ? { name: name.slice(0, 60) } : {}), ...(logoUrl ? { logoUrl } : {}) };
}

function readToggleText(value: unknown, fallbackText: string): { show: boolean; text: string } {
  if (typeof value === "string") {
    const next = value.trim();
    return { show: next.length > 0, text: (next || fallbackText).slice(0, 220) };
  }
  const record = asRecord(value);
  const next = text(record.text, fallbackText).slice(0, 220);
  return { show: record.show !== false && next.length > 0, text: next };
}

function readTrust(value: unknown, trustLine: string, subtext = ""): StartScreen["trustBadge"] {
  const record = asRecord(value);
  const primary = text(record.primaryText, trustLine).slice(0, 200);
  const secondary = text(record.secondaryText, subtext).slice(0, 200);
  const hasObject = Object.keys(record).length > 0;
  return {
    show: hasObject ? record.show !== false && primary.length > 0 : primary.length > 0,
    primaryText: primary,
    ...(secondary ? { secondaryText: secondary } : {}),
  };
}

function readTrustPosition(value: unknown, nested: unknown): TrustBadgePosition {
  return value === "top_header" || nested === "top_header" ? "top_header" : "below_cta";
}

function readTrustVariant(value: unknown, nested: unknown): TrustBadgeVariant {
  const source = value ?? nested;
  if (source === "brands" || source === "rating" || source === "dot" || source === "avatars") return source;
  return "avatars";
}

function readContrast(value: unknown): HeroContrastMode {
  if (value === "dark" || value === "light" || value === "theme") return value;
  return "theme";
}

function readTrustAvatars(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => text(item, "")).filter((url) => /^https?:\/\//i.test(url)).slice(0, 4);
}

function readMicro(value: unknown): StartScreen["ctaMicroText"] {
  if (typeof value === "string") {
    const next = value.trim().slice(0, 60);
    return { show: next.length > 0, text: next };
  }
  const record = asRecord(value);
  const next = text(record.text, "").slice(0, 60);
  return { show: record.show !== false && next.length > 0, text: next };
}

function readMedia(value: unknown, legacyImage: string): StartScreen["media"] {
  const record = asRecord(value);
  const url = text(record.url, legacyImage);
  const focal = normalizeFocalPoint(record.focalPoint);
  const type = record.type === "video" || record.type === "image" || record.type === "none" ? record.type : url ? "image" : "none";
  return {
    type: url && type !== "none" ? type : "none",
    url: url || null,
    overlayOpacity: Math.min(85, Math.max(30, Math.round(number(record.overlayOpacity, 60)))),
    focalPoint: focal,
  };
}

function readBullets(value: unknown): StartScreen["bullets"] {
  const record = asRecord(value);
  const source = Array.isArray(value) ? value : Array.isArray(record.items) ? record.items : [];
  const items = source.map(readBullet).filter((item): item is StartBullet => item !== null).slice(0, 6);
  const iconStyle: BulletIconStyle = record.iconStyle === "icon" || record.iconStyle === "number" ? record.iconStyle : "check";
  const layout: BulletLayout = record.layout === "grid_2" || record.layout === "stack" ? record.layout : "auto";
  return { show: items.length > 0 && record.show !== false, iconStyle, layout, items };
}

function readBullet(value: unknown): StartBullet | null {
  if (typeof value === "string" && value.trim()) {
    return { id: `b-${Math.random().toString(36).slice(2, 7)}`, text: value.trim().slice(0, 120), icon: "check" };
  }
  const record = asRecord(value);
  const line = text(record.text, text(record.label, ""));
  if (!line) return null;
  const icon = text(record.icon, "");
  return { id: (text(record.id, "") || `b-${Math.random().toString(36).slice(2, 7)}`).slice(0, 40), text: line.slice(0, 120), ...(icon ? { icon: icon.slice(0, 20) } : {}) };
}

function readGifts(value: unknown, bonusBadge: string, language: SiteLanguage = "ru"): GiftsConfig {
  const dict = getSiteDictionary(language);
  const record = asRecord(value);
  const items = Array.isArray(record.items) ? record.items.map((item) => readGift(item, language)).filter((item): item is QuizGift => item !== null).slice(0, 3) : [];
  if (items.length === 0 && bonusBadge.trim()) {
    items.push(gift("legacy-bonus", "discount", bonusBadge.trim().slice(0, 120), "", dict.openAction));
  }
  const explicitlyDisabled = record.enabled === false;
  const channel = record.deliveryChannel === "messenger" || record.deliveryChannel === "email" ? record.deliveryChannel : "page";
  return {
    showOnStart: !explicitlyDisabled && record.showOnStart !== false,
    showInProgress: !explicitlyDisabled && record.showInProgress !== false,
    showOnThankYou: !explicitlyDisabled && record.showOnThankYou !== false,
    sectionLabel: text(record.sectionLabel, dict.bonusSectionLabel).slice(0, 60),
    deliveryChannel: channel,
    messengerUrl: text(record.messengerUrl, "").slice(0, 300) || null,
    emailNote: text(record.emailNote, "").slice(0, 180) || null,
    items,
  };
}

function readGift(value: unknown, language: SiteLanguage = "ru"): QuizGift | null {
  const dict = getSiteDictionary(language);
  const record = asRecord(value);
  const title = text(record.title, "");
  if (!title) return null;
  const type: GiftType = record.type === "link" || record.type === "discount" ? record.type : "file";
  return {
    id: (text(record.id, "") || `g-${Math.random().toString(36).slice(2, 7)}`).slice(0, 40),
    type,
    title: title.slice(0, 120),
    subtitle: text(record.subtitle, "").slice(0, 80),
    coverUrl: text(record.coverUrl, "") || null,
    coverFileName: text(record.coverFileName, "").slice(0, 180) || null,
    fileUrl: text(record.fileUrl, "") || null,
    fileName: text(record.fileName, "") || null,
    actionUrl: text(record.actionUrl, "") || null,
    actionLabel: text(record.actionLabel, type === "link" ? dict.openCatalog : type === "file" ? dict.downloadFile : dict.openAction).slice(0, 40),
  };
}

function readStep(value: unknown, language: SiteLanguage = "ru"): QuizStep | null {
  const dict = getSiteDictionary(language);
  const record = asRecord(value);
  const title = text(record.title, text(record.question, ""));
  if (!title) return null;
  const type = readStepType(record.type);
  const options = Array.isArray(record.options) ? record.options.map(readOption).filter((item): item is QuizOption => item !== null).slice(0, MAX_STEP_OPTIONS) : [];
  const plain = type === "multi_choice" || type === "range_slider" || type === "text_input" || type === "file" || type === "date";
  const allowMultiple = record.allowMultiple === true && !plain;
  const id = text(record.id, "") || `q-${Math.random().toString(36).slice(2, 8)}`;
  const dated = type === "file" || type === "date";
  return {
    id: id.slice(0, 40),
    order: number(record.order, 0),
    title: title.slice(0, 180),
    subtitle: text(record.subtitle, "").slice(0, 240),
    required: typeof record.required === "boolean" ? record.required : !dated,
    type,
    ...(allowMultiple ? { allowMultiple: true } : {}),
    options: options.length > 0 ? options : [option(`${id}-1`, dict.yesLabel), option(`${id}-2`, dict.noLabel)],
    sliderConfig: readSlider(record.sliderConfig),
    ...optionalSliderColor(record.sliderColor),
    ...optionalFileHint(record.fileHint),
    ...optionalFileAccept(record.fileAccept),
    ...optionalDateMode(record.dateMode),
    ...optionalDateMinToday(record.dateMinToday),
    placeholder: text(record.placeholder, "").slice(0, 80),
    expertTip: text(record.expertTip, "").slice(0, 180),
    helper: readHelper(record.helper, text(record.expertTip, "")),
    ...optionalKey(text(record.variableKey, "")),
    ...optionalDefault(record.defaultNumericValue),
  };
}

function optionalKey(value: string): { variableKey: string } | Record<string, never> {
  const key = value.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 32);
  return key ? { variableKey: key } : {};
}

function optionalSliderColor(value: unknown): { sliderColor: string } | Record<string, never> {
  const raw = text(value, "").trim();
  const withHash = raw.startsWith("#") ? raw : raw ? `#${raw}` : "";
  if (/^#[0-9a-fA-F]{6}$/.test(withHash)) return { sliderColor: withHash.toLowerCase() };
  if (/^#[0-9a-fA-F]{3}$/.test(withHash)) {
    const [r, g, b] = withHash.slice(1).split("");
    return { sliderColor: `#${r}${r}${g}${g}${b}${b}`.toLowerCase() };
  }
  return {};
}

function optionalFileHint(value: unknown): { fileHint: string } | Record<string, never> {
  const hint = text(value, "").slice(0, 180);
  return hint ? { fileHint: hint } : {};
}

function optionalFileAccept(value: unknown): { fileAccept: FileAccept } | Record<string, never> {
  if (value === "images" || value === "documents") return { fileAccept: value };
  return {};
}

function optionalDateMode(value: unknown): { dateMode: DateMode } | Record<string, never> {
  return value === "range" ? { dateMode: "range" } : {};
}

function optionalDateMinToday(value: unknown): { dateMinToday: false } | Record<string, never> {
  return value === false ? { dateMinToday: false } : {};
}

function optionalDefault(value: unknown): { defaultNumericValue: number } | Record<string, never> {
  const parsed = optionalNumber(value);
  return parsed === undefined ? {} : { defaultNumericValue: parsed };
}

function optionalNumber(value: unknown) {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function readStepType(value: unknown): QuizStepType {
  if (value === "single" || value === "single_choice") return "single_choice";
  if (value === "multiple" || value === "multi" || value === "multi_choice") return "multi_choice";
  if (value === "cards" || value === "card" || value === "image_cards") return "image_cards";
  if (value === "slider" || value === "range_slider") return "range_slider";
  if (value === "text" || value === "text_input") return "text_input";
  if (value === "file" || value === "file_upload") return "file";
  if (value === "date" || value === "date_picker") return "date";
  return "single_choice";
}

function readOption(value: unknown): QuizOption | null {
  if (typeof value === "string" && value.trim()) return option(`o-${Math.random().toString(36).slice(2, 7)}`, value.trim().slice(0, 80));
  const record = asRecord(value);
  const label = text(record.label, text(record.text, ""));
  if (!label) return null;
  const numeric = optionalNumber(record.numericValue);
  return {
    id: (text(record.id, "") || `o-${Math.random().toString(36).slice(2, 7)}`).slice(0, 40),
    label: label.slice(0, 80),
    description: text(record.description, "").slice(0, MAX_OPTION_DESCRIPTION_LENGTH),
    imageUrl: text(record.imageUrl, ""),
    nextStepId: typeof record.nextStepId === "string" && record.nextStepId ? record.nextStepId.slice(0, 40) : null,
    priceImpact: number(record.priceImpact, 0),
    ...(numeric === undefined ? {} : { numericValue: numeric }),
  };
}

function readSlider(value: unknown): SliderConfig {
  const record = asRecord(value);
  const min = number(record.min, 0);
  const max = Math.max(min + 1, number(record.max, 100));
  return {
    min,
    max,
    step: Math.max(1, number(record.step, 1)),
    unit: text(record.unit, "").slice(0, 12),
    defaultValue: number(record.defaultValue, min),
  };
}

function readCalculator(value: unknown, language: SiteLanguage = "ru"): QuizSchema["calculator"] {
  const dict = getSiteDictionary(language);
  const langConfig = getSiteLanguageConfig(language);
  const record = asRecord(value);
  return {
    enabled: record.enabled === true,
    basePrice: Math.max(0, number(record.basePrice, 0)),
    currency: text(record.currency, langConfig.defaultCurrency.symbol).slice(0, 8),
    label: text(record.label, dict.blankCalculatorLabel).slice(0, 40),
  };
}

function readLead(value: unknown, fallback: QuizSchema["leadScreen"]): QuizSchema["leadScreen"] {
  const record = asRecord(value);
  const messengers = Array.isArray(record.messengers)
    ? record.messengers.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim().slice(0, 40)).slice(0, 6)
    : fallback.messengers;
  const messengerOptions = readMessengerOptions(record.messengerOptions);
  const phoneDefaultCountry = normalizePhoneCountryIso(record.phoneDefaultCountry);
  const benefitsTitle = text(record.benefitsTitle, "").slice(0, MAX_CONTACT_BENEFITS_TITLE_LENGTH);
  const benefits = Array.isArray(record.benefits)
    ? record.benefits
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().slice(0, MAX_CONTACT_BENEFIT_LENGTH))
        .filter(Boolean)
        .slice(0, MAX_CONTACT_BENEFITS)
    : [];
  const benefitsStyle: ContactBenefitsStyle | undefined =
    record.benefitsStyle === "list" || record.benefitsStyle === "card"
      ? record.benefitsStyle
      : undefined;
  const calendarBooking = normalizeCalendarBookingConfig(record.calendarBooking);
  return {
    headline: text(record.headline, fallback.headline).slice(0, 140),
    subheadline: copyOrDefault(record.subheadline !== undefined ? record.subheadline : record.subtitle, fallback.subheadline, 1000),
    bonusText: text(record.bonusText, "").slice(0, 140),
    ctaText: text(record.ctaText, fallback.ctaText).slice(0, 40),
    askName: record.askName !== false,
    nameRequired: record.nameRequired === true,
    askPhone: record.askPhone !== false,
    phoneRequired: record.phoneRequired !== false,
    phoneMaskEnabled: record.phoneMaskEnabled === true,
    ...(phoneDefaultCountry ? { phoneDefaultCountry } : {}),
    askEmail: record.askEmail === true,
    emailRequired: record.emailRequired === true,
    askMessenger: record.askMessenger !== false,
    contactChannelIconsEnabled: record.contactChannelIconsEnabled === true,
    messengers: messengers.length > 0 ? messengers : fallback.messengers,
    ...(messengerOptions ? { messengerOptions } : {}),
    privacyText: copyOrDefault(record.privacyText !== undefined ? record.privacyText : record.consentText, fallback.privacyText, 220),
    ...(typeof record.benefitsEnabled === "boolean" ? { benefitsEnabled: record.benefitsEnabled } : {}),
    ...(benefitsStyle ? { benefitsStyle } : {}),
    ...(benefitsTitle ? { benefitsTitle } : {}),
    ...(benefits.length > 0 ? { benefits } : {}),
    ...(calendarBooking ? { calendarBooking } : {}),
  };
}

function readMessengerOptions(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  const options = value.flatMap((item) => {
    const record = asRecord(item);
    const label = text(record.label, "").slice(0, 32);
    const id = text(record.id, "").replace(/[^\w-]/g, "").slice(0, 40);
    const icon = isContactChannelIconKey(record.icon) ? record.icon : undefined;
    if (!id && !label) return [];
    return [
      {
        id: id || `custom-${label.toLowerCase().replace(/\s+/g, "-").slice(0, 24)}`,
        label,
        ...(icon ? { icon } : {}),
      },
    ];
  }).slice(0, 6);
  return options.length > 0 ? options : undefined;
}

function optionalCalculating(value: unknown): { calculatingScreen: QuizCalculatingConfig } | Record<string, never> {
  const record = asRecord(value);
  if (record.enabled !== true && record.enabled !== false) return {};
  const steps = Array.isArray(record.steps)
    ? record.steps.filter((item): item is string => typeof item === "string").map((item) => item.trim().slice(0, 80)).slice(0, 4)
    : undefined;
  const duration: CalcDuration = record.durationMs === 1500 || record.durationMs === 4000 ? record.durationMs : 2500;
  const title = typeof record.title === "string" ? record.title.trim().slice(0, 140) : undefined;
  return {
    calculatingScreen: {
      enabled: record.enabled === true,
      ...(title !== undefined ? { title } : {}),
      ...(steps ? { steps } : {}),
      durationMs: duration,
    },
  };
}

function copyOrDefault(value: unknown, fallback: string, max: number) {
  if (typeof value !== "string") return fallback.slice(0, max);
  return value.trim().slice(0, max);
}

function readThanks(value: unknown, fallback: QuizSchema["thankYouScreen"]): QuizSchema["thankYouScreen"] {
  const record = asRecord(value);
  const action = asRecord(record.primaryAction);
  const type = action.type === "whatsapp" || action.type === "telegram" || action.type === "link" ? action.type : "none";
  return {
    headline: text(record.headline, fallback.headline).slice(0, 140),
    subheadline: text(record.subheadline, fallback.subheadline).slice(0, 1000),
    showSummary: record.showSummary !== false,
    primaryAction: { label: text(action.label, "").slice(0, 40), url: text(action.url, "").slice(0, 300), type },
    ...readThanksExtras(record),
  };
}

const ACTION_TYPES: readonly ThankYouActionType[] = ["whatsapp", "telegram", "instagram", "website", "custom"];

function readThanksExtras(record: Record<string, unknown>): Partial<QuizSchema["thankYouScreen"]> {
  const out: Partial<QuizSchema["thankYouScreen"]> = {};
  if (typeof record.showSuccessBadge === "boolean") out.showSuccessBadge = record.showSuccessBadge;
  if (record.alignment === "left" || record.alignment === "center") out.alignment = record.alignment;

  if (Array.isArray(record.actions)) {
    const actions = record.actions.map(readThankYouAction).filter((item): item is ThankYouAction => item !== null).slice(0, MAX_THANK_YOU_ACTIONS);
    if (actions.length > 0) out.actions = actions;
  }

  if (typeof record.nextStepsEnabled === "boolean") out.nextStepsEnabled = record.nextStepsEnabled;
  const stepsTitle = text(record.nextStepsTitle, "").slice(0, 80);
  if (stepsTitle) out.nextStepsTitle = stepsTitle;
  if (Array.isArray(record.nextSteps)) {
    const steps = record.nextSteps
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim().slice(0, 160))
      .filter(Boolean)
      .slice(0, MAX_THANK_YOU_NEXT_STEPS);
    if (steps.length > 0) out.nextSteps = steps;
  }

  if (typeof record.channelHintEnabled === "boolean") out.channelHintEnabled = record.channelHintEnabled;
  const hint = text(record.channelHintTemplate, "").slice(0, 180);
  if (hint) out.channelHintTemplate = hint;

  if (typeof record.showExpert === "boolean") out.showExpert = record.showExpert;
  const expertMessage = text(record.expertMessage, "").slice(0, 280);
  if (expertMessage) out.expertMessage = expertMessage;

  if (typeof record.socialLinksEnabled === "boolean") out.socialLinksEnabled = record.socialLinksEnabled;
  const socialTitle = text(record.socialLinksTitle, "").slice(0, 80);
  if (socialTitle) out.socialLinksTitle = socialTitle;
  if (Array.isArray(record.socialLinks)) {
    const links = record.socialLinks
      .map((item): ThankYouSocialLink | null => {
        const entry = asRecord(item);
        const network = THANK_YOU_SOCIAL_NETWORKS.find((candidate) => candidate === entry.network);
        if (!network) return null;
        return { id: (text(entry.id, "") || `sl-${Math.random().toString(36).slice(2, 7)}`).slice(0, 40), network, url: text(entry.url, "").slice(0, 300) };
      })
      .filter((item): item is ThankYouSocialLink => item !== null)
      .slice(0, MAX_THANK_YOU_SOCIAL_LINKS);
    if (links.length > 0) out.socialLinks = links;
  }

  if (typeof record.autoRedirectEnabled === "boolean") out.autoRedirectEnabled = record.autoRedirectEnabled;
  const redirectUrl = text(record.autoRedirectUrl, "").slice(0, 400);
  if (redirectUrl) out.autoRedirectUrl = redirectUrl;
  if (record.autoRedirectDelaySec !== undefined) out.autoRedirectDelaySec = clampAutoRedirectDelay(record.autoRedirectDelaySec);
  return out;
}

function readThankYouAction(value: unknown): ThankYouAction | null {
  const record = asRecord(value);
  const type = ACTION_TYPES.find((candidate) => candidate === record.type);
  if (!type) return null;
  const style: ThankYouActionStyle = record.style === "secondary" ? "secondary" : "primary";
  const url = text(record.url, "").slice(0, 400);
  const phone = text(record.whatsappPhone, "").slice(0, 120);
  const message = text(record.whatsappMessage, "").slice(0, 300);
  const username = text(record.telegramUsername, "").slice(0, 120);
  return {
    id: (text(record.id, "") || `ty-${Math.random().toString(36).slice(2, 7)}`).slice(0, 40),
    type,
    label: text(record.label, "").slice(0, 60),
    style,
    ...(isThankYouActionIconKey(record.icon) ? { icon: record.icon } : {}),
    ...(url ? { url } : {}),
    ...(phone ? { whatsappPhone: phone } : {}),
    ...(message ? { whatsappMessage: message } : {}),
    ...(username ? { telegramUsername: username } : {}),
  };
}

export function defaultConsultant(enabled = false, language: SiteLanguage = "ru"): QuizConsultant {
  const lang = normalizeSiteLanguage(language);
  const dict = getSiteDictionary(lang);
  const aiVoiceLocale: VoiceLocale = lang === "en" || lang === "es" || lang === "de" ? lang : lang === "ru" ? "ru" : "en";
  return {
    enabled,
    defaultMode: "text",
    name: lang === "ru" || lang === "uk" ? "Алексей Громов" : "Alexey Gromov",
    role: dict.consultantDefaultRole,
    avatarUrl: null,
    aiAvatarId: "alexei",
    aiVoiceLocale,
    showOnLeadScreen: false,
  };
}

export function emptyHelper(): StepHelper {
  return {
    enabled: false,
    mode: "inherit",
    text: "",
    customVideoUrl: null,
    customVideoPosterUrl: null,
    aiAvatar: { avatarId: null, script: "", voiceStyle: "confident", status: "idle", videoUrl: null },
  };
}

function readConsultant(value: unknown, language: SiteLanguage = "ru"): QuizConsultant {
  const record = asRecord(value);
  const base = defaultConsultant(false, language);
  if (Object.keys(record).length === 0) return base;
  const mode: ConsultantMode = record.defaultMode === "ai_avatar" || record.defaultMode === "custom_video" ? record.defaultMode : "text";
  const locale: VoiceLocale = record.aiVoiceLocale === "en" || record.aiVoiceLocale === "es" || record.aiVoiceLocale === "de" || record.aiVoiceLocale === "ru" ? record.aiVoiceLocale : base.aiVoiceLocale;
  return {
    enabled: record.enabled === true,
    defaultMode: mode,
    name: copyOrDefault(record.name, base.name, 60),
    role: copyOrDefault(record.role, base.role, 80),
    avatarUrl: text(record.avatarUrl, "") || null,
    aiAvatarId: text(record.aiAvatarId, "") || null,
    aiVoiceLocale: locale,
    showOnLeadScreen: record.showOnLeadScreen === true,
  };
}

function readHelper(value: unknown, expertTip: string): StepHelper {
  const record = asRecord(value);
  const missing = Object.keys(record).length === 0;
  const tip = (typeof record.text === "string" ? record.text : expertTip).trim().slice(0, 180);
  const avatar = asRecord(record.aiAvatar);
  const style: VoiceStyle = avatar.voiceStyle === "calm" || avatar.voiceStyle === "friendly" ? avatar.voiceStyle : "confident";
  const status: AvatarJobStatus = avatar.status === "queued" || avatar.status === "ready" || avatar.status === "provider_pending" ? avatar.status : "idle";
  const mode: HelperMode = record.mode === "text" || record.mode === "ai_avatar" || record.mode === "custom_video" ? record.mode : "inherit";
  const video = text(record.customVideoUrl, "") || null;
  const generated = text(avatar.videoUrl, "") || null;
  return {
    enabled: missing ? Boolean(tip || video || generated) : record.enabled !== false,
    mode,
    text: tip,
    customVideoUrl: video,
    customVideoPosterUrl: text(record.customVideoPosterUrl, "") || null,
    aiAvatar: {
      avatarId: text(avatar.avatarId, "") || null,
      script: (typeof avatar.script === "string" ? avatar.script : tip).trim().slice(0, 500),
      voiceStyle: style,
      status,
      videoUrl: generated,
    },
  };
}

export function disabledResult(language: SiteLanguage = "ru"): ResultPreview {
  const dict = getSiteDictionary(language);
  const langConfig = getSiteLanguageConfig(language);
  return {
    enabled: false,
    template: "financial_forecast",
    loader: { enabled: true, durationMs: 1300, steps: [...dict.calculatingSteps] },
    currency: { symbol: langConfig.defaultCurrency.symbol, position: langConfig.defaultCurrency.position, decimals: 0 },
    eyebrow: dict.resultEyebrow,
    defaultHeadline: "",
    defaultDescription: "",
    rules: [],
    kpis: [],
    table: null,
    matches: null,
    audit: null,
    lockBadgeText: dict.resultLockBadge,
    footnote: dict.resultFootnote,
    revealFullResultOnThankYou: false,
  };
}

function readResult(value: unknown, language: SiteLanguage = "ru"): ResultPreview {
  const record = asRecord(value);
  const base = disabledResult(language);
  if (Object.keys(record).length === 0) return base;
  const template: ResultTemplate =
    record.template === "estimate_breakdown" || record.template === "curated_match" || record.template === "diagnostic_audit" || record.template === "financial_forecast"
      ? record.template
      : "financial_forecast";
  const loader = asRecord(record.loader);
  const currency = asRecord(record.currency);
  const steps = Array.isArray(loader.steps) ? loader.steps.map((item) => text(item, "")).filter(Boolean).slice(0, 3) : [];
  const presetId = text(record.presetId, "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 40);
  return {
    enabled: record.enabled === true,
    template,
    ...(presetId ? { presetId } : {}),
    loader: {
      enabled: loader.enabled !== false,
      durationMs: Math.min(2500, Math.max(800, Math.round(number(loader.durationMs, 1300)))),
      steps: steps.length > 0 ? steps : base.loader.steps,
    },
    currency: {
      symbol: text(currency.symbol, base.currency.symbol).slice(0, 8),
      position: currency.position === "after" ? "after" : currency.position === "before" ? "before" : base.currency.position,
      decimals: Math.min(2, Math.max(0, Math.round(number(currency.decimals, 0)))),
    },
    eyebrow: text(record.eyebrow, base.eyebrow).slice(0, 40),
    defaultHeadline: text(record.defaultHeadline, "").slice(0, 180),
    defaultDescription: text(record.defaultDescription, "").slice(0, 280),
    rules: Array.isArray(record.rules) ? record.rules.map(readRule).filter((item): item is ResultRule => item !== null).slice(0, 8) : [],
    kpis: Array.isArray(record.kpis) ? record.kpis.map(readKpi).filter((item): item is ResultPreview["kpis"][number] => item !== null).slice(0, 3) : [],
    table: readTable(record.table),
    matches: readMatches(record.matches),
    audit: readAudit(record.audit),
    lockBadgeText: text(record.lockBadgeText, base.lockBadgeText).slice(0, 80),
    footnote: text(record.footnote, base.footnote).slice(0, 180),
    revealFullResultOnThankYou: record.revealFullResultOnThankYou === true,
    ...readSamples(record.sampleDefaults),
  };
}

function readSamples(value: unknown): { sampleDefaults: Record<string, number> } | Record<string, never> {
  const record = asRecord(value);
  const sampleDefaults: Record<string, number> = {};
  for (const [key, raw] of Object.entries(record)) {
    const name = key.toLowerCase().replace(/[^a-z0-9_]/g, "");
    const parsed = optionalNumber(raw);
    if (name && parsed !== undefined) sampleDefaults[name] = parsed;
  }
  return Object.keys(sampleDefaults).length > 0 ? { sampleDefaults } : {};
}

function readRule(value: unknown): ResultRule | null {
  const record = asRecord(value);
  const variable = text(record.variable, "").toLowerCase().replace(/[^a-z0-9_]/g, "");
  if (!variable) return null;
  const operator: CompareOp = record.operator === "lt" || record.operator === "lte" || record.operator === "gt" || record.operator === "gte" || record.operator === "eq" ? record.operator : "gte";
  const overrides = asRecord(record.overrideVariables);
  const overrideVariables: Record<string, number> = {};
  for (const [key, raw] of Object.entries(overrides)) {
    const name = key.toLowerCase().replace(/[^a-z0-9_]/g, "");
    const parsed = optionalNumber(raw);
    if (name && parsed !== undefined) overrideVariables[name] = parsed;
  }
  return {
    id: (text(record.id, "") || `r-${Math.random().toString(36).slice(2, 7)}`).slice(0, 40),
    variable,
    operator,
    value: number(record.value, 0),
    headline: text(record.headline, "").slice(0, 180),
    description: text(record.description, "").slice(0, 280),
    ...(text(record.eyebrow, "") ? { eyebrow: text(record.eyebrow, "").slice(0, 40) } : {}),
    ...(Object.keys(overrideVariables).length > 0 ? { overrideVariables } : {}),
  };
}

function readKpi(value: unknown): ResultPreview["kpis"][number] | null {
  const record = asRecord(value);
  const valueExpr = text(record.valueExpr, "");
  const label = text(record.label, "");
  if (!valueExpr || !label) return null;
  const format: ValueFormat = record.format === "percent" || record.format === "number" || record.format === "text" || record.format === "currency" ? record.format : "currency";
  return {
    id: (text(record.id, "") || `k-${Math.random().toString(36).slice(2, 7)}`).slice(0, 40),
    valueExpr: valueExpr.slice(0, 160),
    label: label.slice(0, 40),
    format,
    ...(record.accent === true ? { accent: true } : {}),
  };
}

function readTable(value: unknown): ResultPreview["table"] {
  const record = asRecord(value);
  const columns = Array.isArray(record.columns) ? record.columns.map(readColumn).filter((item): item is NonNullable<ReturnType<typeof readColumn>> => item !== null).slice(0, 4) : [];
  const rows = Array.isArray(record.rows) ? record.rows.map(readRow).filter((item): item is NonNullable<ReturnType<typeof readRow>> => item !== null).slice(0, 5) : [];
  if (columns.length < 2 || rows.length === 0) return null;
  return { columns, rows };
}

function readColumn(value: unknown) {
  const record = asRecord(value);
  const key = text(record.key, "").toLowerCase().replace(/[^a-z0-9_]/g, "");
  const label = text(record.label, "");
  if (!key || !label) return null;
  const format: ValueFormat = record.format === "percent" || record.format === "number" || record.format === "text" || record.format === "currency" ? record.format : "text";
  return { key, label: label.slice(0, 32), format, align: record.align === "right" ? "right" as const : "left" as const };
}

function readRow(value: unknown) {
  const record = asRecord(value);
  const cellsIn = asRecord(record.cells);
  const cells: Record<string, string> = {};
  for (const [key, raw] of Object.entries(cellsIn)) cells[key] = text(raw, "").slice(0, 160);
  if (Object.keys(cells).length === 0) return null;
  return { id: (text(record.id, "") || `row-${Math.random().toString(36).slice(2, 7)}`).slice(0, 40), cells, locked: record.locked === true };
}

function readMatches(value: unknown): ResultPreview["matches"] {
  const record = asRecord(value);
  const items = Array.isArray(record.items) ? record.items.map(readMatch).filter((item): item is NonNullable<ReturnType<typeof readMatch>> => item !== null).slice(0, 4) : [];
  if (items.length === 0) return null;
  return { badgeText: text(record.badgeText, "Подборка").slice(0, 80), items };
}

function readMatch(value: unknown) {
  const record = asRecord(value);
  const title = text(record.title, "");
  if (!title) return null;
  return {
    id: (text(record.id, "") || `m-${Math.random().toString(36).slice(2, 7)}`).slice(0, 40),
    title: title.slice(0, 80),
    subtitle: text(record.subtitle, "").slice(0, 80),
    priceExpr: text(record.priceExpr, "").slice(0, 160),
    metricText: text(record.metricText, "").slice(0, 80),
    imageUrl: text(record.imageUrl, "") || null,
    locked: record.locked === true,
  };
}

function readAudit(value: unknown): ResultPreview["audit"] {
  const record = asRecord(value);
  const insights = Array.isArray(record.insights) ? record.insights.map(readInsight).filter((item): item is NonNullable<ReturnType<typeof readInsight>> => item !== null).slice(0, 5) : [];
  if (!text(record.scoreExpr, "") && insights.length === 0) return null;
  return {
    scoreExpr: text(record.scoreExpr, "0").slice(0, 160),
    scoreLabel: text(record.scoreLabel, "Индекс").slice(0, 40),
    impactExpr: text(record.impactExpr, "").slice(0, 80),
    insights,
  };
}

function readInsight(value: unknown) {
  const record = asRecord(value);
  const title = text(record.title, "");
  if (!title) return null;
  return {
    id: (text(record.id, "") || `i-${Math.random().toString(36).slice(2, 7)}`).slice(0, 40),
    title: title.slice(0, 80),
    detail: text(record.detail, "").slice(0, 160),
    locked: record.locked === true,
  };
}

export function parseTheme(value: unknown): ThemeConfig {
  const record = asRecord(value);
  const preset: ThemePreset =
    record.preset === "light_minimal" || record.preset === "editorial_warm" || record.preset === "dark_premium"
      ? record.preset
      : "dark_premium";
  const base = defaultTheme(preset);
  const accent = text(record.accentColor, base.accentColor);
  return {
    preset,
    accentColor: /^#[0-9a-fA-F]{6}$/.test(accent) ? accent : base.accentColor,
    fontFamily: text(record.fontFamily, base.fontFamily).slice(0, 40),
    borderRadius: Math.min(28, Math.max(0, number(record.borderRadius, base.borderRadius))),
    logoUrl: text(record.logoUrl, ""),
  };
}

export function parseAnalytics(value: unknown): AnalyticsConfig {
  const record = asRecord(value);
  return {
    metaPixelId: text(record.metaPixelId, "").slice(0, 40),
    ga4Id: text(record.ga4Id, "").slice(0, 40),
    yandexMetrikaId: text(record.yandexMetrikaId, "").slice(0, 20),
    tiktokPixelId: text(record.tiktokPixelId, "").slice(0, 40),
    headCode: readCustomCode(record.headCode),
    customHeadCode: readCustomCode(record.customHeadCode),
    customFooterCode: readCustomCode(record.customFooterCode),
    syncLeads: record.syncLeads !== false,
    whatsapp: text(record.whatsapp, "").slice(0, 20),
    telegram: text(record.telegram, "").slice(0, 40),
  };
}

function readCustomCode(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, MAX_CUSTOM_CODE_LENGTH) : "";
}

function optionalCustomCode<K extends "customHeadCode" | "customFooterCode">(
  key: K,
  value: unknown,
): Partial<Record<K, string>> {
  const code = readCustomCode(value);
  return code ? ({ [key]: code } as Partial<Record<K, string>>) : {};
}

export function parseSeo(value: unknown, title = ""): SeoConfig {
  const record = asRecord(value);
  return {
    title: text(record.title, title).slice(0, 80),
    description: text(record.description, "").slice(0, 180),
    ogImageUrl: text(record.ogImageUrl, ""),
    faviconUrl: text(record.faviconUrl, ""),
  };
}

function readFooter(value: unknown, language: SiteLanguage = "ru"): QuizFooterConfig {
  const record = asRecord(value);
  const links = Array.isArray(record.links)
    ? record.links.map((item) => readFooterLink(item, language)).filter((item): item is QuizFooterLink => item !== null).slice(0, 12)
    : [];
  return {
    enabled: record.enabled === true,
    companyName: text(record.companyName, "").slice(0, 120),
    legalDetails: text(record.legalDetails, "").slice(0, 240),
    contactInfo: text(record.contactInfo, "").slice(0, 240),
    disclaimer: text(record.disclaimer, "").slice(0, 400),
    links,
  };
}

function readFooterLink(value: unknown, language: SiteLanguage = "ru"): QuizFooterLink | null {
  const dict = getSiteDictionary(language);
  const record = asRecord(value);
  const label = text(record.label, "").slice(0, 80);
  const url = text(record.url, "").slice(0, 400);
  const content = text(record.content, "").slice(0, 8000);
  if (!label && !url && !content) return null;
  return {
    id: (text(record.id, "") || `doc-${Math.random().toString(36).slice(2, 8)}`).slice(0, 40),
    label: label || dict.footerDocumentFallbackLabel,
    mode: record.mode === "url" ? "url" : "modal",
    url,
    content,
  };
}

function asRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown, fallback: string) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function number(value: unknown, fallback: number) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
