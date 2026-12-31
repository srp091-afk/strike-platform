"use client";

import { AlertTriangle, RotateCcw, RefreshCw } from "lucide-react";
import { useEffect, useRef } from "react";

import {
  extractUnknownErrorDetails,
  reportClientError,
} from "@/lib/client-error-reporter";
import { useI18n } from "@/lib/i18n/locale-provider";

type RouteErrorFallbackProps = {
  error: unknown;
  reset: () => void;
  scope?: "app" | "crm";
};

export function RouteErrorFallback({
  error,
  reset,
  scope = "app",
}: RouteErrorFallbackProps) {
  const { t } = useI18n();
  const reportedRef = useRef(false);
  const details = extractUnknownErrorDetails(error);

  useEffect(() => {
    if (reportedRef.current) return;
    reportedRef.current = true;
    reportClientError({
      source: "error-boundary",
      name: details.name,
      message: details.message,
      stack: details.stack,
      digest: details.digest,
    });
  }, [details.digest, details.message, details.name, details.stack]);

  const title = scope === "crm" ? t("errorBoundary.crmTitle") : t("errorBoundary.title");
  const description =
    scope === "crm" ? t("errorBoundary.crmDescription") : t("errorBoundary.description");
  const codeText = details.digest || details.message.slice(0, 180);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-12 font-sans">
      <div className="w-full max-w-[460px] rounded-2xl border border-neutral-200 bg-[#ffffff] p-6 text-neutral-900 shadow-sm">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-rose-200 bg-rose-50 text-[#cf0234]">
            <AlertTriangle className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-sans text-[17px] font-semibold leading-snug tracking-[-0.015em] text-neutral-900">
              <span>{title}</span>
            </h2>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-neutral-500">
              <span>{description}</span>
            </p>
          </div>
        </div>

        {codeText ? (
          <div className="mt-4 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-neutral-400">
              <span>{t("errorBoundary.errorCodeLabel")}</span>
            </p>
            <p className="mt-0.5 break-words font-mono text-[12px] tabular-nums text-neutral-700">
              {codeText}
            </p>
          </div>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-neutral-900 px-4 text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-neutral-800"
          >
            <RotateCcw className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span>{t("errorBoundary.tryAgain")}</span>
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-neutral-200 bg-[#ffffff] px-4 text-[13px] font-medium text-neutral-900 transition-colors hover:bg-neutral-50"
          >
            <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span>{t("errorBoundary.reloadPage")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
