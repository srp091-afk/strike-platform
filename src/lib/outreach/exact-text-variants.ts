/** Pure helpers for normalizing and picking randomized exact-text WhatsApp outreach variants. */

export const MAX_EXACT_TEXT_VARIANTS = 5;
export const MAX_EXACT_TEXT_LENGTH = 4000;

/**
 * Normalizes an array of exact-text variants (and optional legacy single-field fallback):
 * - keeps only string items, trims leading/trailing whitespace (preserving internal line breaks),
 * - drops empty/whitespace-only entries,
 * - caps the result at MAX_EXACT_TEXT_VARIANTS (5).
 * If the normalized array is empty and a non-empty legacyFallback is provided, returns [legacyFallback.trim()].
 */
export function normalizeExactTextVariants(
  variants: unknown,
  legacyFallback?: string | null,
): string[] {
  const normalized: string[] = [];
  if (Array.isArray(variants)) {
    for (const item of variants) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed) continue;
      normalized.push(trimmed);
      if (normalized.length >= MAX_EXACT_TEXT_VARIANTS) break;
    }
  }
  if (normalized.length > 0) return normalized;
  if (typeof legacyFallback === "string") {
    const trimmedLegacy = legacyFallback.trim();
    if (trimmedLegacy.length > 0) return [trimmedLegacy];
  }
  return [];
}

/** Returns editable textarea slots (always at least 1 element `[""]` when empty). */
export function getEditableExactTextVariants(
  variants: unknown,
  legacyFallback?: string | null,
): string[] {
  const normalized = normalizeExactTextVariants(variants, legacyFallback);
  return normalized.length > 0 ? normalized : [""];
}

export type PickExactTextVariantOptions = {
  excludeIndex?: number | null;
  rng?: () => number;
};

export type PickedExactTextVariant = {
  text: string;
  index: number;
};

/**
 * Picks a variant uniformly at random from `variants`.
 * - 0 variants -> null
 * - 1 variant -> always { text: variants[0], index: 0 }
 * - 2+ variants -> excludes `excludeIndex` (when valid) to reduce consecutive duplicate sends
 */
export function pickExactTextVariant(
  variants: readonly string[],
  options?: PickExactTextVariantOptions,
): PickedExactTextVariant | null {
  if (variants.length === 0) return null;
  if (variants.length === 1) return { text: variants[0], index: 0 };

  const allIndices = variants.map((_, index) => index);
  const excludeIndex = options?.excludeIndex;
  const candidateIndices =
    typeof excludeIndex === "number" &&
    Number.isInteger(excludeIndex) &&
    excludeIndex >= 0 &&
    excludeIndex < variants.length
      ? allIndices.filter((index) => index !== excludeIndex)
      : allIndices;

  const rng = options?.rng ?? Math.random;
  const raw = rng();
  const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON) : 0;
  const chosenIndex = candidateIndices[Math.floor(clamped * candidateIndices.length)] ?? candidateIndices[0];
  return { text: variants[chosenIndex], index: chosenIndex };
}
