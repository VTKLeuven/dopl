import { Node, mergeAttributes } from "@tiptap/core";

/**
 * An inline screenshot (D-161). The doc stores only the attachment id; the
 * `url` option turns it into the policy-checked file route, so pasted HTML
 * can never make the editor load an outside URL.
 */
export const ImageNode = Node.create<{ url: (attachmentId: string) => string }>({
  name: "image",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addOptions() {
    return { url: () => "" };
  },

  addAttributes() {
    return {
      attachmentId: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-attachment-id"),
        renderHTML: (attrs) => ({ "data-attachment-id": attrs.attachmentId as string }),
      },
      alt: {
        default: null,
        parseHTML: (el) => el.getAttribute("alt"),
        renderHTML: (attrs) => (attrs.alt ? { alt: attrs.alt as string } : {}),
      },
    };
  },

  // Only our own images survive a copy/paste between editors.
  parseHTML() {
    return [{ tag: "img[data-attachment-id]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const id = String(node.attrs.attachmentId ?? "");
    return ["img", mergeAttributes(HTMLAttributes, { src: this.options.url(id) })];
  },
});

export const imageFiles = (list: FileList | null | undefined): File[] =>
  Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));
