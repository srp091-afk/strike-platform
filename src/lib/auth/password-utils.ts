export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 72;

const READABLE_UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const READABLE_LOWER = "abcdefghjkmnpqrstuvwxyz";
const READABLE_DIGITS = "23456789";
const READABLE_ALL = `${READABLE_UPPER}${READABLE_LOWER}${READABLE_DIGITS}`;

export type PasswordValidationErrorCode = "too_short" | "too_long" | "mismatch";

export function validateSinglePassword(
  password: string,
): { ok: true } | { ok: false; code: "too_short" | "too_long" } {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, code: "too_short" };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, code: "too_long" };
  }
  return { ok: true };
}

export function validatePasswordPair(
  password: string,
  confirm: string,
): { ok: true } | { ok: false; code: PasswordValidationErrorCode } {
  const single = validateSinglePassword(password);
  if (!single.ok) return single;
  if (password !== confirm) {
    return { ok: false, code: "mismatch" };
  }
  return { ok: true };
}

function randomIndex(max: number): number {
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const arr = new Uint32Array(1);
    globalThis.crypto.getRandomValues(arr);
    return arr[0]! % max;
  }
  return Math.floor(Math.random() * max);
}

export function generateReadablePassword(length = 12): string {
  const safeLength = Math.min(MAX_PASSWORD_LENGTH, Math.max(MIN_PASSWORD_LENGTH, Math.floor(length)));
  const chars: string[] = [
    READABLE_UPPER[randomIndex(READABLE_UPPER.length)]!,
    READABLE_LOWER[randomIndex(READABLE_LOWER.length)]!,
    READABLE_DIGITS[randomIndex(READABLE_DIGITS.length)]!,
  ];

  while (chars.length < safeLength) {
    chars.push(READABLE_ALL[randomIndex(READABLE_ALL.length)]!);
  }

  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomIndex(i + 1);
    const tmp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = tmp;
  }

  return chars.join("");
}

export function formatLoginCredentialsSnippet(input: {
  loginUrl: string;
  email: string;
  password: string;
  urlLabel?: string;
  emailLabel?: string;
  passwordLabel?: string;
}): string {
  const url = input.loginUrl.trim().replace(/\/+$/, "");
  const email = input.email.trim();
  const urlLabel = input.urlLabel?.trim() || "URL";
  const emailLabel = input.emailLabel?.trim() || "Email";
  const passwordLabel = input.passwordLabel?.trim() || "Password";
  return `${urlLabel}: ${url}\n${emailLabel}: ${email}\n${passwordLabel}: ${input.password}`;
}

export type LoginErrorKey =
  | "errInvalidCredentials"
  | "errEmailNotConfirmed"
  | "errUserExists"
  | "errPasswordTooShort"
  | "errPasswordTooLong"
  | "errRateLimit"
  | "errInvalidEmail"
  | "errLinkExpired"
  | "errPkceMismatch"
  | "errConfirmFailed"
  | "errGeneric";

export function mapLoginErrorToKey(rawMessage: string | null | undefined): LoginErrorKey {
  if (!rawMessage) return "errGeneric";
  const lower = rawMessage.trim().toLowerCase();
  if (!lower) return "errGeneric";

  if (lower === "no_code" || lower === "no_token" || lower === "expired_link" || lower === "otp_expired") {
    return "errLinkExpired";
  }
  if (lower === "pkce_mismatch" || /code verifier|pkce/.test(lower)) {
    return "errPkceMismatch";
  }
  if (lower === "confirm_failed") {
    return "errConfirmFailed";
  }
  if (/invalid login credentials|invalid credentials|wrong password/.test(lower)) {
    return "errInvalidCredentials";
  }
  if (/email not confirmed|not confirmed/.test(lower)) {
    return "errEmailNotConfirmed";
  }
  if (/user already registered|already exists|already registered/.test(lower)) {
    return "errUserExists";
  }
  if (/at least\s+\d+\s+characters|password.*short|weak_password/.test(lower)) {
    return "errPasswordTooShort";
  }
  if (/password.*long|72/.test(lower)) {
    return "errPasswordTooLong";
  }
  if (/rate limit|too many requests|email rate limit|over_email_send_rate_limit|for security purposes/.test(lower)) {
    return "errRateLimit";
  }
  if (/unable to validate email|invalid email/.test(lower)) {
    return "errInvalidEmail";
  }
  return "errGeneric";
}
