import { generateRandomDemoSlug, type VoiceDemoConfig } from "@/lib/voice/types";

export type DemoLinkStatusResult =
  | { ok: true; remainingTotalSeconds: number | null }
  | { ok: false; reason: "disabled" | "expired" | "limit_reached" };

/** Проверяет, истёк ли срок действия публичной демо-ссылки на указанный момент времени. */
export function isDemoLinkExpired(expiresAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  return Number.isFinite(parsed) && parsed <= nowMs;
}

/** Оценивает доступность публичной демо-ссылки по активности агента, дате истечения и лимиту минут. */
export function evaluateDemoLinkStatus(input: {
  isActive: boolean;
  demo: Pick<VoiceDemoConfig, "enabled" | "slug" | "expiresAt" | "maxTotalMinutes">;
  usedSeconds?: number;
  nowMs?: number;
}): DemoLinkStatusResult {
  if (!input.isActive || !input.demo.enabled || !input.demo.slug.trim()) {
    return { ok: false, reason: "disabled" };
  }

  if (isDemoLinkExpired(input.demo.expiresAt, input.nowMs)) {
    return { ok: false, reason: "expired" };
  }

  const maxTotalSeconds = input.demo.maxTotalMinutes ? input.demo.maxTotalMinutes * 60 : null;
  const usedSeconds = Math.max(0, input.usedSeconds ?? 0);

  if (maxTotalSeconds !== null && usedSeconds >= maxTotalSeconds) {
    return { ok: false, reason: "limit_reached" };
  }

  return {
    ok: true,
    remainingTotalSeconds: maxTotalSeconds !== null ? Math.max(0, maxTotalSeconds - usedSeconds) : null,
  };
}

/** Формирует патч включения публичного демо: подбирает slug и сбрасывает уже истёкший срок действия. */
export function buildEnableDemoPatch(demo: VoiceDemoConfig, nowMs = Date.now()): Partial<VoiceDemoConfig> {
  const patch: Partial<VoiceDemoConfig> = { enabled: true };
  if (!demo.slug.trim()) {
    patch.slug = generateRandomDemoSlug(9);
  }
  if (isDemoLinkExpired(demo.expiresAt, nowMs)) {
    patch.expiresAt = null;
  }
  return patch;
}

/** Формирует патч перегенерации демо-ссылки: новый slug, сброс счётчика минут и очистка истёкшей даты. */
export function buildRegeneratedDemoPatch(demo: VoiceDemoConfig, nowMs = Date.now()): Partial<VoiceDemoConfig> {
  const currentSlug = demo.slug.trim();
  let nextSlug = generateRandomDemoSlug(9);
  for (let attempt = 0; attempt < 5 && nextSlug === currentSlug; attempt += 1) {
    nextSlug = generateRandomDemoSlug(9);
  }

  const patch: Partial<VoiceDemoConfig> = {
    slug: nextSlug,
    usageResetAt: new Date(nowMs).toISOString(),
  };

  if (isDemoLinkExpired(demo.expiresAt, nowMs)) {
    patch.expiresAt = null;
  }

  return patch;
}

/**
 * На сервере при создании, первом включении, смене slug или сбросе лимита очищает уже истёкший expiresAt,
 * чтобы новая/перегенерированная ссылка не открывалась сразу как просроченная.
 */
export function sanitizeDemoConfigForSave(
  existingDemo: VoiceDemoConfig | null,
  nextDemo: VoiceDemoConfig,
  nowMs = Date.now(),
): VoiceDemoConfig {
  if (!nextDemo.enabled) return nextDemo;

  const isCreating = existingDemo === null;
  const wasJustEnabled = existingDemo !== null && !existingDemo.enabled && nextDemo.enabled;
  const slugChanged = existingDemo !== null && nextDemo.slug !== existingDemo.slug;
  const usageJustReset =
    existingDemo !== null && Boolean(nextDemo.usageResetAt) && nextDemo.usageResetAt !== existingDemo.usageResetAt;

  if ((isCreating || wasJustEnabled || slugChanged || usageJustReset) && isDemoLinkExpired(nextDemo.expiresAt, nowMs)) {
    return { ...nextDemo, expiresAt: null };
  }

  return nextDemo;
}
