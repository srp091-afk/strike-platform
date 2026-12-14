import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { deleteUserMediaAsset, MediaLibraryError } from "@/lib/media/media-library-server";

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const userId = await getEffectiveUserId();
    const { id } = await context.params;
    const result = await deleteUserMediaAsset(userId, id);
    if (!result.deleted) {
      return Response.json({ error: "Файл не найден в медиатеке." }, { status: 404 });
    }
    return Response.json({ ok: true, id: result.id });
  } catch (error) {
    const message =
      error instanceof Error && error.message.includes("Нужно войти")
        ? "Нужно войти."
        : error instanceof Error
          ? error.message
          : "Не удалось удалить файл.";
    const status =
      error instanceof MediaLibraryError
        ? error.status
        : deniedStatus(error, message === "Нужно войти." ? 401 : 500);
    return Response.json({ error: message }, { status });
  }
}
