import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { assertSafeWebhookUrl } from "@/lib/crm/automation";
import { normalizePhone } from "@/lib/crm/normalize";
import {
  CRM_TELEPHONY_PROVIDERS,
  type CrmCallDirection,
  type CrmCallStatus,
  type CrmExtensionTarget,
  type CrmTelephonyConfigPublic,
  type CrmTelephonyCredentials,
  type CrmTelephonyProvider,
  type NormalizedCallEvent,
} from "@/lib/crm/phase5-types";

function str(value: unknown): string {
  return typeof value === "string"
    ? value.trim()
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : "";
}

function strOrNull(value: unknown): string | null {
  const s = str(value);
  return s || null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseNonNegInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num);
}

function parseIsoTimestamp(value: unknown, fallback: string): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value < 10_000_000_000 ? value * 1000 : value;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  const s = str(value);
  if (s) {
    const d = new Date(s.includes(" ") && !s.includes("T") ? s.replace(" ", "T") : s);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return fallback;
}

export function verifyZadarmaWebhookSignature(
  payload: Record<string, unknown>,
  secret: string,
  signatureHeader: string | null,
): boolean {
  const sig = str(signatureHeader);
  const key = str(secret);
  if (!key) return true;
  if (!sig) return false;

  const ev = str(payload.event).toUpperCase();
  let concat = "";
  if (ev === "NOTIFY_START" || ev === "NOTIFY_INTERNAL" || ev === "NOTIFY_END") {
    concat = `${str(payload.caller_id)}${str(payload.called_did)}${str(payload.call_start)}`;
  } else if (ev === "NOTIFY_ANSWER") {
    concat = `${str(payload.caller_id)}${str(payload.destination)}${str(payload.call_start)}`;
  } else if (ev === "NOTIFY_OUT_START" || ev === "NOTIFY_OUT_END") {
    concat = `${str(payload.internal)}${str(payload.destination)}${str(payload.call_start)}`;
  } else if (ev === "NOTIFY_RECORD") {
    concat = `${str(payload.pbx_call_id)}${str(payload.call_id_with_rec)}`;
  } else {
    return false;
  }

  const expectedB64 = createHmac("sha1", key).update(concat).digest("base64");
  const expectedHex = createHmac("sha1", key).update(concat).digest("hex");
  const a = Buffer.from(sig);
  for (const candidate of [expectedB64, expectedHex]) {
    const b = Buffer.from(candidate);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}

function normalizeZadarmaEvent(payload: Record<string, unknown>): NormalizedCallEvent | null {
  const ev = str(payload.event).toUpperCase();
  const callId =
    str(payload.pbx_call_id) || str(payload.call_id_with_rec) || str(payload.call_id);
  if (!callId) return null;

  const nowIso = new Date().toISOString();
  const startedAt = parseIsoTimestamp(payload.call_start, nowIso);

  if (ev === "NOTIFY_RECORD") {
    return {
      externalCallId: callId,
      direction: str(payload.internal) && !str(payload.called_did) ? "outbound" : "inbound",
      status: "completed",
      callerNumber: str(payload.caller_id),
      calleeNumber: str(payload.called_did || payload.destination),
      internalExtension: strOrNull(payload.internal),
      durationSec: parseNonNegInt(payload.duration),
      recordingUrl: strOrNull(payload.call_id_with_rec_link || payload.recording_url),
      startedAt,
      endedAt: nowIso,
    };
  }

  const isOutbound = ev === "NOTIFY_OUT_START" || ev === "NOTIFY_OUT_END";
  const direction: CrmCallDirection = isOutbound ? "outbound" : "inbound";
  let status: CrmCallStatus = "ringing";

  if (ev === "NOTIFY_ANSWER") {
    status = "answered";
  } else if (ev === "NOTIFY_END" || ev === "NOTIFY_OUT_END") {
    const duration = parseNonNegInt(payload.duration);
    const disposition = str(payload.disposition).toLowerCase();
    status =
      disposition === "answered" || duration > 0
        ? "completed"
        : disposition === "busy" || disposition === "cancel" || disposition === "no answer"
          ? "missed"
          : "missed";
  }

  const durationSec = parseNonNegInt(payload.duration);
  return {
    externalCallId: callId,
    direction,
    status,
    callerNumber: isOutbound
      ? str(payload.internal || payload.caller_id)
      : str(payload.caller_id),
    calleeNumber: isOutbound
      ? str(payload.destination)
      : str(payload.called_did || payload.destination),
    internalExtension: strOrNull(payload.internal || (isOutbound ? payload.caller_id : null)),
    durationSec,
    recordingUrl: strOrNull(payload.recording_url),
    startedAt,
    endedAt: status === "completed" || status === "missed" ? nowIso : null,
  };
}

function normalizeTwilioEvent(payload: Record<string, unknown>): NormalizedCallEvent | null {
  const callSid = str(payload.CallSid || payload.callSid);
  if (!callSid) return null;

  const rawDir = str(payload.Direction).toLowerCase();
  const direction: CrmCallDirection = rawDir.startsWith("outbound") ? "outbound" : "inbound";

  const rawStatus = str(payload.CallStatus).toLowerCase();
  let status: CrmCallStatus = "ringing";
  if (rawStatus === "in-progress") status = "answered";
  else if (rawStatus === "completed") status = "completed";
  else if (rawStatus === "busy" || rawStatus === "no-answer" || rawStatus === "canceled") {
    status = "missed";
  } else if (rawStatus === "failed") {
    status = "failed";
  }

  const nowIso = new Date().toISOString();
  const durationSec = parseNonNegInt(payload.CallDuration ?? payload.Duration);
  const recordingUrl = strOrNull(payload.RecordingUrl);

  return {
    externalCallId: callSid,
    direction,
    status: recordingUrl && status === "ringing" ? "completed" : status,
    callerNumber: str(payload.From),
    calleeNumber: str(payload.To),
    internalExtension: strOrNull(payload.Extension || payload.extension),
    durationSec,
    recordingUrl,
    startedAt: parseIsoTimestamp(payload.Timestamp, nowIso),
    endedAt:
      status === "completed" || status === "missed" || status === "failed" ? nowIso : null,
  };
}

function normalizeGenericOrPbxEvent(payload: Record<string, unknown>): NormalizedCallEvent | null {
  // Mango Office wraps event JSON inside `json` parameter
  let root = payload;
  if (typeof payload.json === "string" && payload.json.trim().startsWith("{")) {
    try {
      root = asRecord(JSON.parse(payload.json));
    } catch {
      root = payload;
    }
  }

  const callData = asRecord(root.callDetails);
  const merged = Object.keys(callData).length > 0 ? { ...root, ...callData } : root;

  const externalCallId =
    str(merged.call_id) ||
    str(merged.pbx_call_id) ||
    str(merged.generalCallID) ||
    str(merged.entry_id) ||
    str(merged.callId) ||
    str(merged.id);
  if (!externalCallId) return null;

  const rawDir = str(
    merged.direction || merged.call_type || merged.callType || merged.type,
  ).toLowerCase();
  const direction: CrmCallDirection =
    rawDir === "outbound" || rawDir === "out" || rawDir === "outgoing" || rawDir === "1"
      ? "outbound"
      : "inbound";

  const rawStatus = str(
    merged.status || merged.event || merged.call_state || merged.disposition || merged.state,
  ).toLowerCase();
  const durationSec = parseNonNegInt(
    merged.duration ?? merged.billsec ?? merged.duration_sec ?? merged.billsec,
  );
  const recordingUrl = strOrNull(
    merged.recording_url || merged.recordingUrl || merged.record_link || merged.linkToCallRecord,
  );

  let status: CrmCallStatus = "ringing";
  if (rawStatus.includes("answer") || rawStatus.includes("connected") || rawStatus === "up") {
    status = "answered";
  } else if (
    rawStatus.includes("miss") ||
    rawStatus.includes("no_answer") ||
    rawStatus.includes("no-answer") ||
    rawStatus.includes("busy") ||
    rawStatus.includes("cancel")
  ) {
    status = "missed";
  } else if (rawStatus.includes("fail") || rawStatus.includes("error")) {
    status = "failed";
  } else if (
    rawStatus.includes("complet") ||
    rawStatus.includes("hangup") ||
    rawStatus.includes("end") ||
    rawStatus.includes("finish") ||
    rawStatus.includes("record")
  ) {
    status = durationSec > 0 || Boolean(recordingUrl) ? "completed" : "missed";
  }

  const fromObj = asRecord(merged.from);
  const toObj = asRecord(merged.to);

  const callerNumber =
    str(merged.from && typeof merged.from === "string" ? merged.from : fromObj.number) ||
    str(merged.caller || merged.src || merged.externalNumber || merged.caller_id);
  const calleeNumber =
    str(merged.to && typeof merged.to === "string" ? merged.to : toObj.number) ||
    str(merged.callee || merged.dst || merged.did || merged.called_did);
  const internalExtension =
    strOrNull(merged.extension || merged.internal || merged.internalNumber || fromObj.extension || toObj.extension);

  const nowIso = new Date().toISOString();
  const startedAt = parseIsoTimestamp(
    merged.started_at || merged.startedAt || merged.startTime || merged.timestamp,
    nowIso,
  );

  return {
    externalCallId,
    direction,
    status,
    callerNumber,
    calleeNumber,
    internalExtension,
    durationSec,
    recordingUrl,
    startedAt,
    endedAt:
      status === "completed" || status === "missed" || status === "failed"
        ? parseIsoTimestamp(merged.ended_at || merged.endedAt, nowIso)
        : null,
  };
}

export function normalizeTelephonyWebhook(
  provider: CrmTelephonyProvider,
  rawPayload: unknown,
): NormalizedCallEvent | null {
  const payload = asRecord(rawPayload);
  if (Object.keys(payload).length === 0) return null;

  if (provider === "zadarma") return normalizeZadarmaEvent(payload);
  if (provider === "twilio") return normalizeTwilioEvent(payload);
  return normalizeGenericOrPbxEvent(payload);
}

export function resolveClientPhoneAndExtension(event: NormalizedCallEvent): {
  clientPhoneRaw: string;
  clientPhoneNormalized: string | null;
  internalExtension: string | null;
} {
  const clientPhoneRaw =
    event.direction === "outbound" ? event.calleeNumber : event.callerNumber;
  const fallbackRaw =
    clientPhoneRaw || (event.direction === "outbound" ? event.callerNumber : event.calleeNumber);
  const clientPhoneNormalized = normalizePhone(fallbackRaw);

  let internalExtension = event.internalExtension;
  if (!internalExtension) {
    const other = event.direction === "outbound" ? event.callerNumber : event.calleeNumber;
    const digits = other.replace(/\D/g, "");
    if (digits.length >= 2 && digits.length <= 6) {
      internalExtension = digits;
    }
  }

  return {
    clientPhoneRaw: fallbackRaw,
    clientPhoneNormalized,
    internalExtension,
  };
}

export function normalizeExtensionMap(raw: unknown): Record<string, CrmExtensionTarget> {
  const obj = asRecord(raw);
  const out: Record<string, CrmExtensionTarget> = {};
  for (const [extRaw, val] of Object.entries(obj)) {
    const ext = extRaw.trim().slice(0, 24);
    if (!ext) continue;
    const target = asRecord(val);
    const userId = str(target.userId);
    const name = str(target.name).slice(0, 120);
    if (userId) {
      out[ext] = { userId, name: name || "Менеджер" };
    }
  }
  return out;
}

export function resolveOwnerFromExtensionMap(
  extensionMap: Record<string, CrmExtensionTarget>,
  extension: string | null,
): CrmExtensionTarget | null {
  const ext = str(extension);
  if (!ext) return null;
  if (extensionMap[ext]) return extensionMap[ext]!;
  const digits = ext.replace(/\D/g, "");
  return digits && extensionMap[digits] ? extensionMap[digits]! : null;
}

export function normalizeCredentials(raw: unknown): CrmTelephonyCredentials {
  const obj = asRecord(raw);
  return {
    ...(strOrNull(obj.apiKey) ? { apiKey: str(obj.apiKey).slice(0, 200) } : {}),
    ...(strOrNull(obj.apiSecret) ? { apiSecret: str(obj.apiSecret).slice(0, 200) } : {}),
    ...(strOrNull(obj.accountSid) ? { accountSid: str(obj.accountSid).slice(0, 120) } : {}),
    ...(strOrNull(obj.authToken) ? { authToken: str(obj.authToken).slice(0, 200) } : {}),
    ...(strOrNull(obj.callerNumber) ? { callerNumber: str(obj.callerNumber).slice(0, 40) } : {}),
    ...(strOrNull(obj.clickToCallUrl)
      ? { clickToCallUrl: str(obj.clickToCallUrl).slice(0, 400) }
      : {}),
    ...(strOrNull(obj.webhookSecret)
      ? { webhookSecret: str(obj.webhookSecret).slice(0, 200) }
      : {}),
  };
}

export function sanitizeTelephonyConfig(row: Record<string, unknown>): CrmTelephonyConfigPublic {
  const rawProvider = str(row.provider) as CrmTelephonyProvider;
  const provider = CRM_TELEPHONY_PROVIDERS.includes(rawProvider) ? rawProvider : "custom_sip";
  const creds = normalizeCredentials(row.credentials);
  const hasCredentials = Boolean(
    creds.apiKey ||
      creds.apiSecret ||
      creds.accountSid ||
      creds.authToken ||
      creds.clickToCallUrl ||
      creds.webhookSecret,
  );

  return {
    id: str(row.id),
    userId: str(row.user_id),
    provider,
    name: str(row.name) || "Телефония",
    publicToken: str(row.public_token),
    hasCredentials,
    callerNumber: creds.callerNumber ?? null,
    clickToCallUrl: creds.clickToCallUrl ?? null,
    extensionMap: normalizeExtensionMap(row.extension_map),
    autoCreateDeal: row.auto_create_deal !== false,
    pipelineId: strOrNull(row.pipeline_id),
    stageId: strOrNull(row.stage_id),
    autoTranscribe: row.auto_transcribe !== false,
    isActive: row.is_active !== false,
    lastEventAt: strOrNull(row.last_event_at),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export async function initiateOutboundCall(
  config: {
    provider: CrmTelephonyProvider;
    credentials: CrmTelephonyCredentials;
  },
  input: {
    toPhone: string;
    fromExtension?: string | null;
    dealId?: string | null;
  },
  options?: {
    fetchImpl?: typeof fetch;
    lookupImpl?: (hostname: string, opts: { all: true }) => Promise<Array<{ address: string }>>;
    allowHttpInDev?: boolean;
  },
): Promise<{ externalCallId: string; status: CrmCallStatus }> {
  const toDigits = normalizePhone(input.toPhone);
  if (!toDigits) {
    throw new Error("Укажите корректный номер телефона для звонка.");
  }

  const doFetch = options?.fetchImpl ?? fetch;
  const creds = config.credentials;

  if (config.provider === "zadarma") {
    if (!creds.apiKey || !creds.apiSecret) {
      throw new Error("В настройках Zadarma не заданы API Key и Secret.");
    }
    const fromExt = str(input.fromExtension || creds.callerNumber);
    if (!fromExt) {
      throw new Error("Укажите внутренний SIP-номер или номер линии Zadarma.");
    }
    const method = "/v1/request/callback/";
    const params = new URLSearchParams({ from: fromExt, to: input.toPhone.trim() });
    const sorted = [...params.entries()].sort(([a], [b]) => a.localeCompare(b));
    const queryStr = new URLSearchParams(sorted).toString();
    const md5Hex = createHash("md5").update(queryStr).digest("hex");
    const sig = createHmac("sha1", creds.apiSecret)
      .update(`${method}${queryStr}${md5Hex}`)
      .digest("base64");

    const response = await doFetch(`https://api.zadarma.com${method}?${queryStr}`, {
      method: "GET",
      headers: { Authorization: `${creds.apiKey}:${sig}` },
      signal: AbortSignal.timeout(8000),
    });
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || data?.status === "error") {
      throw new Error(str(data?.message) || `Zadarma HTTP ${response.status}`);
    }
    return {
      externalCallId: `zd-out-${Date.now()}`,
      status: "ringing",
    };
  }

  if (config.provider === "twilio") {
    if (!creds.accountSid || !creds.authToken || !creds.callerNumber) {
      throw new Error("В настройках Twilio укажите Account SID, Auth Token и номер From.");
    }
    const auth = Buffer.from(`${creds.accountSid}:${creds.authToken}`).toString("base64");
    const body = new URLSearchParams({
      To: input.toPhone.trim(),
      From: creds.callerNumber,
      Twiml: `<Response><Dial>${input.toPhone.trim().replace(/[<>&"']/g, "")}</Dial></Response>`,
    });
    const response = await doFetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(creds.accountSid)}/Calls.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
        signal: AbortSignal.timeout(8000),
      },
    );
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok) {
      throw new Error(str(data?.message) || `Twilio HTTP ${response.status}`);
    }
    return {
      externalCallId: str(data?.sid) || `tw-out-${Date.now()}`,
      status: "ringing",
    };
  }

  const clickUrl = str(creds.clickToCallUrl);
  if (!clickUrl) {
    throw new Error("В настройках АТС не указан URL для Click-to-Call.");
  }

  const safe = await assertSafeWebhookUrl(clickUrl, {
    lookupImpl: options?.lookupImpl,
    allowHttpInDev: options?.allowHttpInDev,
  });
  if (!safe.ok) {
    throw new Error(safe.error);
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (creds.webhookSecret) headers["X-Strike-Secret"] = creds.webhookSecret;
  if (creds.apiKey) headers["X-API-Key"] = creds.apiKey;

  const response = await doFetch(safe.url.toString(), {
    method: "POST",
    headers,
    body: JSON.stringify({
      provider: config.provider,
      fromExtension: strOrNull(input.fromExtension || creds.callerNumber),
      toPhone: input.toPhone.trim(),
      dealId: input.dealId ?? null,
    }),
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    throw new Error(`АТС вернула HTTP ${response.status}`);
  }
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  return {
    externalCallId: str(data?.call_id || data?.callId) || `pbx-out-${Date.now()}`,
    status: "ringing",
  };
}
