"use client";

import { useState } from "react";
import { Check, Film, Images, Loader2, Sparkles, Trash2, X } from "lucide-react";

import { filterMediaAssets, type MediaSourceFilter, type UserMediaAsset } from "@/lib/media/media-library";

type Props = {
  assets: UserMediaAsset[];
  loading: boolean;
  migrationPending: boolean;
  activeUrl: string | null;
  deletingId: string | null;
  onSelect: (asset: UserMediaAsset) => void;
  onDelete: (asset: UserMediaAsset) => Promise<void>;
};

const PREVIEW_LIMIT = 6;

export function BackgroundMediaLibrary({
  assets,
  loading,
  migrationPending,
  activeUrl,
  deletingId,
  onSelect,
  onDelete,
}: Props) {
  const [filter, setFilter] = useState<MediaSourceFilter>("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const uploadCount = assets.filter((item) => item.source === "upload").length;
  const aiCount = assets.filter((item) => item.source === "ai").length;
  const filtered = filterMediaAssets(assets, { source: filter });
  const visible = filtered.slice(0, PREVIEW_LIMIT);

  const tabs: { id: MediaSourceFilter; label: string; count: number }[] = [
    { id: "all", label: "Все", count: assets.length },
    { id: "upload", label: "Мои", count: uploadCount },
    { id: "ai", label: "ИИ", count: aiCount },
  ];

  return (
    <div className="mt-1 grid gap-2 border-t border-[#e4e4e7] pt-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71717a]">
          <span>Мои фоны</span>
        </p>
        {assets.length > 0 ? (
          <span className="text-[11px] tabular-nums text-[#a1a1aa]">{assets.length}</span>
        ) : null}
      </div>

      <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`cursor-pointer rounded-md px-1.5 py-1 transition ${
              filter === tab.id
                ? "bg-[#fff] font-medium text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                : "text-[#71717a] hover:text-[#09090b]"
            }`}
            onClick={() => setFilter(tab.id)}
          >
            <span>{`${tab.label} (${tab.count})`}</span>
          </button>
        ))}
      </div>

      {migrationPending ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] leading-snug text-amber-800">
          <span>История библиотеки сохранится после запуска SQL-миграции в Supabase.</span>
        </p>
      ) : null}

      {loading ? (
        <div className="grid grid-cols-3 gap-1.5" aria-label="Загрузка медиатеки">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="aspect-video animate-pulse rounded-lg bg-[#f4f4f5]" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#e4e4e7] bg-[#fafafa] px-2.5 py-3 text-center text-[11px] leading-snug text-[#71717a]">
          <span>
            {assets.length === 0
              ? "Загруженные фото/видео и фоны от ИИ появятся здесь."
              : "В этой вкладке пока нет фонов."}
          </span>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-1.5">
            {visible.map((asset) => (
              <MediaTile
                key={asset.id}
                asset={asset}
                active={activeUrl === asset.public_url}
                confirming={confirmDeleteId === asset.id}
                deleting={deletingId === asset.id}
                onSelect={() => {
                  setConfirmDeleteId(null);
                  onSelect(asset);
                }}
                onRequestDelete={() => setConfirmDeleteId(asset.id)}
                onCancelDelete={() => setConfirmDeleteId(null)}
                onConfirmDelete={() => {
                  void onDelete(asset).finally(() => setConfirmDeleteId(null));
                }}
              />
            ))}
          </div>
          {filtered.length > PREVIEW_LIMIT ? (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#fafafa] text-xs font-medium text-[#09090b] transition hover:bg-[#f4f4f5]"
            >
              <Images className="h-3.5 w-3.5 text-[#71717a]" />
              <span>{`Показать все (${filtered.length})`}</span>
            </button>
          ) : null}
        </>
      )}

      {modalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Библиотека фонов профиля"
          className="studio-ink fixed inset-0 z-[85] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#e4e4e7] bg-[#ffffff] text-[#09090b] shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#e4e4e7] px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-[#09090b]">Библиотека фонов профиля</h3>
                <p className="text-xs text-[#71717a]">
                  Выберите сохранённый фон или удалите ненужные файлы
                </p>
              </div>
              <button
                type="button"
                aria-label="Закрыть библиотеку"
                className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-[#71717a] transition hover:bg-[#f4f4f5] hover:text-[#09090b]"
                onClick={() => setModalOpen(false)}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="border-b border-[#e4e4e7] px-4 py-2.5">
              <div className="inline-grid grid-cols-3 gap-0.5 rounded-lg bg-[#f4f4f5] p-0.5 text-xs">
                {tabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`cursor-pointer rounded-md px-3 py-1 transition ${
                      filter === tab.id
                        ? "bg-[#fff] font-medium text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                        : "text-[#71717a] hover:text-[#09090b]"
                    }`}
                    onClick={() => setFilter(tab.id)}
                  >
                    <span>{`${tab.label} (${tab.count})`}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="scrollbar-studio min-h-0 flex-1 overflow-y-auto p-4">
              {filtered.length === 0 ? (
                <p className="py-10 text-center text-xs text-[#71717a]">
                  В этой категории пока нет сохранённых фонов.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {filtered.map((asset) => (
                    <MediaTile
                      key={asset.id}
                      asset={asset}
                      active={activeUrl === asset.public_url}
                      confirming={confirmDeleteId === asset.id}
                      deleting={deletingId === asset.id}
                      large
                      onSelect={() => {
                        setConfirmDeleteId(null);
                        onSelect(asset);
                      }}
                      onRequestDelete={() => setConfirmDeleteId(asset.id)}
                      onCancelDelete={() => setConfirmDeleteId(null)}
                      onConfirmDelete={() => {
                        void onDelete(asset).finally(() => setConfirmDeleteId(null));
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function MediaTile({
  asset,
  active,
  confirming,
  deleting,
  large = false,
  onSelect,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  asset: UserMediaAsset;
  active: boolean;
  confirming: boolean;
  deleting: boolean;
  large?: boolean;
  onSelect: () => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  const title = asset.prompt?.trim() || asset.original_name?.trim() || "Сохранённый фон";

  return (
    <div
      className={`group relative aspect-video overflow-hidden rounded-lg border bg-[#18181b] transition ${
        active
          ? "border-[#cf0234] ring-2 ring-[#cf0234]/30"
          : "border-[#e4e4e7] hover:border-[#a1a1aa]"
      }`}
    >
      <button
        type="button"
        title={title}
        onClick={onSelect}
        className="block h-full w-full cursor-pointer overflow-hidden text-left"
      >
        {asset.media_type === "video" ? (
          <video
            src={asset.public_url}
            muted
            playsInline
            preload="metadata"
            className="h-full w-full object-cover"
          />
        ) : (
          <img
            src={asset.public_url}
            alt={title}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        )}
      </button>

      {asset.source === "ai" ? (
        <span className="pointer-events-none absolute left-1 top-1 inline-flex items-center gap-0.5 rounded bg-black/70 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
          <Sparkles className="h-2.5 w-2.5" />
          <span>ИИ</span>
        </span>
      ) : asset.media_type === "video" ? (
        <span className="pointer-events-none absolute left-1 top-1 inline-flex items-center gap-0.5 rounded bg-black/70 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
          <Film className="h-2.5 w-2.5" />
        </span>
      ) : null}

      {active ? (
        <span
          aria-label="Выбранный фон"
          className="pointer-events-none absolute bottom-1 right-1 grid h-4 w-4 place-items-center rounded-full bg-[#cf0234] text-white shadow-sm"
        >
          <Check className="h-2.5 w-2.5" strokeWidth={2.5} />
        </span>
      ) : null}

      {!confirming ? (
        <button
          type="button"
          title="Удалить из библиотеки"
          aria-label="Удалить из библиотеки"
          disabled={deleting}
          onClick={(event) => {
            event.stopPropagation();
            onRequestDelete();
          }}
          className="absolute right-1 top-1 grid h-5 w-5 cursor-pointer place-items-center rounded bg-black/65 text-white opacity-0 transition hover:bg-[#cf0234] focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-60"
        >
          {deleting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
        </button>
      ) : (
        <div
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 bg-black/80 p-1 text-center"
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirmDelete}
            className={`w-full cursor-pointer rounded bg-[#cf0234] font-medium text-white hover:bg-[#b8022e] disabled:opacity-60 ${
              large ? "px-2 py-1 text-[11px]" : "px-1.5 py-0.5 text-[10px]"
            }`}
          >
            {deleting ? "Удаление…" : "Удалить"}
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onCancelDelete}
            className={`w-full cursor-pointer rounded bg-white/15 font-medium text-white hover:bg-white/25 ${
              large ? "px-2 py-1 text-[11px]" : "px-1.5 py-0.5 text-[10px]"
            }`}
          >
            Отмена
          </button>
        </div>
      )}
    </div>
  );
}
