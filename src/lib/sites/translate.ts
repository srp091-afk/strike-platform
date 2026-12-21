import type { LandingRecord } from "@/lib/landing-types";
import { getSiteLanguageConfig, replaceMicroQuestionCount, type SiteLanguage } from "@/lib/sites/i18n";
import { parseQuizSchema, type QuizSchema, type SeoConfig } from "@/lib/sites/quiz-schema";

const INVARIANT_CHANNEL_LABELS = new Set(["whatsapp", "telegram", "viber", "wechat", "line"]);

function isFormulaValue(value: string): boolean {
  const raw = value.trim();
  if (!raw) return false;
  if (raw.startsWith("=")) return true;
  if (raw.includes("{{")) return false;
  return /^[0-9a-z_+\-*/().,\s]+$/i.test(raw) && (/[+\-*/()]/.test(raw) || /^[a-z_][a-z0-9_]*$/i.test(raw) || /^-?\d/.test(raw));
}

function addIfText(map: Record<string, string>, key: string, value: string | undefined | null) {
  if (typeof value !== "string") return;
  const trimmed = value.replace(/\r\n?/g, "\n").trim();
  if (!trimmed) return;
  map[key] = trimmed;
}

function extractTokens(value: string): string[] {
  const doubleMustache = value.match(/\{\{\s*[^{}]+\s*\}\}/g) ?? [];
  const channelTokens = value.match(/\{channel\}/g) ?? [];
  return [...doubleMustache.map((item) => item.replace(/\s+/g, "")), ...channelTokens].sort();
}

export function extractQuizTranslatableFields(input: {
  title: string;
  subtitle?: string;
  seo: SeoConfig;
  draft: QuizSchema;
}): Record<string, string> {
  const map: Record<string, string> = {};
  const { draft, seo } = input;

  addIfText(map, "title", input.title);
  addIfText(map, "subtitle", input.subtitle);
  addIfText(map, "seo.title", seo.title);
  addIfText(map, "seo.description", seo.description);

  addIfText(map, "startScreen.eyebrow", draft.startScreen.eyebrow.text);
  addIfText(map, "startScreen.trustBadge.primaryText", draft.startScreen.trustBadge.primaryText);
  addIfText(map, "startScreen.trustBadge.secondaryText", draft.startScreen.trustBadge.secondaryText);
  addIfText(map, "startScreen.headline", draft.startScreen.headline);
  addIfText(map, "startScreen.subheadline", draft.startScreen.subheadline.text);
  addIfText(map, "startScreen.ctaText", draft.startScreen.ctaText);
  addIfText(map, "startScreen.ctaMicroText", draft.startScreen.ctaMicroText.text);
  draft.startScreen.bullets.items.forEach((item, index) => {
    addIfText(map, `startScreen.bullets.${index}`, item.text);
  });

  addIfText(map, "giftsConfig.sectionLabel", draft.giftsConfig.sectionLabel);
  addIfText(map, "giftsConfig.emailNote", draft.giftsConfig.emailNote);
  draft.giftsConfig.items.forEach((item, index) => {
    addIfText(map, `giftsConfig.items.${index}.title`, item.title);
    addIfText(map, `giftsConfig.items.${index}.subtitle`, item.subtitle);
    addIfText(map, `giftsConfig.items.${index}.actionLabel`, item.actionLabel);
  });

  draft.steps.forEach((step, stepIndex) => {
    addIfText(map, `steps.${stepIndex}.title`, step.title);
    addIfText(map, `steps.${stepIndex}.subtitle`, step.subtitle);
    addIfText(map, `steps.${stepIndex}.placeholder`, step.placeholder);
    addIfText(map, `steps.${stepIndex}.expertTip`, step.expertTip);
    addIfText(map, `steps.${stepIndex}.fileHint`, step.fileHint);
    addIfText(map, `steps.${stepIndex}.sliderUnit`, step.sliderConfig.unit);
    addIfText(map, `steps.${stepIndex}.helper.text`, step.helper.text);
    addIfText(map, `steps.${stepIndex}.helper.script`, step.helper.aiAvatar.script);
    step.options.forEach((option, optIndex) => {
      addIfText(map, `steps.${stepIndex}.options.${optIndex}.label`, option.label);
      addIfText(map, `steps.${stepIndex}.options.${optIndex}.description`, option.description);
    });
  });

  addIfText(map, "calculator.label", draft.calculator.label);

  if (draft.calculatingScreen) {
    addIfText(map, "calculatingScreen.title", draft.calculatingScreen.title);
    (draft.calculatingScreen.steps ?? []).forEach((item, index) => {
      addIfText(map, `calculatingScreen.steps.${index}`, item);
    });
  }

  addIfText(map, "leadScreen.headline", draft.leadScreen.headline);
  addIfText(map, "leadScreen.subheadline", draft.leadScreen.subheadline);
  addIfText(map, "leadScreen.bonusText", draft.leadScreen.bonusText);
  addIfText(map, "leadScreen.ctaText", draft.leadScreen.ctaText);
  addIfText(map, "leadScreen.privacyText", draft.leadScreen.privacyText);
  addIfText(map, "leadScreen.benefitsTitle", draft.leadScreen.benefitsTitle);
  (draft.leadScreen.benefits ?? []).forEach((item, index) => {
    addIfText(map, `leadScreen.benefits.${index}`, item);
  });
  (draft.leadScreen.messengerOptions ?? []).forEach((option, index) => {
    if (!INVARIANT_CHANNEL_LABELS.has(option.label.trim().toLowerCase())) {
      addIfText(map, `leadScreen.messengerOptions.${index}`, option.label);
    }
  });

  addIfText(map, "thankYouScreen.headline", draft.thankYouScreen.headline);
  addIfText(map, "thankYouScreen.subheadline", draft.thankYouScreen.subheadline);
  addIfText(map, "thankYouScreen.primaryAction.label", draft.thankYouScreen.primaryAction.label);
  (draft.thankYouScreen.actions ?? []).forEach((item, index) => {
    addIfText(map, `thankYouScreen.actions.${index}.label`, item.label);
    addIfText(map, `thankYouScreen.actions.${index}.whatsappMessage`, item.whatsappMessage);
  });
  addIfText(map, "thankYouScreen.nextStepsTitle", draft.thankYouScreen.nextStepsTitle);
  (draft.thankYouScreen.nextSteps ?? []).forEach((item, index) => {
    addIfText(map, `thankYouScreen.nextSteps.${index}`, item);
  });
  addIfText(map, "thankYouScreen.channelHintTemplate", draft.thankYouScreen.channelHintTemplate);
  addIfText(map, "thankYouScreen.expertMessage", draft.thankYouScreen.expertMessage);
  addIfText(map, "thankYouScreen.socialLinksTitle", draft.thankYouScreen.socialLinksTitle);

  const preview = draft.resultPreview;
  addIfText(map, "resultPreview.eyebrow", preview.eyebrow);
  addIfText(map, "resultPreview.defaultHeadline", preview.defaultHeadline);
  addIfText(map, "resultPreview.defaultDescription", preview.defaultDescription);
  addIfText(map, "resultPreview.lockBadgeText", preview.lockBadgeText);
  addIfText(map, "resultPreview.footnote", preview.footnote);
  preview.loader.steps.forEach((item, index) => {
    addIfText(map, `resultPreview.loader.steps.${index}`, item);
  });
  preview.rules.forEach((rule, index) => {
    addIfText(map, `resultPreview.rules.${index}.headline`, rule.headline);
    addIfText(map, `resultPreview.rules.${index}.description`, rule.description);
    addIfText(map, `resultPreview.rules.${index}.eyebrow`, rule.eyebrow);
  });
  preview.kpis.forEach((kpi, index) => {
    addIfText(map, `resultPreview.kpis.${index}.label`, kpi.label);
  });
  if (preview.table) {
    preview.table.columns.forEach((col, index) => {
      addIfText(map, `resultPreview.table.columns.${index}.label`, col.label);
    });
    preview.table.rows.forEach((row, rowIndex) => {
      for (const [colKey, cellVal] of Object.entries(row.cells)) {
        if (!isFormulaValue(cellVal)) {
          addIfText(map, `resultPreview.table.rows.${rowIndex}.cells.${colKey}`, cellVal);
        }
      }
    });
  }
  if (preview.matches) {
    addIfText(map, "resultPreview.matches.badgeText", preview.matches.badgeText);
    preview.matches.items.forEach((item, index) => {
      addIfText(map, `resultPreview.matches.items.${index}.title`, item.title);
      addIfText(map, `resultPreview.matches.items.${index}.subtitle`, item.subtitle);
      addIfText(map, `resultPreview.matches.items.${index}.metricText`, item.metricText);
      if (!isFormulaValue(item.priceExpr)) {
        addIfText(map, `resultPreview.matches.items.${index}.priceExpr`, item.priceExpr);
      }
    });
  }
  if (preview.audit) {
    addIfText(map, "resultPreview.audit.scoreLabel", preview.audit.scoreLabel);
    if (!isFormulaValue(preview.audit.impactExpr)) {
      addIfText(map, "resultPreview.audit.impactExpr", preview.audit.impactExpr);
    }
    preview.audit.insights.forEach((insight, index) => {
      addIfText(map, `resultPreview.audit.insights.${index}.title`, insight.title);
      addIfText(map, `resultPreview.audit.insights.${index}.detail`, insight.detail);
    });
  }

  addIfText(map, "consultant.name", draft.consultant.name);
  addIfText(map, "consultant.role", draft.consultant.role);

  addIfText(map, "footer.legalDetails", draft.footer.legalDetails);
  addIfText(map, "footer.contactInfo", draft.footer.contactInfo);
  addIfText(map, "footer.disclaimer", draft.footer.disclaimer);
  (draft.footer.links ?? []).forEach((link, index) => {
    addIfText(map, `footer.links.${index}.label`, link.label);
    if (link.mode === "modal") {
      addIfText(map, `footer.links.${index}.content`, link.content);
    }
  });

  return map;
}

export function validateTranslationMap(
  originalMap: Record<string, string>,
  rawTranslated: unknown,
): { ok: true; map: Record<string, string> } | { ok: false; reason: string } {
  if (!rawTranslated || typeof rawTranslated !== "object" || Array.isArray(rawTranslated)) {
    return { ok: false, reason: "Ответ модели не является JSON-объектом." };
  }
  const candidate = rawTranslated as Record<string, unknown>;
  const result: Record<string, string> = {};
  for (const [key, source] of Object.entries(originalMap)) {
    const value = candidate[key];
    if (typeof value !== "string" || !value.trim()) {
      return { ok: false, reason: `Отсутствует или пусто переведённое поле «${key}».` };
    }
    const clean = value.trim();
    const expectedTokens = extractTokens(source);
    const actualTokens = extractTokens(clean);
    if (expectedTokens.length > 0 && expectedTokens.join("|") !== actualTokens.join("|")) {
      return { ok: false, reason: `Нарушены шаблонные переменные в поле «${key}».` };
    }
    result[key] = clean;
  }
  return { ok: true, map: result };
}

export function applyQuizTranslations(
  input: { title: string; subtitle?: string; seo: SeoConfig; draft: QuizSchema },
  rawTranslated: unknown,
  targetLanguage: SiteLanguage,
): { title: string; subtitle: string; seo: SeoConfig; draft: QuizSchema } {
  const originalMap = extractQuizTranslatableFields(input);
  const validated = validateTranslationMap(originalMap, rawTranslated);
  if (!validated.ok) throw new Error(validated.reason);
  const t = validated.map;
  const pick = (key: string, fallback: string) => t[key] ?? fallback;

  const orig = input.draft;
  const rawHeadline = pick("startScreen.headline", orig.startScreen.headline);
  const headline = rawHeadline;
  const rawMicro = pick("startScreen.ctaMicroText", orig.startScreen.ctaMicroText.text);
  const microText = rawMicro ? replaceMicroQuestionCount(rawMicro, orig.steps.length, targetLanguage) : "";

  const aiVoiceLocale: QuizSchema["consultant"]["aiVoiceLocale"] =
    targetLanguage === "en" || targetLanguage === "es" || targetLanguage === "de" || targetLanguage === "ru"
      ? targetLanguage
      : orig.consultant.aiVoiceLocale;

  const merged: QuizSchema = {
    ...orig,
    language: targetLanguage,
    startScreen: {
      ...orig.startScreen,
      eyebrow: { ...orig.startScreen.eyebrow, text: pick("startScreen.eyebrow", orig.startScreen.eyebrow.text) },
      trustBadge: {
        ...orig.startScreen.trustBadge,
        primaryText: pick("startScreen.trustBadge.primaryText", orig.startScreen.trustBadge.primaryText),
        ...(orig.startScreen.trustBadge.secondaryText !== undefined
          ? { secondaryText: pick("startScreen.trustBadge.secondaryText", orig.startScreen.trustBadge.secondaryText) }
          : {}),
      },
      headline,
      subheadline: { ...orig.startScreen.subheadline, text: pick("startScreen.subheadline", orig.startScreen.subheadline.text) },
      ctaText: pick("startScreen.ctaText", orig.startScreen.ctaText),
      ctaMicroText: { ...orig.startScreen.ctaMicroText, text: microText },
      bullets: {
        ...orig.startScreen.bullets,
        items: orig.startScreen.bullets.items.map((item, index) => ({
          ...item,
          text: pick(`startScreen.bullets.${index}`, item.text),
        })),
      },
    },
    giftsConfig: {
      ...orig.giftsConfig,
      sectionLabel: pick("giftsConfig.sectionLabel", orig.giftsConfig.sectionLabel),
      emailNote: orig.giftsConfig.emailNote ? pick("giftsConfig.emailNote", orig.giftsConfig.emailNote) : null,
      items: orig.giftsConfig.items.map((item, index) => ({
        ...item,
        title: pick(`giftsConfig.items.${index}.title`, item.title),
        subtitle: pick(`giftsConfig.items.${index}.subtitle`, item.subtitle),
        actionLabel: pick(`giftsConfig.items.${index}.actionLabel`, item.actionLabel),
      })),
    },
    steps: orig.steps.map((step, stepIndex) => ({
      ...step,
      title: pick(`steps.${stepIndex}.title`, step.title),
      subtitle: pick(`steps.${stepIndex}.subtitle`, step.subtitle),
      placeholder: pick(`steps.${stepIndex}.placeholder`, step.placeholder),
      expertTip: pick(`steps.${stepIndex}.expertTip`, step.expertTip),
      ...(step.fileHint !== undefined ? { fileHint: pick(`steps.${stepIndex}.fileHint`, step.fileHint) } : {}),
      sliderConfig: {
        ...step.sliderConfig,
        unit: pick(`steps.${stepIndex}.sliderUnit`, step.sliderConfig.unit),
      },
      helper: {
        ...step.helper,
        text: pick(`steps.${stepIndex}.helper.text`, step.helper.text),
        aiAvatar: {
          ...step.helper.aiAvatar,
          script: pick(`steps.${stepIndex}.helper.script`, step.helper.aiAvatar.script),
        },
      },
      options: step.options.map((option, optIndex) => ({
        ...option,
        label: pick(`steps.${stepIndex}.options.${optIndex}.label`, option.label),
        description: pick(`steps.${stepIndex}.options.${optIndex}.description`, option.description),
      })),
    })),
    calculator: {
      ...orig.calculator,
      label: pick("calculator.label", orig.calculator.label),
    },
    ...(orig.calculatingScreen
      ? {
          calculatingScreen: {
            ...orig.calculatingScreen,
            title: orig.calculatingScreen.title !== undefined
              ? pick("calculatingScreen.title", orig.calculatingScreen.title)
              : undefined,
            steps: orig.calculatingScreen.steps?.map((item, index) => pick(`calculatingScreen.steps.${index}`, item)),
          },
        }
      : {}),
    leadScreen: {
      ...orig.leadScreen,
      headline: pick("leadScreen.headline", orig.leadScreen.headline),
      subheadline: pick("leadScreen.subheadline", orig.leadScreen.subheadline),
      bonusText: pick("leadScreen.bonusText", orig.leadScreen.bonusText),
      ctaText: pick("leadScreen.ctaText", orig.leadScreen.ctaText),
      privacyText: pick("leadScreen.privacyText", orig.leadScreen.privacyText),
      ...(orig.leadScreen.benefitsTitle
        ? { benefitsTitle: pick("leadScreen.benefitsTitle", orig.leadScreen.benefitsTitle) }
        : {}),
      ...(orig.leadScreen.benefits
        ? {
            benefits: orig.leadScreen.benefits.map((item, index) =>
              pick(`leadScreen.benefits.${index}`, item),
            ),
          }
        : {}),
      ...(orig.leadScreen.messengerOptions
        ? {
            messengerOptions: orig.leadScreen.messengerOptions.map((option, index) => ({
              ...option,
              label: pick(`leadScreen.messengerOptions.${index}`, option.label),
            })),
          }
        : {}),
    },
    thankYouScreen: {
      ...orig.thankYouScreen,
      headline: pick("thankYouScreen.headline", orig.thankYouScreen.headline),
      subheadline: pick("thankYouScreen.subheadline", orig.thankYouScreen.subheadline),
      primaryAction: {
        ...orig.thankYouScreen.primaryAction,
        label: pick("thankYouScreen.primaryAction.label", orig.thankYouScreen.primaryAction.label),
      },
      ...(orig.thankYouScreen.actions
        ? {
            actions: orig.thankYouScreen.actions.map((item, index) => ({
              ...item,
              label: pick(`thankYouScreen.actions.${index}.label`, item.label),
              ...(item.whatsappMessage ? { whatsappMessage: pick(`thankYouScreen.actions.${index}.whatsappMessage`, item.whatsappMessage) } : {}),
            })),
          }
        : {}),
      ...(orig.thankYouScreen.nextStepsTitle ? { nextStepsTitle: pick("thankYouScreen.nextStepsTitle", orig.thankYouScreen.nextStepsTitle) } : {}),
      ...(orig.thankYouScreen.nextSteps
        ? { nextSteps: orig.thankYouScreen.nextSteps.map((item, index) => pick(`thankYouScreen.nextSteps.${index}`, item)) }
        : {}),
      ...(orig.thankYouScreen.channelHintTemplate
        ? { channelHintTemplate: pick("thankYouScreen.channelHintTemplate", orig.thankYouScreen.channelHintTemplate) }
        : {}),
      ...(orig.thankYouScreen.expertMessage ? { expertMessage: pick("thankYouScreen.expertMessage", orig.thankYouScreen.expertMessage) } : {}),
      ...(orig.thankYouScreen.socialLinksTitle ? { socialLinksTitle: pick("thankYouScreen.socialLinksTitle", orig.thankYouScreen.socialLinksTitle) } : {}),
    },
    resultPreview: {
      ...orig.resultPreview,
      eyebrow: pick("resultPreview.eyebrow", orig.resultPreview.eyebrow),
      defaultHeadline: pick("resultPreview.defaultHeadline", orig.resultPreview.defaultHeadline),
      defaultDescription: pick("resultPreview.defaultDescription", orig.resultPreview.defaultDescription),
      lockBadgeText: pick("resultPreview.lockBadgeText", orig.resultPreview.lockBadgeText),
      footnote: pick("resultPreview.footnote", orig.resultPreview.footnote),
      loader: {
        ...orig.resultPreview.loader,
        steps: orig.resultPreview.loader.steps.map((item, index) => pick(`resultPreview.loader.steps.${index}`, item)),
      },
      rules: orig.resultPreview.rules.map((rule, index) => ({
        ...rule,
        headline: pick(`resultPreview.rules.${index}.headline`, rule.headline),
        description: pick(`resultPreview.rules.${index}.description`, rule.description),
        ...(rule.eyebrow !== undefined ? { eyebrow: pick(`resultPreview.rules.${index}.eyebrow`, rule.eyebrow) } : {}),
      })),
      kpis: orig.resultPreview.kpis.map((kpi, index) => ({
        ...kpi,
        label: pick(`resultPreview.kpis.${index}.label`, kpi.label),
      })),
      table: orig.resultPreview.table
        ? {
            columns: orig.resultPreview.table.columns.map((col, index) => ({
              ...col,
              label: pick(`resultPreview.table.columns.${index}.label`, col.label),
            })),
            rows: orig.resultPreview.table.rows.map((row, rowIndex) => ({
              ...row,
              cells: Object.fromEntries(
                Object.entries(row.cells).map(([colKey, cellVal]) => [
                  colKey,
                  pick(`resultPreview.table.rows.${rowIndex}.cells.${colKey}`, cellVal),
                ]),
              ),
            })),
          }
        : null,
      matches: orig.resultPreview.matches
        ? {
            badgeText: pick("resultPreview.matches.badgeText", orig.resultPreview.matches.badgeText),
            items: orig.resultPreview.matches.items.map((item, index) => ({
              ...item,
              title: pick(`resultPreview.matches.items.${index}.title`, item.title),
              subtitle: pick(`resultPreview.matches.items.${index}.subtitle`, item.subtitle),
              metricText: pick(`resultPreview.matches.items.${index}.metricText`, item.metricText),
              priceExpr: pick(`resultPreview.matches.items.${index}.priceExpr`, item.priceExpr),
            })),
          }
        : null,
      audit: orig.resultPreview.audit
        ? {
            ...orig.resultPreview.audit,
            scoreLabel: pick("resultPreview.audit.scoreLabel", orig.resultPreview.audit.scoreLabel),
            impactExpr: pick("resultPreview.audit.impactExpr", orig.resultPreview.audit.impactExpr),
            insights: orig.resultPreview.audit.insights.map((insight, index) => ({
              ...insight,
              title: pick(`resultPreview.audit.insights.${index}.title`, insight.title),
              detail: pick(`resultPreview.audit.insights.${index}.detail`, insight.detail),
            })),
          }
        : null,
    },
    consultant: {
      ...orig.consultant,
      name: pick("consultant.name", orig.consultant.name),
      role: pick("consultant.role", orig.consultant.role),
      aiVoiceLocale,
    },
    footer: {
      ...orig.footer,
      legalDetails: orig.footer.legalDetails !== undefined ? pick("footer.legalDetails", orig.footer.legalDetails) : undefined,
      contactInfo: orig.footer.contactInfo !== undefined ? pick("footer.contactInfo", orig.footer.contactInfo) : undefined,
      disclaimer: orig.footer.disclaimer !== undefined ? pick("footer.disclaimer", orig.footer.disclaimer) : undefined,
      links: (orig.footer.links ?? []).map((link, index) => ({
        ...link,
        label: pick(`footer.links.${index}.label`, link.label),
        ...(link.mode === "modal" && link.content !== undefined
          ? { content: pick(`footer.links.${index}.content`, link.content) }
          : {}),
      })),
    },
  };

  const parsedDraft = parseQuizSchema(merged, targetLanguage);
  return {
    title: pick("title", input.title).slice(0, 160),
    subtitle: pick("subtitle", input.subtitle ?? "").slice(0, 280),
    seo: {
      ...input.seo,
      title: pick("seo.title", input.seo.title).slice(0, 80),
      description: pick("seo.description", input.seo.description).slice(0, 180),
    },
    draft: parsedDraft,
  };
}

export function validateTranslatedQuiz(
  original: QuizSchema,
  translated: QuizSchema,
  targetLanguage: SiteLanguage,
): { ok: true } | { ok: false; reason: string } {
  if (translated.language !== targetLanguage) {
    return { ok: false, reason: "Язык квиза не обновился после перевода." };
  }
  if (translated.steps.length !== original.steps.length) {
    return { ok: false, reason: "Количество шагов квиза изменилось при переводе." };
  }
  for (let i = 0; i < original.steps.length; i += 1) {
    const a = original.steps[i]!;
    const b = translated.steps[i]!;
    if (a.id !== b.id || a.type !== b.type || a.variableKey !== b.variableKey) {
      return { ok: false, reason: `Нарушена структура шага ${a.id}.` };
    }
    if (a.options.length !== b.options.length) {
      return { ok: false, reason: `Изменилось число вариантов в шаге ${a.id}.` };
    }
    for (let j = 0; j < a.options.length; j += 1) {
      const oa = a.options[j]!;
      const ob = b.options[j]!;
      if (
        oa.id !== ob.id ||
        oa.imageUrl !== ob.imageUrl ||
        oa.nextStepId !== ob.nextStepId ||
        oa.priceImpact !== ob.priceImpact ||
        oa.numericValue !== ob.numericValue
      ) {
        return { ok: false, reason: `Нарушены метаданные варианта ${oa.id}.` };
      }
    }
  }
  const str = (v: string | null | undefined) => (v ?? "").trim();
  if (
    str(original.startScreen.media.url) !== str(translated.startScreen.media.url) ||
    str(original.startScreen.brand.name) !== str(translated.startScreen.brand.name) ||
    str(original.startScreen.brand.logoUrl) !== str(translated.startScreen.brand.logoUrl) ||
    str(original.giftsConfig.messengerUrl) !== str(translated.giftsConfig.messengerUrl) ||
    str(original.thankYouScreen.primaryAction.url) !== str(translated.thankYouScreen.primaryAction.url) ||
    str(original.consultant.avatarUrl) !== str(translated.consultant.avatarUrl) ||
    original.hideBranding !== translated.hideBranding
  ) {
    return { ok: false, reason: "Были изменены защищённые URL, бренд или настройки." };
  }
  if (original.giftsConfig.items.length !== translated.giftsConfig.items.length) {
    return { ok: false, reason: "Изменилось число бонусов." };
  }
  for (let i = 0; i < original.giftsConfig.items.length; i += 1) {
    const ga = original.giftsConfig.items[i]!;
    const gb = translated.giftsConfig.items[i]!;
    if (ga.fileUrl !== gb.fileUrl || ga.actionUrl !== gb.actionUrl || ga.coverUrl !== gb.coverUrl) {
      return { ok: false, reason: "Изменились ссылки бонусного файла." };
    }
  }
  if (original.resultPreview.kpis.length !== translated.resultPreview.kpis.length) {
    return { ok: false, reason: "Изменилось число KPI." };
  }
  for (let i = 0; i < original.resultPreview.kpis.length; i += 1) {
    if (original.resultPreview.kpis[i]!.valueExpr !== translated.resultPreview.kpis[i]!.valueExpr) {
      return { ok: false, reason: "Изменилась формула KPI." };
    }
  }
  if (original.resultPreview.matches && translated.resultPreview.matches) {
    if (original.resultPreview.matches.items.length !== translated.resultPreview.matches.items.length) {
      return { ok: false, reason: "Изменилось число карточек подборки." };
    }
    for (let i = 0; i < original.resultPreview.matches.items.length; i += 1) {
      const ma = original.resultPreview.matches.items[i]!;
      const mb = translated.resultPreview.matches.items[i]!;
      if (ma.locked !== mb.locked || (isFormulaValue(ma.priceExpr) && ma.priceExpr !== mb.priceExpr)) {
        return { ok: false, reason: "Нарушена формула или блокировка подборки." };
      }
    }
  }
  if (original.resultPreview.table && translated.resultPreview.table) {
    if (original.resultPreview.table.rows.length !== translated.resultPreview.table.rows.length) {
      return { ok: false, reason: "Изменилось число строк таблицы результата." };
    }
    for (let i = 0; i < original.resultPreview.table.rows.length; i += 1) {
      const ra = original.resultPreview.table.rows[i]!;
      const rb = translated.resultPreview.table.rows[i]!;
      if (ra.locked !== rb.locked) {
        return { ok: false, reason: "Изменился статус блокировки строки таблицы." };
      }
      for (const [colKey, cellVal] of Object.entries(ra.cells)) {
        if (isFormulaValue(cellVal) && rb.cells[colKey] !== cellVal) {
          return { ok: false, reason: "Изменилась формула в таблице результата." };
        }
      }
    }
  }
  return { ok: true };
}

export function extractLandingTranslatableFields(landing: LandingRecord): Record<string, string> {
  const map: Record<string, string> = {};
  addIfText(map, "title", landing.title);
  addIfText(map, "subtitle", landing.subtitle);
  addIfText(map, "welcomeMessage", landing.welcomeMessage);
  addIfText(map, "successMessage", landing.successMessage);
  landing.document.sections.forEach((section, sIndex) => {
    addIfText(map, `sections.${sIndex}.eyebrow`, section.content.eyebrow);
    addIfText(map, `sections.${sIndex}.headline`, section.content.headline);
    addIfText(map, `sections.${sIndex}.text`, section.content.text);
    addIfText(map, `sections.${sIndex}.primaryCta`, section.content.primaryCta);
    addIfText(map, `sections.${sIndex}.secondaryCta`, section.content.secondaryCta);
    section.content.items.forEach((item, iIndex) => {
      addIfText(map, `sections.${sIndex}.items.${iIndex}.title`, item.title);
      addIfText(map, `sections.${sIndex}.items.${iIndex}.text`, item.text);
      addIfText(map, `sections.${sIndex}.items.${iIndex}.meta`, item.meta);
    });
  });
  return map;
}

export function applyLandingTranslations(
  landing: LandingRecord,
  rawTranslated: unknown,
  targetLanguage: SiteLanguage,
): LandingRecord {
  const originalMap = extractLandingTranslatableFields(landing);
  const validated = validateTranslationMap(originalMap, rawTranslated);
  if (!validated.ok) throw new Error(validated.reason);
  const t = validated.map;
  const pick = (key: string, fallback: string) => t[key] ?? fallback;

  return {
    ...landing,
    title: pick("title", landing.title).slice(0, 160),
    subtitle: pick("subtitle", landing.subtitle).slice(0, 280),
    welcomeMessage: pick("welcomeMessage", landing.welcomeMessage).slice(0, 1000),
    successMessage: pick("successMessage", landing.successMessage).slice(0, 1000),
    document: {
      ...landing.document,
      language: targetLanguage,
      sections: landing.document.sections.map((section, sIndex) => ({
        ...section,
        content: {
          eyebrow: pick(`sections.${sIndex}.eyebrow`, section.content.eyebrow),
          headline: pick(`sections.${sIndex}.headline`, section.content.headline),
          text: pick(`sections.${sIndex}.text`, section.content.text),
          primaryCta: pick(`sections.${sIndex}.primaryCta`, section.content.primaryCta),
          secondaryCta: pick(`sections.${sIndex}.secondaryCta`, section.content.secondaryCta),
          ...(section.content.imageUrl ? { imageUrl: section.content.imageUrl } : {}),
          items: section.content.items.map((item, iIndex) => ({
            title: pick(`sections.${sIndex}.items.${iIndex}.title`, item.title),
            text: pick(`sections.${sIndex}.items.${iIndex}.text`, item.text),
            meta: pick(`sections.${sIndex}.items.${iIndex}.meta`, item.meta),
            ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
          })),
        },
      })),
    },
  };
}

export function validateTranslatedLanding(
  original: LandingRecord,
  translated: LandingRecord,
  targetLanguage: SiteLanguage,
): { ok: true } | { ok: false; reason: string } {
  if (translated.document.language !== targetLanguage) {
    return { ok: false, reason: "Язык лендинга не обновился после перевода." };
  }
  if (translated.document.sections.length !== original.document.sections.length) {
    return { ok: false, reason: "Количество секций лендинга изменилось." };
  }
  for (let i = 0; i < original.document.sections.length; i += 1) {
    const a = original.document.sections[i]!;
    const b = translated.document.sections[i]!;
    if (a.type !== b.type || a.content.items.length !== b.content.items.length) {
      return { ok: false, reason: `Нарушена структура секции ${a.type}.` };
    }
  }
  if (
    original.id !== translated.id ||
    original.slug !== translated.slug ||
    original.captureMode !== translated.captureMode ||
    original.document.theme.accent !== translated.document.theme.accent ||
    original.document.theme.background !== translated.document.theme.background ||
    original.document.theme.foreground !== translated.document.theme.foreground
  ) {
    return { ok: false, reason: "Нарушены настройки темы или идентификаторы лендинга." };
  }
  return { ok: true };
}

export function buildTranslationSystemPrompt(
  targetLanguage: SiteLanguage,
  context: { siteType: "quiz" | "landing"; brandName?: string },
): string {
  const lang = getSiteLanguageConfig(targetLanguage);
  return [
    `You are a senior native ${lang.englishName} (${lang.nativeName}) conversion copywriter and marketing localization specialist.`,
    `Task: Localize every text value in the provided JSON object into natural, persuasive, high-converting ${lang.englishName} (${lang.nativeName}) for a ${context.siteType === "quiz" ? "direct-response quiz funnel" : "conversion landing page"}.`,
    "Quality rules:",
    "- Write like a native marketing copywriter, NOT a literal word-for-word machine translator. Adapt idioms, value propositions, and calls to action so they sound effortless and compelling to native speakers.",
    "- Keep CTA buttons, badges, chips, question titles, and table headers concise so they fit cleanly in UI layouts without overflowing.",
    "- Preserve formatting markers EXACTLY where present: keep ==highlighted words== inside ==...== (1–3 concise words) and **bold spans** inside **...**.",
    "- Preserve multi-line structure EXACTLY where present: keep line breaks (\\n), blank lines separating paragraphs (\\n\\n), and list item prefixes (- , • , * , ✓ , ✔ ) on their own lines — never collapse multi-line text or bullet lists into a single line.",
    "- Preserve template variables EXACTLY as written: never translate or alter {{variable}} tokens (e.g. {{budget}}, {{match_count}}) or {channel}.",
    "- NEVER translate or alter URLs, email addresses, phone numbers, domain names, technical IDs, currency symbols unless part of prose, or brand names" + (context.brandName ? ` (brand: "${context.brandName}")` : "") + ".",
    ...(lang.dir === "rtl"
      ? [
          `- RTL & Script rule: Write in clear, modern ${lang.englishName} (Modern Standard Arabic for Arabic) suitable for RTL interfaces, keeping ASCII tokens like ==...==, **...**, {{variable}}, and {channel} intact.`,
        ]
      : []),
    "- NEVER mention, translate, or modify any 'Powered by STRIKE' branding.",
    "- Return ONLY a valid JSON object containing the exact same keys as the input JSON, with every value as a non-empty string in " + lang.englishName + ".",
  ].join("\n");
}
