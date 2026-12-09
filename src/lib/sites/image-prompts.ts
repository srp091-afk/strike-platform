import type { StartLayout, ThemePreset } from "@/lib/sites/quiz-schema";

const NO_TEXT_SUFFIX = "No text, no logos, no watermark.";

function cleanPromptText(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/no text[,.;\s]*no logos[,.;\s]*no watermark\.?/gi, "")
    .trim();
}

export function themeLightingCue(theme: ThemePreset): string {
  if (theme === "light_minimal") return "Bright natural daylight, clean airy architectural highlights.";
  if (theme === "editorial_warm") return "Warm golden daylight, natural tactile textures, calm editorial mood.";
  return "Soft moody low-key studio lighting, refined shadows, architectural depth.";
}

export function layoutFramingCue(layout: StartLayout): string {
  if (layout === "cinematic_hero" || layout === "spotlight_center") {
    return "Wide 16:9 shot, clean uncluttered negative space on the left for headline overlay, main subject positioned on the right.";
  }
  return "Clean wide 16:9 composition, one clear hero subject, generous calm negative space.";
}

/** Финальный английский промпт для hero-фона под Flux (с композицией, светом темы и запретом текста). */
export function finalizeFluxHeroPrompt(rawPrompt: string, theme: ThemePreset, layout: StartLayout): string {
  const base = cleanPromptText(rawPrompt);
  const subject = base.length >= 8
    ? base
    : "Refined modern editorial photograph tailored to the business subject, authentic environment, architectural framing";
  const parts = [subject.endsWith(".") ? subject : `${subject}.`];
  if (!/negative space|space on the left|composition/i.test(subject)) {
    parts.push(layoutFramingCue(layout));
  }
  if (!/daylight|low light|lighting|moody/i.test(subject)) {
    parts.push(themeLightingCue(theme));
  }
  parts.push(NO_TEXT_SUFFIX);
  return parts.join(" ").slice(0, 500);
}

/** Финальный английский промпт для иллюстрации варианта карточки квиза (4:3) или секции лендинга. */
export function finalizeFluxCardPrompt(rawPrompt: string): string {
  const base = cleanPromptText(rawPrompt);
  const subject = base.length >= 6
    ? base
    : "Editorial commercial photograph showing a single clean real-world option";
  const parts = [subject.endsWith(".") ? subject : `${subject}.`];
  if (!/lighting|daylight|photograph|editorial/i.test(subject)) {
    parts.push("Editorial photograph, clean framing, natural realistic lighting, sharp focus.");
  }
  parts.push(NO_TEXT_SUFFIX);
  return parts.join(" ").slice(0, 460);
}
