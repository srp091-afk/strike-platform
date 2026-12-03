import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import type { VoiceProvider } from "@/lib/voice/types";
import { listAvailableVoices } from "@/lib/voice/voices";

export async function GET(request: Request) {
  await connection();
  try {
    await getEffectiveUserId();
    const rawProvider = new URL(request.url).searchParams.get("provider");
    const provider: VoiceProvider | undefined =
      rawProvider === "elevenlabs" || rawProvider === "openai" ? rawProvider : undefined;

    const result = await listAvailableVoices(provider);
    return Response.json(result, { headers: { "Cache-Control": "private, max-age=60" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось загрузить голоса.";
    const status = message.includes("Нужно войти") ? 401 : deniedStatus(error);
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
