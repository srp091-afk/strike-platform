import { connection } from "next/server";

import {
  CLIENT_ERROR_MAX_BODY_BYTES,
  createClientErrorRateLimiter,
  formatClientErrorLogLine,
  sanitizeClientErrorPayload,
} from "@/lib/client-error";
import { createSupabaseServerClient } from "@/lib/supabase-server";

const rateLimiter = createClientErrorRateLimiter();

export async function POST(request: Request) {
  await connection();

  // Only log errors from authenticated sessions to prevent unauthenticated bot log spam
  let userId = "";
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return new Response(null, { status: 204 });
    }
    userId = data.user.id;
  } catch {
    return new Response(null, { status: 204 });
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > CLIENT_ERROR_MAX_BODY_BYTES) {
      return Response.json({ error: "Payload too large" }, { status: 413 });
    }
  }

  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return new Response(null, { status: 204 });
  }

  if (Buffer.byteLength(rawText, "utf8") > CLIENT_ERROR_MAX_BODY_BYTES) {
    return Response.json({ error: "Payload too large" }, { status: 413 });
  }

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return new Response(null, { status: 204 });
  }

  const sanitized = sanitizeClientErrorPayload(parsed);
  if (!sanitized) {
    return new Response(null, { status: 204 });
  }

  if (!rateLimiter.check(userId)) {
    return new Response(null, { status: 204 });
  }

  console.error(
    formatClientErrorLogLine({
      timestampIso: new Date().toISOString(),
      userId,
      payload: sanitized,
    }),
  );

  return new Response(null, { status: 204 });
}
