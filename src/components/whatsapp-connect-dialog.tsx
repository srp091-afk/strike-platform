"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Clock, Copy, Loader2, RefreshCw, Settings2 } from "lucide-react";
import { useRouter } from "next/navigation";

import {
  confirmWhatsAppAuthorization,
  requestWhatsAppLinkCode,
  requestWhatsAppQr,
} from "@/app/agents/channels";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PAIRING_CODE_TTL_SECONDS, normalizeWhatsAppPhone } from "@/lib/evolution-pairing";
import { useI18n } from "@/lib/i18n/locale-provider";

type GreenDefaults = {
  instanceId: string;
  apiToken: string;
};

const fieldClass =
  "w-full rounded-xl border border-neutral-200 bg-[#ffffff] px-4 py-3 text-sm text-neutral-900 outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-900";

export function WhatsAppConnectDialog({
  agentId,
  defaults,
  evolution = false,
  initialTab = "qr",
  initialPhone = "",
  onApply,
  onPhone,
  onClose,
}: {
  agentId: string;
  defaults: GreenDefaults;
  evolution?: boolean;
  initialTab?: "qr" | "phone";
  initialPhone?: string;
  onApply: (credentials: GreenDefaults) => void;
  onPhone?: (phone: string) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const { dict, t } = useI18n();
  const copy = dict.whatsappConnect;

  const [instanceId, setInstanceId] = useState(defaults.instanceId);
  const [apiToken, setApiToken] = useState(defaults.apiToken);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState(initialPhone);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [linkCode, setLinkCode] = useState<string | null>(null);
  const [codeTtlSeconds, setCodeTtlSeconds] = useState(PAIRING_CODE_TTL_SECONDS);
  const [secondsLeft, setSecondsLeft] = useState(PAIRING_CODE_TTL_SECONDS);
  const [copied, setCopied] = useState(false);
  const [rotatedNotice, setRotatedNotice] = useState(false);
  const [expired, setExpired] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [alreadyAuthorized, setAlreadyAuthorized] = useState(false);
  const [watching, setWatching] = useState(false);
  const [qrPending, setQrPending] = useState(false);
  const [codePending, setCodePending] = useState(false);
  const [activeTab, setActiveTab] = useState<"qr" | "phone">(initialTab);

  const requestId = useRef(0);
  const sessionStartedAtRef = useRef(0);
  const sawConnectingRef = useRef(false);
  const linkCodeRef = useRef<string | null>(null);
  const activeTabRef = useRef<"qr" | "phone">(activeTab);
  const rotatedTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  const onApplyRef = useRef(onApply);
  const onPhoneRef = useRef(onPhone);

  useEffect(() => {
    linkCodeRef.current = linkCode;
    activeTabRef.current = activeTab;
    onCloseRef.current = onClose;
    onApplyRef.current = onApply;
    onPhoneRef.current = onPhone;
  });

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
      if (rotatedTimerRef.current !== null) window.clearTimeout(rotatedTimerRef.current);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!watching || !linkCode || activeTab !== "phone" || expired) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [watching, linkCode, activeTab, expired]);

  useEffect(() => {
    if (!watching) return;
    let cancelled = false;

    async function tick() {
      const result = await confirmWhatsAppAuthorization({
        instanceId,
        apiToken,
        agentId,
        phoneNumber,
        startedAtMs: sessionStartedAtRef.current,
        sawConnecting: sawConnectingRef.current,
        mode: activeTabRef.current,
      });
      if (cancelled) return;
      if (result.error) {
        setMessage(result.error);
        if (result.authorized) setWatching(false);
        return;
      }
      setMessage(null);
      if (result.authorized) {
        if ("instanceId" in result && result.instanceId && "apiToken" in result && result.apiToken) {
          onApplyRef.current({ instanceId: result.instanceId, apiToken: result.apiToken });
        }
        if ("phone" in result && result.phone) onPhoneRef.current?.(result.phone);
        setWatching(false);
        onCloseRef.current();
        router.refresh();
        return;
      }
      if ("state" in result && result.state === "connecting") {
        sawConnectingRef.current = true;
      }
      if ("expired" in result && result.expired) {
        setWatching(false);
        setExpired(true);
        setLinkCode(null);
        setRotatedNotice(false);
        return;
      }
      if (
        activeTabRef.current === "phone" &&
        "pairingCode" in result &&
        typeof result.pairingCode === "string" &&
        result.pairingCode
      ) {
        const nextCode = result.pairingCode;
        if (nextCode !== linkCodeRef.current) {
          const wasShowingCode = Boolean(linkCodeRef.current);
          setLinkCode(nextCode);
          setSecondsLeft(codeTtlSeconds);
          setCopied(false);
          if (wasShowingCode) {
            setRotatedNotice(true);
            if (rotatedTimerRef.current !== null) window.clearTimeout(rotatedTimerRef.current);
            rotatedTimerRef.current = window.setTimeout(() => {
              setRotatedNotice(false);
            }, 6000);
          }
        }
      }
    }

    void tick();
    const timer = window.setInterval(() => void tick(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [watching, instanceId, apiToken, agentId, phoneNumber, codeTtlSeconds, router]);

  function resetFlow() {
    requestId.current += 1;
    sessionStartedAtRef.current = 0;
    sawConnectingRef.current = false;
    setWatching(false);
    setQrImage(null);
    setLinkCode(null);
    setSecondsLeft(PAIRING_CODE_TTL_SECONDS);
    setCopied(false);
    setRotatedNotice(false);
    setExpired(false);
    setMessage(null);
    setAlreadyAuthorized(false);
    setQrPending(false);
    setCodePending(false);
  }

  function credentialsError() {
    if (evolution) return null;
    if (!/^\d{4,}$/.test(instanceId.trim()) || apiToken.trim().length < 8) {
      setSettingsOpen(true);
      return copy.greenCredentialsError;
    }
    return null;
  }

  const showQrRef = useRef<() => Promise<void>>(async () => {});

  async function showQr() {
    const invalid = credentialsError();
    if (invalid) {
      setMessage(invalid);
      return;
    }
    const id = ++requestId.current;
    sessionStartedAtRef.current = Date.now();
    sawConnectingRef.current = false;
    setExpired(false);
    setMessage(null);
    setAlreadyAuthorized(false);
    setQrImage(null);
    setQrPending(true);
    try {
      const result = await requestWhatsAppQr(instanceId, apiToken, agentId);
      if (id !== requestId.current) return;
      setQrPending(false);
      if (result.alreadyAuthorized) {
        setAlreadyAuthorized(true);
        setWatching(evolution);
        return;
      }
      if (!result.ok || !result.image) {
        setMessage(result.error ?? copy.qrError);
        return;
      }
      setQrImage(result.image);
      setWatching(true);
    } catch {
      if (id !== requestId.current) return;
      setQrPending(false);
      setWatching(false);
      setMessage(copy.qrError);
    }
  }

  useEffect(() => {
    showQrRef.current = showQr;
  });

  useEffect(() => {
    if (activeTab !== "qr") return;
    void showQrRef.current();
  }, [activeTab]);

  function applyKeys() {
    const invalid = credentialsError();
    if (invalid) {
      setMessage(invalid);
      return;
    }
    onApply({ instanceId: instanceId.trim(), apiToken: apiToken.trim() });
    onClose();
  }

  async function showCode() {
    const invalid = credentialsError();
    if (invalid) {
      setMessage(invalid);
      return;
    }
    const normalized = normalizeWhatsAppPhone(phoneNumber);
    if (!normalized.ok) {
      setMessage(copy.phoneInvalidError);
      return;
    }
    const id = ++requestId.current;
    sessionStartedAtRef.current = Date.now();
    sawConnectingRef.current = false;
    setExpired(false);
    setRotatedNotice(false);
    setCopied(false);
    setMessage(null);
    setAlreadyAuthorized(false);
    setLinkCode(null);
    setCodePending(true);
    try {
      const result = await requestWhatsAppLinkCode(instanceId, apiToken, normalized.digits, agentId);
      if (id !== requestId.current) return;
      setCodePending(false);
      if ("alreadyAuthorized" in result && result.alreadyAuthorized) {
        setAlreadyAuthorized(true);
        setWatching(evolution);
        return;
      }
      if (!result.ok || !result.code) {
        setMessage(result.error ?? copy.codeError);
        return;
      }
      const nextTtl =
        "ttlSeconds" in result && typeof result.ttlSeconds === "number" && result.ttlSeconds > 0
          ? result.ttlSeconds
          : PAIRING_CODE_TTL_SECONDS;
      setPhoneNumber(result.normalizedPhone || normalized.digits);
      setCodeTtlSeconds(nextTtl);
      setSecondsLeft(nextTtl);
      setLinkCode(result.code);
      setWatching(true);
    } catch {
      if (id !== requestId.current) return;
      setCodePending(false);
      setWatching(false);
      setMessage(copy.codeError);
    }
  }

  async function copyPairingCode() {
    if (!linkCode) return;
    try {
      await navigator.clipboard.writeText(linkCode);
      setCopied(true);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API can be unavailable in restricted contexts.
    }
  }

  function switchToTab(next: "qr" | "phone") {
    if (next === activeTab) return;
    resetFlow();
    setActiveTab(next);
  }

  return (
    <div
      data-channel-dialog=""
      className="fixed inset-0 z-[80] flex items-center justify-center bg-[#000000]/60 p-4"
      onKeyDown={(event) => {
        if (event.key === "Enter") event.preventDefault();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="whatsapp-account-title"
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-neutral-200 bg-[#ffffff] p-6 text-neutral-900 shadow-2xl"
      >
        <p className="text-[10px] font-semibold uppercase tracking-widest text-neutral-500">{copy.eyebrow}</p>
        <h2 id="whatsapp-account-title" className="mt-1 text-2xl font-semibold text-neutral-900">
          {copy.title}
        </h2>

        <div className="mt-5 grid gap-4">
          <Tabs
            value={activeTab}
            onValueChange={(value) => switchToTab(value === "phone" ? "phone" : "qr")}
          >
            <TabsList className="grid h-auto grid-cols-2 rounded-xl border border-neutral-200 bg-neutral-100 p-1">
              <TabsTrigger
                value="qr"
                className="flex h-9 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium text-neutral-600 data-[state=active]:bg-[#ffffff] data-[state=active]:text-neutral-900 data-[state=active]:shadow-xs sm:text-sm"
              >
                <span>{copy.qrTab}</span>
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-700">
                  {copy.qrRecommendedBadge}
                </span>
              </TabsTrigger>
              <TabsTrigger
                value="phone"
                className="flex h-9 items-center justify-center rounded-lg px-2 text-xs font-medium text-neutral-600 data-[state=active]:bg-[#ffffff] data-[state=active]:text-neutral-900 data-[state=active]:shadow-xs sm:text-sm"
              >
                {copy.phoneTab}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="qr" className="grid gap-4 pt-1">
              <div className="flex min-h-56 items-center justify-center">
                {qrPending ? (
                  <Loader2 className="size-8 animate-spin text-neutral-400" aria-label={copy.qrLoadingAria} />
                ) : qrImage ? (
                  <div className="rounded-xl border border-neutral-200 bg-[#ffffff] p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={qrImage} alt={copy.qrAlt} className="h-52 w-52 rounded-lg bg-[#ffffff]" />
                  </div>
                ) : null}
              </div>
              {qrImage || (!qrPending && !alreadyAuthorized && (message || expired)) ? (
                <button
                  type="button"
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-neutral-200 bg-[#ffffff] px-4 py-2.5 text-sm font-medium text-neutral-900 transition-colors hover:bg-neutral-50 disabled:opacity-50"
                  disabled={qrPending}
                  onClick={() => void showQr()}
                >
                  <RefreshCw className="size-4" />
                  {copy.qrRefresh}
                </button>
              ) : null}
              <p className="text-sm leading-6 text-neutral-500">{copy.qrInstruction}</p>
            </TabsContent>

            <TabsContent value="phone" className="grid gap-4 pt-1">
              <label className="grid gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-widest text-neutral-500">
                  {copy.phoneLabel}
                </span>
                <input
                  className={fieldClass}
                  value={phoneNumber}
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder={copy.phonePlaceholder}
                  onChange={(event) => {
                    setPhoneNumber(event.target.value);
                    if (expired) setExpired(false);
                  }}
                />
                <span className="text-xs text-neutral-500">{copy.phoneHint}</span>
              </label>

              <button
                type="button"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-strike px-4 py-3 text-sm font-semibold text-[#ffffff] transition-opacity hover:opacity-95 disabled:opacity-50"
                disabled={codePending}
                onClick={() => void showCode()}
              >
                {codePending ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {copy.gettingCode}
                  </>
                ) : (
                  copy.getCode
                )}
              </button>

              {expired ? (
                <div className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
                  <div>
                    <p className="text-sm font-semibold text-neutral-900">{copy.expiredTitle}</p>
                    <p className="mt-1 text-xs leading-5 text-neutral-600">{copy.expiredDescription}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="rounded-xl bg-strike px-3.5 py-2 text-xs font-semibold text-[#ffffff] transition-opacity hover:opacity-95"
                      onClick={() => void showCode()}
                    >
                      {copy.getNewCode}
                    </button>
                    <button
                      type="button"
                      className="rounded-xl border border-neutral-200 bg-[#ffffff] px-3.5 py-2 text-xs font-medium text-neutral-900 transition-colors hover:bg-neutral-50"
                      onClick={() => switchToTab("qr")}
                    >
                      {copy.switchToQr}
                    </button>
                  </div>
                </div>
              ) : linkCode ? (
                <div className="grid gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-widest text-neutral-500">
                      {copy.codeLabel}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600">
                      <Clock className="size-3.5" />
                      {secondsLeft > 0
                        ? t("whatsappConnect.codeExpiresIn", { seconds: secondsLeft })
                        : copy.codeRefreshing}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-mono text-2xl font-bold tracking-[0.18em] text-neutral-900 sm:text-3xl">
                      {linkCode}
                    </p>
                    <button
                      type="button"
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-neutral-200 bg-[#ffffff] px-3 py-2 text-xs font-medium text-neutral-900 transition-colors hover:bg-neutral-100"
                      onClick={() => void copyPairingCode()}
                    >
                      {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                      {copied ? copy.codeCopied : copy.copyCode}
                    </button>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-200">
                    <div
                      className="h-full rounded-full bg-neutral-900 transition-all duration-1000 ease-linear"
                      style={{
                        width: `${Math.max(0, Math.min(100, (secondsLeft / Math.max(1, codeTtlSeconds)) * 100))}%`,
                      }}
                    />
                  </div>
                  {rotatedNotice ? (
                    <p className="text-xs font-medium text-emerald-700">{copy.codeRotatedNotice}</p>
                  ) : null}
                </div>
              ) : null}

              <div className="rounded-xl border border-neutral-200 bg-[#ffffff] p-3.5">
                <p className="text-xs font-semibold text-neutral-900">{copy.phoneStepsTitle}</p>
                <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-5 text-neutral-600">
                  <li>{copy.phoneStep1}</li>
                  <li>{copy.phoneStep2}</li>
                  <li>{copy.phoneStep3}</li>
                </ol>
              </div>
            </TabsContent>
          </Tabs>

          {watching ? (
            <p className="inline-flex items-center gap-2 text-sm text-neutral-500">
              <Loader2 className="size-4 animate-spin" />
              {copy.checkingConnection}
            </p>
          ) : null}
          {alreadyAuthorized ? (
            <p className="text-sm font-medium text-emerald-700">{copy.alreadyAuthorized}</p>
          ) : null}
          {message ? <p className="text-sm text-red-600">{message}</p> : null}

          {evolution ? null : (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-left text-sm font-medium text-neutral-500 transition-colors hover:text-neutral-900"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((open) => !open)}
            >
              <Settings2 className="size-4" />
              {copy.greenSettingsToggle}
            </button>
          )}
          {!evolution && settingsOpen ? (
            <div className="grid gap-4">
              <label className="grid gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-widest text-neutral-500">
                  {copy.greenInstanceId}
                </span>
                <input
                  className={fieldClass}
                  value={instanceId}
                  autoComplete="off"
                  inputMode="numeric"
                  onChange={(event) => {
                    setInstanceId(event.target.value);
                    setAlreadyAuthorized(false);
                  }}
                />
              </label>
              <label className="grid gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-widest text-neutral-500">
                  {copy.greenApiToken}
                </span>
                <input
                  className={fieldClass}
                  type="password"
                  value={apiToken}
                  autoComplete="off"
                  onChange={(event) => {
                    setApiToken(event.target.value);
                    setAlreadyAuthorized(false);
                  }}
                />
              </label>
            </div>
          ) : null}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="rounded-xl border border-neutral-200 bg-[#ffffff] px-4 py-2.5 text-sm font-medium text-neutral-900 transition-colors hover:bg-neutral-50"
              onClick={onClose}
            >
              {copy.close}
            </button>
            {evolution ? null : (
              <button
                type="button"
                className="rounded-xl bg-strike px-4 py-2.5 text-sm font-semibold text-[#ffffff] transition-opacity hover:opacity-95"
                onClick={applyKeys}
              >
                {copy.applyKeys}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
