import { after, connection, type NextRequest } from "next/server";

import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { syncVoiceSessionBilling } from "@/lib/voice/billing";
import {
  appendVoiceTranscriptEntries,
  closeVoiceSession,
  streamVoiceAgentReply,
  type VoiceChatHistoryItem,
} from "@/lib/voice/pipeline";
import { authorizePublicVoiceSession } from "@/lib/voice/public-auth";

export const maxDuration = 60;

const MAX_MESSAGES = 16;
const MAX_MESSAGE_CHARS = 2000;
const RATE_MAX_REQUESTS = 60;

function readMessages(value: unknown): VoiceChatHistoryItem[] | null {
  if (!Array.isArray(value)) return null;
  const messages: VoiceChatHistoryItem[] = [];
  for (const item of value.slice(-MAX_MESSAGES)) {
    if (!item || typeof item !== "object") return null;
    const { role, content } = item as { role?: unknown; content?: unknown };
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    const text = content.trim().slice(0, MAX_MESSAGE_CHARS);
    if (text) messages.push({ role, content: text });
  }
  return messages.length > 0 && messages[messages.length - 1]!.role === "user" ? messages : null;
}

export async function POST(request: NextRequest) {
  await connection();

  if (isRateLimited("voice-public-chat", clientIp(request), RATE_MAX_REQUESTS)) {
    return Response.json({ error: "Слишком много запросов. Попробуйте позже." }, { status: 429 });
  }

  const auth = await authorizePublicVoiceSession(request);
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as {
    messages?: unknown;
    source?: unknown;
  } | null;

  const messages = readMessages(body?.messages);
  if (!messages) {
    return Response.json({ error: "Нужна история сообщений, последнее — от пользователя." }, { status: 400 });
  }

  const inputSource = body?.source === "text" ? "text" : "voice";
  const lastUserText = messages[messages.length - 1]!.content;
  const { agent, session } = auth.context;

  try {
    const { stream, collectFullText } = await streamVoiceAgentReply({
      agent,
      session,
      messages,
      lastUserText,
      signal: request.signal,
    });

    const userTs = new Date().toISOString();
    after(async () => {
      const done = await collectFullText();
      const entries = [
        { role: "user" as const, text: lastUserText, source: inputSource as "voice" | "text", ts: userTs },
        ...(done.text
          ? [{ role: "assistant" as const, text: done.text, source: "voice" as const, ts: new Date().toISOString() }]
          : []),
      ];
      const updated = await appendVoiceTranscriptEntries({
        sessionId: session.id,
        entries,
        turnsIncrement: 1,
        tokensIncrement: done.tokens,
      });

      const billing = await syncVoiceSessionBilling({
        sessionId: session.id,
        userId: agent.userId,
        agentName: agent.name,
        scPerMinute: agent.config.sc_per_minute,
        durationSeconds: updated?.durationSeconds ?? 1,
        turnsCount: updated?.turnsCount ?? session.turnsCount + 1,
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
      }
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
      },
    });
  } catch (error) {
    console.error("[voice public chat]", error instanceof Error ? error.message : error);
    return Response.json({ error: "Не удалось получить ответ голосового агента." }, { status: 502 });
  }
}
