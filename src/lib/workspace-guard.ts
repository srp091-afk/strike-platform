import "server-only";

import { redirect } from "next/navigation";

import { RoleAccessError, roleRestrictedResponse } from "@/lib/access-errors";
import { AccountAccessError, getWorkspaceContext, type WorkspaceContext } from "@/lib/account-context";
import { canAccessSection, type WorkspaceSection } from "@/lib/team-permissions";

/**
 * Серверная защита App Router страницы по роли в воркспейсе:
 * менеджер/РОП при попытке зайти в закрытый для их роли раздел перенаправляются в /crm.
 */
export async function requireWorkspaceSection(section: WorkspaceSection): Promise<WorkspaceContext | null> {
  let ctx: WorkspaceContext;
  try {
    ctx = await getWorkspaceContext();
  } catch {
    return null;
  }
  const allowed =
    canAccessSection(ctx.permissions, section) &&
    (section !== "billing" || ctx.permissions.canAccessBilling);
  if (!allowed) {
    redirect("/crm");
  }
  return ctx;
}

/** Защита API Route Handler по роли в воркспейсе (`403 { error: "role_restricted" }`). */
export async function guardWorkspaceSectionRoute(
  section: WorkspaceSection,
  authErrorMessage = "Нужно войти в аккаунт.",
): Promise<{ ok: true; context: WorkspaceContext } | { ok: false; response: Response }> {
  try {
    const ctx = await getWorkspaceContext();
    const allowed =
      canAccessSection(ctx.permissions, section) &&
      (section !== "billing" || ctx.permissions.canAccessBilling);
    if (!allowed) {
      return { ok: false, response: roleRestrictedResponse(new RoleAccessError(section)) };
    }
    return { ok: true, context: ctx };
  } catch (error) {
    if (error instanceof AccountAccessError) {
      return {
        ok: false,
        response: Response.json({ error: error.message }, { status: 403, headers: { "Cache-Control": "no-store" } }),
      };
    }
    if (error instanceof Error && error.message.includes("Нужно войти")) {
      return {
        ok: false,
        response: Response.json({ error: authErrorMessage }, { status: 401, headers: { "Cache-Control": "no-store" } }),
      };
    }
    throw error;
  }
}
