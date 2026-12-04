import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import type { VoiceProvider } from "@/lib/voice/types";
import { listAvailableVoices, lookupVoiceById } from "@/lib/voice/voices";

export async function GET(request: Request) {
  await connection();
  try {
    await getEffectiveUserId();
    const params = new URL(request.url).searchParams;
    const rawProvider = params.get("provider");
    const provider: VoiceProvider | undefined =
      rawProvider === "elevenlabs" || rawProvider === "openai" ? rawProvider : undefined;
    const voiceId = params.get("voiceId")?.trim();

    if (voiceId) {
      const lookup = await lookupVoiceById(voiceId, provider ?? "elevenlabs");
      if (!lookup.ok) {
        return Response.json(
          { error: lookup.error },
          { status: lookup.status, headers: { "Cache-Control": "no-store" } },
        );
      }
      return Response.json(
        { voice: lookup.voice, verified: lookup.verified },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const result = await listAvailableVoices(provider);
    return Response.json(result, { headers: { "Cache-Control": "private, max-age=60" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось загрузить голоса.";
    const status = message.includes("Нужно войти") ? 401 : deniedStatus(error);
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
