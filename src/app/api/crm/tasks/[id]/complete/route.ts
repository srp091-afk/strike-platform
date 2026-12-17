import { after, connection } from "next/server";

import { dispatchCrmEvent } from "@/lib/crm/automation-server";
import { assertTaskScopeAccess, requireCrmContext } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import { isCrmUuid } from "@/lib/crm/normalize";
import { completeTaskCore } from "@/lib/crm/phase3";
import type { CrmTaskType } from "@/lib/crm/phase3-types";
import { resolveCrmAuthor } from "@/lib/crm/timeline-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    const ctx = await requireCrmContext();
    const userId = ctx.userId;
    const { id } = await context.params;
    if (!isCrmUuid(id)) return Response.json({ error: "Задача не найдена." }, { status: 404 });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const rawNext =
      body?.nextTask && typeof body.nextTask === "object" && !Array.isArray(body.nextTask)
        ? (body.nextTask as Record<string, unknown>)
        : null;

    const author = await resolveCrmAuthor();
    const admin = createSupabaseAdminClient();
    const scopeCheck = await assertTaskScopeAccess(admin, ctx, id);
    if (!scopeCheck) return Response.json({ error: "Задача не найдена." }, { status: 404 });

    const result = await completeTaskCore(admin, userId, id, {
      resultNote: typeof body?.resultNote === "string" ? body.resultNote : null,
      authorId: author.id,
      authorName: author.name,
      nextTask: rawNext
        ? {
            type: typeof rawNext.type === "string" ? (rawNext.type as CrmTaskType) : "follow_up",
            title: typeof rawNext.title === "string" ? rawNext.title : "",
            dueAt: typeof rawNext.dueAt === "string" ? rawNext.dueAt : "",
            assigneeId: typeof rawNext.assigneeId === "string" ? rawNext.assigneeId : null,
            assigneeName: typeof rawNext.assigneeName === "string" ? rawNext.assigneeName : null,
          }
        : null,
    });

    after(async () => {
      const jobs: Promise<void>[] = [
        dispatchCrmEvent(userId, "task.completed", {
          taskId: result.task.id,
          dealId: result.task.dealId,
          contactId: result.task.contactId,
          title: result.task.title,
          resultNote: result.task.resultNote,
          completedAt: result.task.completedAt,
        }),
      ];
      if (result.nextTask) {
        jobs.push(
          dispatchCrmEvent(userId, "task.created", {
            taskId: result.nextTask.id,
            dealId: result.nextTask.dealId,
            contactId: result.nextTask.contactId,
            type: result.nextTask.type,
            title: result.nextTask.title,
            dueAt: result.nextTask.dueAt,
          }),
        );
      }
      await Promise.all(jobs);
    });

    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось завершить задачу.");
  }
}
