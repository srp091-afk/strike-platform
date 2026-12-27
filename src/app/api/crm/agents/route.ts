import { connection } from "next/server";

import { requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import type { CrmWorkspaceAgent } from "@/lib/crm/types";
import { isMissingSystemRoleColumnError } from "@/lib/support/pure";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET() {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const admin = createSupabaseAdminClient();

    let res = await admin
      .from("agents")
      .select("id, name, agent_type")
      .eq("user_id", ctx.userId)
      .is("system_role", null)
      .order("created_at", { ascending: false });

    if (
      res.error &&
      (isMissingSystemRoleColumnError(res.error.message) ||
        /\bagent_type\b/i.test(res.error.message))
    ) {
      res = (await admin
        .from("agents")
        .select("id, name")
        .eq("user_id", ctx.userId)
        .order("created_at", { ascending: false })) as unknown as typeof res;
    }

    if (res.error) {
      return Response.json({ error: res.error.message }, { status: 500 });
    }

    const agents: CrmWorkspaceAgent[] = ((res.data ?? []) as Array<Record<string, unknown>>)
      .map((row) => ({
        id: typeof row.id === "string" ? row.id : "",
        name:
          typeof row.name === "string" && row.name.trim()
            ? row.name.trim()
            : "Агент",
        agentType: (row.agent_type === "voice" ? "voice" : "text") as "text" | "voice",
      }))
      .filter((a) => Boolean(a.id));

    return Response.json({ agents });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить агентов.", 401);
  }
}
