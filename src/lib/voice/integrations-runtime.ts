import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { isPrivateIpAddress, validateOutboundWebhookUrlSyntax } from "@/lib/voice/integrations";

const DEFAULT_WEBHOOK_TIMEOUT_MS = 5000;
const DEFAULT_DNS_TIMEOUT_MS = 3000;
const DEFAULT_TASK_TIMEOUT_MS = 8000;
const MAX_DEDUP_KEYS = 2000;

export type DnsLookupFn = (hostname: string, options: { all: true }) => Promise<Array<{ address: string }>>;

export function signVoiceWebhookPayload(body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function assertSafeOutboundWebhookUrl(
  rawUrl: string,
  options?: { lookupImpl?: DnsLookupFn },
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  const syntax = validateOutboundWebhookUrlSyntax(rawUrl);
  if (!syntax.ok) return syntax;

  const host = syntax.url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) === 0) {
    const dnsLookup = options?.lookupImpl ?? ((hostname: string, opts: { all: true }) => lookup(hostname, opts));
    try {
      const addresses = await withTimeout(
        dnsLookup(host, { all: true }),
        DEFAULT_DNS_TIMEOUT_MS,
        "DNS-проверка Webhook URL превысила время ожидания.",
      );
      if (!Array.isArray(addresses) || addresses.length === 0) {
        return { ok: false, error: "Не удалось разрешить домен Webhook URL." };
      }
      if (addresses.some((item) => isPrivateIpAddress(item.address))) {
        return { ok: false, error: "Целевой домен Webhook URL указывает на приватную сеть." };
      }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Не удалось проверить домен Webhook URL.",
      };
    }
  }

  return { ok: true, url: syntax.url };
}

export async function sendVoiceWebhookRequest(input: {
  url: string;
  secret?: string | null;
  payload: Record<string, unknown>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  lookupImpl?: DnsLookupFn;
}): Promise<{ ok: boolean; status: number; error?: string }> {
  const safe = await assertSafeOutboundWebhookUrl(input.url, { lookupImpl: input.lookupImpl });
  if (!safe.ok) {
    return { ok: false, status: 0, error: safe.error };
  }

  const timeoutMs = input.timeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS;
  const body = JSON.stringify(input.payload);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Strike-Event": typeof input.payload.event === "string" ? input.payload.event : "voice.event",
  };
  const secret = input.secret?.trim();
  if (secret) {
    headers["X-Strike-Signature"] = signVoiceWebhookPayload(body, secret);
  }

  const doFetch = input.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await doFetch(safe.url.toString(), {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      return { ok: false, status: response.status, error: "Редиректы для Webhook запрещены." };
    }
    if (!response.ok) {
      return { ok: false, status: response.status, error: `HTTP ${response.status}` };
    }
    return { ok: true, status: response.status };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      status: 0,
      error: aborted
        ? `Таймаут ${Math.max(1, Math.round(timeoutMs / 1000))} с`
        : error instanceof Error
          ? error.message
          : "Не удалось отправить вебхук.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export type IntegrationFanOutTask = {
  name: string;
  timeoutMs?: number;
  run: () => Promise<unknown>;
};

export type IntegrationFanOutResult = {
  name: string;
  ok: boolean;
  error?: string;
};

export async function runVoiceIntegrationsFanOut(
  tasks: IntegrationFanOutTask[],
): Promise<IntegrationFanOutResult[]> {
  if (tasks.length === 0) return [];
  const settled = await Promise.allSettled(
    tasks.map(async (task) => {
      const timeoutMs = task.timeoutMs ?? DEFAULT_TASK_TIMEOUT_MS;
      await withTimeout(task.run(), timeoutMs, `${task.name}: timeout ${timeoutMs}ms`);
      return task.name;
    }),
  );

  return settled.map((result, index) => {
    const name = tasks[index]?.name ?? `task_${index}`;
    if (result.status === "fulfilled") {
      return { name, ok: true };
    }
    const reason = result.reason instanceof Error ? result.reason.message : String(result.reason ?? "error");
    return { name, ok: false, error: reason };
  });
}

export function createSessionDeduplicator() {
  const completed = new Set<string>();
  const inFlight = new Map<string, Promise<boolean>>();

  function markCompleted(key: string) {
    if (completed.has(key)) return;
    if (completed.size >= MAX_DEDUP_KEYS) {
      const oldest = completed.values().next().value;
      if (oldest !== undefined) completed.delete(oldest);
    }
    completed.add(key);
  }

  return {
    async runOnce(
      key: string,
      fn: () => Promise<boolean>,
      externalStore?: {
        hasSynced?: () => Promise<boolean>;
        markSynced?: () => Promise<void>;
      },
    ): Promise<{ executed: boolean; skipped: boolean }> {
      if (completed.has(key)) {
        return { executed: false, skipped: true };
      }

      const active = inFlight.get(key);
      if (active) {
        await active;
        return { executed: false, skipped: true };
      }

      let executed = false;
      const task = (async () => {
        try {
          if (externalStore?.hasSynced) {
            const already = await externalStore.hasSynced().catch(() => false);
            if (already) {
              markCompleted(key);
              return false;
            }
          }
          const ok = await fn();
          if (ok) {
            markCompleted(key);
            executed = true;
            if (externalStore?.markSynced) {
              await externalStore.markSynced().catch(() => undefined);
            }
          }
          return ok;
        } finally {
          inFlight.delete(key);
        }
      })();

      inFlight.set(key, task);
      await task;
      return { executed, skipped: !executed };
    },
    clear() {
      completed.clear();
      inFlight.clear();
    },
  };
}
