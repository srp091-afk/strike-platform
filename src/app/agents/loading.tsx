export default function AgentsLoading() {
  return (
    <div className="mx-auto w-full max-w-7xl px-6 py-10">
      <div className="max-w-2xl">
        <div className="h-3.5 w-20 animate-pulse rounded bg-neutral-200/70" />
        <div className="mt-2 h-8 w-36 animate-pulse rounded-xl bg-neutral-200/80" />
        <div className="mt-2 h-4 w-96 max-w-full animate-pulse rounded-lg bg-neutral-200/60" />
      </div>
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <div className="h-6 w-40 animate-pulse rounded-lg bg-neutral-200/70" />
        <div className="flex gap-2">
          <div className="h-9 w-28 animate-pulse rounded-xl bg-neutral-200/70" />
          <div className="h-9 w-36 animate-pulse rounded-xl bg-neutral-200/80" />
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="h-8 w-24 animate-pulse rounded-full bg-neutral-200/70" />
        ))}
      </div>
      <div className="mt-5 grid gap-3.5">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="h-32 animate-pulse rounded-2xl border border-neutral-200/80 bg-[#ffffff] p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
          >
            <div className="flex items-center gap-2">
              <div className="h-5 w-20 rounded-full bg-neutral-100" />
              <div className="h-5 w-24 rounded-md bg-neutral-100" />
            </div>
            <div className="mt-3 h-5 w-64 rounded-lg bg-neutral-100" />
            <div className="mt-2 h-4 w-full max-w-xl rounded-lg bg-neutral-100" />
          </div>
        ))}
      </div>
    </div>
  );
}
