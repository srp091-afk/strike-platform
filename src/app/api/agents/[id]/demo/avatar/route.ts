import { connection } from "next/server";

import { deniedStatus } from "@/lib/account-context";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { guardWorkspaceSectionRoute } from "@/lib/workspace-guard";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET = "widget_avatars";
const MAX_AVATAR_BYTES = 3 * 1024 * 1024;

const AVATAR_CONTENT_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

let bucketChecked: Promise<void> | null = null;

async function ensureAvatarBucket(supabase: ReturnType<typeof createSupabaseAdminClient>) {
  if (!bucketChecked) {
    bucketChecked = (async () => {
      const existing = await supabase.storage.getBucket(BUCKET);
      if (existing.data) return;
      const created = await supabase.storage.createBucket(BUCKET, {
        public: true,
        allowedMimeTypes: Object.keys(AVATAR_CONTENT_TYPES),
        fileSizeLimit: MAX_AVATAR_BYTES,
      });
      if (
        created.error &&
        !created.error.message.toLowerCase().includes("already exists")
      ) {
        throw new Error(created.error.message);
      }
    })().catch((error) => {
      bucketChecked = null;
      throw error;
    });
  }
  await bucketChecked;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const gate = await guardWorkspaceSectionRoute("agents");
    if (!gate.ok) return gate.response;

    const { id: agentId } = await params;
    if (!UUID_PATTERN.test(agentId)) {
      return Response.json(
        { error: "Сначала сохраните агента." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const supabase = createSupabaseAdminClient();
    const ownerCheck = await supabase
      .from("agents")
      .select("id, agent_type")
      .eq("id", agentId)
      .eq("user_id", gate.context.effectiveUserId)
      .maybeSingle();

    if (ownerCheck.error || !ownerCheck.data) {
      return Response.json(
        { error: "Агент не найден." },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }
    if ((ownerCheck.data as { agent_type?: unknown }).agent_type === "voice") {
      return Response.json(
        { error: "Для голосового агента используйте загрузку логотипа в настройках голоса." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const formData = await request.formData().catch(() => null);
    const file = formData?.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return Response.json(
        { error: "Выберите изображение для аватара." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (file.size > MAX_AVATAR_BYTES) {
      return Response.json(
        { error: "Файл слишком большой: максимум 3 МБ." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const ext = AVATAR_CONTENT_TYPES[file.type.toLowerCase()];
    if (!ext) {
      return Response.json(
        { error: "Поддерживаются только PNG, JPEG, WebP, GIF или AVIF." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    await ensureAvatarBucket(supabase);
    const path = `${agentId}/demo-avatar-${Date.now()}.${ext}`;
    const bytes = Buffer.from(await file.arrayBuffer());
    const upload = await supabase.storage.from(BUCKET).upload(path, bytes, {
      contentType: file.type.toLowerCase(),
      cacheControl: "3600",
      upsert: true,
    });

    if (upload.error) {
      return Response.json(
        { error: upload.error.message },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
    }

    const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
    return Response.json(
      { url: data.publicUrl },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Не удалось загрузить аватар.";
    const status = message.includes("Нужно войти") ? 401 : deniedStatus(error);
    return Response.json(
      { error: message },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
