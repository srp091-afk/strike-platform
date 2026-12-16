import { after, connection } from "next/server";

import { dispatchCrmEvent } from "@/lib/crm/automation-server";
import { parseLimit, parseOffset } from "@/lib/crm/core";
import { requireCrmUser } from "@/lib/crm/guard";
import { crmErrorResponse } from "@/lib/crm/http";
import {
  DEFAULT_TASKS_LIMIT,
  MAX_TASKS_LIMIT,
  createTaskCore,
  listTasksCore,
} from "@/lib/crm/phase3";
import {
  CRM_TASK_BUCKETS,
  type CrmTaskBucket,
  type CrmTaskType,
} from "@/lib/crm/phase3-types";
import { resolveCrmAuthor } from "@/lib/crm/timeline-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const url = new URL(request.url);
    const rawBucket = url.searchParams.get("bucket")?.trim() ?? "all";
    const bucket = CRM_TASK_BUCKETS.includes(rawBucket as CrmTaskBucket)
      ? (rawBucket as CrmTaskBucket)
      : "all";

    const admin = createSupabaseAdminClient();
    const result = await listTasksCore(admin, userId, {
      bucket,
      assigneeId: url.searchParams.get("assigneeId"),
      dealId: url.searchParams.get("dealId"),
      contactId: url.searchParams.get("contactId"),
      type: url.searchParams.get("type"),
      date: url.searchParams.get("date"),
      limit: parseLimit(url.searchParams.get("limit"), DEFAULT_TASKS_LIMIT, MAX_TASKS_LIMIT),
      offset: parseOffset(url.searchParams.get("offset")),
    });

    return Response.json(result);
  } catch (error) {
    return crmErrorResponse(error, "Не удалось загрузить задачи CRM.", 401);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const userId = await requireCrmUser();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const author = await resolveCrmAuthor();
    const admin = createSupabaseAdminClient();

    const task = await createTaskCore(admin, userId, {
      dealId: typeof body?.dealId === "string" ? body.dealId : null,
      contactId: typeof body?.contactId === "string" ? body.contactId : null,
      assigneeId: typeof body?.assigneeId === "string" ? body.assigneeId : null,
      assigneeName: typeof body?.assigneeName === "string" ? body.assigneeName : null,
      type: typeof body?.type === "string" ? (body.type as CrmTaskType) : "call",
      title: typeof body?.title === "string" ? body.title : "",
      description: typeof body?.description === "string" ? body.description : null,
      dueAt: typeof body?.dueAt === "string" ? body.dueAt : "",
      createdBy: author.id,
      authorName: author.name,
    });

    after(async () => {
      await dispatchCrmEvent(userId, "task.created", {
        taskId: task.id,
        dealId: task.dealId,
        contactId: task.contactId,
        type: task.type,
        title: task.title,
        dueAt: task.dueAt,
        assigneeId: task.assigneeId,
      });
    });

    return Response.json({ task }, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "Не удалось создать задачу.");
  }
}
