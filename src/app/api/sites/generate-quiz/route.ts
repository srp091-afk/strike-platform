import { connection } from "next/server";

import { getEffectiveUserId } from "@/lib/account-context";
import { getOpenAI } from "@/lib/openai";
import { prepareHeroImage, storeHeroImage } from "@/lib/sites/generate-hero-image";
import { formatQuizMicroText, getSiteDictionary, getSiteLanguageConfig, normalizeSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";
import { repairGeneratedPreview } from "@/lib/sites/quiz-calculator";
import { polishGeneratedQuiz, stripMarkers } from "@/lib/sites/quiz-polish";
import { defaultConsultant, parseQuizSchema, type QuizSchema, type ThemePreset } from "@/lib/sites/quiz-schema";
import { createQuizSite, saveQuizDraft } from "@/lib/sites/store";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 180;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "subtitle", "startScreen", "steps", "calculator", "leadScreen", "thankYouScreen", "giftsConfig", "resultPreview", "consultant"],
  properties: {
    title: { type: "string" },
    subtitle: { type: "string" },
    seoTitle: { type: "string" },
    seoDescription: { type: "string" },
    startScreen: { type: "object", additionalProperties: true },
    giftsConfig: { type: "object", additionalProperties: true },
    steps: { type: "array", items: { type: "object", additionalProperties: true } },
    calculator: { type: "object", additionalProperties: true },
    leadScreen: { type: "object", additionalProperties: true },
    calculatingScreen: { type: "object", additionalProperties: true },
    thankYouScreen: { type: "object", additionalProperties: true },
    resultPreview: { type: "object", additionalProperties: true },
    consultant: { type: "object", additionalProperties: true },
  },
} as const;

function buildQuizGeneratorPrompt(language: SiteLanguage): string {
  const langConfig = getSiteLanguageConfig(language);
  const dict = getSiteDictionary(language);
  const isRu = language === "ru";

  const languageRule = isRu
    ? "Язык — русский. Пиши живым, естественным русским маркетинговым языком."
    : [
        `LANGUAGE REQUIREMENT (STRICT): Generate EVERY single user-facing string natively in ${langConfig.englishName} (${langConfig.nativeName}). Write like a senior native ${langConfig.englishName} direct-response copywriter (natural idioms, compelling CTAs, zero literal translations, and ZERO Russian text anywhere).`,
        langConfig.dir === "rtl"
          ? `RTL & Script: Use clean Modern Standard ${langConfig.englishName} suitable for RTL UI and preserve ==...== markers cleanly.`
          : "",
      ]
        .filter(Boolean)
        .join(" ");

  const currencyRule = isRu
    ? "Валюта строго по нише: $ и position before для USD, Бали, Дубая и США; ₸ after для тенге, Алматы и Астаны; € after для евро и Европы; ₽ after для русскоязычных сумм в млн или тыс без иностранной валюты. Не ставь $ в квиз про авто или ремонт в России."
    : `Currency strictly matching the prompt's geography or target language default (${langConfig.defaultCurrency.symbol}, position: ${langConfig.defaultCurrency.position}).`;

  return [
    "Ты проектируешь квиз для прямого отклика. Пиши коротко и конкретно, без клише вроде «уникальные решения» и «лидеры рынка».",
    "4–6 вопросов. Каждый квалифицирует: бюджет, срок, параметры, цель. У варианта 3–5 конкретных ответов.",
    languageRule,
    "Верни JSON со startScreen, giftsConfig, steps, calculator, leadScreen, calculatingScreen, thankYouScreen, resultPreview, title, subtitle, seoTitle, seoDescription.",
    "seoTitle: SEO-заголовок до 60 символов на целевом языке. seoDescription: SEO-описание до 160 символов на целевом языке.",
    "startScreen.layout: всегда cinematic_hero, для любой ниши, включая B2B, маркетинг и аудит. swiss_minimal не выбирай.",
    "startScreen.eyebrow.text: точный нишевый тег из 3–5 слов на целевом языке. trustBadge.primaryText: короткий реалистичный факт-заглушка на целевом языке.",
    "startScreen.trustBadgeVariant: avatars или rating для B2C (люди, авто, клиника, ремонт, жильё); brands или dot для B2B (аудит, агентство, SaaS). startScreen.trustBadgePosition: below_cta. trustBadge.secondaryText: короткая вторая строка до 40 символов на целевом языке. trustBadgeRating: «4.9», если variant rating.",
    "startScreen.headline — это оффер прямого отклика: обещание результата, расчёта или подборки на целевом языке. Это НЕ вопрос анкеты.",
    "Запрещено заканчивать headline знаком ? и запрещено повторять формулировку первого вопроса.",
    isRu
      ? "Пример маркетинга: «Узнайте прогноз лидов и CPL для вашего бизнеса ==за 45 секунд==». Пример ремонта: «Рассчитайте точную смету ремонта под ключ ==за 1 минуту==»."
      : `Wrap strictly 1–3 high-impact words (max 24 chars) inside ==...== in ${langConfig.englishName} (e.g. ==in 45 seconds== translated naturally to ${langConfig.englishName}). Never wrap the entire headline.`,
    "title: короткое имя проекта, 2–4 слова на целевом языке, без == и без **. startScreen.brand.name: название студии из 2–3 слов, не копия заголовка.",
    "subheadline.text: 1–2 прямых предложения на целевом языке без шаблонных фраз «ответьте на несколько вопросов». bullets.items: ровно 4 коротких пункта на целевом языке, цифры оберни в **двойные звёздочки**, bullets.show true, layout auto.",
    `ctaText: глагол результата на целевом языке (например «${dict.startCta}» или аналогичный сильный CTA). ctaAnimation: всегда sheen. ctaMicroText: { show: true, text: «${formatQuizMicroText(4, language)}» } (подставь реальное число шагов).`,
    "media: { type: none, url: null, overlayOpacity: 60, focalPoint: center }. highlightStyle: badge.",
    `giftsConfig: showOnStart, showInProgress и showOnThankYou true, sectionLabel «${dict.bonusSectionLabel}», один item type file без fileUrl. title и actionLabel («${dict.downloadFile}») — на целевом языке под нишу.`,
    "step.type: single_choice | multi_choice | image_cards | range_slider | text_input | file | date.",
    "У single_choice и image_cards поле options: { id, label, description, imageUrl, nextStepId, priceImpact, numericValue }.",
    "Для бюджета, площади, срока и масштаба задай step.variableKey латиницей (budget, area, ad_spend) и numericValue или defaultNumericValue в валюте ниши.",
    "resultPreview.enabled true. template: financial_forecast для инвестиций, недвижимости и маркетинга; estimate_breakdown для ремонта, стройки и клиник; curated_match для подбора авто и жилья; diagnostic_audit для B2B-аудита и консалтинга.",
    currencyRule,
    `kpis, table.rows, matches.items (title, subtitle, priceExpr) и audit.insights заполняй только фактами этой ниши на целевом языке. Для curated_match badgeText с {{match_count}} на целевом языке.`,
    `Собери 3 KPI с формулами от =переменная, таблицу или подборку из 3 строк: первая locked false, вторая и третья locked true. lockBadgeText («${dict.resultLockBadge}») и footnote («${dict.resultFootnote}») на целевом языке. 1–2 rules: если budget больше порога, смени headline и overrideVariables.`,
    "Формулы только из чисел, скобок, + - * /, имён переменных и функций round floor ceil min max. Без текста внутри формулы.",
    `leadScreen.headline, subheadline, privacyText, ctaText — всё на целевом языке (${langConfig.englishName}). ctaText: нейтральная фраза без упоминания конкретного мессенджера (например «${dict.blankLeadCta}»).`,
    `calculatingScreen: { enabled: false, durationMs: 2500, title: «${dict.calculatingTitle}», steps: ровно 3 короткие фразы под нишу на целевом языке, без точки }.`,
    `consultant.enabled true. defaultMode text. name — реалистичное имя эксперта для культуры целевого языка (${langConfig.englishName}), role — конкретная должность на целевом языке. aiAvatarId: alexei, mark, ivan, elena, anna или maria. showOnLeadScreen false.`,
    `У каждого шага helper: { enabled: true, mode: inherit, text, customVideoUrl: null }. helper.text — живая реплика от первого лица от имени role консультанта на целевом языке (${langConfig.englishName}).`,
    "helper.text: ровно 1–2 практических предложения, 100–155 символов и не больше 180. Польза или снятие страха, одну цифру или суть оберни в **двойные звёздочки**. Без канцеляризмов.",
    "privacyText и thankYouScreen (headline, subheadline) — естественно и нативно на целевом языке.",
  ].join("\n");
}

export async function POST(request: Request) {
  await connection();
  try {
    const body = (await request.json()) as {
      prompt?: string;
      agentId?: string | null;
      preset?: ThemePreset;
      subdomain?: string;
      language?: string;
    };
    const prompt = body.prompt?.trim() ?? "";
    if (prompt.length < 8) return Response.json({ error: "Опишите нишу хотя бы одним предложением." }, { status: 400 });
    const language = normalizeSiteLanguage(body.language);
    const userId = await getEffectiveUserId();
    const agent = body.agentId ? await loadAgent(userId, body.agentId) : null;
    const preset = body.preset === "light_minimal" || body.preset === "editorial_warm" ? body.preset : "dark_premium";
    const heroPromise = prepareHeroImage({ nichePrompt: prompt, theme: preset, layout: "cinematic_hero" }).catch((error: unknown) => {
      console.error("[generate-quiz] фон не собрался", error instanceof Error ? error.message : error);
      return null;
    });
    const completion = await getOpenAI().chat.completions.create({
      model: language === "ru" ? "gpt-4o-mini" : "gpt-4o",
      temperature: 0.4,
      messages: [
        {
          role: "system",
          content: buildQuizGeneratorPrompt(language),
        },
        {
          role: "user",
          content: `${prompt}${agent ? `\n\nAgent "${agent.name}". Role: ${agent.prompt}` : ""}`,
        },
      ],
      response_format: { type: "json_schema", json_schema: { name: "quiz", strict: false, schema: SCHEMA } },
    });
    const raw = completion.choices[0]?.message?.content;
    if (!raw) return Response.json({ error: "Модель ничего не вернула." }, { status: 502 });
    let payload: { title?: string; subtitle?: string; seoTitle?: string; seoDescription?: string; steps?: unknown } = {};
    try {
      payload = JSON.parse(raw) as { title?: string; subtitle?: string; seoTitle?: string; seoDescription?: string; steps?: unknown };
    } catch (parseError) {
      console.error("generate-quiz: не удалось разобрать JSON модели", parseError);
    }
    const generated = payload;
    const parsed = parseQuizSchema(payload, language);
    const polished = polishGeneratedQuiz(
      repairGeneratedPreview(withConsultant(parsed, language), prompt, language),
      prompt,
      generated.title ?? "",
      language,
    );
    polished.schema.startScreen.ctaAnimation = "sheen";
    polished.schema.language = language;
    if (polished.replacedSteps) {
      console.error("generate-quiz: шаги модели не подошли, собран нишевый сценарий", { prompt: prompt.slice(0, 180), rawSteps: Array.isArray(generated.steps) ? generated.steps.length : 0 });
    }
    const cleanTitle = stripMarkers(polished.title) || getSiteDictionary(language).blankQuizTitle;
    const cleanSubtitle = stripMarkers(generated.subtitle?.trim() || "");
    const site = await createQuizSite({
      title: cleanTitle,
      subtitle: cleanSubtitle,
      prompt,
      schema: polished.schema,
      preset,
      agentId: agent?.id ?? null,
      subdomain: body.subdomain || polished.subdomainSeed,
      language,
      seo: {
        title: stripMarkers(generated.seoTitle?.trim() || cleanTitle).slice(0, 80),
        description: stripMarkers(generated.seoDescription?.trim() || cleanSubtitle).slice(0, 180),
      },
    });
    const heroFile = await Promise.race([
      heroPromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 100_000)),
    ]);
    if (heroFile) {
      try {
        const url = await storeHeroImage(userId, site.id, heroFile);
        if (url) {
          await saveQuizDraft(site.id, {
            draft: {
              ...polished.schema,
              startScreen: {
                ...polished.schema.startScreen,
                layout: "cinematic_hero",
                media: { type: "image", url, overlayOpacity: 62, focalPoint: "right" },
              },
            },
          });
        }
      } catch (heroError) {
        console.error("[generate-quiz] фон не сохранился", heroError instanceof Error ? heroError.message : heroError);
      }
    }
    return Response.json({ id: site.id });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось собрать квиз." }, { status: 500 });
  }
}

function withConsultant(schema: QuizSchema, language: SiteLanguage): QuizSchema {
  const base = defaultConsultant(true, language);
  const consultant = { ...base, ...schema.consultant, enabled: true };
  if (!consultant.name.trim()) consultant.name = base.name;
  return {
    ...schema,
    language,
    consultant,
    steps: schema.steps.map((step) => {
      const tip = step.helper.text.trim();
      return {
        ...step,
        expertTip: tip.slice(0, 180) || step.expertTip,
        helper: {
          ...step.helper,
          enabled: Boolean(tip),
          text: tip,
          aiAvatar: { ...step.helper.aiAvatar, script: step.helper.aiAvatar.script || tip },
        },
      };
    }),
  };
}

async function loadAgent(userId: string, agentId: string) {
  const admin = createSupabaseAdminClient();
  const { data } = await admin.from("agents").select("id, name, system_prompt").eq("id", agentId).eq("user_id", userId).maybeSingle();
  if (!data) return null;
  return { id: String(data.id), name: String(data.name ?? "Агент"), prompt: String(data.system_prompt ?? "").slice(0, 1200) };
}
