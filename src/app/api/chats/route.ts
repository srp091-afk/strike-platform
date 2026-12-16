import { connection, type NextRequest } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { listConversationsPage, listMessages } from "@/lib/chats";
import { handleChatsGet } from "@/lib/chats-core";

export async function GET(request: NextRequest) {
  await connection();

  try {
    const result = await handleChatsGet(request.nextUrl.searchParams, {
      getEffectiveUserId,
      listConversationsPage,
      listMessages,
    });

    return Response.json(result.body, {
      status: result.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить чаты." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
