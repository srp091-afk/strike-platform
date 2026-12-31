"use client";

import { useState } from "react";

import type { CrmFieldDefinition } from "@/lib/crm/phase3-types";
import { useI18n } from "@/lib/i18n/locale-provider";

type CustomFieldsEditorProps = {
  definitions: CrmFieldDefinition[];
  values: Record<string, unknown>;
  onSavePatch: (patch: Record<string, unknown>) => Promise<void> | void;
};

export function CustomFieldsEditor({
  definitions,
  values,
  onSavePatch,
}: CustomFieldsEditorProps) {
  const { t } = useI18n();
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  if (definitions.length === 0) return null;

  return (
    <section className="space-y-2.5">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
        <span>{t("crm.drawer.sectionCustomFields")}</span>
      </p>

      <div className="space-y-2 rounded-xl border border-neutral-200/80 bg-neutral-50/50 p-3">
        {definitions.map((field) => {
          const stored = values[field.fieldKey];

          if (field.fieldType === "checkbox") {
            const checked = stored === true;
            return (
              <label
                key={field.id}
                className="flex cursor-pointer items-center justify-between gap-2 py-0.5 text-[12.5px] text-neutral-800"
              >
                <span>{field.label}</span>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => void onSavePatch({ [field.fieldKey]: e.target.checked })}
                  className="h-4 w-4 accent-[#cf0234]"
                />
              </label>
            );
          }

          if (field.fieldType === "select") {
            const strVal = typeof stored === "string" ? stored : "";
            return (
              <div key={field.id}>
                <label className="block text-[11px] text-neutral-500">
                  <span>{field.label}</span>
                </label>
                <select
                  value={strVal}
                  onChange={(e) =>
                    void onSavePatch({ [field.fieldKey]: e.target.value || null })
                  }
                  className="mt-1 h-8 w-full rounded-lg border border-neutral-200 bg-[#ffffff] px-2 text-[12.5px] text-neutral-900 outline-none"
                >
                  <option value="">{t("crm.drawer.customFieldsEmpty")}</option>
                  {field.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            );
          }

          if (field.fieldType === "date") {
            const strVal = typeof stored === "string" ? stored.slice(0, 10) : "";
            return (
              <div key={field.id}>
                <label className="block text-[11px] text-neutral-500">
                  <span>{field.label}</span>
                </label>
                <input
                  type="date"
                  value={strVal}
                  onChange={(e) =>
                    void onSavePatch({ [field.fieldKey]: e.target.value || null })
                  }
                  className="mt-1 h-8 w-full rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[12.5px] text-neutral-900 outline-none"
                />
              </div>
            );
          }

          const currentText =
            drafts[field.fieldKey] !== undefined
              ? drafts[field.fieldKey]!
              : stored !== null && stored !== undefined
                ? String(stored)
                : "";

          return (
            <div key={field.id}>
              <label className="block text-[11px] text-neutral-500">
                <span>{field.label}</span>
              </label>
              <input
                value={currentText}
                inputMode={field.fieldType === "number" ? "decimal" : "text"}
                placeholder={field.fieldType === "number" ? "0" : t("crm.drawer.customFieldsPlaceholder")}
                onChange={(e) =>
                  setDrafts((prev) => ({ ...prev, [field.fieldKey]: e.target.value }))
                }
                onBlur={() => {
                  const val = currentText.trim();
                  const prevStr =
                    stored !== null && stored !== undefined ? String(stored) : "";
                  if (val === prevStr) return;
                  void onSavePatch({
                    [field.fieldKey]: val ? (field.fieldType === "number" ? Number(val.replace(",", ".")) : val) : null,
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                }}
                className="mt-1 h-8 w-full rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[12.5px] text-neutral-900 outline-none"
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
