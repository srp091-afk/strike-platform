import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { listOwnedEmailSites } from "@/lib/leads/email-sequence-server";

export async function GET() {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const sites = await listOwnedEmailSites(gate.access.userId);
    return Response.json({ sites }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить сайты." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
