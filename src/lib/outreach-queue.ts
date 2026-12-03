import "server-only";

import { Client } from "@upstash/qstash";

/**
 * Фоновые задачи рассылки. Каждая строка базы = отдельное сообщение QStash -> POST OUTREACH_WORKER_URL.
 * Задержка между отправками считается заранее: к накопленной задержке добавляется случайное значение
 * в [min, max] минут, и передаётся в QStash как delay. Поэтому API-роуты не держат соединение
 * и не упираются в таймауты. Воркер (processOutreachLog) от транспорта не зависит: для BullMQ
 * достаточно заменить enqueueLogs.
 *
 * Env: QSTASH_TOKEN, OUTREACH_WORKER_URL, OUTREACH_WORKER_SECRET (+ QSTASH_*_SIGNING_KEY для проверки подписи).
 */

/** Максимальная отложенная доставка QStash на бесплатном плане: 7 дней. */
const MAX_DELAY_SECONDS = 7 * 24 * 60 * 60;

function campaignQueueLabel(campaignId: string) {
  return `outreach-c-${campaignId}`;
}

function campaignGenerationLabel(campaignId: string, generation: number) {
  return `outreach-c-${campaignId}-g-${generation}`;
}

function workerUrl() {
  const explicit = process.env.OUTREACH_WORKER_URL?.trim();
  if (explicit) return explicit;
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  return site ? `${site.replace(/\/$/, "")}/api/leads/worker` : null;
}

const FINAL_URL_TTL_MS = 10 * 60 * 1000;
const resolvedUrlCache = new Map<string, { url: string; expiresAt: number }>();

/** QStash не следует редиректам (apex -> www дают 308): заранее находим конечный адрес воркера (кэш 10 мин). */
async function resolveFinalUrl(start: string): Promise<string> {
  const cached = resolvedUrlCache.get(start);
  if (cached && Date.now() < cached.expiresAt) return cached.url;

  let current = start;
  for (let hop = 0; hop < 3; hop += 1) {
    try {
      const response = await fetch(current, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(5000) });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) current = new URL(location, current).toString();
      else break;
    } catch {
      break;
    }
  }
  resolvedUrlCache.set(start, { url: current, expiresAt: Date.now() + FINAL_URL_TTL_MS });
  return current;
}

export function outreachQueueConfigured() {
  return Boolean(process.env.QSTASH_TOKEN && process.env.OUTREACH_WORKER_SECRET && workerUrl());
}

async function publisher() {
  const token = process.env.QSTASH_TOKEN;
  const secret = process.env.OUTREACH_WORKER_SECRET;
  const configuredUrl = workerUrl();
  const url = configuredUrl ? await resolveFinalUrl(configuredUrl) : null;
  if (!token || !secret || !url) {
    return { error: "Очередь не настроена (QSTASH_TOKEN, OUTREACH_WORKER_SECRET, OUTREACH_WORKER_URL)." as const };
  }
  return { client: new Client({ token }), url, secret };
}

export async function enqueueLogs(
  logIds: string[],
  delays: { mode: "random" | "fixed"; minMinutes: number; maxMinutes: number; fixedMinutes: number },
  options?: { notBeforeSeconds?: number },
): Promise<{ queued: number; error?: string }> {
  const published = await publisher();
  if ("error" in published) return { queued: 0, error: published.error };
  const { client, url, secret } = published;
  const notBefore = Math.max(0, Math.round(options?.notBeforeSeconds ?? 0));

  let elapsedSeconds = 0;
  let queued = 0;
  for (const logId of logIds) {
    // «Фиксированная» пауза — ровно N минут между отправками; «случайная» — значение из [min, max].
    const gapMinutes =
      delays.mode === "fixed"
        ? delays.fixedMinutes
        : delays.minMinutes + Math.random() * Math.max(0, delays.maxMinutes - delays.minMinutes);
    // Первое сообщение уходит сразу, пауза отсчитывается только между сообщениями.
    if (queued > 0) elapsedSeconds += Math.max(1, Math.round(gapMinutes * 60));
    const delay = elapsedSeconds + notBefore;
    if (delay > MAX_DELAY_SECONDS) break;
    try {
      await client.publishJSON({
        url,
        body: { logId },
        ...(delay > 0 ? { delay } : {}),
        retries: 2,
        // Дублирующая защита: воркер принимает либо подпись QStash, либо этот секрет.
        headers: { "x-outreach-secret": secret },
      });
      queued += 1;
    } catch (error) {
      return { queued, error: `QStash: ${error instanceof Error ? error.message : "ошибка публикации"}` };
    }
  }
  return { queued };
}

/** Публикует уже посчитанные задержки батчами. delaySeconds — секунды от текущего момента. */
const QSTASH_BATCH_SIZE = 50;

export async function cancelCampaignQueue(
  campaignId: string,
  options?: { generation?: number },
): Promise<{ cancelled: number; error?: string }> {
  const token = process.env.QSTASH_TOKEN?.trim();
  if (!token) return { cancelled: 0 };

  const client = new Client({ token });
  const label =
    typeof options?.generation === "number"
      ? campaignGenerationLabel(campaignId, options.generation)
      : campaignQueueLabel(campaignId);
  try {
    const result = await client.messages.cancel({ filter: { label } });
    return { cancelled: result.cancelled ?? 0 };
  } catch (error) {
    const message = error instanceof Error ? error.message : "ошибка отмены";
    console.warn(`[outreach-queue] не удалось отменить задачи QStash (${label}): ${message}`);
    return { cancelled: 0, error: message };
  }
}

export async function enqueueAt(
  items: Array<{ logId: string; delaySeconds: number; dueAt?: string }>,
  options?: { campaignId?: string; generation?: number; dedupSuffix?: string },
): Promise<{ queued: number; error?: string }> {
  if (items.length === 0) return { queued: 0 };
  const published = await publisher();
  if ("error" in published) return { queued: 0, error: published.error };
  const { client, url, secret } = published;
  let queued = 0;

  for (let start = 0; start < items.length; start += QSTASH_BATCH_SIZE) {
    const chunk = items.slice(start, start + QSTASH_BATCH_SIZE);
    try {
      await client.batchJSON(
        chunk.map((item) => {
          const delay = Math.min(MAX_DELAY_SECONDS, Math.max(0, Math.round(item.delaySeconds)));
          const label = options?.campaignId
            ? typeof options.generation === "number"
              ? [campaignQueueLabel(options.campaignId), campaignGenerationLabel(options.campaignId, options.generation)]
              : campaignQueueLabel(options.campaignId)
            : undefined;
          const deduplicationId =
            options?.campaignId && typeof options.generation === "number"
              ? options.dedupSuffix
                ? `outreach-${options.campaignId}-g${options.generation}-${item.logId}-${options.dedupSuffix}`
                : `outreach-${options.campaignId}-g${options.generation}-${item.logId}`
              : undefined;
          return {
            url,
            body: {
              logId: item.logId,
              ...(options?.campaignId ? { campaignId: options.campaignId } : {}),
              ...(typeof options?.generation === "number" ? { generation: options.generation } : {}),
              ...(item.dueAt ? { dueAt: item.dueAt } : {}),
            },
            ...(delay > 0 ? { delay } : {}),
            ...(label ? { label } : {}),
            ...(deduplicationId ? { deduplicationId } : {}),
            retries: 3,
            headers: { "x-outreach-secret": secret },
          };
        }),
      );
      queued += chunk.length;
    } catch (error) {
      return { queued, error: `QStash: ${error instanceof Error ? error.message : "ошибка публикации"}` };
    }
  }

  return { queued };
}
