import { connection } from "next/server";

import { loadPublicTextAgentByDemoSlug } from "@/lib/demo/text-demo";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  await connection();
  const { slug } = await params;
  const result = await loadPublicTextAgentByDemoSlug(slug);

  if (!result.ok) {
    return Response.json(
      { error: result.error, reason: result.reason },
      { status: result.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  return Response.json(
    { demo: result.publicDemo },
    { headers: { "Cache-Control": "no-store" } },
  );
}
