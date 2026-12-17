import assert from "node:assert/strict";

import {
  buildTaskPreset,
  computeNextOpenTaskAt,
  computePresetDate,
  formatOverdueDelta,
  rescheduleTomorrow,
  resolveDealTaskBarState,
} from "@/lib/crm/task-presets";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // Fixed local baseline: 2026-12-17 12:32:00 local time
  const now = new Date(2026, 11, 17, 12, 32, 0, 0);

  // 1. resolveDealTaskBarState handles closed deals, empty tasks, future tasks, and multiple overdue tasks
  {
    assert.deepEqual(resolveDealTaskBarState({ status: "won" }, [], now), { kind: "hidden" });
    assert.deepEqual(resolveDealTaskBarState({ status: "lost" }, [], now), { kind: "hidden" });
    assert.deepEqual(resolveDealTaskBarState({ stageType: "won" }, [], now), { kind: "hidden" });
    assert.deepEqual(resolveDealTaskBarState({ stageType: "lost" }, [], now), { kind: "hidden" });

    assert.deepEqual(resolveDealTaskBarState({ status: "open" }, [], now), { kind: "missing" });
    assert.deepEqual(
      resolveDealTaskBarState(
        { status: "open" },
        [
          {
            id: "done-1",
            title: "Старая выполненная",
            dueAt: new Date(now.getTime() - 3_600_000).toISOString(),
            completedAt: now.toISOString(),
          },
        ],
        now,
      ),
      { kind: "missing" },
    );

    assert.deepEqual(
      resolveDealTaskBarState(
        { status: "open" },
        [
          {
            id: "future-1",
            title: "Позвонить завтра",
            dueAt: new Date(now.getTime() + 3_600_000).toISOString(),
          },
        ],
        now,
      ),
      { kind: "hidden" },
    );

    const earlierOverdue = {
      id: "overdue-earliest",
      title: "Самая ранняя просрочка",
      dueAt: new Date(now.getTime() - 5 * 3_600_000).toISOString(),
    };
    const laterOverdue = {
      id: "overdue-later",
      title: "Недавняя просрочка",
      dueAt: new Date(now.getTime() - 30 * 60_000).toISOString(),
    };
    const upcomingTask = {
      id: "future-2",
      title: "Будущая задача",
      dueAt: new Date(now.getTime() + 12 * 3_600_000).toISOString(),
    };

    const state = resolveDealTaskBarState(
      { status: "open" },
      [upcomingTask, laterOverdue, earlierOverdue],
      now,
    );
    assert.equal(state.kind, "overdue");
    if (state.kind === "overdue") {
      assert.equal(state.task.id, "overdue-earliest");
      assert.equal(state.extraOverdueCount, 1);
    }

    assert.equal(
      computeNextOpenTaskAt([upcomingTask, earlierOverdue]),
      earlierOverdue.dueAt,
    );
    assert.equal(computeNextOpenTaskAt([]), null);

    pass("resolveDealTaskBarState handles closed/missing/upcoming/overdue prioritization accurately");
  }

  // 2. Preset date generators and task metadata
  {
    const in2h = buildTaskPreset("in_2h", now);
    assert.equal(in2h.title, "Связаться с клиентом");
    assert.equal(in2h.date.getHours(), 14);
    assert.equal(in2h.date.getMinutes(), 30);
    assert.equal(in2h.date.getSeconds(), 0);
    assert.equal(in2h.date.getMilliseconds(), 0);

    // Minute overflow rounds hour cleanly (e.g. 12:59 + 2h -> 14:59 -> rounds to 15:00)
    const lateNow = new Date(2026, 11, 17, 12, 59, 0, 0);
    const roundedIn2h = computePresetDate("in_2h", lateNow);
    assert.equal(roundedIn2h.getHours(), 15);
    assert.equal(roundedIn2h.getMinutes(), 0);

    const tomorrow10 = buildTaskPreset("tomorrow_10", now);
    assert.equal(tomorrow10.title, "Связаться с клиентом");
    assert.equal(tomorrow10.date.getFullYear(), 2026);
    assert.equal(tomorrow10.date.getMonth(), 11);
    assert.equal(tomorrow10.date.getDate(), 18);
    assert.equal(tomorrow10.date.getHours(), 10);
    assert.equal(tomorrow10.date.getMinutes(), 0);

    const in3d = buildTaskPreset("in_3d", now);
    assert.equal(in3d.title, "Напомнить о себе");
    assert.equal(in3d.date.getDate(), 20);
    assert.equal(in3d.date.getHours(), 10);
    assert.equal(in3d.date.getMinutes(), 0);

    const resched = rescheduleTomorrow(now);
    assert.equal(resched.getDate(), 18);
    assert.equal(resched.getHours(), 10);
    assert.equal(resched.getMinutes(), 0);

    pass("preset date generators compute in_2h, tomorrow_10, in_3d, and rescheduleTomorrow accurately");
  }

  // 3. Overdue delta formatting
  {
    const minsAgo = new Date(now.getTime() - 25 * 60_000).toISOString();
    assert.equal(formatOverdueDelta(minsAgo, now), "просрочена на 25 мин");

    const hoursAgoSameDay = new Date(now.getTime() - 2 * 3_600_000).toISOString();
    assert.equal(formatOverdueDelta(hoursAgoSameDay, now), "просрочена на 2 ч");

    const yesterday1400 = new Date(2026, 11, 16, 14, 0, 0, 0).toISOString();
    assert.equal(formatOverdueDelta(yesterday1400, now), "вчера, 14:00");

    const threeDaysAgo = new Date(2026, 11, 14, 11, 0, 0, 0).toISOString();
    assert.equal(formatOverdueDelta(threeDaysAgo, now), "3 дн. назад");

    const inFuture = new Date(now.getTime() + 60_000).toISOString();
    assert.equal(formatOverdueDelta(inFuture, now), "");

    pass("formatOverdueDelta formats minutes, hours, yesterday, and multi-day deltas accurately");
  }

  console.log(`\nALL ${passed} TASK PRESETS TESTS PASSED`);
}

runTests();
