import { connection } from "next/server";

import { deniedStatus } from "@/lib/account-context";
import { listVoiceAgentSessions } from "@/lib/voice/sessions";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const { id } = await params;
    const rawLimit = Number(new URL(request.url).searchParams.get("limit") ?? 50);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.round(rawLimit)) : 50;

    const result = await listVoiceAgentSessions(id, limit);
    if (!result) {
      return Response.json(
        { error: "Голосовой агент не найден." },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }

    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось загрузить сессии.";
    const status = message.includes("Нужно войти") ? 401 : deniedStatus(error);
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
