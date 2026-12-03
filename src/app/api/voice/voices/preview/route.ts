import { connection } from "next/server";
import { z } from "zod";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { synthesizeVoicePreview } from "@/lib/voice/voices";

export const maxDuration = 30;

const previewSchema = z.object({
  provider: z.enum(["elevenlabs", "openai"]).default("elevenlabs"),
  voiceId: z.string().trim().min(1).max(80),
  text: z.string().trim().min(1).max(300),
  ttsModel: z.string().trim().max(80).optional(),
  speechRate: z.number().min(0.7).max(1.3).optional(),
  stability: z.number().min(0).max(1).optional(),
  similarity: z.number().min(0).max(1).optional(),
  style: z.number().min(0).max(1).optional(),
});

export async function POST(request: Request) {
  await connection();
  try {
    await getEffectiveUserId();
    const body = await request.json().catch(() => null);
    const parsed = previewSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error: parsed.error.issues[0]?.message ?? "Проверьте параметры озвучки." },
        { status: 400 },
      );
    }

    const result = await synthesizeVoicePreview(parsed.data);
    if (!result.ok) {
      return Response.json({ error: result.error }, { status: result.status, headers: { "Cache-Control": "no-store" } });
    }

    return new Response(result.audio, {
      headers: {
        "Content-Type": result.contentType,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось озвучить тестовую фразу.";
    const status = message.includes("Нужно войти") ? 401 : deniedStatus(error);
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
