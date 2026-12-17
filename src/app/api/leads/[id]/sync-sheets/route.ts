import { revalidatePath } from "next/cache";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { GoogleSheetsError } from "@/lib/google-sheets";
import { syncCampaignToGoogleSheets } from "@/lib/outreach-sheets-sync";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id } = await params;
    const summary = await syncCampaignToGoogleSheets(gate.access.userId, id);
    revalidatePath(`/leads/${id}`);
    return Response.json({ ok: true, ...summary }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = error instanceof GoogleSheetsError ? error.status : deniedStatus(error);
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось синхронизироваться с Google Таблицей." },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
