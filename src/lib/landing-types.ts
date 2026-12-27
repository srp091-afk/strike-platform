import type { SiteCrmConfig } from "@/lib/crm/site-routing";
import { normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import type { SiteCardPreview } from "@/lib/sites/site-preview";

export type LandingThemePreset = "dark_premium" | "light_minimal" | "editorial_warm";

export const LANDING_SECTION_TYPES = [
  "hero",
  "benefits",
  "services",
  "portfolio",
  "catalog",
  "reviews",
  "faq",
  "steps",
  "stats",
  "cta",
] as const;

export type LandingSectionType = (typeof LANDING_SECTION_TYPES)[number];

export type LandingItem = {
  title: string;
  text: string;
  meta: string;
  imageUrl?: string;
};

export type LandingSectionContent = {
  eyebrow: string;
  headline: string;
  text: string;
  primaryCta: string;
  secondaryCta: string;
  imageUrl?: string;
  items: LandingItem[];
};

export type LandingSection = {
  type: LandingSectionType;
  content: LandingSectionContent;
};

export type LandingTheme = {
  accent: string;
  background: string;
  foreground: string;
};

export type LandingDocument = {
  language?: SiteLanguage;
  preset?: LandingThemePreset;
  prompt: string;
  status: "draft" | "published";
  theme: LandingTheme;
  sections: LandingSection[];
};

export type LandingRecord = {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  imageUrl: string | null;
  agentId: string | null;
  agentName: string | null;
  captureMode: "chat" | "quiz";
  welcomeMessage: string;
  successMessage: string;
  crmConfig: SiteCrmConfig;
  document: LandingDocument;
  createdAt: string;
};

/** Lightweight list card — no document / welcome payloads. */
export type LandingListItem = {
  id: string;
  title: string;
  subtitle: string;
  createdAt: string;
  agentName: string | null;
  status: "draft" | "published" | "paused";
  siteType: "quiz" | "landing" | "multipage" | "store" | "bio";
  subdomain: string | null;
  slug: string;
  views: number;
  leads: number;
  preview?: SiteCardPreview;
};

export const EMPTY_CONTENT: LandingSectionContent = {
  eyebrow: "",
  headline: "",
  text: "",
  primaryCta: "",
  secondaryCta: "",
  items: [],
};

export function normalizeLandingPreset(value: unknown): LandingThemePreset {
  if (value === "light_minimal" || value === "editorial_warm" || value === "dark_premium") return value;
  return "light_minimal";
}

export function landingPaletteForPreset(preset: LandingThemePreset): LandingTheme {
  if (preset === "dark_premium") {
    return { accent: "#CF0234", background: "#0B0B0E", foreground: "#F4F4F5" };
  }
  if (preset === "editorial_warm") {
    return { accent: "#8C6239", background: "#F5F2EB", foreground: "#1C1917" };
  }
  return { accent: "#E11D48", background: "#FAFAFA", foreground: "#18181B" };
}

export function isDarkHexColor(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum < 0.42;
}

/** Приводит цвета лендинга в строгое соответствие выбранному ThemePreset, сохраняя удачный акцент модели. */
export function resolveLandingTheme(preset: LandingThemePreset | undefined, rawTheme?: Partial<LandingTheme>): LandingTheme {
  if (!preset) {
    return {
      accent: hexColor(rawTheme?.accent, "#E11D48"),
      background: hexColor(rawTheme?.background, "#F8FAFC"),
      foreground: hexColor(rawTheme?.foreground, "#09090B"),
    };
  }
  const base = landingPaletteForPreset(preset);
  const rawAccent = hexColor(rawTheme?.accent, base.accent);
  // На тёмной теме акцент не должен быть чёрным/слишком тёмным; на светлой — не белым.
  const accentUsable =
    preset === "dark_premium" ? !isDarkHexColor(rawAccent) || /^#cf0234$/i.test(rawAccent) : isDarkHexColor(rawAccent) || preset === "editorial_warm";
  return {
    accent: accentUsable ? rawAccent : base.accent,
    background: base.background,
    foreground: base.foreground,
  };
}

export function emptyDocument(prompt = "", language: SiteLanguage = "ru", preset?: LandingThemePreset): LandingDocument {
  return {
    language,
    ...(preset ? { preset } : {}),
    prompt,
    status: "draft",
    theme: preset ? landingPaletteForPreset(preset) : { accent: "#E11D48", background: "#F8FAFC", foreground: "#09090B" },
    sections: [],
  };
}

export function readDocument(value: unknown): LandingDocument {
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptyDocument();
  const record = value as Record<string, unknown>;
  const theme = record.theme;
  const themeRecord = theme && typeof theme === "object" ? (theme as Record<string, unknown>) : {};
  const sections = Array.isArray(record.sections) ? record.sections.flatMap(readSection) : [];
  const preset =
    record.preset === "dark_premium" || record.preset === "light_minimal" || record.preset === "editorial_warm"
      ? record.preset
      : undefined;

  return {
    language: normalizeSiteLanguage(record.language),
    ...(preset ? { preset } : {}),
    prompt: typeof record.prompt === "string" ? record.prompt : "",
    status: record.status === "published" ? "published" : "draft",
    theme: {
      accent: hexColor(themeRecord.accent, "#E11D48"),
      background: hexColor(themeRecord.background, "#F8FAFC"),
      foreground: hexColor(themeRecord.foreground, "#09090B"),
    },
    sections,
  };
}

function readSection(value: unknown): LandingSection[] {
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const type = LANDING_SECTION_TYPES.find((item) => item === record.type);
  if (!type) return [];
  return [{ type, content: readContent(record.content) }];
}

function readContent(value: unknown): LandingSection["content"] {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const items = Array.isArray(record.items) ? record.items.flatMap(readItem) : [];
  const imageUrl = readString(record.imageUrl);
  return {
    eyebrow: readString(record.eyebrow),
    headline: readString(record.headline),
    text: readString(record.text),
    primaryCta: readString(record.primaryCta),
    secondaryCta: readString(record.secondaryCta),
    ...(imageUrl ? { imageUrl } : {}),
    items,
  };
}

function readItem(value: unknown): LandingItem[] {
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const imageUrl = readString(record.imageUrl);
  return [
    {
      title: readString(record.title),
      text: readString(record.text),
      meta: readString(record.meta),
      ...(imageUrl ? { imageUrl } : {}),
    },
  ];
}

function readString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function hexColor(value: unknown, fallback: string) {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
}

export function isSectionType(value: string): value is LandingSectionType {
  return LANDING_SECTION_TYPES.some((type) => type === value);
}
