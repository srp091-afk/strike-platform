import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const SVIX_MAX_AGE_SECONDS = 5 * 60;

function resolveUnsubscribeSecret(override?: string): string {
  const secret =
    override?.trim() ||
    process.env.EMAIL_UNSUBSCRIBE_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    "strike-dev-unsub-secret";
  return secret;
}

function resolveEncryptionKey(override?: string): Buffer {
  const secret =
    override?.trim() ||
    process.env.EMAIL_CREDENTIALS_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    "strike-dev-smtp-secret";
  return createHash("sha256").update(secret).digest();
}

export type UnsubscribePayload = {
  u: string; // user_id
  e: string; // email_normalized
  b?: string; // broadcast_id (optional)
  s?: string; // sequence_id (optional)
  l?: string; // sequence_step_log_id (optional)
};

export function createUnsubscribeToken(
  input: {
    userId: string;
    email: string;
    broadcastId?: string | null;
    sequenceId?: string | null;
    sequenceStepLogId?: string | null;
  },
  secretOverride?: string,
): string {
  const payload: UnsubscribePayload = {
    u: input.userId,
    e: input.email.trim().toLowerCase(),
    ...(input.broadcastId ? { b: input.broadcastId } : {}),
    ...(input.sequenceId ? { s: input.sequenceId } : {}),
    ...(input.sequenceStepLogId ? { l: input.sequenceStepLogId } : {}),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", resolveUnsubscribeSecret(secretOverride))
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyUnsubscribeToken(
  token: string | null | undefined,
  secretOverride?: string,
): {
  userId: string;
  email: string;
  broadcastId: string | null;
  sequenceId?: string | null;
  sequenceStepLogId?: string | null;
} | null {
  const raw = String(token ?? "").trim();
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [encoded, receivedSig] = parts;
  if (!encoded || !receivedSig) return null;

  try {
    const expectedSig = createHmac("sha256", resolveUnsubscribeSecret(secretOverride))
      .update(encoded)
      .digest("base64url");
    const a = Buffer.from(receivedSig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<UnsubscribePayload>;
    if (typeof parsed.u !== "string" || !parsed.u || typeof parsed.e !== "string" || !parsed.e) return null;
    const sequenceId = typeof parsed.s === "string" && parsed.s ? parsed.s : null;
    const sequenceStepLogId = typeof parsed.l === "string" && parsed.l ? parsed.l : null;
    return {
      userId: parsed.u,
      email: parsed.e.trim().toLowerCase(),
      broadcastId: typeof parsed.b === "string" && parsed.b ? parsed.b : null,
      ...(sequenceId ? { sequenceId } : {}),
      ...(sequenceStepLogId ? { sequenceStepLogId } : {}),
    };
  } catch {
    return null;
  }
}

export function encryptSmtpPassword(plain: string, secretOverride?: string): string {
  const key = resolveEncryptionKey(secretOverride);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptSmtpPassword(stored: string, secretOverride?: string): string {
  const parts = String(stored ?? "").split(":");
  if (parts.length !== 5 || parts[0] !== "enc" || parts[1] !== "v1") {
    throw new Error("Invalid encrypted SMTP credential format");
  }
  const key = resolveEncryptionKey(secretOverride);
  const iv = Buffer.from(parts[2], "base64url");
  const tag = Buffer.from(parts[3], "base64url");
  const ciphertext = Buffer.from(parts[4], "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function verifyResendSvixSignature(input: {
  rawBody: string;
  svixId: string | null;
  svixTimestamp: string | null;
  svixSignature: string | null;
  secret: string;
  nowMs?: number;
}): boolean {
  const { rawBody, svixId, svixTimestamp, svixSignature, secret } = input;
  if (!svixId || !svixTimestamp || !svixSignature || !secret) return false;

  const tsNum = Number(svixTimestamp);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = (input.nowMs ?? Date.now()) / 1000;
  if (Math.abs(nowSec - tsNum) > SVIX_MAX_AGE_SECONDS) return false;

  const keyStr = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const keyBytes = Buffer.from(keyStr, "base64");
  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const expectedSig = createHmac("sha256", keyBytes).update(signedContent).digest("base64");
  const expectedBuf = Buffer.from(expectedSig);

  const candidates = svixSignature.split(/\s+/).filter(Boolean);
  for (const candidate of candidates) {
    const [version, sig] = candidate.split(",", 2);
    if (version !== "v1" || !sig) continue;
    const sigBuf = Buffer.from(sig);
    if (sigBuf.length === expectedBuf.length && timingSafeEqual(sigBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}
