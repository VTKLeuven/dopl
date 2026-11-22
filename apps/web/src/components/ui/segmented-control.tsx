"use client";

import { ToggleGroup } from "radix-ui";
import { cn } from "@/lib/cn";

export function SegmentedControl({
  value,
  onValueChange,
  className,
  children,
  label,
}: {
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
  children: React.ReactNode;
  label: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(v) => {
        if (v) onValueChange(v);
      }}
      aria-label={label}
      className={cn(
        // In dark mode the track sinks and the chosen option rises, the way a
        // white thumb on a grey track reads in light mode.
        "inline-flex h-8 items-center gap-0.5 rounded-control bg-neutral-150 p-0.5 dark:bg-canvas",
        className,
      )}
    >
      {children}
    </ToggleGroup.Root>
  );
}

export function SegmentedControlItem({
  className,
  ...props
}: React.ComponentProps<typeof ToggleGroup.Item>) {
  return (
    <ToggleGroup.Item
      className={cn(
        "inline-flex h-7 min-w-7 items-center justify-center gap-1.5 rounded-[8px] px-2 text-small font-medium text-fg-muted",
        "focus-ring transition-colors duration-[var(--dur-fast)] ease-out hover:text-fg",
        // aria-checked, not data-state: a Tooltip around an item writes its own
        // data-state onto the same button, which hid the chosen layout.
        "aria-checked:bg-surface aria-checked:text-fg aria-checked:shadow-xs dark:aria-checked:bg-neutral-200",
        "[&_svg]:size-4",
        className,
      )}
      {...props}
    />
  );
}
