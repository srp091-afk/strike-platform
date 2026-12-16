import "server-only";

import { deniedStatus } from "@/lib/account-context";
import { CrmAutomationError } from "@/lib/crm/automation";
import { CrmMigrationRequiredError, CrmValidationError } from "@/lib/crm/core";
import { CrmPhase3Error } from "@/lib/crm/phase3";
import { CrmPhase4Error } from "@/lib/crm/phase4";
import { CrmTelephonyError } from "@/lib/crm/telephony/service";
import { CrmTimelineError } from "@/lib/crm/timeline";

export function crmErrorResponse(
  error: unknown,
  fallbackMessage: string,
  fallbackStatus = 500,
): Response {
  if (error instanceof CrmMigrationRequiredError) {
    return Response.json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  if (
    error instanceof CrmValidationError ||
    error instanceof CrmTimelineError ||
    error instanceof CrmPhase3Error ||
    error instanceof CrmPhase4Error ||
    error instanceof CrmAutomationError ||
    error instanceof CrmTelephonyError
  ) {
    return Response.json(
      { error: error.message, ...(error.code ? { code: error.code } : {}) },
      { status: error.status },
    );
  }
  const status = deniedStatus(error, fallbackStatus);
  const message =
    status === 401 || status === 403
      ? error instanceof Error && error.message
        ? error.message
        : fallbackMessage
      : fallbackMessage;
  return Response.json({ error: message }, { status });
}
