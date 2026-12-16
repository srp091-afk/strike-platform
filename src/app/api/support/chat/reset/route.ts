import { connection } from "next/server";

import { getAccountProfile } from "@/lib/auth-user";
import { isMissingSupportSchemaError } from "@/lib/support/pure";
import { resetSupportThread } from "@/lib/support/server";

export async function POST(request: Request) {
  await connection();

  const account = await getAccountProfile();
  if (!account) {
    return Response.json({ error: "Требуется авторизация." }, { status: 401 });
  }

  let pathname = "/";
  try {
    const body = (await request.json().catch(() => null)) as { pathname?: unknown } | null;
    if (body && typeof body.pathname === "string" && body.pathname.trim()) {
      pathname = body.pathname.trim().slice(0, 300);
    }
  } catch {
    // ignore
  }

  try {
    const threadId = await resetSupportThread(account.id, pathname);
    return Response.json({ threadId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось сбросить диалог.";
    return Response.json(
      { error: message },
      { status: isMissingSupportSchemaError(message) ? 503 : 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
