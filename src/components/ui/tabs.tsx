"use client";

import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";

import { cn } from "@/lib/utils";

function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn("flex flex-col gap-4", className)} {...props} />;
}

function TabsList({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> & { variant?: "default" | "underline" }) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        variant === "underline"
          ? "flex h-auto w-full items-end justify-start gap-6 overflow-x-auto rounded-none border-0 border-b border-gray-200 bg-transparent p-0 scrollbar-none sm:gap-7"
          : "inline-flex h-10 w-full items-center rounded-xl border border-zinc-800 bg-zinc-900 p-1",
        className,
      )}
      {...props}
    />
  );
}

function TabsTrigger({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger> & { variant?: "default" | "underline" }) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        variant === "underline"
          ? "group relative -mb-px inline-flex h-auto flex-none shrink-0 items-center gap-2 whitespace-nowrap rounded-none border-b-2 border-transparent bg-transparent px-0.5 pb-3 pt-1 text-[14.5px] font-medium tracking-[-0.01em] text-gray-500 shadow-none outline-none transition-colors hover:text-gray-900 focus-visible:text-gray-900 data-[state=active]:border-gray-900 data-[state=active]:font-semibold data-[state=active]:text-gray-900"
          : "inline-flex h-8 flex-1 items-center justify-center rounded-lg px-3 text-sm font-medium text-zinc-400 outline-none transition-all data-[state=active]:bg-strike data-[state=active]:text-[#fff]",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content data-slot="tabs-content" className={cn("outline-none", className)} {...props} />;
}

export { Tabs, TabsContent, TabsList, TabsTrigger };
