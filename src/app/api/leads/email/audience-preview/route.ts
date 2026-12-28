import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { normalizeEmailAudienceFilter } from "@/lib/leads/email-marketing";
import { queryEmailAudience } from "@/lib/leads/email-marketing-server";

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const body = (await request.json().catch(() => ({}))) as { audienceFilter?: unknown };
    const filter = normalizeEmailAudienceFilter(body.audienceFilter);
    const { matched, excludedCount } = await queryEmailAudience(gate.access.userId, filter);
    return Response.json(
      { count: matched.length, excludedCount },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось рассчитать аудиторию." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
