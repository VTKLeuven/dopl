"use client";

import { Children, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/cn";

/**
 * Masonry on CSS grid (D-159): `auto-fill` columns of at least 280 px, each
 * cell spanning as many 1 px rows as its content is tall, so grid
 * auto-placement drops every card into the shortest column. Cards stay flat
 * siblings: growing one while editing never remounts another.
 *
 * Not CSS columns: WebKit paints multi-column content unreliably once a child
 * has its own compositing layer (hover fades, masks), and cards vanished on
 * hover in Safari. Until the spans are measured (the server render) it is a
 * plain top-aligned grid, which has the same first row.
 */
export function Masonry({ children, className, ...rest }: React.ComponentProps<"div">) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const place = (el: Element) => {
      if (!(el instanceof HTMLElement)) return;
      const gap = Number.parseFloat(getComputedStyle(root).columnGap) || 0;
      const height = el.getBoundingClientRect().height;
      el.style.gridRowEnd = `span ${Math.max(1, Math.ceil(height + gap))}`;
    };
    const resize = new ResizeObserver((entries) => {
      for (const e of entries) place(e.target);
    });
    const sync = () => {
      for (const el of Array.from(root.children)) {
        place(el);
        resize.observe(el);
      }
      root.dataset.masonry = "";
    };
    sync();
    // New cards (a capture, a realtime insert) are placed before the next paint.
    const added = new MutationObserver(sync);
    added.observe(root, { childList: true });
    return () => {
      resize.disconnect();
      added.disconnect();
    };
  }, []);

  return (
    <div
      ref={ref}
      className={cn(
        "grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] items-start gap-3",
        // Measured: 1 px row tracks (structural, not spacing); the gap lives in each span.
        "data-masonry:auto-rows-[1px] data-masonry:gap-y-0",
        className,
      )}
      {...rest}
    >
      {Children.map(children, (child) => (child ? <div className="min-w-0">{child}</div> : null))}
    </div>
  );
}
