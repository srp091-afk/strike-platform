import { connection } from "next/server";

import { isValidAdminUserId } from "@/lib/admin/sites-access";
import { validateSinglePassword } from "@/lib/auth/password-utils";
import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

function errorStatus(error: unknown): number {
  return error instanceof PlatformAdminError ? error.status : 500;
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  await connection();
  try {
    await requirePlatformAdmin();
    const { id } = await context.params;
    if (!isValidAdminUserId(id)) {
      return Response.json({ ok: false, error: "Invalid user ID." }, { status: 400 });
    }

    const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
    const password = typeof body?.password === "string" ? body.password : "";
    const check = validateSinglePassword(password);
    if (!check.ok) {
      return Response.json(
        {
          ok: false,
          code: check.code,
          error:
            check.code === "too_short"
              ? "Password must be at least 8 characters."
              : "Password must be 72 characters or fewer.",
        },
        { status: 400 },
      );
    }

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.auth.admin.updateUserById(id, {
      password,
      email_confirm: true,
    });

    if (error) {
      return Response.json({ ok: false, error: error.message }, { status: 400 });
    }

    return Response.json(
      { ok: true, userId: id, email: data.user?.email ?? null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Failed to update password.",
      },
      { status: errorStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
