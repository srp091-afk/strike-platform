import { after, connection, type NextRequest } from "next/server";
import type OpenAI from "openai";

import { humanizePrompt } from "@/lib/agents/humanize-text";
import { clientIp } from "@/lib/demo-rate-limit";
import { loadPublicTextAgentByDemoSlug } from "@/lib/demo/text-demo";
import {
  createSlidingWindowRateLimiter,
  sanitizeDemoChatMessages,
  TEXT_DEMO_MAX_HISTORY_MESSAGES,
  TEXT_DEMO_MAX_MESSAGE_CHARS,
  TEXT_DEMO_RATE_LIMIT_PER_MIN,
  TEXT_DEMO_RATE_WINDOW_MS,
} from "@/lib/demo/text-demo-config";
import { withKnowledge } from "@/lib/knowledge";
import { getOpenAI } from "@/lib/openai";
import {
  assertCanSpendAgentReply,
  CreditsExhaustedError,
  readUsageTokens,
  spendAgentReply,
} from "@/lib/strike-credits";
import { interpolatePrompt } from "@/lib/utils/prompt-parser";
import {
  buildDemoLanguageSystemDirective,
  parseDemoLangParam,
  type DemoLanguageCode,
} from "@/lib/voice/demo-i18n";

export const maxDuration = 60;

const ipRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: TEXT_DEMO_RATE_LIMIT_PER_MIN,
  windowMs: TEXT_DEMO_RATE_WINDOW_MS,
});

const sessionRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: TEXT_DEMO_RATE_LIMIT_PER_MIN,
  windowMs: TEXT_DEMO_RATE_WINDOW_MS,
});

const SPLIT_TAG_RE = /\[\s*split\s*\]/gi;

const FORMAT_RULE =
  "Отвечай чисто, дружелюбно и структурированно. Можно использовать базовый Markdown (абзацы, списки, **жирный**, кликабельные ссылки https://...). Никогда не выводи служебные теги вроде [SPLIT].";

function localizedRateLimitError(lang: DemoLanguageCode): string {
  if (lang === "en") return "Too many messages. Please wait a minute and try again.";
  if (lang === "sk") return "Príliš veľa správ. Počkajte minútu a skúste to znova.";
  return "Слишком много сообщений. Подождите минуту и попробуйте снова.";
}

function localizedCreditsError(lang: DemoLanguageCode): string {
  if (lang === "en") return "The demo assistant is temporarily unavailable. Please try again later.";
  if (lang === "sk") return "Demo asistent je dočasne nedostupný. Skúste to neskôr.";
  return "Демо-агент сейчас временно недоступен. Попробуйте позже.";
}

function localizedChatError(lang: DemoLanguageCode): string {
  if (lang === "en") return "Failed to get a response from the agent. Please try again.";
  if (lang === "sk") return "Nepodarilo sa získať odpoveď od agenta. Skúste to znova.";
  return "Не удалось получить ответ от агента. Попробуйте ещё раз.";
}

function stripSplitTags(chunk: string): string {
  return chunk.replace(SPLIT_TAG_RE, "");
}

function toResponseInput(
  systemPrompt: string,
  messages: Array<{ role: "user" | "assistant"; content: string }>,
): OpenAI.Responses.ResponseInput {
  return [
    { role: "system", content: systemPrompt },
    ...messages.map((m) => ({ role: m.role, content: m.content })),
  ];
}

/**
 * Публичный стриминг-чат текстового агента на /demo/[slug].
 * - Без авторизации посетителя.
 * - Строго изолирован от боевой CRM, conversations, сообщений и вебхуков.
 * - Использует реальную модель, системный промпт и базу знаний (RAG) агента.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  await connection();
  const { slug } = await params;

  const body = (await request.json().catch(() => null)) as {
    messages?: unknown;
    sessionId?: unknown;
    lang?: unknown;
  } | null;

  const hasExplicitLang = typeof body?.lang === "string" && body.lang.trim().length > 0;
  const demoLang: DemoLanguageCode = parseDemoLangParam(body?.lang) ?? "ru";

  const ip = clientIp(request);
  const ipCheck = ipRateLimiter.check(`ip:${ip}`);
  if (!ipCheck.allowed) {
    return Response.json(
      { error: localizedRateLimitError(demoLang), retryAfterSec: ipCheck.retryAfterSec },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(ipCheck.retryAfterSec),
        },
      },
    );
  }

  const rawSessionId =
    typeof body?.sessionId === "string" ? body.sessionId.trim().slice(0, 80) : "";
  if (rawSessionId) {
    const sessionCheck = sessionRateLimiter.check(`sess:${slug.toLowerCase()}:${rawSessionId}`);
    if (!sessionCheck.allowed) {
      return Response.json(
        { error: localizedRateLimitError(demoLang), retryAfterSec: sessionCheck.retryAfterSec },
        {
          status: 429,
          headers: {
            "Cache-Control": "no-store",
            "Retry-After": String(sessionCheck.retryAfterSec),
          },
        },
      );
    }
  }

  const messages = sanitizeDemoChatMessages(body?.messages, {
    maxMessages: TEXT_DEMO_MAX_HISTORY_MESSAGES,
    maxMessageChars: TEXT_DEMO_MAX_MESSAGE_CHARS,
  });
  if (!messages) {
    return Response.json(
      { error: "Нужна история сообщений, последнее — от пользователя." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const availability = await loadPublicTextAgentByDemoSlug(slug);
  if (!availability.ok) {
    return Response.json(
      { error: availability.error, reason: availability.reason },
      { status: availability.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { agent } = availability;
  try {
    await assertCanSpendAgentReply(agent.userId);
  } catch (failure) {
    if (failure instanceof CreditsExhaustedError) {
      return Response.json(
        { error: localizedCreditsError(demoLang) },
        { status: 402, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json(
      { error: localizedChatError(demoLang) },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }

  const lastUserText = messages[messages.length - 1]!.content;
  const basePrompt = interpolatePrompt(
    agent.systemPrompt.trim() || "You are a helpful AI assistant.",
    { source: "web" },
  );
  const humanizeRule = humanizePrompt(agent.humanize);
  const langRule = hasExplicitLang ? buildDemoLanguageSystemDirective(demoLang) : "";

  const combinedSystem = [basePrompt, FORMAT_RULE, humanizeRule, langRule]
    .filter(Boolean)
    .join("\n\n");

  const systemWithKnowledge = await withKnowledge(combinedSystem, agent.id, lastUserText, {
    timeoutMs: 6000,
    signal: request.signal,
  });

  const encoder = new TextEncoder();
  let resolveTokens!: (tokens: number) => void;
  const tokensPromise = new Promise<number>((resolve) => {
    resolveTokens = resolve;
  });

  const openai = getOpenAI();
  const isResponsesModel = agent.model.includes("gpt-6");

  try {
    if (isResponsesModel) {
      const responseStream = await openai.responses.create(
        {
          model: agent.model,
          input: toResponseInput(systemWithKnowledge, messages),
          stream: true,
        },
        { signal: request.signal },
      );

      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          let totalTokens = 0;
          try {
            for await (const event of responseStream) {
              if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
                const text = stripSplitTags(event.delta);
                if (text) controller.enqueue(encoder.encode(text));
              } else if (event.type === "response.completed") {
                totalTokens = readUsageTokens(event.response?.usage);
              }
            }
          } catch (error) {
            if (!request.signal.aborted) {
              console.error("[text demo chat] responses stream", error instanceof Error ? error.message : error);
            }
          } finally {
            resolveTokens(totalTokens);
            controller.close();
          }
        },
        cancel() {
          responseStream.controller.abort();
          resolveTokens(0);
        },
      });

      after(async () => {
        const tokens = await tokensPromise;
        if (tokens > 0) {
          await spendAgentReply({ userId: agent.userId, totalTokens: tokens });
        }
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }

    const completion = await openai.chat.completions.create(
      {
        model: agent.model,
        temperature: agent.temperature,
        stream: true,
        stream_options: { include_usage: true },
        messages: [
          { role: "system", content: systemWithKnowledge },
          ...messages,
        ],
      },
      { signal: request.signal },
    );

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let totalTokens = 0;
        try {
          for await (const part of completion) {
            const delta = part.choices[0]?.delta?.content;
            if (delta) {
              const clean = stripSplitTags(delta);
              if (clean) controller.enqueue(encoder.encode(clean));
            }
            if (part.usage) {
              totalTokens = readUsageTokens(part.usage);
            }
          }
        } catch (error) {
          if (!request.signal.aborted) {
            console.error("[text demo chat] stream", error instanceof Error ? error.message : error);
          }
        } finally {
          resolveTokens(totalTokens);
          controller.close();
        }
      },
      cancel() {
        completion.controller.abort();
        resolveTokens(0);
      },
    });

    after(async () => {
      const tokens = await tokensPromise;
      if (tokens > 0) {
        await spendAgentReply({ userId: agent.userId, totalTokens: tokens });
      }
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    console.error("[text demo chat]", error instanceof Error ? error.message : error);
    resolveTokens(0);
    return Response.json(
      { error: localizedChatError(demoLang) },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
