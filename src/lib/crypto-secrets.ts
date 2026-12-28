import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function resolveSecretEncryptionKey(override?: string): Buffer {
  const secret =
    override?.trim() ||
    process.env.EMAIL_CREDENTIALS_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    "strike-dev-smtp-secret";
  return createHash("sha256").update(secret).digest();
}

export function encryptSecret(plain: string, secretOverride?: string): string {
  const key = resolveSecretEncryptionKey(secretOverride);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptSecret(stored: string, secretOverride?: string): string {
  const parts = String(stored ?? "").split(":");
  if (parts.length !== 5 || parts[0] !== "enc" || parts[1] !== "v1") {
    throw new Error("Invalid encrypted secret format");
  }
  const key = resolveSecretEncryptionKey(secretOverride);
  const iv = Buffer.from(parts[2], "base64url");
  const tag = Buffer.from(parts[3], "base64url");
  const ciphertext = Buffer.from(parts[4], "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
