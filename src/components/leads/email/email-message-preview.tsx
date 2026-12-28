"use client";

import { Monitor, Smartphone } from "lucide-react";

import { useI18n } from "@/lib/i18n/locale-provider";
import { cn } from "@/lib/utils";

export function EmailMessagePreview({
  device,
  onDeviceChange,
  fromLabel,
  subject,
  html,
  heightClass = "h-[520px]",
}: {
  device: "desktop" | "mobile";
  onDeviceChange: (device: "desktop" | "mobile") => void;
  fromLabel: string;
  subject: string;
  html: string;
  heightClass?: string;
}) {
  const { dict } = useI18n();

  return (
    <div className="rounded-2xl border border-gray-200 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {dict.leadsEmail.editor.previewTitle}
        </p>
        <div className="inline-flex rounded-lg border border-gray-200 bg-neutral-100 p-0.5">
          <button
            type="button"
            onClick={() => onDeviceChange("desktop")}
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium",
              device === "desktop" ? "bg-[#ffffff] text-neutral-900 shadow-xs" : "text-neutral-500",
            )}
          >
            <Monitor className="size-3.5" />
            {dict.leadsEmail.editor.previewDesktop}
          </button>
          <button
            type="button"
            onClick={() => onDeviceChange("mobile")}
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium",
              device === "mobile" ? "bg-[#ffffff] text-neutral-900 shadow-xs" : "text-neutral-500",
            )}
          >
            <Smartphone className="size-3.5" />
            {dict.leadsEmail.editor.previewMobile}
          </button>
        </div>
      </div>

      <div
        className={cn(
          "mx-auto mt-4 overflow-hidden rounded-xl border border-gray-200 bg-[#ffffff]",
          device === "mobile" ? "max-w-[375px]" : "w-full",
        )}
      >
        <div className="space-y-1 border-b border-gray-200 bg-neutral-50 px-4 py-2.5 text-xs">
          <p className="truncate text-neutral-600">
            <span className="font-semibold text-neutral-800">{dict.leadsEmail.editor.previewFrom}</span>{" "}
            {fromLabel}
          </p>
          <p className="truncate text-neutral-900">
            <span className="font-semibold">{dict.leadsEmail.editor.previewSubject}</span> {subject}
          </p>
        </div>
        <iframe
          title="Email preview"
          sandbox=""
          srcDoc={html}
          className={cn("w-full border-0 bg-[#ffffff]", heightClass)}
        />
      </div>
    </div>
  );
}
