import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { getGoogleSheetsServiceAccountEmail, isGoogleSheetsConfigured } from "@/lib/google-sheets";

export async function GET() {
  await connection();
  try {
    await getEffectiveUserId();
    return Response.json(
      {
        configured: isGoogleSheetsConfigured(),
        serviceAccountEmail: getGoogleSheetsServiceAccountEmail(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Ошибка авторизации." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
