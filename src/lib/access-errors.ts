import type { AccessModule } from "@/lib/config/pricing";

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
