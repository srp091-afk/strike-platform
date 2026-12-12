import { connection, type NextRequest } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { extractBearerToken, verifyVoiceSessionToken } from "@/lib/voice/security";
import {
  buildRecordingDownloadFilename,
  MAX_VOICE_RECORDING_BYTES,
  VOICE_RECORDINGS_BUCKET,
  validateRecordingUpload,
} from "@/lib/voice/sessions-utils";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let bucketChecked: Promise<void> | null = null;

async function ensureRecordingsBucket(supabase: ReturnType<typeof createSupabaseAdminClient>) {
  if (!bucketChecked) {
    bucketChecked = (async () => {
      const existing = await supabase.storage.getBucket(VOICE_RECORDINGS_BUCKET);
      if (existing.data) return;
      const created = await supabase.storage.createBucket(VOICE_RECORDINGS_BUCKET, {
        public: false,
        allowedMimeTypes: ["audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg", "audio/wav"],
        fileSizeLimit: MAX_VOICE_RECORDING_BYTES,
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

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  await connection();
  try {
    const { sessionId } = await params;
    if (!UUID_PATTERN.test(sessionId)) {
      return Response.json({ error: "Некорректный ID сессии." }, { status: 400 });
    }

    const formData = await request.formData().catch(() => null);
    const formToken = formData?.get("sessionToken");
    const rawToken =
      extractBearerToken(request) ?? (typeof formToken === "string" && formToken.trim() ? formToken.trim() : null);
    const verified = verifyVoiceSessionToken(rawToken, { graceSeconds: 180 });
    if (!verified.ok) {
      return Response.json({ error: verified.error }, { status: verified.status });
    }
    if (verified.payload.sid !== sessionId) {
      return Response.json({ error: "Токен не соответствует указанной сессии." }, { status: 403 });
    }

    const file = formData?.get("file");
    if (!(file instanceof File)) {
      return Response.json({ error: "Файл аудиозаписи отсутствует." }, { status: 400 });
    }

    const validation = validateRecordingUpload({ size: file.size, mimeType: file.type });
    if (!validation.ok) {
      return Response.json({ error: validation.error }, { status: 400 });
    }

    const admin = createSupabaseAdminClient();
    const rowRes = await admin
      .from("voice_sessions")
      .select("id, user_id, agent_id, recording_path, duration_seconds")
      .eq("id", sessionId)
      .eq("agent_id", verified.payload.aid)
      .maybeSingle();

    if (rowRes.error) {
      if (/recording_|schema cache/i.test(rowRes.error.message)) {
        return Response.json(
          { error: "Требуется применить SQL-миграцию 20261212_voice_session_recordings.sql." },
          { status: 503 },
        );
      }
      return Response.json({ error: rowRes.error.message }, { status: 500 });
    }

    if (!rowRes.data) {
      return Response.json({ error: "Голосовая сессия не найдена." }, { status: 404 });
    }

    if (typeof rowRes.data.recording_path === "string" && rowRes.data.recording_path.trim()) {
      return Response.json({ ok: true, alreadySaved: true }, { headers: { "Cache-Control": "no-store" } });
    }

    await ensureRecordingsBucket(admin);
    const storagePath = `${rowRes.data.user_id}/${rowRes.data.agent_id}/${sessionId}.${validation.ext}`;
    const bytes = Buffer.from(await file.arrayBuffer());
    const upload = await admin.storage.from(VOICE_RECORDINGS_BUCKET).upload(storagePath, bytes, {
      contentType: validation.mimeType,
      cacheControl: "3600",
      upsert: true,
    });

    if (upload.error) {
      return Response.json({ error: upload.error.message }, { status: 500 });
    }

    const rawDuration = Number(formData?.get("durationSec") ?? 0);
    const parsedDuration =
      Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.round(rawDuration)
        : Math.max(0, Number(rowRes.data.duration_seconds ?? 0));

    const updateRes = await admin
      .from("voice_sessions")
      .update({
        recording_path: storagePath,
        recording_mime_type: validation.mimeType,
        recording_duration_sec: parsedDuration,
        recording_size_bytes: file.size,
      })
      .eq("id", sessionId);

    if (updateRes.error) {
      return Response.json({ error: updateRes.error.message }, { status: 500 });
    }

    return Response.json({ ok: true, size: file.size }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось сохранить аудиозапись.";
    return Response.json({ error: message }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  await connection();
  try {
    const { sessionId } = await params;
    if (!UUID_PATTERN.test(sessionId)) {
      return Response.json({ error: "Некорректный ID сессии." }, { status: 400 });
    }

    const userId = await getEffectiveUserId();
    const admin = createSupabaseAdminClient();

    const sessionRes = await admin
      .from("voice_sessions")
      .select("id, user_id, started_at, recording_path, recording_mime_type")
      .eq("id", sessionId)
      .eq("user_id", userId)
      .maybeSingle();

    if (sessionRes.error) {
      if (/recording_|schema cache/i.test(sessionRes.error.message)) {
        return Response.json({ error: "Аудиозапись не найдена." }, { status: 404 });
      }
      return Response.json({ error: sessionRes.error.message }, { status: 500 });
    }

    const recordingPath =
      sessionRes.data && typeof sessionRes.data.recording_path === "string"
        ? sessionRes.data.recording_path.trim()
        : "";
    if (!sessionRes.data || !recordingPath) {
      return Response.json({ error: "Аудиозапись для этой сессии не найдена." }, { status: 404 });
    }

    const signed = await admin.storage.from(VOICE_RECORDINGS_BUCKET).createSignedUrl(recordingPath, 120);
    if (signed.error || !signed.data?.signedUrl) {
      return Response.json({ error: "Не удалось получить ссылку на аудиозапись." }, { status: 500 });
    }

    const rangeHeader = request.headers.get("range");
    const upstream = await fetch(signed.data.signedUrl, {
      headers: rangeHeader ? { Range: rangeHeader } : undefined,
      cache: "no-store",
    });

    if (!upstream.ok && upstream.status !== 206) {
      return Response.json({ error: "Не удалось загрузить файл аудиозаписи." }, { status: 502 });
    }

    const headers = new Headers();
    const contentType =
      sessionRes.data.recording_mime_type || upstream.headers.get("content-type") || "audio/webm";
    headers.set("Content-Type", contentType);
    headers.set("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
    headers.set("Cache-Control", "private, no-store");

    const contentLength = upstream.headers.get("content-length");
    if (contentLength) headers.set("Content-Length", contentLength);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) headers.set("Content-Range", contentRange);

    const wantsDownload = new URL(request.url).searchParams.get("download") === "1";
    if (wantsDownload) {
      const filename = buildRecordingDownloadFilename({
        sessionId: String(sessionRes.data.id),
        startedAt: String(sessionRes.data.started_at),
        mimeType: contentType,
      });
      headers.set("Content-Disposition", `attachment; filename="${filename}"`);
    }

    return new Response(upstream.body, {
      status: upstream.status === 206 ? 206 : 200,
      headers,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось загрузить аудиозапись.";
    const status = message.includes("Нужно войти") ? 401 : deniedStatus(error);
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
