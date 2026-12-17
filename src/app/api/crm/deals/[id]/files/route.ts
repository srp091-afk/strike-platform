import { connection } from "next/server";

import { assertDealScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { uploadDealFilesCore } from "@/lib/crm/timeline";
import {
  createCrmStorageHelpers,
  resolveCrmAuthor,
} from "@/lib/crm/timeline-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const userId = ctx.userId;
    const { id } = await context.params;
    if (!isCrmUuid(id)) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const adminPreCheck = createSupabaseAdminClient();
    const scopeCheck = await assertDealScopeAccess(adminPreCheck, ctx, id);
    if (!scopeCheck) {
      return Response.json({ error: "Сделка не найдена." }, { status: 404 });
    }

    const form = await request.formData().catch(() => null);
    if (!form) {
      return Response.json({ error: "Нужен multipart/form-data запрос." }, { status: 400 });
    }

    const rawEntries = [
      ...form.getAll("files"),
      ...form.getAll("file"),
    ].filter((entry): entry is File => entry instanceof File);

    if (rawEntries.length === 0) {
      return Response.json({ error: "Выберите хотя бы один файл." }, { status: 400 });
    }

    const files = await Promise.all(
      rawEntries.map(async (file) => ({
        name: file.name || "file",
        size: file.size,
        mimeType: file.type || "",
        bytes: Buffer.from(await file.arrayBuffer()),
      })),
    );

    const admin = createSupabaseAdminClient();
    const storage = createCrmStorageHelpers(admin);
    const author = await resolveCrmAuthor();

    const items = await uploadDealFilesCore(admin, userId, id, files, author, {
      uploadStorage: storage.uploadStorage,
      signUrl: storage.signUrl,
    });

    return Response.json({ items }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить файлы.");
  }
}
