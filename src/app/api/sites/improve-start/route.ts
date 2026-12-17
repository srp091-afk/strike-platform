import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { getOpenAI } from "@/lib/openai";
import { formatQuizMicroText, getSiteDictionary, getSiteLanguageConfig, normalizeSiteLanguage } from "@/lib/sites/i18n";
import { parseQuizSchema, type GiftsConfig, type StartScreen } from "@/lib/sites/quiz-schema";
import { clampAccent, isQuestionHeadline, tightenHeadline } from "@/lib/sites/quiz-polish";

export const maxDuration = 60;

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("sites");
    if (!gate.ok) return gate.response;
    const body = (await request.json()) as { title?: string; language?: string; startScreen?: StartScreen; giftsConfig?: GiftsConfig };
    const language = normalizeSiteLanguage(body.language);
    const langConfig = getSiteLanguageConfig(language);
    const dict = getSiteDictionary(language);
    const title = body.title?.trim() || dict.blankQuizTitle;
    const completion = await getOpenAI().chat.completions.create({
      model: language === "ru" ? "gpt-4o-mini" : "gpt-4o",
      temperature: 0.4,
      messages: [
        {
          role: "system",
          content: [
            `Перепиши первый экран квиза языком прямого отклика на языке ${langConfig.englishName} (${langConfig.nativeName}). Без клише, без «уникальных решений» и «лидеров рынка».`,
            "headline: оффер прямого отклика, обещание результата. Это не вопрос. Не заканчивай на ?. В == == строго 1–3 слова, до 24 символов.",
            "subheadline: 1–2 прямых предложения, которые снимают возражение. bullets: ровно 4 коротких пункта, цифры оберни в **двойные звёздочки**.",
            `eyebrow: 3–5 слов. trustBadge.primaryText: короткий проверяемый факт-заглушка. ctaText: глагол результата. ctaMicroText.text: «${formatQuizMicroText(4, language)}».`,
            "giftsConfig.items: один релевантный бонус, type file, без выдуманного fileUrl.",
            "Верни JSON { startScreen, giftsConfig }. Не меняй layout, media и brand.",
          ].join("\n"),
        },
        { role: "user", content: JSON.stringify({ title, language, startScreen: body.startScreen, giftsConfig: body.giftsConfig }) },
      ],
      response_format: { type: "json_object" },
    });
    const raw = completion.choices[0]?.message?.content;
    if (!raw) return Response.json({ error: "Модель ничего не вернула." }, { status: 502 });
    const generated = JSON.parse(raw) as { startScreen?: unknown; giftsConfig?: unknown };
    const parsed = parseQuizSchema({ language, startScreen: generated.startScreen, giftsConfig: generated.giftsConfig, steps: [{ id: "keep", title: "keep", type: "text_input" }] }, language);
    const previous = body.startScreen?.headline ?? "";
    const nextHeadline = isQuestionHeadline(parsed.startScreen.headline, "")
      ? (isQuestionHeadline(previous, "") ? dict.blankQuizTitle : previous)
      : parsed.startScreen.headline;
    parsed.startScreen.headline = clampAccent(tightenHeadline(nextHeadline));
    return Response.json({ startScreen: parsed.startScreen, giftsConfig: parsed.giftsConfig });
  } catch (error) {
    const message = error instanceof Error && error.message.includes("Нужно войти") ? "Нужно войти." : error instanceof Error ? error.message : "Не удалось улучшить текст.";
    return Response.json({ error: message }, { status: deniedStatus(error, message === "Нужно войти." ? 401 : 500) });
  }
}
