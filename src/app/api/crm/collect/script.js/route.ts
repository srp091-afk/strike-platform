import { connection, type NextRequest } from "next/server";

import { buildFormCatcherScript } from "@/lib/crm/phase4";

export async function GET(request: NextRequest) {
  await connection();
  const url = new URL(request.url);
  const token = url.searchParams.get("token")?.trim() ?? "";
  if (!token || !/^[A-Za-z0-9_-]{12,80}$/.test(token)) {
    return new Response("// STRIKE CRM Form Catcher: invalid token", {
      status: 400,
      headers: {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  const origin = url.origin;
  const collectUrl = `${origin}/api/crm/collect/${encodeURIComponent(token)}`;
  const js = buildFormCatcherScript(collectUrl);

  return new Response(js, {
    status: 200,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
