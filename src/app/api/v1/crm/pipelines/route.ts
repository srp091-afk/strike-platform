import { connection, type NextRequest } from "next/server";

import { ensureDefaultPipelineCore } from "@/lib/crm/core";
import { crmErrorResponse } from "@/lib/crm/http";
import { extractBearerOrApiKey, verifyApiKeyCore } from "@/lib/crm/phase4";
import { clientIp, isRateLimited } from "@/lib/demo-rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function GET(request: NextRequest) {
  await connection();
  try {
    const ip = clientIp(request);
    if (isRateLimited("crm-v1-pipelines", ip, 120)) {
      return Response.json({ error: "Rate limit exceeded." }, { status: 429 });
    }

    const rawKey = extractBearerOrApiKey(request.headers);
    const admin = createSupabaseAdminClient();
    const auth = await verifyApiKeyCore(admin, rawKey);
    if (!auth) {
      return Response.json({ error: "Invalid or inactive API key." }, { status: 401 });
    }

    const { pipelines, defaultPipeline } = await ensureDefaultPipelineCore(admin, auth.userId);
    return Response.json({
      defaultPipelineId: defaultPipeline.id,
      pipelines: pipelines.map((p) => ({
        id: p.id,
        name: p.name,
        isDefault: p.isDefault,
        stages: p.stages.map((s) => ({
          id: s.id,
          name: s.name,
          stageType: s.stageType,
          position: s.position,
        })),
      })),
    });
  } catch (error) {
    return crmErrorResponse(error, "Failed to load pipelines.");
  }
}
