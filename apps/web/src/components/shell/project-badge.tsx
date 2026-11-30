import { cn } from "@/lib/cn";
import { tagClass } from "@/lib/palette";
import { isProjectIcon } from "@dopl/shared/schemas/project-icons";
import { PROJECT_ICONS } from "./project-icons";

/**
 * The project's symbol in its colour (D-150). Small sizes (rows, menus, the
 * sidebar) draw the bare glyph; from 22 px up it sits in a tinted square.
 * The glyph's size and colour are inline so a parent's `[&_svg]:` rules
 * (menu items, nav rows) can't grey it out or resize it.
 */
export function ProjectBadge({
  icon,
  color,
  size = 18,
  className,
}: {
  icon: string | null;
  color: string | null;
  size?: number;
  className?: string;
}) {
  const c = tagClass(color ?? "blue");
  const Icon = PROJECT_ICONS[isProjectIcon(icon) ? icon : "folder"];
  const boxed = size >= 22;
  const glyph = boxed ? Math.round(size * 0.56) : size;
  return (
    <span
      aria-hidden
      data-project-icon=""
      style={{ width: size, height: size }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        c.text,
        boxed && ["rounded-[7px] border", c.pill],
        className,
      )}
    >
      <Icon
        style={{ width: glyph, height: glyph, color: "inherit" }}
        strokeWidth={glyph <= 14 ? 2.25 : 2}
      />
    </span>
  );
}
