"use client";

import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import { IconSwitch } from "@/components/sites/studio-controls";

export const settingsInputClass =
  "h-10 w-full rounded-xl border border-neutral-200 bg-white px-3 text-[13.5px] text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5";

export const settingsTextareaClass =
  "w-full resize-none rounded-xl border border-neutral-200 bg-white p-3 text-[13.5px] text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5";

export const settingsLabelClass = "mb-1.5 block text-xs font-medium text-neutral-600";

export function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 px-1 font-sans text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
        <span>{title}</span>
      </h3>
      <div className="divide-y divide-neutral-100 overflow-hidden rounded-2xl border border-neutral-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
        {children}
      </div>
    </section>
  );
}

export function SettingsIcon({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${tone}`}>{children}</span>;
}

export function SettingsStatusPill({
  label,
  active = false,
  plain = false,
}: {
  label: string;
  active?: boolean;
  plain?: boolean;
}) {
  if (plain) {
    return (
      <span className="inline-flex max-w-[170px] shrink-0 items-center truncate rounded-full bg-neutral-100 px-2.5 py-0.5 text-[11px] font-medium text-neutral-600">
        {label}
      </span>
    );
  }
  return (
    <span
      className={
        active
          ? "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700"
          : "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-neutral-100 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-500"
      }
    >
      <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-emerald-500" : "bg-neutral-400"}`} />
      <span>{label}</span>
    </span>
  );
}

export function SettingsAccordionRow({
  icon,
  title,
  description,
  open,
  onToggleOpen,
  badge,
  action,
  switchControl,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  open: boolean;
  onToggleOpen: () => void;
  badge?: ReactNode;
  action?: ReactNode;
  switchControl?: {
    checked: boolean;
    label: string;
    onChange: (checked: boolean) => void;
    accent?: "ink" | "strike";
  };
  children: ReactNode;
}) {
  return (
    <div className="bg-white">
      <div className="flex w-full items-center gap-3 px-4 py-3.5 transition-colors hover:bg-neutral-50/70">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggleOpen}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
        >
          {icon}
          <span className="min-w-0 flex-1">
            <span className="block font-sans text-[14.5px] font-semibold tracking-normal text-neutral-900">
              {title}
            </span>
            <span className="block truncate text-xs leading-5 text-neutral-500">{description}</span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          {badge ? <span className="hidden shrink-0 sm:inline-flex">{badge}</span> : null}
          {action ? (
            <span
              className="shrink-0"
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              {action}
            </span>
          ) : null}
          {switchControl ? (
            <span
              className="inline-flex shrink-0 items-center"
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <IconSwitch
                checked={switchControl.checked}
                label={switchControl.label}
                accent={switchControl.accent}
                onChange={switchControl.onChange}
              />
            </span>
          ) : null}
          <button
            type="button"
            aria-label={open ? "Свернуть" : "Развернуть"}
            aria-expanded={open}
            onClick={onToggleOpen}
            className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700"
          >
            <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
          </button>
        </div>
      </div>

      {open ? (
        <div className="border-t border-neutral-100 bg-neutral-50/40 px-4 py-4 sm:px-5 sm:py-5">
          {children}
        </div>
      ) : null}
    </div>
  );
}
