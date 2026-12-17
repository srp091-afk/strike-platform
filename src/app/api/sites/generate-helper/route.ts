import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { getOpenAI } from "@/lib/openai";
import { getSiteLanguageConfig, normalizeSiteLanguage } from "@/lib/sites/i18n";

export const maxDuration = 60;

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("sites", "Нужно войти.");
    if (!gate.ok) return gate.response;
    const body = (await request.json()) as {
      action?: string;
      language?: string;
      title?: string;
      question?: string;
      subtitle?: string;
      options?: string[];
      role?: string;
      name?: string;
    };
    if (body.action !== "generate_step_helper") return Response.json({ error: "Неизвестное действие." }, { status: 400 });
    const question = body.question?.trim() ?? "";
    if (question.length < 3) return Response.json({ error: "Сначала напишите вопрос." }, { status: 400 });
    const language = normalizeSiteLanguage(body.language);
    const langConfig = getSiteLanguageConfig(language);
    const options = (body.options ?? []).map((item) => item.trim()).filter(Boolean).slice(0, 8);
    const completion = await getOpenAI().chat.completions.create({
      model: language === "ru" ? "gpt-4o-mini" : "gpt-4o",
      temperature: 0.4,
      messages: [
        {
          role: "system",
          content: [
            "Напиши реплику эксперта к вопросу квиза. Говори от первого лица, от имени указанной должности, как специалист спокойно подсказывает клиенту за столом.",
            `Ровно 1–2 живых практических предложения, 100–155 символов, строго не больше 180. Язык: ${langConfig.englishName} (${langConfig.nativeName}).`,
            "Практическая польза или снятие конкретного страха. Одну ключевую цифру или суть оберни в **двойные звёздочки**.",
            "Запрещены канцеляризмы и определения из справочника.",
            "Верни JSON { \"text\": \"...\" }.",
          ].join("\n"),
        },
        {
          role: "user",
          content: JSON.stringify({
            niche: body.title?.trim() || "",
            role: body.role?.trim() || "эксперт",
            name: body.name?.trim() || "",
            question,
            subtitle: body.subtitle?.trim() || "",
            options,
          }),
        },
      ],
      response_format: { type: "json_object" },
    });
    const raw = completion.choices[0]?.message?.content;
    if (!raw) return Response.json({ error: "Модель ничего не вернула." }, { status: 502 });
    const parsed = JSON.parse(raw) as { text?: string };
    const text = (parsed.text ?? "").replace(/\s+/g, " ").trim().slice(0, 180);
    if (text.length < 20) return Response.json({ error: "Подсказка вышла пустой." }, { status: 502 });
    return Response.json({ text });
  } catch (error) {
    const message = error instanceof Error && error.message.includes("Нужно войти") ? "Нужно войти." : error instanceof Error ? error.message : "Не удалось написать подсказку.";
    return Response.json({ error: message }, { status: deniedStatus(error, message === "Нужно войти." ? 401 : 500) });
  }
}
