import { getSiteDictionary, type SiteLanguage } from "@/lib/sites/i18n";
import { MAX_STEP_OPTIONS, MIN_STEP_OPTIONS, type QuizOption, type QuizStep } from "@/lib/sites/quiz-schema";

const MAX_VAR_KEY_LENGTH = 32;

function uniqueStepId(used: Set<string>): string {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const candidate = `q-${Math.random().toString(36).slice(2, 8)}`;
    if (!used.has(candidate)) return candidate;
  }
  return `q-${Date.now().toString(36).slice(-6)}`;
}

function uniqueOptionId(newStepId: string, index: number, used: Set<string>): string {
  const base = `${newStepId}-o-${index + 1}`;
  if (!used.has(base)) return base;
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${newStepId}-o-${Date.now().toString(36)}`;
}

/** Подбирает уникальный variableKey с суффиксом (_2, _3...), чтобы клон не конфликтовал с формулами исходного вопроса. */
export function nextUniqueVariableKey(baseKey: string | undefined, steps: QuizStep[]): string | undefined {
  const clean = baseKey?.trim();
  if (!clean) return undefined;
  const used = new Set(steps.map((step) => step.variableKey?.trim()).filter((k): k is string => Boolean(k)));
  const stem = clean.replace(/_\d+$/, "") || clean;

  for (let n = 2; n < 1000; n += 1) {
    const suffix = `_${n}`;
    const trimmedStem = stem.slice(0, Math.max(1, MAX_VAR_KEY_LENGTH - suffix.length));
    const candidate = `${trimmedStem}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  return undefined;
}

/** Создаёт глубокую копию вопроса с уникальными ID шага/опций и безопасным variableKey, вставляя её сразу после исходного шага. */
export function duplicateQuizStep(
  steps: QuizStep[],
  stepId: string,
): { steps: QuizStep[]; duplicated: QuizStep } | null {
  const index = steps.findIndex((item) => item.id === stepId);
  if (index === -1) return null;
  const source = steps[index]!;

  const usedStepIds = new Set(steps.map((s) => s.id));
  const usedOptionIds = new Set(steps.flatMap((s) => s.options.map((o) => o.id)));
  const newStepId = uniqueStepId(usedStepIds);
  const nextVarKey = nextUniqueVariableKey(source.variableKey, steps);

  const clonedOptions = source.options.map((option, optionIndex) => {
    const newOptionId = uniqueOptionId(newStepId, optionIndex, usedOptionIds);
    usedOptionIds.add(newOptionId);
    return { ...option, id: newOptionId };
  });

  const duplicated: QuizStep = {
    ...source,
    id: newStepId,
    order: index + 1,
    options: clonedOptions,
    sliderConfig: { ...source.sliderConfig },
    helper: {
      ...source.helper,
      aiAvatar: { ...source.helper.aiAvatar },
    },
  };

  if (nextVarKey) {
    duplicated.variableKey = nextVarKey;
  } else {
    delete duplicated.variableKey;
  }

  const nextSteps = [...steps];
  nextSteps.splice(index + 1, 0, duplicated);
  const reindexed = nextSteps.map((entry, order) => ({ ...entry, order }));
  const placed = reindexed[index + 1]!;
  return { steps: reindexed, duplicated: placed };
}

/** Перемещает вопрос из позиции activeId в позицию overId и пересчитывает order всех шагов. */
export function reorderQuizSteps(steps: QuizStep[], activeId: string, overId: string): QuizStep[] | null {
  if (!activeId || !overId || activeId === overId) return null;
  const fromIndex = steps.findIndex((item) => item.id === activeId);
  const toIndex = steps.findIndex((item) => item.id === overId);
  if (fromIndex === -1 || toIndex === -1) return null;

  const next = [...steps];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return null;
  next.splice(toIndex, 0, moved);
  return next.map((entry, order) => ({ ...entry, order }));
}

/** Добавляет новый вариант ответа с уникальным ID и локализованной подписью (до MAX_STEP_OPTIONS). */
export function addStepOption(
  step: QuizStep,
  language: SiteLanguage = "ru",
): { step: QuizStep; option: QuizOption } | null {
  if (step.options.length >= MAX_STEP_OPTIONS) return null;
  const dict = getSiteDictionary(language);
  const usedIds = new Set(step.options.map((item) => item.id));
  const id = uniqueOptionId(step.id, step.options.length, usedIds);
  const option: QuizOption = {
    id,
    label: `${dict.optionPlaceholderPrefix} ${step.options.length + 1}`,
    description: "",
    imageUrl: "",
    nextStepId: null,
    priceImpact: 0,
  };
  return {
    step: { ...step, options: [...step.options, option] },
    option,
  };
}

/** Удаляет вариант ответа по ID, сохраняя минимум MIN_STEP_OPTIONS вариантов. */
export function removeStepOption(step: QuizStep, optionId: string): QuizStep | null {
  if (step.options.length <= MIN_STEP_OPTIONS) return null;
  const nextOptions = step.options.filter((item) => item.id !== optionId);
  if (nextOptions.length === step.options.length) return null;
  return { ...step, options: nextOptions };
}

/** Переставляет элемент массива на одну позицию вверх или вниз без мутации исходного массива. */
export function moveOption<T>(
  options: readonly T[],
  index: number,
  direction: "up" | "down",
): T[] {
  const target = direction === "up" ? index - 1 : index + 1;
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= options.length ||
    target < 0 ||
    target >= options.length
  ) {
    return [...options];
  }
  const next = [...options];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

/** Переставляет вариант ответа шага на одну позицию вверх или вниз; возвращает null, если сдвиг невозможен. */
export function moveStepOption(
  step: QuizStep,
  index: number,
  direction: "up" | "down",
): QuizStep | null {
  const nextOptions = moveOption(step.options, index, direction);
  if (nextOptions.every((item, itemIndex) => item === step.options[itemIndex])) {
    return null;
  }
  return { ...step, options: nextOptions };
}
