"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, Search } from "lucide-react";
import { projectIcons, type ProjectIcon } from "@dopl/shared/schemas/project-icons";
import { cn } from "@/lib/cn";
import { tagClass } from "@/lib/palette";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PROJECT_ICONS } from "./project-icons";
import { ProjectBadge } from "./project-badge";

/**
 * Pick a project's symbol (D-150): a button showing the current one, and a
 * searchable grid of every icon in the project's colour.
 */
export function ProjectIconPicker({
  id,
  value,
  color,
  onChange,
}: {
  id?: string;
  value: ProjectIcon | null;
  color: string;
  onChange: (icon: ProjectIcon) => void;
}) {
  const t = useTranslations("projectIconPicker");
  const tIcon = useTranslations("projectIcons");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projectIcons;
    return projectIcons.filter((name) => name.includes(q) || tIcon(name).toLowerCase().includes(q));
  }, [query, tIcon]);

  const c = tagClass(color);
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          aria-label={t("choose")}
          className="flex h-9 items-center gap-2 self-start rounded-control border border-border-field bg-surface pr-2.5 pl-1.5 text-body text-fg shadow-xs focus-ring transition-colors hover:bg-surface-hover"
        >
          <ProjectBadge icon={value} color={color} size={26} />
          <span>{tIcon(value ?? "folder")}</span>
          <ChevronDown className="size-4 text-icon" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[352px] p-0">
        <label className="flex h-10 items-center gap-2 border-b border-border px-3">
          <span className="sr-only">{t("search")}</span>
          <Search className="size-4 shrink-0 text-icon" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("search")}
            className="min-w-0 flex-1 bg-transparent text-body text-fg outline-none placeholder:text-fg-placeholder"
          />
        </label>
        {shown.length === 0 ? (
          <p className="px-3 py-6 text-center text-small text-fg-muted">
            {t("empty", { query: query.trim() })}
          </p>
        ) : (
          <div
            role="radiogroup"
            aria-label={t("choose")}
            className="grid max-h-[288px] grid-cols-9 gap-1 overflow-y-auto p-2"
          >
            {shown.map((name) => {
              const Icon = PROJECT_ICONS[name];
              const selected = (value ?? "folder") === name;
              return (
                <button
                  key={name}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={tIcon(name)}
                  title={tIcon(name)}
                  onClick={() => {
                    onChange(name);
                    setOpen(false);
                    setQuery("");
                  }}
                  className={cn(
                    "flex size-8 items-center justify-center rounded-[8px] focus-ring transition-colors",
                    c.text,
                    selected ? ["border", c.pill] : "hover:bg-surface-hover",
                  )}
                >
                  <Icon className="size-[18px]" strokeWidth={2} />
                </button>
              );
            })}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
