import { connection, type NextRequest } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { listMessages } from "@/lib/chats";
import { handleChatMessagesGet } from "@/lib/chats-core";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  await connection();

  try {
    const { id } = await params;
    const result = await handleChatMessagesGet(id, request.nextUrl.searchParams, {
      getEffectiveUserId,
      listMessages,
    });

    return Response.json(result.body, {
      status: result.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить сообщения." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
