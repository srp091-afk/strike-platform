import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET = "widget_avatars";
const MAX_LOGO_BYTES = 3 * 1024 * 1024;

const LOGO_CONTENT_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

let bucketChecked: Promise<void> | null = null;

async function ensureLogoBucket(supabase: ReturnType<typeof createSupabaseAdminClient>) {
  if (!bucketChecked) {
    bucketChecked = (async () => {
      const existing = await supabase.storage.getBucket(BUCKET);
      if (existing.data) return;
      const created = await supabase.storage.createBucket(BUCKET, {
        public: true,
        allowedMimeTypes: Object.keys(LOGO_CONTENT_TYPES),
        fileSizeLimit: MAX_LOGO_BYTES,
      });
      if (created.error && !created.error.message.toLowerCase().includes("already exists")) {
        throw new Error(created.error.message);
      }
    })().catch((error) => {
      bucketChecked = null;
      throw error;
    });
  }
  await bucketChecked;
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const { id: agentId } = await params;
    if (!UUID_PATTERN.test(agentId)) {
      return Response.json({ error: "Сначала сохраните голосового агента." }, { status: 400 });
    }

    const userId = await getEffectiveUserId();
    const supabase = createSupabaseAdminClient();
    const ownerCheck = await supabase
      .from("agents")
      .select("id")
      .eq("id", agentId)
      .eq("user_id", userId)
      .eq("agent_type", "voice")
      .maybeSingle();

    if (ownerCheck.error || !ownerCheck.data) {
      return Response.json({ error: "Голосовой агент не найден." }, { status: 404 });
    }

    const formData = await request.formData().catch(() => null);
    const file = formData?.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return Response.json({ error: "Выберите изображение для логотипа." }, { status: 400 });
    }
    if (file.size > MAX_LOGO_BYTES) {
      return Response.json({ error: "Файл слишком большой: максимум 3 МБ." }, { status: 400 });
    }

    const ext = LOGO_CONTENT_TYPES[file.type.toLowerCase()];
    if (!ext) {
      return Response.json({ error: "Поддерживаются только PNG, JPEG, WebP, GIF или AVIF." }, { status: 400 });
    }

    await ensureLogoBucket(supabase);
    const path = `${agentId}/demo-logo-${Date.now()}.${ext}`;
    const bytes = Buffer.from(await file.arrayBuffer());
    const upload = await supabase.storage.from(BUCKET).upload(path, bytes, {
      contentType: file.type.toLowerCase(),
      cacheControl: "3600",
      upsert: true,
    });

    if (upload.error) {
      return Response.json({ error: upload.error.message }, { status: 500 });
    }

    const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
    return Response.json({ url: data.publicUrl }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось загрузить логотип.";
    const status = message.includes("Нужно войти") ? 401 : deniedStatus(error);
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
