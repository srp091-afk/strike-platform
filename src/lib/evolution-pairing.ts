export type EvolutionConnectionState = "open" | "connecting" | "close";

export type PairingPollPhase = "connecting" | "connected" | "expired";

export type NormalizedPhoneResult =
  | { ok: true; digits: string }
  | { ok: false; errorCode: "empty" | "invalid_length" };

export const PAIRING_CODE_TTL_SECONDS = 45;
export const PAIRING_CLOSE_GRACE_MS = 10_000;
export const PAIRING_CONNECT_RETRY_ATTEMPTS = 3;
export const PAIRING_CONNECT_RETRY_DELAY_MS = 1000;

export function normalizeEvolutionState(raw: string): EvolutionConnectionState {
  const value = raw.trim().toLowerCase();
  if (value === "open") return "open";
  if (value === "connecting") return "connecting";
  return "close";
}

export function normalizeWhatsAppPhone(input: string): NormalizedPhoneResult {
  const withoutJid = input.replace(/@(?:c\.us|s\.whatsapp\.net)$/i, "");
  let digits = withoutJid.replace(/\D/g, "");
  if (!digits) {
    return { ok: false, errorCode: "empty" };
  }
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }
  if (!/^[1-9]\d{9,14}$/.test(digits)) {
    return { ok: false, errorCode: "invalid_length" };
  }
  return { ok: true, digits };
}

export function formatPairingCode(code: string): string {
  const clean = code.replace(/[^a-z0-9]/gi, "").toUpperCase();
  if (clean.length === 8) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  return code.trim();
}

export async function fetchPairingCodeWithRetry(options: {
  initialConnect: () => Promise<string>;
  getState: () => Promise<EvolutionConnectionState>;
  pollConnecting: () => Promise<{ pairingCode: string; state: EvolutionConnectionState }>;
  maxRetries?: number;
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<string> {
  const initial = (await options.initialConnect()).replace(/\s/g, "");
  if (initial) return initial;

  const maxRetries = options.maxRetries ?? PAIRING_CONNECT_RETRY_ATTEMPTS;
  const retryDelayMs = options.retryDelayMs ?? PAIRING_CONNECT_RETRY_DELAY_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    await sleep(retryDelayMs);
    const state = await options.getState();
    if (state === "open") {
      const error = new Error("WhatsApp уже подключён.");
      error.name = "EvolutionAlreadyOpen";
      throw error;
    }
    if (state === "close") {
      break;
    }
    const snapshot = await options.pollConnecting();
    if (snapshot.state === "open") {
      const error = new Error("WhatsApp уже подключён.");
      error.name = "EvolutionAlreadyOpen";
      throw error;
    }
    const code = snapshot.pairingCode.replace(/\s/g, "");
    if (code) return code;
  }

  throw new Error("Не удалось получить код связывания.");
}

export function evaluatePairingPollState(input: {
  state: EvolutionConnectionState;
  pairingCode?: string | null;
  elapsedMs: number;
  graceMs?: number;
  sawConnecting?: boolean;
}): { phase: PairingPollPhase; pairingCode: string | null } {
  if (input.state === "open") {
    return { phase: "connected", pairingCode: null };
  }
  if (input.state === "connecting") {
    const clean = typeof input.pairingCode === "string" ? input.pairingCode.trim() : "";
    return {
      phase: "connecting",
      pairingCode: clean ? formatPairingCode(clean) : null,
    };
  }
  const graceMs = input.graceMs ?? PAIRING_CLOSE_GRACE_MS;
  if (input.sawConnecting || input.elapsedMs >= graceMs) {
    return { phase: "expired", pairingCode: null };
  }
  return { phase: "connecting", pairingCode: null };
}
