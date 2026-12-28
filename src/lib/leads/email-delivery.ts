import "server-only";

import nodemailer from "nodemailer";

import type { EmailDnsRecord } from "@/lib/leads/email-marketing";
import { decryptSmtpPassword } from "@/lib/leads/email-security";

export type SendEmailInput = {
  from: string;
  to: string;
  replyTo?: string | null;
  subject: string;
  html: string;
  text: string;
  unsubscribeUrl?: string;
  tags?: Array<{ name: string; value: string }>;
};

export type SendEmailResult =
  | { ok: true; messageId: string | null }
  | { ok: false; error: string };

export type ProviderDomainResult = {
  id: string;
  domain: string;
  status: "pending" | "verified" | "failed";
  dnsRecords: EmailDnsRecord[];
};

/** Clean provider interface so AWS SES or another gateway can be added later without changing workers or routes. */
export interface EmailDeliveryProvider {
  readonly id: "resend" | "ses";
  sendEmail(input: SendEmailInput): Promise<SendEmailResult>;
  createDomain(domain: string): Promise<{ ok: true; data: ProviderDomainResult } | { ok: false; error: string }>;
  getDomain(providerDomainId: string): Promise<{ ok: true; data: ProviderDomainResult } | { ok: false; error: string }>;
  verifyDomain(providerDomainId: string): Promise<{ ok: true; data: ProviderDomainResult } | { ok: false; error: string }>;
  deleteDomain(providerDomainId: string): Promise<{ ok: true } | { ok: false; error: string }>;
}

export function isResendGatewayConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export function getAppOrigin(): string {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    "https://www.strikeplatform.io";
  return raw.replace(/\/+$/, "");
}

export function buildUnsubscribeUrl(token: string): string {
  return `${getAppOrigin()}/unsubscribe?token=${encodeURIComponent(token)}`;
}

export function buildOneClickUnsubscribeApiUrl(token: string): string {
  return `${getAppOrigin()}/api/public/email/unsubscribe?token=${encodeURIComponent(token)}`;
}

function mapResendStatus(raw: unknown): "pending" | "verified" | "failed" {
  const s = String(raw ?? "").toLowerCase();
  if (s === "verified") return "verified";
  if (s === "failed" || s === "temporary_failure") return "failed";
  return "pending";
}

function mapResendRecords(raw: unknown): EmailDnsRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((r) => ({
      type: typeof r.type === "string" ? r.type : "TXT",
      name: typeof r.name === "string" ? r.name : "",
      value: typeof r.value === "string" ? r.value : "",
      ...(typeof r.priority === "number" ? { priority: r.priority } : {}),
      ...(typeof r.status === "string" ? { status: r.status } : {}),
      ...(typeof r.record === "string" ? { record: r.record } : {}),
      ...(typeof r.ttl === "string" ? { ttl: r.ttl } : {}),
    }));
}

export class ResendEmailProvider implements EmailDeliveryProvider {
  readonly id = "resend" as const;

  private apiKey(): string {
    return process.env.RESEND_API_KEY?.trim() ?? "";
  }

  private async request<T>(
    path: string,
    options: RequestInit = {},
  ): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
    const key = this.apiKey();
    if (!key) {
      return { ok: false, error: "RESEND_API_KEY не настроен на сервере." };
    }
    try {
      const response = await fetch(`https://api.resend.com${path}`, {
        ...options,
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          ...(options.headers ?? {}),
        },
        signal: AbortSignal.timeout(20_000),
      });
      const json = (await response.json().catch(() => null)) as (T & { message?: string; name?: string }) | null;
      if (!response.ok) {
        const msg = json?.message || json?.name || `Resend API error (${response.status})`;
        return { ok: false, error: msg };
      }
      return { ok: true, data: (json ?? {}) as T };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Network error" };
    }
  }

  async sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
    const headers: Record<string, string> = {};
    if (input.unsubscribeUrl) {
      headers["List-Unsubscribe"] = `<${input.unsubscribeUrl}>`;
      headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
    }
    const res = await this.request<{ id?: string }>("/emails", {
      method: "POST",
      body: JSON.stringify({
        from: input.from,
        to: [input.to],
        ...(input.replyTo ? { reply_to: input.replyTo } : {}),
        subject: input.subject,
        html: input.html,
        text: input.text,
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
        ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
      }),
    });
    if (!res.ok) return res;
    return { ok: true, messageId: typeof res.data.id === "string" ? res.data.id : null };
  }

  async createDomain(domain: string) {
    const res = await this.request<Record<string, unknown>>("/domains", {
      method: "POST",
      body: JSON.stringify({ name: domain }),
    });
    if (!res.ok) return res;
    return {
      ok: true as const,
      data: {
        id: String(res.data.id ?? ""),
        domain: String(res.data.name ?? domain),
        status: mapResendStatus(res.data.status),
        dnsRecords: mapResendRecords(res.data.records),
      },
    };
  }

  async getDomain(providerDomainId: string) {
    const res = await this.request<Record<string, unknown>>(`/domains/${encodeURIComponent(providerDomainId)}`, {
      method: "GET",
    });
    if (!res.ok) return res;
    return {
      ok: true as const,
      data: {
        id: String(res.data.id ?? providerDomainId),
        domain: String(res.data.name ?? ""),
        status: mapResendStatus(res.data.status),
        dnsRecords: mapResendRecords(res.data.records),
      },
    };
  }

  async verifyDomain(providerDomainId: string) {
    const triggered = await this.request<Record<string, unknown>>(
      `/domains/${encodeURIComponent(providerDomainId)}/verify`,
      { method: "POST" },
    );
    if (!triggered.ok) return triggered;
    // Fetch fresh DNS record status after triggering verify.
    return this.getDomain(providerDomainId);
  }

  async deleteDomain(providerDomainId: string) {
    const res = await this.request<Record<string, unknown>>(
      `/domains/${encodeURIComponent(providerDomainId)}`,
      { method: "DELETE" },
    );
    if (!res.ok) return res;
    return { ok: true as const };
  }
}

export const defaultEmailProvider: EmailDeliveryProvider = new ResendEmailProvider();

export type SmtpConnectionInput = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
};

function createSmtpTransporter(cfg: SmtpConnectionInput) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.password,
    },
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
    socketTimeout: 20_000,
  });
}

export async function testSmtpConnection(cfg: SmtpConnectionInput): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const transporter = createSmtpTransporter(cfg);
    await transporter.verify();
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Не удалось подключиться к SMTP-серверу.",
    };
  }
}

export async function sendViaSmtp(
  cfg: {
    smtp_host: string;
    smtp_port: number;
    smtp_secure: boolean;
    smtp_user: string;
    smtp_pass_encrypted: string;
  },
  input: SendEmailInput,
): Promise<SendEmailResult> {
  try {
    const password = decryptSmtpPassword(cfg.smtp_pass_encrypted);
    const transporter = createSmtpTransporter({
      host: cfg.smtp_host,
      port: cfg.smtp_port,
      secure: cfg.smtp_secure,
      user: cfg.smtp_user,
      password,
    });
    const headers: Record<string, string> = {};
    if (input.unsubscribeUrl) {
      headers["List-Unsubscribe"] = `<${input.unsubscribeUrl}>`;
      headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
    }
    const info = await transporter.sendMail({
      from: input.from,
      to: input.to,
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      subject: input.subject,
      html: input.html,
      text: input.text,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    });
    return { ok: true, messageId: typeof info.messageId === "string" ? info.messageId : null };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "SMTP send error",
    };
  }
}
