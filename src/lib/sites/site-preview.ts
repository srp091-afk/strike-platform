import { normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import type { HeroContrastMode, QuizSchema, ThemeConfig, ThemePreset } from "@/lib/sites/quiz-schema";

export type SiteCardPreview = {
  language: SiteLanguage;
  preset: ThemePreset;
  accentColor: string;
  backgroundImageUrl: string | null;
  headline: string;
  brandName: string;
  heroContrastMode: HeroContrastMode;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function presetOf(value: unknown): ThemePreset {
  return value === "light_minimal" || value === "editorial_warm" ? value : "dark_premium";
}

export function readCardPreview(row: Record<string, unknown>, title: string, siteType: string): SiteCardPreview {
  const theme = record(row.theme_config);
  const preset = presetOf(theme.preset);
  const accentColor = text(theme.accentColor) || "#cf0234";
  if (siteType === "quiz") {
    const schema = record(row.published_schema ?? row.draft_schema);
    const start = record(schema.startScreen);
    const media = record(start.media);
    const brand = record(start.brand);
    const mode: HeroContrastMode = start.heroContrastMode === "dark" || start.heroContrastMode === "light" ? start.heroContrastMode : "theme";
    return {
      language: normalizeSiteLanguage(schema.language),
      preset,
      accentColor,
      backgroundImageUrl: media.type === "image" ? text(media.url) || null : null,
      headline: text(start.headline) || title,
      brandName: text(brand.name),
      heroContrastMode: mode,
    };
  }
  const doc = record(row.bullets);
  const docPreset = doc.preset === "dark_premium" || doc.preset === "light_minimal" || doc.preset === "editorial_warm" ? doc.preset : undefined;
  const sections = Array.isArray(doc.sections) ? doc.sections : [];
  const hero = record(sections.find((item) => record(item).type === "hero") ?? sections[0]);
  const content = record(hero.content);
  return {
    language: normalizeSiteLanguage(doc.language),
    preset: theme.preset ? preset : (docPreset ?? preset),
    accentColor: text(record(doc.theme).accent) || accentColor,
    backgroundImageUrl: text(row.image_url) || text(content.imageUrl) || null,
    headline: text(content.headline) || title,
    brandName: title,
    heroContrastMode: "theme",
  };
}

export function previewFromQuiz(theme: ThemeConfig, schema: QuizSchema, title: string): SiteCardPreview {
  const image = schema.startScreen.media.type === "image" ? schema.startScreen.media.url : null;
  return {
    language: normalizeSiteLanguage(schema.language),
    preset: theme.preset,
    accentColor: theme.accentColor || "#cf0234",
    backgroundImageUrl: image,
    headline: schema.startScreen.headline || title,
    brandName: schema.startScreen.brand.name ?? "",
    heroContrastMode: schema.startScreen.heroContrastMode,
  };
}
