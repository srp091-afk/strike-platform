import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CrmTask } from "@/lib/crm/phase3-types";
import {
  getDefaultTaskTitleForType,
  groupOpenTasksByDue,
  resolveTaskTitle,
} from "@/lib/crm/task-helpers";

function makeTask(overrides: Partial<CrmTask> & { id: string; dueAt: string }): CrmTask {
  return {
    userId: "u1",
    dealId: null,
    contactId: null,
    assigneeId: null,
    assigneeName: null,
    type: "call",
    title: "Task",
    description: null,
    completedAt: null,
    resultNote: null,
    createdBy: null,
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-20T10:00:00.000Z",
    dealTitle: null,
    stageName: null,
    stageColor: null,
    dealAmount: null,
    dealCurrency: null,
    contactName: null,
    contactPhone: null,
    ...overrides,
  };
}

describe("crm tasks default titles and open grouping", () => {
  it("returns localized default titles for all 5 task types", () => {
    assert.equal(getDefaultTaskTitleForType("call", "ru"), "Связаться");
    assert.equal(getDefaultTaskTitleForType("meeting", "ru"), "Встреча");
    assert.equal(getDefaultTaskTitleForType("proposal", "ru"), "Подготовить КП");
    assert.equal(getDefaultTaskTitleForType("follow_up", "ru"), "Follow-up");
    assert.equal(getDefaultTaskTitleForType("other", "ru"), "Задача");

    assert.equal(getDefaultTaskTitleForType("call", "en"), "Call");
    assert.equal(getDefaultTaskTitleForType("meeting", "en"), "Meeting");
    assert.equal(getDefaultTaskTitleForType("proposal", "en"), "Prepare proposal");
    assert.equal(getDefaultTaskTitleForType("follow_up", "en"), "Follow-up");
    assert.equal(getDefaultTaskTitleForType("other", "en"), "Task");

    assert.equal(getDefaultTaskTitleForType("call", "sk"), "Kontaktovať");
    assert.equal(getDefaultTaskTitleForType("meeting", "sk"), "Stretnutie");
    assert.equal(getDefaultTaskTitleForType("proposal", "sk"), "Pripraviť ponuku");
    assert.equal(getDefaultTaskTitleForType("follow_up", "sk"), "Follow-up");
    assert.equal(getDefaultTaskTitleForType("other", "sk"), "Úloha");
  });

  it("resolves empty or whitespace input to default title and preserves trimmed user text", () => {
    assert.equal(resolveTaskTitle("", "call"), "Связаться");
    assert.equal(resolveTaskTitle("   ", "meeting"), "Встреча");
    assert.equal(resolveTaskTitle(null, "proposal"), "Подготовить КП");
    assert.equal(resolveTaskTitle(undefined, "follow_up"), "Follow-up");
    assert.equal(resolveTaskTitle("", "other"), "Задача");

    assert.equal(resolveTaskTitle("", "call", "Custom Default"), "Custom Default");
    assert.equal(resolveTaskTitle("  Call client about invoice  ", "call"), "Call client about invoice");
    assert.equal(resolveTaskTitle("  Перезвонить в 15:00 ", "meeting", "Встреча"), "Перезвонить в 15:00");
  });

  it("groups open tasks mutually exclusively into overdue, today, tomorrow, and later sorted ascending", () => {
    const now = new Date(2026, 11, 30, 14, 0, 0, 0);

    const overdueOld = makeTask({
      id: "ov-old",
      dueAt: new Date(2026, 11, 28, 9, 0, 0, 0).toISOString(),
    });
    const overdueToday = makeTask({
      id: "ov-today",
      dueAt: new Date(2026, 11, 30, 10, 0, 0, 0).toISOString(),
    });
    const todayLater = makeTask({
      id: "today-late",
      dueAt: new Date(2026, 11, 30, 20, 0, 0, 0).toISOString(),
    });
    const todaySoon = makeTask({
      id: "today-soon",
      dueAt: new Date(2026, 11, 30, 16, 0, 0, 0).toISOString(),
    });
    const tomorrowLate = makeTask({
      id: "tmrw-late",
      dueAt: new Date(2026, 11, 31, 18, 0, 0, 0).toISOString(),
    });
    const tomorrowEarly = makeTask({
      id: "tmrw-early",
      dueAt: new Date(2026, 11, 31, 9, 0, 0, 0).toISOString(),
    });
    const laterFar = makeTask({
      id: "later-far",
      dueAt: new Date(2027, 0, 10, 12, 0, 0, 0).toISOString(),
    });
    const laterNear = makeTask({
      id: "later-near",
      dueAt: new Date(2027, 0, 2, 10, 0, 0, 0).toISOString(),
    });
    const completed = makeTask({
      id: "done",
      dueAt: new Date(2026, 11, 25, 10, 0, 0, 0).toISOString(),
      completedAt: new Date(2026, 11, 25, 11, 0, 0, 0).toISOString(),
    });

    const grouped = groupOpenTasksByDue(
      [
        laterFar,
        todayLater,
        completed,
        tomorrowLate,
        overdueToday,
        laterNear,
        todaySoon,
        overdueOld,
        tomorrowEarly,
      ],
      now.getTime(),
    );

    assert.deepEqual(
      grouped.overdue.map((t) => t.id),
      ["ov-old", "ov-today"],
    );
    assert.deepEqual(
      grouped.today.map((t) => t.id),
      ["today-soon", "today-late"],
    );
    assert.deepEqual(
      grouped.tomorrow.map((t) => t.id),
      ["tmrw-early", "tmrw-late"],
    );
    assert.deepEqual(
      grouped.later.map((t) => t.id),
      ["later-near", "later-far"],
    );
  });
});
