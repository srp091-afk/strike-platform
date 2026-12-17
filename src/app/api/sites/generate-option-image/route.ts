import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { generateOptionImage } from "@/lib/sites/generate-option-image";
import type { ThemePreset } from "@/lib/sites/quiz-schema";
import { getOwnedSite } from "@/lib/sites/store";

export const maxDuration = 180;

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("sites");
    if (!gate.ok) return gate.response;
    const userId = gate.access.userId;
    const body = (await request.json()) as {
      siteId?: string;
      siteTitle?: string;
      nicheHint?: string;
      questionTitle?: string;
      optionLabel?: string;
      theme?: string;
    };
    const siteId = body.siteId?.trim() ?? "";
    const optionLabel = body.optionLabel?.trim().slice(0, 80) ?? "";
    const questionTitle = body.questionTitle?.trim().slice(0, 180) ?? "";
    if (!siteId || optionLabel.length < 1 || questionTitle.length < 1) {
      return Response.json({ error: "Не хватает данных для фото." }, { status: 400 });
    }
    const site = await getOwnedSite(siteId);
    if (!site || site.siteType !== "quiz") return Response.json({ error: "Квиз не найден." }, { status: 404 });
    if (!process.env.REPLICATE_API_TOKEN?.trim()) {
      return Response.json({ error: "Не задан ключ Replicate." }, { status: 503 });
    }
    const theme: ThemePreset = body.theme === "light_minimal" || body.theme === "editorial_warm" ? body.theme : "dark_premium";
    const url = await generateOptionImage({
      userId,
      siteId,
      siteTitle: body.siteTitle?.trim().slice(0, 120) || site.title,
      nicheHint: body.nicheHint?.trim().slice(0, 200) ?? "",
      questionTitle,
      optionLabel,
      theme,
    });
    return Response.json({ url });
  } catch (error) {
    const raw = error instanceof Error ? error.message : "";
    const message = raw.includes("Нужно войти")
      ? "Нужно войти."
      : /429|throttl|rate limit/i.test(raw)
        ? "Сервис картинок занят. Подождите полминуты и нажмите ещё раз."
        : raw || "Не удалось сгенерировать фото.";
    return Response.json({ error: message }, { status: deniedStatus(error, message === "Нужно войти." ? 401 : 500) });
  }
}
