import { timingSafeEqual } from "node:crypto";
import { connection } from "next/server";
import type { NextRequest } from "next/server";

import { runTelegramBroadcastTick } from "@/lib/leads/telegram-broadcast-worker";

export const maxDuration = 60;

function safeEqual(leftValue: string, rightValue: string) {
  const left = Buffer.from(leftValue);
  const right = Buffer.from(rightValue);
  return left.length === right.length && timingSafeEqual(left, right);
}

function authorized(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const outreachSecret = process.env.OUTREACH_WORKER_SECRET?.trim();
  const authHeader = request.headers.get("authorization") ?? "";
  const workerHeader = request.headers.get("x-outreach-secret") ?? "";

  if (cronSecret && safeEqual(authHeader, `Bearer ${cronSecret}`)) return true;
  if (outreachSecret && safeEqual(workerHeader, outreachSecret)) return true;
  return false;
}

async function handle(request: NextRequest) {
  await connection();
  if (!process.env.CRON_SECRET?.trim() && !process.env.OUTREACH_WORKER_SECRET?.trim()) {
    return Response.json({ error: "Worker secrets are not configured" }, { status: 503 });
  }
  if (!authorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const summary = await runTelegramBroadcastTick();
  return Response.json(summary, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
