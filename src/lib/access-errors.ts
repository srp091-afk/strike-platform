import type { AccessModule } from "@/lib/config/pricing";
import type { WorkspaceSection } from "@/lib/team-permissions";

export const VOICE_REQUIRES_PRO_CODE = "VOICE_REQUIRES_PRO";
export const VOICE_REQUIRES_PRO_MESSAGE = "Голосовые агенты доступны начиная с тарифа Pro";
export const KNOWLEDGE_LIMIT_CODE = "KNOWLEDGE_LIMIT_REACHED";

export class ModuleAccessError extends Error {
  readonly status = 403;
  readonly code = "module_locked";
  readonly module: AccessModule;

  constructor(module: AccessModule, message = "Этот модуль пока недоступен в вашем тарифе.") {
    super(message);
    this.name = "ModuleAccessError";
    this.module = module;
  }
}

export function isModuleAccessError(error: unknown): error is ModuleAccessError {
  return (
    error instanceof ModuleAccessError ||
    (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "module_locked")
  );
}

export function moduleAccessErrorResponse(error: ModuleAccessError): Response {
  return Response.json(
    { error: "module_locked", module: error.module, message: error.message },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );
}

export class RoleAccessError extends Error {
  readonly status = 403;
  readonly code = "role_restricted";
  readonly section: WorkspaceSection;

  constructor(section: WorkspaceSection, message = "У вашей роли нет доступа к этому разделу.") {
    super(message);
    this.name = "RoleAccessError";
    this.section = section;
  }
}

export function isRoleAccessError(error: unknown): error is RoleAccessError {
  return (
    error instanceof RoleAccessError ||
    (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "role_restricted")
  );
}

export function roleRestrictedResponse(error: RoleAccessError): Response {
  return Response.json(
    { error: "role_restricted", section: error.section, message: error.message },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );
}
