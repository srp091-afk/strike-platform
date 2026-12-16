import { connection } from "next/server";

import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import { isMissingSupportSchemaError, isMissingSystemRoleColumnError } from "@/lib/support/pure";
import {
  getOrCreateSupportAgent,
  getSupportKnowledgeStats,
  runAdminSupportTest,
  updateSupportAgent,
} from "@/lib/support/server";

export const maxDuration = 60;

function errorStatus(error: unknown): number {
  if (error instanceof PlatformAdminError) return error.status;
  const msg = error instanceof Error ? error.message : "";
  if (isMissingSystemRoleColumnError(msg) || isMissingSupportSchemaError(msg)) return 503;
  return 500;
}

export async function GET() {
  await connection();
  try {
    const admin = await requirePlatformAdmin();
    const agent = await getOrCreateSupportAgent(admin.userId);
    const stats = await getSupportKnowledgeStats(agent.id);
    return Response.json(
      { agent, stats, migrationMissing: false },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Не удалось загрузить системного агента.";
    const status = errorStatus(error);
    if (status === 503) {
      return Response.json(
        { agent: null, stats: { filesCount: 0, chunksCount: 0 }, migrationMissing: true, error: msg },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json({ error: msg }, { status, headers: { "Cache-Control": "no-store" } });
  }
}

export async function PATCH(request: Request) {
  await connection();
  try {
    const admin = await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return Response.json({ error: "Некорректный JSON." }, { status: 400 });

    const agent = await updateSupportAgent(
      {
        name: typeof body.name === "string" ? body.name : undefined,
        model: typeof body.model === "string" ? body.model : undefined,
        temperature: typeof body.temperature === "number" ? body.temperature : undefined,
        systemPrompt: typeof body.systemPrompt === "string" ? body.systemPrompt : undefined,
        isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
      },
      admin.userId,
    );
    const stats = await getSupportKnowledgeStats(agent.id);
    return Response.json({ agent, stats }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось сохранить агента." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const question = typeof body?.question === "string" ? body.question.trim() : "";
    const pathname = typeof body?.pathname === "string" ? body.pathname.trim() : "/";
    const uiLanguage = body?.uiLanguage === "en" ? "en" : "ru";
    if (!question) {
      return Response.json({ error: "Введите тестовый вопрос." }, { status: 400 });
    }
    const result = await runAdminSupportTest({ question, pathname, uiLanguage });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось протестировать агента." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
