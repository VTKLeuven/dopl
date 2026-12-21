import { describe, expect, it } from "vitest";
import {
  docToPlainText,
  docToPromptText,
  markdownToDoc,
  extractItemRefs,
  extractImages,
  extractMentions,
  isEmptyDoc,
  sanitizeDoc,
  textToDoc,
} from "./rich-text";

describe("sanitizeDoc", () => {
  it("drops unknown nodes but keeps their text", () => {
    const doc = sanitizeDoc({
      type: "doc",
      content: [
        { type: "iframe", attrs: { src: "https://evil" }, content: [{ type: "text", text: "hi" }] },
      ],
    });
    expect(JSON.stringify(doc)).not.toContain("iframe");
    expect(docToPlainText(doc)).toBe("hi");
  });
  it("removes javascript: links and unknown attrs", () => {
    const doc = sanitizeDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { onclick: "x" },
          content: [
            {
              type: "text",
              text: "bad",
              marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
            },
            {
              type: "text",
              text: "good",
              marks: [{ type: "link", attrs: { href: "https://vtk.be" } }],
            },
          ],
        },
      ],
    });
    const s = JSON.stringify(doc);
    expect(s).not.toContain("javascript");
    expect(s).not.toContain("onclick");
    expect(s).toContain("https://vtk.be/");
  });
  it("returns an empty doc for garbage", () => {
    expect(sanitizeDoc("nope")).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
  });
});

describe("extraction", () => {
  const doc = sanitizeDoc({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "cc " },
          { type: "mention", attrs: { id: "u1", label: "Ann" } },
          { type: "text", text: " see " },
          { type: "workItemRef", attrs: { id: "w1", identifier: "INFRA-4" } },
        ],
      },
    ],
  });
  it("finds mentions and refs", () => {
    expect(extractMentions(doc)).toEqual(["u1"]);
    expect(extractItemRefs(doc)).toEqual(["w1"]);
    expect(docToPlainText(doc)).toBe("cc @Ann see INFRA-4");
  });
  it("round-trips plain text", () => {
    expect(docToPlainText(textToDoc("a\n\nb"))).toBe("a\nb");
  });
});

describe("docToHtml (outgoing email)", () => {
  it("escapes text, keeps safe links, and flattens chips", async () => {
    const { docToHtml } = await import("./rich-text");
    const html = docToHtml({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Hi <Lotte> & " },
            { type: "text", text: "bold", marks: [{ type: "bold" }] },
            {
              type: "text",
              text: " x",
              marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
            },
            {
              type: "text",
              text: " docs",
              marks: [{ type: "link", attrs: { href: "https://vtk.be/it" } }],
            },
            { type: "mention", attrs: { id: "u1", label: "Bram" } },
            { type: "workItemRef", attrs: { id: "i1", identifier: "INFRA-7", label: "INFRA-7" } },
          ],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }],
            },
          ],
        },
      ],
    });
    expect(html).toBe(
      '<p>Hi &lt;Lotte&gt; &amp; <strong>bold</strong> x<a href="https://vtk.be/it"> docs</a>@BramINFRA-7</p><ul><li><p>one</p></li></ul>',
    );
  });
});

describe("docToPromptText", () => {
  it("keeps inline code and code blocks recognisable for the agent", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "mention", attrs: { id: "a", label: "Dopl" } },
            { type: "text", text: " run " },
            { type: "text", text: "uptime", marks: [{ type: "code" }] },
            { type: "text", text: " on lab-01" },
          ],
        },
        { type: "codeBlock", content: [{ type: "text", text: "df -h" }] },
      ],
    };
    expect(docToPromptText(doc)).toBe("@Dopl run `uptime` on lab-01\n```\ndf -h\n```");
    expect(docToPlainText(doc)).toBe("@Dopl run uptime on lab-01\ndf -h");
  });
});

describe("markdownToDoc", () => {
  it("turns an agent's Markdown answer into a doc", () => {
    const doc = markdownToDoc(
      [
        "Ran `uptime` on **lab-01**:",
        "",
        "```",
        " 14:02 up 41 days",
        "```",
        "",
        "- disk is fine",
        "- see [the runbook](https://wiki.vtk.be/x)",
        "",
        "## Next",
        "1. restart",
      ].join("\n"),
    );
    expect(doc.content?.map((n) => n.type)).toEqual([
      "paragraph",
      "codeBlock",
      "bulletList",
      "heading",
      "orderedList",
    ]);
    expect(doc.content?.[0]?.content?.[1]).toEqual({
      type: "text",
      text: "uptime",
      marks: [{ type: "code" }],
    });
    expect(doc.content?.[1]?.content?.[0]?.text).toBe(" 14:02 up 41 days");
    expect(docToPlainText(doc)).toContain("see the runbook");
  });

  it("drops unsafe links and keeps plain text as it is", () => {
    const doc = markdownToDoc("[x](javascript:alert(1)) and a * star");
    expect(docToPlainText(doc)).toBe("[x](javascript:alert(1)) and a * star");
  });
});

describe("inline images", () => {
  const id = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
  it("keeps an attachment id and alt, and drops any URL", () => {
    const doc = sanitizeDoc({
      type: "doc",
      content: [
        {
          type: "image",
          attrs: { attachmentId: id, alt: "shot.png", src: "https://evil/x.png", onerror: "x" },
        },
        { type: "image", attrs: { src: "https://evil/y.png" } },
        { type: "image", attrs: { attachmentId: "../../etc" } },
      ],
    });
    expect(doc.content).toEqual([{ type: "image", attrs: { attachmentId: id, alt: "shot.png" } }]);
    expect(extractImages(doc)).toEqual([id]);
  });

  it("counts an image-only doc as content", () => {
    const doc = sanitizeDoc({
      type: "doc",
      content: [{ type: "image", attrs: { attachmentId: id } }],
    });
    expect(isEmptyDoc(doc)).toBe(false);
    expect(docToPromptText(doc)).toBe("[image: screenshot]");
  });
});
