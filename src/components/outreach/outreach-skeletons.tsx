export function LeadsListSkeleton() {
  return (
    <div className="mx-auto w-full max-w-7xl min-w-0 px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="h-3 w-20 animate-pulse rounded bg-neutral-200/80" />
          <div className="mt-2 h-8 w-52 animate-pulse rounded-xl bg-neutral-200/80" />
        </div>
        <div className="h-10 w-40 shrink-0 animate-pulse rounded-xl bg-neutral-200/80" />
      </div>
      <div className="mt-6 flex items-center gap-6 border-b border-neutral-200/80 pb-3 overflow-hidden">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="h-5 w-24 shrink-0 animate-pulse rounded-md bg-neutral-200/70" />
        ))}
      </div>
      <div className="mt-5 h-4 w-full max-w-xl animate-pulse rounded-lg bg-neutral-200/60" />
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="h-8 w-28 animate-pulse rounded-full bg-neutral-200/70" />
        ))}
      </div>
      <div className="mt-6 grid gap-2.5">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="h-24 animate-pulse rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
          >
            <div className="flex items-center gap-3">
              <div className="h-5 w-20 rounded-full bg-neutral-100" />
              <div className="h-4 w-48 rounded-lg bg-neutral-100" />
            </div>
            <div className="mt-3 h-5 w-72 max-w-full rounded-lg bg-neutral-100" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function LeadDetailSkeleton() {
  return (
    <div className="mx-auto w-full max-w-7xl min-w-0 px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <div className="h-8 w-32 animate-pulse rounded-lg bg-neutral-200/70" />
        <span className="hidden h-5 w-px shrink-0 bg-neutral-200/80 sm:inline-block" aria-hidden="true" />
        <div className="h-8 w-64 animate-pulse rounded-xl bg-neutral-200/80" />
        <div className="h-6 w-24 animate-pulse rounded-full bg-neutral-200/70" />
      </div>
      <div className="mt-7 h-10 w-72 animate-pulse rounded-xl border border-neutral-200/80 bg-[#ffffff]" />
      <div className="mt-4 grid gap-5">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="h-40 animate-pulse rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
          >
            <div className="h-5 w-44 rounded-lg bg-neutral-100" />
            <div className="mt-4 h-10 w-full rounded-xl bg-neutral-100" />
          </div>
        ))}
      </div>
    </div>
  );
}
