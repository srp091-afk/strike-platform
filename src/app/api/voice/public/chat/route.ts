import { after, connection, type NextRequest } from "next/server";

import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { syncVoiceSessionBilling } from "@/lib/voice/billing";
import { parseDemoLangParam } from "@/lib/voice/demo-i18n";
import { dispatchVoiceSessionEnded } from "@/lib/voice/integrations-dispatch";
import {
  appendVoiceTranscriptEntries,
  closeVoiceSession,
  streamVoiceAgentReply,
  type VoiceChatHistoryItem,
} from "@/lib/voice/pipeline";
import { authorizePublicVoiceSession, invalidateVoiceAuthCache } from "@/lib/voice/public-auth";

export const maxDuration = 60;

const MAX_MESSAGES = 16;
const MAX_MESSAGE_CHARS = 2000;
const RATE_MAX_REQUESTS = 60;

function readMessages(value: unknown, allowCheckIn = false): VoiceChatHistoryItem[] | null {
  if (!Array.isArray(value)) return null;
  const messages: VoiceChatHistoryItem[] = [];
  for (const item of value.slice(-MAX_MESSAGES)) {
    if (!item || typeof item !== "object") return null;
    const { role, content } = item as { role?: unknown; content?: unknown };
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    const text = content.trim().slice(0, MAX_MESSAGE_CHARS);
    if (text) messages.push({ role, content: text });
  }
  if (allowCheckIn) return messages;
  return messages.length > 0 && messages[messages.length - 1]!.role === "user" ? messages : null;
}

export async function POST(request: NextRequest) {
  await connection();
  const reqStart = performance.now();

  if (isRateLimited("voice-public-chat", clientIp(request), RATE_MAX_REQUESTS)) {
    return Response.json({ error: "Слишком много запросов. Попробуйте позже." }, { status: 429 });
  }

  const authStart = performance.now();
  const auth = await authorizePublicVoiceSession(request);
  const authMs = Math.round(performance.now() - authStart);
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as {
    messages?: unknown;
    source?: unknown;
    silenceCheckIn?: unknown;
    attempt?: unknown;
    silenceSec?: unknown;
    stream?: unknown;
    wsTts?: unknown;
    preferredLanguage?: unknown;
  } | null;

  const isCheckIn = body?.silenceCheckIn === true;
  const messages = readMessages(body?.messages, isCheckIn);
  if (!messages) {
    return Response.json({ error: "Нужна история сообщений, последнее — от пользователя." }, { status: 400 });
  }

  const wantsNdjson =
    body?.stream === true || Boolean(request.headers.get("accept")?.toLowerCase().includes("application/x-ndjson"));
  const inputSource = body?.source === "text" ? "text" : "voice";
  const lastUserText = isCheckIn ? "" : messages[messages.length - 1]!.content;
  const attempt = Math.min(3, Math.max(1, Math.round(Number(body?.attempt) || 1)));
  const silenceSec = Math.min(180, Math.max(1, Math.round(Number(body?.silenceSec) || 8)));
  const { agent, session, payload } = auth.context;
  const preferredLanguage = parseDemoLangParam(body?.preferredLanguage) ?? parseDemoLangParam(payload.lang);

  try {
    const llmInitStart = performance.now();
    const { stream, ragMs, collectFullText } = await streamVoiceAgentReply({
      agent,
      session,
      messages,
      lastUserText,
      signal: request.signal,
      silenceCheckIn: isCheckIn ? { attempt, silenceSec } : undefined,
      ndjson: wantsNdjson,
      preferredLanguage,
    });
    const llmInitMs = Math.max(0, Math.round(performance.now() - llmInitStart - ragMs));
    const totalInitMs = Math.round(performance.now() - reqStart);

    const userTs = new Date().toISOString();
    after(async () => {
      const done = await collectFullText();
      const entries = [
        ...(isCheckIn ? [] : [{ role: "user" as const, text: lastUserText, source: inputSource as "voice" | "text", ts: userTs }]),
        ...(done.text
          ? [{ role: "assistant" as const, text: done.text, source: "voice" as const, ts: new Date().toISOString() }]
          : []),
      ];
      if (entries.length === 0) return;

      const updated = await appendVoiceTranscriptEntries({
        sessionId: session.id,
        entries,
        turnsIncrement: isCheckIn ? 0 : 1,
        tokensIncrement: done.tokens,
        ttsCharsIncrement: body?.wsTts === true ? done.text.length : 0,
      });

      const billing = await syncVoiceSessionBilling({
        sessionId: session.id,
        userId: agent.userId,
        agentName: agent.name,
        scPerMinute: agent.config.sc_per_minute,
        durationSeconds: updated?.durationSeconds ?? 1,
        turnsCount: updated?.turnsCount ?? session.turnsCount + (isCheckIn ? 0 : 1),
      });

      if (billing.exhausted) {
        await closeVoiceSession({
          sessionId: session.id,
          agentId: agent.id,
          status: "limit_reached",
          durationSeconds: updated?.durationSeconds,
          userId: agent.userId,
          agentName: agent.name,
          scPerMinute: agent.config.sc_per_minute,
        });
        invalidateVoiceAuthCache({ sessionId: session.id });
        await dispatchVoiceSessionEnded({
          agentId: agent.id,
          sessionId: session.id,
          status: "limit_reached",
          durationSec: updated?.durationSeconds,
        });
      }
    });

    return new Response(stream, {
      headers: {
        "Content-Type": wantsNdjson ? "application/x-ndjson; charset=utf-8" : "text/plain; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
        "Server-Timing": `auth;dur=${authMs}, rag;dur=${ragMs}, llm_init;dur=${llmInitMs}, total;dur=${totalInitMs}`,
      },
    });
  } catch (error) {
    console.error("[voice public chat]", error instanceof Error ? error.message : error);
    return Response.json({ error: "Не удалось получить ответ голосового агента." }, { status: 502 });
  }
}
