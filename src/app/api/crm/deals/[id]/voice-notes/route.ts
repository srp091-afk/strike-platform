import { connection } from "next/server";

import { assertDealScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { createVoiceNoteCore } from "@/lib/crm/timeline";
import {
  createCrmStorageHelpers,
  resolveCrmAuthor,
  transcribeCrmVoiceAudio,
} from "@/lib/crm/timeline-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 45;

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
    const audio = form?.get("audio");
    if (!(audio instanceof Blob)) {
      return Response.json({ error: "Передайте аудиофайл в поле audio." }, { status: 400 });
    }

    const rawDuration = form?.get("durationSec");
    const parsedDuration =
      typeof rawDuration === "string" && rawDuration.trim()
        ? Number(rawDuration)
        : null;

    const bytes = Buffer.from(await audio.arrayBuffer());
    const admin = createSupabaseAdminClient();
    const storage = createCrmStorageHelpers(admin);
    const author = await resolveCrmAuthor();

    const item = await createVoiceNoteCore(
      admin,
      userId,
      id,
      {
        bytes,
        mimeType: audio.type || "audio/webm",
        durationSec:
          parsedDuration !== null && Number.isFinite(parsedDuration) ? parsedDuration : null,
        author,
      },
      {
        uploadStorage: storage.uploadStorage,
        signUrl: storage.signUrl,
        transcribe: transcribeCrmVoiceAudio,
      },
    );

    return Response.json({ item }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось сохранить голосовую заметку.");
  }
}
