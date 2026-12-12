import { z } from "zod";

import { VOICE_HOOK_TONES, type VoiceAgentConfig, type VoiceHookTone, type VoiceHookVariant } from "@/lib/voice/types";

export const HOOK_GENERATOR_SYSTEM_PROMPT = `Ты — старший CRO-копирайтер и продуктовый маркетолог, который проектирует высококонверсионные микро-хуки для премиальных голосовых ИИ-виджетов на сайтах бизнеса.

Твоя задача — на основе инструкции агента, его роли и фрагментов базы знаний создать ровно 4 СИЛЬНЫХ, КОНКРЕТНЫХ, ДОРОГО ЗВУЧАЩИХ варианта оформления кнопки и всплывающего хука для сайта этого бизнеса.

ГЛАВНЫЕ ПРАВИЛА:
1. Язык: строго на языке основной инструкции агента (если инструкция на русском — пиши на естественном живом русском; если на английском — на английском и т.д.).
2. Максимальная конкретика ниши: называй реальный продукт, услугу, параметр подбора или результат из инструкции/базы знаний. Посетитель должен сразу понять, какую его задачу решат за 30 секунд.
3. ЗАПРЕЩЕНО использовать клише и «ботовый» язык:
   - НИКОГДА не пиши: «Поговорить с ИИ», «Задайте вопрос», «Чем я могу помочь?», «Есть вопросы?», «Здравствуйте, я виртуальный помощник», «Узнайте больше», «Напишите нам», «Привет! Я бот».
   - Не упоминай «ИИ», «нейросеть» или «бот», если сам бизнес не продаёт ИИ-услуги.
   - Никакого капса, спама восклицательными знаками (максимум 0–1 на фразу) и дешёвого давления («СРОЧНО!», «ТОЛЬКО СЕГОДНЯ!»).
4. Тон: учитывай запрошенный стиль (\`expert\` — спокойный уверенный специалист, \`friendly\` — тёплый живой консультант, \`sales\` — фокус на выгоде, расчёте и быстром подборе без навязчивости).
5. 4 разных угла захода (по одному варианту на каждый угол):
   - Вариант 1 (\`Подбор\` / быстрое решение задачи под параметры клиента)
   - Вариант 2 (\`Цена и наличие\` / точный расчёт стоимости, сроков или наличия)
   - Вариант 3 (\`Экспертный совет\` / помощь избежать ошибки при выборе или сравнить варианты)
   - Вариант 4 (\`Быстрый старт\` / мгновенная консультация по главному запросу без форм и ожидания)

ОГРАНИЧЕНИЯ ПО ДЛИНЕ (строго соблюдать, чтобы верстка оставалась премиальной):
- \`angle\`: короткий ярлык угла (1–2 слова, до 20 символов).
- \`launcher_label\`: короткая подпись на самой кнопке (2–3 слова, до 22 символов, глагол действия + суть).
- \`hook_text\`: 1 сильная законченная строка пользы (от 32 до 82 символов, без эмодзи в начале — эмодзи управляется отдельно в UI).
- \`hook_subtext\`: короткая строка снятия барьера перед кликом (от 18 до 44 символов; например: «Голосом или текстом • ответ сразу», «Без номера телефона и ожидания», «Расчёт за минуту прямо здесь»).

ЭТАЛОННЫЕ ПРИМЕРЫ УРОВНЯ (для ниши продажи шин — используй как ориентир качества, но генерируй строго под нишу из входных данных):
- angle: "Подбор"
  launcher_label: "Подобрать шины"
  hook_text: "Подберу шины под вашу модель и сезон за 30 секунд"
  hook_subtext: "Голосом или текстом • ответ сразу"
- angle: "Цена и наличие"
  launcher_label: "Узнать цену"
  hook_text: "Подскажу наличие и точную цену по вашему размеру"
  hook_subtext: "Без номера телефона и ожидания"

Если инструкция агента слишком общая или почти пустая, опирайся на имя/заголовок агента и сделай аккуратные, естественные, предметные формулировки без «ботовых» штампов.

Верни строго валидный JSON без markdown-обёрток:
{
  "variants": [
    {
      "angle": "...",
      "launcher_label": "...",
      "hook_text": "...",
      "hook_subtext": "..."
    }
  ]
}`;

export const generateHooksRequestSchema = z.object({
  tone: z.enum(VOICE_HOOK_TONES).optional(),
  draftInstructions: z.string().max(32000).optional(),
  draftName: z.string().max(120).optional(),
  draftGreeting: z.string().max(1000).optional(),
  draftTitle: z.string().max(120).optional(),
});

const hookVariantSchema = z.object({
  angle: z.string().trim().min(1).max(40),
  launcher_label: z.string().trim().min(1).max(60),
  hook_text: z.string().trim().min(4).max(160),
  hook_subtext: z.string().trim().min(2).max(100),
});

const hooksResponseSchema = z.object({
  variants: z.array(hookVariantSchema).length(4),
});

const LEADING_EMOJI_RE = /^(?:[\p{Extended_Pictographic}\uFE0F\u200D]+\s*)+/u;

export function buildHookGeneratorUserPrompt(input: {
  tone: VoiceHookTone;
  agentName: string;
  widgetTitle: string;
  greetingText: string;
  instructions: string;
  knowledgeExcerpt: string;
}): string {
  const parts = [
    `Запрошенный тон: ${input.tone}`,
    `Имя / роль агента: ${input.agentName || "Консультант"}`,
    input.widgetTitle ? `Заголовок виджета: ${input.widgetTitle}` : "",
    input.greetingText ? `Стартовое приветствие: ${input.greetingText}` : "",
    `Основная инструкция агента:\n${input.instructions.slice(0, 6000) || "(не заполнена)"}`,
    input.knowledgeExcerpt ? `Выжимка из базы знаний:\n${input.knowledgeExcerpt}` : "",
  ];
  return parts.filter(Boolean).join("\n\n");
}

export function parseGeneratedHooksPayload(raw: string): VoiceHookVariant[] {
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!trimmed) {
    throw new Error("Модель вернула пустой ответ.");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(trimmed);
  } catch {
    throw new Error("Не удалось разобрать JSON-ответ генератора хуков.");
  }

  const validated = hooksResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new Error("Генератор вернул некорректный формат вариантов хука.");
  }

  return validated.data.variants.map((item) => ({
    angle: item.angle.trim().slice(0, 24),
    launcher_label: item.launcher_label.trim().slice(0, 32),
    hook_text: item.hook_text.replace(LEADING_EMOJI_RE, "").trim().slice(0, 120),
    hook_subtext: item.hook_subtext.replace(LEADING_EMOJI_RE, "").trim().slice(0, 70),
  }));
}

export const HOOK_TYPING_INTRO_MS = 850;

export type HookDisplayPhase = "none" | "typing" | "revealed";

/** Определяет начальную фазу отображения облачка-хука при его появлении. */
export function resolveInitialHookDisplayPhase(hookText: string, typingIntro: boolean): HookDisplayPhase {
  if (!hookText.trim()) return "none";
  return typingIntro ? "typing" : "revealed";
}

/** Переводит фазу отображения хука из «печатает…» в раскрытый текст (или скрывает при пустом тексте). */
export function advanceHookDisplayPhase(phase: HookDisplayPhase, hookText: string): HookDisplayPhase {
  if (!hookText.trim()) return "none";
  return phase === "typing" ? "revealed" : phase;
}

/** Формирует патч настроек при применении варианта хука, не перезаписывая подпись кнопки без явного флага. */
export function buildApplyHookVariantPatch(
  variant: VoiceHookVariant,
  options?: { applyLauncherLabel?: boolean },
): Partial<Pick<VoiceAgentConfig, "hook_text" | "hook_subtext" | "hook_enabled" | "widget_launcher_label">> {
  const patch: Partial<Pick<VoiceAgentConfig, "hook_text" | "hook_subtext" | "hook_enabled" | "widget_launcher_label">> = {
    hook_text: variant.hook_text,
    hook_subtext: variant.hook_subtext,
    hook_enabled: true,
  };

  if (options?.applyLauncherLabel === true) {
    const trimmedLabel = variant.launcher_label.trim();
    if (trimmedLabel) {
      patch.widget_launcher_label = trimmedLabel;
    }
  }

  return patch;
}
