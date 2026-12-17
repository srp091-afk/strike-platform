import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { listAdProjectCards } from "@/lib/ad-projects";

export async function GET() {
  await connection();

  try {
    const gate = await guardModuleRoute("ads", "Нужно войти через Google.");
    if (!gate.ok) return gate.response;
    const projects = await listAdProjectCards(gate.access.userId);
    return Response.json(
      { projects },
      { headers: { "Cache-Control": "private, max-age=15, stale-while-revalidate=60" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить проекты." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
