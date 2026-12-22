import { revalidatePath } from "next/cache";
import { connection } from "next/server";

import { deniedStatus } from "@/lib/account-context";
import {
  loadWorkspaceTextAgentDemo,
  saveWorkspaceTextAgentDemo,
  TextDemoError,
} from "@/lib/demo/text-demo";
import { guardWorkspaceSectionRoute } from "@/lib/workspace-guard";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorStatus(error: unknown): number {
  if (error instanceof TextDemoError) return error.status;
  if (error instanceof Error && error.message.includes("Нужно войти")) return 401;
  return deniedStatus(error);
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const gate = await guardWorkspaceSectionRoute("agents");
    if (!gate.ok) return gate.response;

    const { id } = await params;
    if (!UUID_PATTERN.test(id)) {
      return Response.json(
        { error: "Сначала сохраните агента." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const result = await loadWorkspaceTextAgentDemo(id, gate.context.effectiveUserId);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Не удалось загрузить настройки демо.";
    return Response.json(
      { error: message },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const gate = await guardWorkspaceSectionRoute("agents");
    if (!gate.ok) return gate.response;

    const { id } = await params;
    if (!UUID_PATTERN.test(id)) {
      return Response.json(
        { error: "Сначала сохраните агента." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const body = (await request.json().catch(() => null)) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return Response.json(
        { error: "Некорректный JSON." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const result = await saveWorkspaceTextAgentDemo(
      id,
      gate.context.effectiveUserId,
      body,
    );
    revalidatePath("/agents");
    return Response.json(
      { ok: true, ...result },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Не удалось сохранить настройки демо.";
    return Response.json(
      { error: message },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
