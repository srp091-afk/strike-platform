import { connection } from "next/server";

import { ANSWER_FILE_LIMIT, ANSWER_FILE_MIMES, answerFileSpec } from "@/lib/sites/answer-files";
import type { FileAccept } from "@/lib/sites/quiz-schema";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 60;

const BUCKET = "site-assets";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  await connection();
  try {
    const form = await request.formData();
    const file = form.get("file");
    const siteId = String(form.get("siteId") ?? "");
    const accept = readAccept(form.get("accept"));
    if (!(file instanceof File)) return Response.json({ error: "Файл не передан." }, { status: 400 });
    if (!UUID.test(siteId)) return Response.json({ error: "Квиз не найден." }, { status: 400 });
    if (file.size <= 0 || file.size > ANSWER_FILE_LIMIT) return Response.json({ error: "Файл больше 10 МБ." }, { status: 400 });
    const spec = answerFileSpec(file.name, accept);
    if (!spec) return Response.json({ error: "Этот формат не подходит." }, { status: 400 });

    const admin = createSupabaseAdminClient();
    const site = await admin.from("landings").select("id, site_type").eq("id", siteId).maybeSingle();
    if (site.error || !site.data || site.data.site_type !== "quiz") {
      return Response.json({ error: "Квиз не найден." }, { status: 404 });
    }
    await ensureBucket(admin);
    const safe = `${file.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "file"}.${spec.extension}`;
    const path = `${siteId}/answer_files/${Date.now()}-${safe}`;
    const bytes = Buffer.from(await file.arrayBuffer());
    let upload = await admin.storage.from(BUCKET).upload(path, bytes, {
      contentType: spec.mime,
      upsert: false,
    });
    if (upload.error && /mime|content type|invalid/i.test(upload.error.message)) {
      await admin.storage.updateBucket(BUCKET, { public: true, fileSizeLimit: 25 * 1024 * 1024, allowedMimeTypes: ANSWER_FILE_MIMES });
      upload = await admin.storage.from(BUCKET).upload(path, bytes, {
        contentType: spec.mime,
        upsert: false,
      });
    }
    if (upload.error) return Response.json({ error: "Не удалось загрузить файл." }, { status: 500 });
    const { data } = admin.storage.from(BUCKET).getPublicUrl(path);
    return Response.json({
      url: data.publicUrl,
      name: file.name.slice(0, 180),
      size: file.size,
      mimeType: spec.mime,
    });
  } catch (error) {
    console.error("[upload-answer-file]", error instanceof Error ? error.message : error);
    return Response.json({ error: "Не удалось загрузить файл." }, { status: 500 });
  }
}

function readAccept(value: FormDataEntryValue | null): FileAccept {
  const raw = String(value ?? "");
  if (raw === "images" || raw === "documents") return raw;
  return "any";
}

async function ensureBucket(admin: ReturnType<typeof createSupabaseAdminClient>) {
  const existing = await admin.storage.getBucket(BUCKET);
  if (existing.data) return;
  const created = await admin.storage.createBucket(BUCKET, {
    public: true,
    fileSizeLimit: 25 * 1024 * 1024,
    allowedMimeTypes: ANSWER_FILE_MIMES,
  });
  if (created.error && !/already exists|duplicate/i.test(created.error.message)) throw new Error(created.error.message);
}
