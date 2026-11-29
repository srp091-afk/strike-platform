import { connection } from "next/server";

import { deniedStatus } from "@/lib/account-context";
import { requireCrmUser } from "@/lib/crm/guard";
import { listCrmLeads, listNewCrmCreatedAt } from "@/lib/crm/leads";

export async function GET(request: Request) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const url = new URL(request.url);
    if (url.searchParams.get("view") === "times") {
      return Response.json({ createdAt: await listNewCrmCreatedAt(userId) });
    }
    const siteId = url.searchParams.get("siteId")?.trim() ?? "";
    const from = url.searchParams.get("from")?.trim() ?? "";
    const leads = await listCrmLeads(userId, {
      siteId: /^[0-9a-f-]{36}$/i.test(siteId) ? siteId : undefined,
      from: Number.isFinite(Date.parse(from)) ? new Date(from).toISOString() : undefined,
    });
    return Response.json({ leads });
  } catch (error) {
    return Response.json({ error: "Нет доступа к заявкам." }, { status: deniedStatus(error, 401) });
  }
}
