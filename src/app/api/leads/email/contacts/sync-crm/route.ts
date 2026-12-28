import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { syncEmailContactsFromCrm } from "@/lib/leads/email-marketing-server";

export async function POST() {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const res = await syncEmailContactsFromCrm(gate.access.userId);
    if (res.migrationPending) {
      return Response.json(
        { error: "Примените миграцию 20261242_email_marketing_core.sql.", migrationPending: true },
        { status: 503 },
      );
    }
    return Response.json(res, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось синхронизировать из CRM." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
