import { normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import type { SiteCardPreview } from "@/lib/sites/site-preview";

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
};

export type LandingSectionContent = {
  eyebrow: string;
  headline: string;
  text: string;
  primaryCta: string;
  secondaryCta: string;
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

export function emptyDocument(prompt = "", language: SiteLanguage = "ru"): LandingDocument {
  return {
    language,
    prompt,
    status: "draft",
    theme: { accent: "#E11D48", background: "#F8FAFC", foreground: "#09090B" },
    sections: [],
  };
}

export function readDocument(value: unknown): LandingDocument {
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptyDocument();
  const record = value as Record<string, unknown>;
  const theme = record.theme;
  const themeRecord = theme && typeof theme === "object" ? (theme as Record<string, unknown>) : {};
  const sections = Array.isArray(record.sections) ? record.sections.flatMap(readSection) : [];

  return {
    language: normalizeSiteLanguage(record.language),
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
  return {
    eyebrow: readString(record.eyebrow),
    headline: readString(record.headline),
    text: readString(record.text),
    primaryCta: readString(record.primaryCta),
    secondaryCta: readString(record.secondaryCta),
    items,
  };
}

function readItem(value: unknown): LandingItem[] {
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  return [{ title: readString(record.title), text: readString(record.text), meta: readString(record.meta) }];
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
