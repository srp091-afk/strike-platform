"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Trash2, Upload } from "lucide-react";

const SWATCHES = ["#cf0234", "#e11d48", "#2563eb", "#059669", "#0d9488", "#d97706", "#7c3aed", "#18181b"];
const LOGO_TYPES = new Set(["image/png", "image/svg+xml", "image/webp", "image/jpeg"]);
const LOGO_LIMIT = 2 * 1024 * 1024;

function normalizeHex(raw: string) {
  const value = raw.trim();
  const withHash = value.startsWith("#") ? value : `#${value}`;
  if (/^#[0-9a-fA-F]{6}$/.test(withHash)) return withHash.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(withHash)) {
    const [r, g, b] = withHash.slice(1).split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

export function AccentField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const parsed = normalizeHex(value) ?? "#cf0234";
  const [draft, setDraft] = useState(parsed);
  useEffect(() => setDraft(parsed), [parsed]);

  function apply(next: string) {
    const hex = normalizeHex(next);
    if (!hex) return;
    setDraft(hex);
    onChange(hex);
  }

  return (
    <div className="studio-ink">
      <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Акцент</span>
      <div className="flex h-9 items-center gap-2.5 rounded-lg border border-zinc-200 bg-white px-2.5">
        <label className="relative h-6 w-6 shrink-0 cursor-pointer overflow-hidden rounded-md border border-black/10" title="Выбрать цвет">
          <span className="absolute inset-0" style={{ backgroundColor: parsed }} aria-hidden />
          <input
            type="color"
            value={parsed}
            aria-label="Палитра акцента"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            onChange={(event) => apply(event.target.value)}
          />
        </label>
        <input
          value={draft}
          spellCheck={false}
          aria-label="HEX акцента"
          className="studio-plain h-full min-w-0 flex-1 bg-transparent font-mono text-[13px] uppercase text-zinc-900 outline-none"
          onChange={(event) => {
            setDraft(event.target.value);
            const hex = normalizeHex(event.target.value);
            if (hex) onChange(hex);
          }}
          onBlur={() => setDraft(parsed)}
        />
      </div>
      <div className="mt-2 grid grid-cols-8 gap-1.5">
        {SWATCHES.map((hex) => {
          const active = parsed === hex;
          return (
            <button
              key={hex}
              type="button"
              aria-label={hex}
              title={hex}
              className={`aspect-square w-full rounded-md border border-black/10 ${active ? "ring-2 ring-zinc-900 ring-offset-1" : ""}`}
              style={{ backgroundColor: hex }}
              onClick={() => apply(hex)}
            />
          );
        })}
      </div>
    </div>
  );
}

export function LogoField({ siteId, url, onChange }: { siteId: string; url: string; onChange: (url: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"file" | "url">("file");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function upload(file: File) {
    const named = LOGO_TYPES.has(file.type) || /\.(png|svg|webp|jpe?g)$/i.test(file.name);
    if (!named) {
      setError("Нужен PNG, SVG, WebP или JPEG.");
      return;
    }
    if (file.size > LOGO_LIMIT) {
      setError("Файл больше 2 МБ.");
      return;
    }
    setBusy(true);
    setError("");
    const body = new FormData();
    body.set("file", file);
    body.set("siteId", siteId);
    body.set("kind", "logo");
    const response = await fetch("/api/sites/upload-asset", { method: "POST", body });
    const payload = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
    setBusy(false);
    if (!response.ok || !payload?.url) {
      setError(payload?.error || "Не удалось загрузить файл.");
      return;
    }
    onChange(payload.url);
  }

  return (
    <div className="studio-ink">
      <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Логотип</span>
      <div className="mb-2 flex h-8 w-full rounded-lg border border-zinc-200/40 bg-zinc-100 p-0.5">
        {(["file", "url"] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={`flex h-full flex-1 items-center justify-center rounded-md text-[11.5px] font-medium transition-all ${mode === item ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-900"}`}
            onClick={() => setMode(item)}
          >
            <span>{item === "file" ? "Файл" : "Ссылка"}</span>
          </button>
        ))}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/svg+xml,image/webp,image/jpeg,.svg"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
      {url ? (
        <div className="mb-2">
          <div
            className="rounded-xl border border-zinc-200 p-2.5"
            style={{
              backgroundColor: "#f4f4f5",
              backgroundImage: "linear-gradient(45deg, #e4e4e7 25%, transparent 25%), linear-gradient(-45deg, #e4e4e7 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e4e4e7 75%), linear-gradient(-45deg, transparent 75%, #e4e4e7 75%)",
              backgroundSize: "12px 12px",
              backgroundPosition: "0 0, 0 6px, 6px -6px, -6px 0",
            }}
          >
            <img src={url} alt="" className="mx-auto max-h-7 max-w-full object-contain" />
          </div>
          <div className="mt-1.5 flex gap-1.5">
            <button type="button" disabled={busy} className="h-8 min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white text-[12px] font-medium text-zinc-700 disabled:opacity-60" onClick={() => fileRef.current?.click()}>
              <span>{busy ? "Загрузка…" : "Заменить"}</span>
            </button>
            <button type="button" aria-label="Удалить логотип" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-500" onClick={() => onChange("")}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}
      {mode === "file" && !url ? (
        <button type="button" disabled={busy} className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-0 text-[12px] font-medium text-white hover:bg-zinc-800 disabled:opacity-60" onClick={() => fileRef.current?.click()}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          <span>{busy ? "Загрузка…" : "Загрузить логотип"}</span>
        </button>
      ) : null}
      {mode === "url" ? (
        <input
          value={url}
          placeholder="https://site.ru/logo.png"
          aria-label="Ссылка на логотип"
          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3.5 text-[12.5px] text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-zinc-400 focus:ring-1 focus:ring-zinc-900/5"
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}
      <p className="mt-1.5 text-[11px] leading-snug text-zinc-400">
        <span>
          {mode === "file"
            ? "PNG, SVG или WebP (лучше с прозрачным фоном). До 2 МБ, рекомендуемый размер ~240×64 px."
            : "Прямая ссылка на изображение (.png, .svg, .webp). Показывается в шапке квиза вместо текстового названия бренда."}
        </span>
      </p>
      {error ? <p className="mt-1 text-[11px] leading-snug text-[#b91c1c]"><span>{error}</span></p> : null}
    </div>
  );
}
