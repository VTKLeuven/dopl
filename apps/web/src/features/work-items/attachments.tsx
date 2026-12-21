"use client";

import { useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { FileText, ImageIcon, Paperclip, Trash } from "lucide-react";
import { cn } from "@/lib/cn";
import { useRelativeTime } from "@/lib/use-relative-time";
import { deleteAttachmentAction } from "@/server/actions/attachments";
import { Button } from "@/components/ui/button";
import type { EditorImages } from "@/components/editor/rich-text-editor";
import type { WorkItemDetail } from "./types";

const MAX = 25 * 1024 * 1024;

export const fileUrl = (ws: string, attachmentId: string) => `/api/v1/${ws}/files/${attachmentId}`;

/** Stores a file on the item; resolves to the attachment id, or null after a toast. */
async function uploadToItem(
  ws: string,
  itemId: string,
  file: File,
  t: ReturnType<typeof useTranslations<"items">>,
): Promise<string | null> {
  if (file.size > MAX) {
    toast.error(t("tooLarge", { name: file.name }));
    return null;
  }
  const body = new FormData();
  body.append("file", file);
  const res = await fetch(`/api/v1/${ws}/items/${itemId}/attachments`, { method: "POST", body });
  if (!res.ok) {
    toast.error(t("uploadFailed", { name: file.name }));
    return null;
  }
  return ((await res.json()) as { id: string }).id;
}

/** Pasted screenshots become attachments of the item, shown inline (D-161). */
export function useItemImages(ws: string, itemId: string, onUploaded: () => void): EditorImages {
  const t = useTranslations("items");
  return useMemo(
    () => ({
      url: (id) => fileUrl(ws, id),
      upload: async (file) => {
        const toastId = toast.loading(t("uploading", { name: file.name }));
        const id = await uploadToItem(ws, itemId, file, t);
        toast.dismiss(toastId);
        if (id) onUploaded();
        return id;
      },
    }),
    [ws, itemId, onUploaded, t],
  );
}

/**
 * Before the item exists (the create dialog), screenshots wait in the browser
 * under a temporary id; `commit` uploads them and swaps in the real ids.
 */
export function usePendingImages() {
  const t = useTranslations("items");
  const pending = useRef(new Map<string, { file: File; url: string }>());
  const images = useMemo<EditorImages>(
    () => ({
      url: (id) => pending.current.get(id)?.url ?? "",
      upload: async (file) => {
        if (file.size > MAX) {
          toast.error(t("tooLarge", { name: file.name }));
          return null;
        }
        const id = crypto.randomUUID();
        pending.current.set(id, { file, url: URL.createObjectURL(file) });
        return id;
      },
    }),
    [t],
  );
  /** Uploads the images still in `doc` to the new item; returns the doc to save, or null if it had none. */
  const commit = async (ws: string, itemId: string, doc: unknown): Promise<unknown> => {
    const used = new Set<string>();
    JSON.stringify(doc, (key, value: unknown) => {
      if (key === "attachmentId" && typeof value === "string" && pending.current.has(value))
        used.add(value);
      return value;
    });
    if (used.size === 0) return null;
    const real = new Map<string, string | null>();
    for (const tmp of used) {
      const entry = pending.current.get(tmp);
      real.set(tmp, entry ? await uploadToItem(ws, itemId, entry.file, t) : null);
    }
    const swap = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(swap).filter((n) => n !== null);
      if (!node || typeof node !== "object") return node;
      const n = node as { type?: string; attrs?: Record<string, unknown> };
      if (n.type === "image" && typeof n.attrs?.attachmentId === "string") {
        const id = real.get(n.attrs.attachmentId);
        if (id === undefined) return n;
        return id ? { ...n, attrs: { ...n.attrs, attachmentId: id } } : null;
      }
      return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, swap(v)]));
    };
    return swap(doc);
  };
  const reset = () => {
    for (const { url } of pending.current.values()) URL.revokeObjectURL(url);
    pending.current.clear();
  };
  return { images, commit, reset };
}
const fmtSize = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${(n / 1024).toFixed(0)} KB`
      : `${(n / 1024 / 1024).toFixed(1)} MB`;

export function Attachments({
  ws,
  item,
  canEdit,
  onChanged,
}: {
  ws: string;
  item: WorkItemDetail;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("items");
  const relative = useRelativeTime();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState<string[]>([]);

  async function upload(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      setUploading((u) => [...u, file.name]);
      await uploadToItem(ws, item.id, file, t);
      setUploading((u) => u.filter((n) => n !== file.name));
    }
    onChanged();
  }

  if (item.attachments.length === 0 && !canEdit) return null;
  return (
    <section
      onDragOver={(e) => {
        if (!canEdit || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (canEdit && e.dataTransfer.files.length) void upload(e.dataTransfer.files);
      }}
      className={cn(
        "rounded-card transition-colors",
        dragging && "bg-sky-50 outline-1 outline-sky-300 outline-dashed",
      )}
    >
      <div className="flex h-8 items-center justify-between">
        <h3 className="text-body font-semibold">{t("attachments")}</h3>
        {canEdit ? (
          <>
            <Button variant="ghost" size="xs" onClick={() => input.current?.click()}>
              <Paperclip />
              {t("attach")}
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              onChange={(e) => e.target.files && void upload(e.target.files)}
              data-testid="attachment-input"
            />
          </>
        ) : null}
      </div>
      {item.attachments.length || uploading.length ? (
        <ul className="grid gap-2 sm:grid-cols-2">
          {item.attachments.map((a) => (
            <li
              key={a.id}
              className="group flex items-center gap-2.5 rounded-card border border-border px-3 py-2"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-surface-muted text-icon">
                {a.mimeType.startsWith("image/") ? (
                  <ImageIcon className="size-4" />
                ) : (
                  <FileText className="size-4" />
                )}
              </span>
              <a
                href={fileUrl(ws, a.id)}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 flex-1"
              >
                <span className="block truncate text-body font-medium hover:underline">
                  {a.filename}
                </span>
                <span className="block truncate text-small text-fg-muted tabular">
                  {fmtSize(a.size)} · {a.uploadedByName ? `${a.uploadedByName} · ` : ""}
                  {relative(a.createdAt)}
                </span>
              </a>
              {canEdit ? (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("delete")}
                  className="opacity-0 group-hover:opacity-100"
                  onClick={async () => {
                    await deleteAttachmentAction(ws, a.id);
                    onChanged();
                  }}
                >
                  <Trash />
                </Button>
              ) : null}
            </li>
          ))}
          {uploading.map((name) => (
            <li
              key={name}
              className="flex items-center gap-2.5 rounded-card border border-dashed border-border px-3 py-2 text-small text-fg-muted"
            >
              <Paperclip className="size-4 animate-pulse" />
              {t("uploading", { name })}
            </li>
          ))}
        </ul>
      ) : canEdit ? (
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="flex h-14 w-full items-center justify-center rounded-card border border-dashed border-border-strong text-small text-fg-muted hover:bg-surface-hover"
        >
          {t("dropFiles")}
        </button>
      ) : null}
    </section>
  );
}
