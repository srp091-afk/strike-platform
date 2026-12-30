import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { normalizeStageHexColor } from "../crm/color";
import {
  PIPELINE_TEMPLATES,
  applyTemplateStagesPreservingIds,
  getDefaultStagesForPipelineKind,
  listPipelineTemplatesByKind,
  resolveIncomingPipelineStages,
} from "../crm/pipeline-templates";

const CYRILLIC_RE = /[\u0400-\u04FF]/;

describe("crm niche pipeline templates", () => {
  it("provides 6 sales templates and 6 project templates", () => {
    const sales = listPipelineTemplatesByKind("sales", "ru");
    const projects = listPipelineTemplatesByKind("projects", "ru");
    assert.equal(sales.length, 6);
    assert.equal(projects.length, 6);
    assert.equal(PIPELINE_TEMPLATES.length, 12);
  });

  it("validates HEX colors and active/won/lost stage invariants for every template", () => {
    for (const def of PIPELINE_TEMPLATES) {
      const active = def.stages.filter((s) => s.stageType === "active");
      const won = def.stages.filter((s) => s.stageType === "won");
      const lost = def.stages.filter((s) => s.stageType === "lost");
      assert.ok(active.length >= 3, `${def.key} should have at least 3 active stages`);
      assert.equal(won.length, 1, `${def.key} must have exactly 1 won stage`);
      assert.equal(lost.length, 1, `${def.key} must have exactly 1 lost stage`);
      for (const stage of def.stages) {
        const normalized = normalizeStageHexColor(stage.color);
        assert.ok(normalized, `${def.key} stage color ${stage.color} must be valid HEX`);
      }
    }
  });

  it("localizes all templates across ru/en/sk with no Cyrillic in en or sk", () => {
    for (const kind of ["sales", "projects"] as const) {
      for (const locale of ["ru", "en", "sk"] as const) {
        const templates = listPipelineTemplatesByKind(kind, locale);
        for (const tpl of templates) {
          assert.ok(tpl.name.trim().length > 0);
          assert.ok(tpl.description.trim().length > 0);
          assert.ok(tpl.stages.length >= 5);
          if (locale === "en" || locale === "sk") {
            assert.equal(CYRILLIC_RE.test(tpl.name), false, `${tpl.key} ${locale} name has Cyrillic`);
            assert.equal(
              CYRILLIC_RE.test(tpl.description),
              false,
              `${tpl.key} ${locale} description has Cyrillic`,
            );
          }
          for (const st of tpl.stages) {
            assert.ok(st.name.trim().length > 0);
            if (locale === "en" || locale === "sk") {
              assert.equal(
                CYRILLIC_RE.test(st.name),
                false,
                `${tpl.key} ${locale} stage "${st.name}" has Cyrillic`,
              );
            }
          }
        }
      }
    }
  });

  it("falls back to project stages (not sales stages) when creating a projects pipeline without explicit stages", () => {
    const projectStages = resolveIncomingPipelineStages({ kind: "projects", locale: "ru" });
    const names = projectStages.map((s) => s.name);
    assert.ok(names.includes("Запуск"));
    assert.ok(names.includes("Завершён"));
    assert.ok(names.includes("Отменён"));
    assert.equal(names.includes("Новая"), false);
    assert.equal(names.includes("Квалифицирован"), false);
    assert.equal(names.includes("Сделка (Успешно)"), false);

    const salesDefaults = getDefaultStagesForPipelineKind("sales", "ru");
    assert.ok(salesDefaults.some((s) => s.name === "Новая"));
  });

  it("supports custom stages with stage_type, is_won, is_lost, position, and HEX normalization", () => {
    const resolved = resolveIncomingPipelineStages({
      kind: "projects",
      stages: [
        { name: "Done", color: "16a34a", is_won: true, position: 2 },
        { name: "Start", color: "#2563eb", stage_type: "active", position: 0 },
        { name: "Cancel", color: "#f0a", is_lost: true, position: 3 },
        { name: "Work", color: "bad-color", position: 1 },
      ],
    });
    assert.deepEqual(
      resolved.map((s) => ({ name: s.name, color: s.color, type: s.stage_type, pos: s.position })),
      [
        { name: "Start", color: "#2563EB", type: "active", pos: 0 },
        { name: "Work", color: "#2563EB", type: "active", pos: 1 },
        { name: "Done", color: "#16A34A", type: "won", pos: 2 },
        { name: "Cancel", color: "#FF00AA", type: "lost", pos: 3 },
      ],
    );
  });

  it("preserves existing stage IDs by stageType and index when applying a template", () => {
    const tpl = listPipelineTemplatesByKind("projects", "ru").find(
      (t) => t.key === "projects_agency",
    )!;
    const existing = [
      { id: "old-a1", stageType: "active" as const },
      { id: "old-a2", stageType: "active" as const },
      { id: "old-w1", stageType: "won" as const },
      { id: "old-l1", stageType: "lost" as const },
    ];
    const mapped = applyTemplateStagesPreservingIds(tpl.stages, existing);
    assert.equal(mapped[0]?.id, "old-a1");
    assert.equal(mapped[1]?.id, "old-a2");
    assert.equal(mapped[2]?.id, undefined);
    assert.equal(mapped.find((s) => s.stageType === "won")?.id, "old-w1");
    assert.equal(mapped.find((s) => s.stageType === "lost")?.id, "old-l1");
  });
});
