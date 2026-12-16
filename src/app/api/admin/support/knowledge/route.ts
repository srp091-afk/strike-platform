import { connection } from "next/server";

import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import {
  addSupportKnowledgeText,
  addSupportKnowledgeUrl,
  deleteSupportKnowledgeFile,
  getOrCreateSupportAgent,
  getSupportKnowledgeStats,
  listSupportKnowledgeFiles,
  reindexSupportKnowledgeFile,
  uploadSupportKnowledgeFile,
} from "@/lib/support/server";

export const maxDuration = 120;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorStatus(error: unknown): number {
  if (error instanceof PlatformAdminError) return error.status;
  return 500;
}

export async function GET() {
  await connection();
  try {
    const admin = await requirePlatformAdmin();
    const agent = await getOrCreateSupportAgent(admin.userId);
    const [files, stats] = await Promise.all([
      listSupportKnowledgeFiles(agent.id),
      getSupportKnowledgeStats(agent.id),
    ]);
    return Response.json({ files, stats, agentId: agent.id }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось загрузить базу знаний." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const admin = await requirePlatformAdmin();
    const agent = await getOrCreateSupportAgent(admin.userId);
    const contentType = request.headers.get("content-type") ?? "";

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return Response.json({ error: "Файл не передан." }, { status: 400 });
      }
      const saved = await uploadSupportKnowledgeFile(agent.id, file);
      const stats = await getSupportKnowledgeStats(agent.id);
      return Response.json({ file: saved, stats }, { headers: { "Cache-Control": "no-store" } });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return Response.json({ error: "Некорректный JSON." }, { status: 400 });

    const kind = body.kind === "url" ? "url" : "text";
    if (kind === "url") {
      const url = typeof body.url === "string" ? body.url.trim() : "";
      const title = typeof body.title === "string" ? body.title.trim() : undefined;
      if (!url) return Response.json({ error: "Укажите URL страницы." }, { status: 400 });
      const result = await addSupportKnowledgeUrl(agent.id, { url, title });
      const stats = await getSupportKnowledgeStats(agent.id);
      return Response.json(
        { file: result.file, pagesFetched: result.pagesFetched, stats },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const title = typeof body.title === "string" ? body.title.trim() : "";
    const content = typeof body.content === "string" ? body.content.trim() : "";
    const file = await addSupportKnowledgeText(agent.id, { title, content });
    const stats = await getSupportKnowledgeStats(agent.id);
    return Response.json({ file, stats }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось добавить материал в базу знаний." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function PATCH(request: Request) {
  await connection();
  try {
    const admin = await requirePlatformAdmin();
    const agent = await getOrCreateSupportAgent(admin.userId);
    const body = (await request.json().catch(() => null)) as { fileId?: unknown } | null;
    const fileId = typeof body?.fileId === "string" ? body.fileId.trim() : "";
    if (!UUID_PATTERN.test(fileId)) {
      return Response.json({ error: "Некорректный ID файла." }, { status: 400 });
    }
    await reindexSupportKnowledgeFile(agent.id, fileId);
    const stats = await getSupportKnowledgeStats(agent.id);
    return Response.json({ ok: true, stats }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось переиндексировать файл." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function DELETE(request: Request) {
  await connection();
  try {
    const admin = await requirePlatformAdmin();
    const agent = await getOrCreateSupportAgent(admin.userId);
    const fromQuery = new URL(request.url).searchParams.get("fileId") ?? "";
    const fileId = UUID_PATTERN.test(fromQuery) ? fromQuery : "";
    if (!fileId) {
      return Response.json({ error: "Файл не указан." }, { status: 400 });
    }
    await deleteSupportKnowledgeFile(agent.id, fileId);
    const stats = await getSupportKnowledgeStats(agent.id);
    return Response.json({ ok: true, stats }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось удалить файл." },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
