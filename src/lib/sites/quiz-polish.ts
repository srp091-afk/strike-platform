import { detectCurrency } from "@/lib/sites/currency";
import { formatQuestionCount, formatQuizMicroText, getSiteDictionary, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import type { QuizSchema, QuizStep, StartBullet } from "@/lib/sites/quiz-schema";

const ACCENT_WORDS = 3;
const ACCENT_CHARS = 24;

const CYRILLIC_MAP: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
  и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya", є: "ye", і: "i", ї: "yi", ґ: "g",
};

export function stripMarkers(value: string) {
  return value.replace(/==/g, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
}

export { detectCurrency } from "@/lib/sites/currency";

export function slugifySeed(value: string, fallback = "quiz"): string {
  const normalized = stripMarkers(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split("")
    .map((char) => CYRILLIC_MAP[char] ?? char)
    .join("");
  const slug = normalized
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return slug || fallback;
}

export function tightenHeadline(value: string) {
  const trimmed = value.trim();
  if (trimmed.includes("==") && !/^==[^=]+==$/.test(trimmed)) return clampAccent(trimmed);
  const inner = trimmed.replace(/^==/, "").replace(/==$/, "").trim();
  const words = inner.split(/\s+/).filter(Boolean);
  if (words.length <= 3) return words.join(" ");
  const digit = words.findIndex((word) => /\d/.test(word));
  const start = digit > 0 ? digit - 1 : Math.max(1, words.length - 3);
  return clampAccent(`${words.slice(0, start).join(" ")} ==${words.slice(start).join(" ")}==`);
}

/** Ограничивает AI-акцент внутри == == до 1–3 слов / 24 символов, не удаляя остальные слова заголовка. */
export function clampAccent(value: string) {
  return value.replace(/==([^=]+)==/g, (_, raw: string) => {
    const allWords = String(raw).replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
    if (allWords.length === 0) return "";
    const kept: string[] = [];
    for (const word of allWords) {
      if (kept.length >= ACCENT_WORDS) break;
      const candidate = kept.length === 0 ? word : `${kept.join(" ")} ${word}`;
      if (kept.length > 0 && candidate.length > ACCENT_CHARS) break;
      kept.push(word);
    }
    const rest = allWords.slice(kept.length);
    return rest.length > 0 ? `==${kept.join(" ")}== ${rest.join(" ")}` : `==${kept.join(" ")}==`;
  });
}

/** Проверяет, что заголовок не является вопросом анкеты. */
export function isQuestionHeadline(headline: string, firstQuestion = "") {
  const plain = stripMarkers(headline).replace(/\s+/g, " ").trim();
  if (!plain || /\?\s*$/.test(plain)) return true;
  const offer = plain.toLowerCase().replace(/[?!.…]+$/g, "").trim();
  const question = stripMarkers(firstQuestion).replace(/\s+/g, " ").trim().toLowerCase().replace(/[?!.…]+$/g, "").trim();
  return Boolean(question) && offer === question;
}

export function questionPhrase(count: number, language: SiteLanguage = "ru") {
  return formatQuestionCount(count, language);
}

/** Безопасная техническая нормализация квиза без подмены нишевого контента модели. */
export function polishGeneratedQuiz(
  schema: QuizSchema,
  prompt: string,
  rawTitle = "",
  language?: SiteLanguage,
): { schema: QuizSchema; title: string; subdomainSeed: string; replacedSteps: boolean } {
  const lang = normalizeSiteLanguage(language ?? schema.language);
  const dict = getSiteDictionary(lang);
  const steps: QuizStep[] = schema.steps.map((item, order) => ({ ...item, order }));
  const moneySource = `${prompt}\n${steps.map((step) => `${step.title} ${step.options.map((option) => option.label).join(" ")}`).join("\n")}`;
  const money = detectCurrency(moneySource, lang);
  const trustMeta = generatedTrust(prompt, lang);

  const rawHeadline = schema.startScreen.headline.trim().replace(/\?+$/, "").trim();
  const headline = rawHeadline ? tightenHeadline(rawHeadline) : clampAccent(dict.blankQuizTitle);

  const sub = schema.startScreen.subheadline.text.trim() || dict.blankSubheadline;
  const bullets: StartBullet[] = schema.startScreen.bullets.items.length > 0
    ? schema.startScreen.bullets.items.slice(0, 6)
    : dict.blankBullets.map((text, index) => ({ id: `b${index + 1}`, text, icon: "check" }));

  const cleanTitle =
    stripMarkers(rawTitle).split(/\s+/).filter(Boolean).slice(0, 5).join(" ") ||
    stripMarkers(headline).split(/\s+/).filter(Boolean).slice(0, 4).join(" ") ||
    dict.blankQuizTitle;
  const brand = shortBrand(schema.startScreen.brand.name, headline, cleanTitle.split(/\s+/).slice(0, 2).join(" ") || cleanTitle);

  return {
    replacedSteps: false,
    title: cleanTitle.slice(0, 80),
    subdomainSeed: slugifySeed(cleanTitle, "quiz"),
    schema: {
      ...schema,
      language: lang,
      steps,
      startScreen: {
        ...schema.startScreen,
        layout: schema.startScreen.layout || "cinematic_hero",
        headline,
        highlightStyle: "badge",
        brand: { ...schema.startScreen.brand, show: true, name: brand },
        subheadline: { show: true, text: sub },
        bullets: { ...schema.startScreen.bullets, show: true, layout: "auto", items: bullets },
        ctaText: schema.startScreen.ctaText.trim() || dict.startCta,
        ctaAnimation: "sheen",
        ctaMicroText: { show: true, text: formatQuizMicroText(steps.length, lang) },
        trustBadge: {
          ...schema.startScreen.trustBadge,
          show: true,
          primaryText: schema.startScreen.trustBadge.primaryText || dict.trustNoObligation,
          secondaryText: schema.startScreen.trustBadge.secondaryText || trustMeta.secondary,
        },
        trustBadgeVariant: trustMeta.variant,
        trustBadgePosition: "below_cta",
        trustBadgeRating: schema.startScreen.trustBadgeRating || "4.9",
      },
      calculator: { ...schema.calculator, currency: money.symbol },
      resultPreview: {
        ...schema.resultPreview,
        currency: { ...schema.resultPreview.currency, symbol: money.symbol, position: money.position },
      },
    },
  };
}

function shortBrand(name: string | undefined, headline: string, fallback: string) {
  const clean = stripMarkers(name || "");
  const words = clean.split(/\s+/).filter(Boolean);
  if (!clean || words.length > 3 || clean === stripMarkers(headline)) {
    return fallback.split(/\s+/).slice(0, 3).join(" ");
  }
  return words.slice(0, 3).join(" ");
}

function generatedTrust(prompt: string, language: SiteLanguage = "ru"): { variant: "avatars" | "brands" | "rating" | "dot"; secondary: string } {
  const dict = getSiteDictionary(language);
  const text = prompt.toLowerCase();
  const b2b = /аудит|агентств|b2b|консалт|saas|маркетинг|лид|реклам|audit|agency|marketing|consult|lead/i.test(text);
  if (b2b) return { variant: /бренд|логотип|клиент|brand|logo|client/i.test(text) ? "brands" : "dot", secondary: dict.trustSecondaryB2B };
  if (/отзыв|рейтинг|google|клиник|стомат|медицин|review|rating|clinic|dental/i.test(text)) return { variant: "rating", secondary: dict.trustSecondaryRating };
  return { variant: "avatars", secondary: dict.trustSecondaryDefault };
}
