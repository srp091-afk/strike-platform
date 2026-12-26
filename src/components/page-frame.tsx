import { cn } from "@/lib/utils";

export function PageFrame({
  eyebrow,
  title,
  description,
  compact = false,
  children,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  compact?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("mx-auto w-full max-w-7xl px-6", compact ? "pt-5 pb-3" : "py-10")}>
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-500">{eyebrow}</p>
        <h1 className={cn("font-semibold", compact ? "mt-1 text-2xl sm:text-3xl" : "mt-2 text-3xl sm:text-4xl")}>
          {title}
        </h1>
        {description ? (
          <p
            className={cn(
              "max-w-2xl text-sm text-zinc-400",
              compact ? "mt-1 leading-5" : "mt-2 leading-6",
            )}
          >
            {description}
          </p>
        ) : null}
      </header>
      <div className={compact ? "mt-4" : "mt-8"}>{children}</div>
    </div>
  );
}

export function IndexMark({ value }: { value: string }) {
  return (
    <span className="inline-grid h-8 min-w-8 place-items-center rounded-lg bg-zinc-800 px-2 font-heading text-sm font-semibold text-white">
      {value}
    </span>
  );
}
