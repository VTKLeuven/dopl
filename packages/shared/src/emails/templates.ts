/**
 * Transactional email templates (subject + HTML + text). Rendered in the
 * worker. Inline styles use the design tokens (DESIGN_SYSTEM §3) because
 * email clients ignore stylesheets.
 */
import { z } from "zod";

export const emailTemplates = {
  "auth.invite": z.object({
    workspaceName: z.string(),
    inviterName: z.string(),
    url: z.url(),
    role: z.string(),
  }),
  "auth.magic_link": z.object({ url: z.url() }),
  "auth.reset_password": z.object({ url: z.url() }),
  // Intake (Phase 3): sent to the submitter. `statusUrl` is a fresh status-page link.
  "intake.confirmation": z.object({
    workspaceName: z.string(),
    formTitle: z.string(),
    intakeNumber: z.number().int(),
    title: z.string(),
    statusUrl: z.url(),
  }),
  "intake.accepted": z.object({ workspaceName: z.string(), title: z.string(), statusUrl: z.url() }),
  "intake.completed": z.object({
    workspaceName: z.string(),
    title: z.string(),
    statusUrl: z.url(),
    /** The team's optional message, e.g. where to find what was asked for (D-159). */
    note: z.string().optional(),
  }),
  "intake.declined": z.object({
    workspaceName: z.string(),
    title: z.string(),
    reason: z.string(),
    statusUrl: z.url(),
  }),
  "intake.duplicate": z.object({
    workspaceName: z.string(),
    title: z.string(),
    statusUrl: z.url(),
  }),
  "intake.reply": z.object({
    workspaceName: z.string(),
    title: z.string(),
    authorName: z.string(),
    excerpt: z.string(),
    statusUrl: z.url(),
  }),
  // Inbox (Phase 4): unread notifications batched by the email.digest job.
  "inbox.digest": z.object({
    workspaceName: z.string(),
    total: z.number().int().min(1),
    items: z
      .array(
        z.object({
          headline: z.string(),
          detail: z.string(),
          url: z.url(),
        }),
      )
      .min(1)
      .max(20),
    inboxUrl: z.url(),
    settingsUrl: z.url(),
  }),
  // Settings → Email log: an admin checks that outbound email still gets through (D-160).
  "system.test": z.object({ workspaceName: z.string(), sentBy: z.string() }),
} as const;

export type EmailTemplateKey = keyof typeof emailTemplates;
export type EmailTemplateData<K extends EmailTemplateKey> = z.infer<(typeof emailTemplates)[K]>;

interface Rendered {
  subject: string;
  html: string;
  text: string;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function layout(opts: {
  heading: string;
  body: string;
  cta?: { label: string; url: string };
  footnote?: string;
  appUrl: string;
}) {
  const button = opts.cta
    ? `<a href="${esc(opts.cta.url)}" style="display:inline-block;background:#16161A;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;line-height:20px;padding:10px 16px;border-radius:10px">${esc(opts.cta.label)}</a>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#F5F5F6;font-family:Inter,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181B">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #ECECEE;border-radius:16px">
<tr><td style="padding:28px 28px 8px"><img src="${esc(opts.appUrl)}/brand/dopl-mark-192.png" width="28" height="28" alt="Dopl" style="display:block"></td></tr>
<tr><td style="padding:8px 28px 0;font-size:20px;line-height:28px;font-weight:600;letter-spacing:-0.012em">${esc(opts.heading)}</td></tr>
<tr><td style="padding:8px 28px 20px;font-size:14px;line-height:22px;color:#52525B">${opts.body}</td></tr>
${button ? `<tr><td style="padding:0 28px 24px">${button}</td></tr>` : ""}
${opts.footnote ? `<tr><td style="padding:0 28px 28px;font-size:12px;line-height:16px;color:#6B6B73">${opts.footnote}</td></tr>` : ""}
</table></td></tr></table></body></html>`;
}

export function renderEmail<K extends EmailTemplateKey>(
  key: K,
  data: EmailTemplateData<K>,
  appUrl: string,
): Rendered {
  switch (key) {
    case "auth.invite": {
      const d = data as EmailTemplateData<"auth.invite">;
      return {
        subject: `${d.inviterName} invited you to ${d.workspaceName} on Dopl`,
        html: layout({
          appUrl,
          heading: `Join ${d.workspaceName} on Dopl`,
          body: `${esc(d.inviterName)} invited you as <strong>${esc(d.role)}</strong>. Accept the invite to choose how you sign in.`,
          cta: { label: "Accept invite", url: d.url },
          footnote:
            "This link expires in 7 days. If you weren't expecting this, you can ignore it.",
        }),
        text: `${d.inviterName} invited you to ${d.workspaceName} on Dopl as ${d.role}.\n\nAccept: ${d.url}\n\nThis link expires in 7 days.`,
      };
    }
    case "auth.magic_link": {
      const d = data as EmailTemplateData<"auth.magic_link">;
      return {
        subject: "Your Dopl sign-in link",
        html: layout({
          appUrl,
          heading: "Sign in to Dopl",
          body: "Use the button below to sign in. The link works once and expires in 10 minutes.",
          cta: { label: "Sign in", url: d.url },
          footnote: "If you didn't request this, you can safely ignore it.",
        }),
        text: `Sign in to Dopl: ${d.url}\n\nThe link works once and expires in 10 minutes.`,
      };
    }
    case "auth.reset_password": {
      const d = data as EmailTemplateData<"auth.reset_password">;
      return {
        subject: "Reset your Dopl password",
        html: layout({
          appUrl,
          heading: "Reset your password",
          body: "Choose a new password with the button below. The link expires in 1 hour.",
          cta: { label: "Choose a new password", url: d.url },
          footnote: "If you didn't request this, your password stays unchanged.",
        }),
        text: `Reset your Dopl password: ${d.url}\n\nThe link expires in 1 hour.`,
      };
    }
    case "intake.confirmation": {
      const d = data as EmailTemplateData<"intake.confirmation">;
      return {
        subject: `We received your request: ${d.title}`,
        html: layout({
          appUrl,
          heading: "Thanks, we've got it",
          body: `Your request <strong>${esc(d.title)}</strong> reached ${esc(d.workspaceName)} as <strong>request #${d.intakeNumber}</strong> via ${esc(d.formTitle)}. Follow its status and reply to the team from the status page.`,
          cta: { label: "View status", url: d.statusUrl },
          footnote:
            "Keep this email: the link is personal and lets you follow this request without an account.",
        }),
        text: `We received your request "${d.title}" (request #${d.intakeNumber}) at ${d.workspaceName}.\n\nFollow its status: ${d.statusUrl}\n\nKeep this email: the link is personal.`,
      };
    }
    case "intake.accepted": {
      const d = data as EmailTemplateData<"intake.accepted">;
      return {
        subject: `We're on it: ${d.title}`,
        html: layout({
          appUrl,
          heading: "Your request was accepted",
          body: `${esc(d.workspaceName)} accepted <strong>${esc(d.title)}</strong> and will follow up on the status page.`,
          cta: { label: "View status", url: d.statusUrl },
        }),
        text: `${d.workspaceName} accepted your request "${d.title}".\n\nStatus: ${d.statusUrl}`,
      };
    }
    case "intake.completed": {
      const d = data as EmailTemplateData<"intake.completed">;
      const note = d.note?.trim() ?? "";
      return {
        subject: `Done: ${d.title}`,
        html: layout({
          appUrl,
          heading: "Your request is done",
          body: `${esc(d.workspaceName)} finished <strong>${esc(d.title)}</strong>.${note ? `<br><br>${esc(note).replace(/\n/g, "<br>")}<br><br>` : " "}If something still isn't right, reply on the status page.`,
          cta: { label: "View status", url: d.statusUrl },
        }),
        text: `${d.workspaceName} finished your request "${d.title}".${note ? `\n\n${note}\n\n` : " "}If something still isn't right, reply on the status page.\n\nStatus: ${d.statusUrl}`,
      };
    }
    case "intake.declined": {
      const d = data as EmailTemplateData<"intake.declined">;
      const reason = d.reason.trim();
      return {
        subject: `Update on your request: ${d.title}`,
        html: layout({
          appUrl,
          heading: "We can't take this request on",
          body: `${esc(d.workspaceName)} closed <strong>${esc(d.title)}</strong> without action.${reason ? `<br><br>${esc(reason).replace(/\n/g, "<br>")}` : ""}`,
          cta: { label: "View status", url: d.statusUrl },
        }),
        text: `${d.workspaceName} closed your request "${d.title}" without action.${reason ? `\n\n${reason}` : ""}\n\nStatus: ${d.statusUrl}`,
      };
    }
    case "intake.duplicate": {
      const d = data as EmailTemplateData<"intake.duplicate">;
      return {
        subject: `Update on your request: ${d.title}`,
        html: layout({
          appUrl,
          heading: "This was already reported",
          body: `${esc(d.workspaceName)} is already working on the same issue as <strong>${esc(d.title)}</strong>, so we merged your request with it.`,
          cta: { label: "View status", url: d.statusUrl },
        }),
        text: `${d.workspaceName} is already working on the same issue as "${d.title}".\n\nStatus: ${d.statusUrl}`,
      };
    }
    case "intake.reply": {
      const d = data as EmailTemplateData<"intake.reply">;
      return {
        subject: `New reply on your request: ${d.title}`,
        html: layout({
          appUrl,
          heading: `${d.authorName} replied`,
          body: `<em>${esc(d.title)}</em><br><br>${esc(d.excerpt).replace(/\n/g, "<br>")}`,
          cta: { label: "Read and reply", url: d.statusUrl },
        }),
        text: `${d.authorName} replied on "${d.title}":\n\n${d.excerpt}\n\nRead and reply: ${d.statusUrl}`,
      };
    }
    case "inbox.digest": {
      const d = data as EmailTemplateData<"inbox.digest">;
      const more = d.total - d.items.length;
      const rows = d.items
        .map(
          (i) =>
            `<tr><td style="padding:10px 0;border-top:1px solid #ECECEE"><a href="${esc(i.url)}" style="color:#18181B;text-decoration:none;font-weight:600">${esc(i.headline)}</a>${i.detail ? `<br><span style="color:#6B6B73">${esc(i.detail)}</span>` : ""}</td></tr>`,
        )
        .join("");
      const noun = d.total === 1 ? "notification" : "notifications";
      return {
        subject: `${d.total} unread ${noun} in ${d.workspaceName}`,
        html: layout({
          appUrl,
          heading: `You have ${d.total} unread ${noun}`,
          body: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>${more > 0 ? `<p style="margin:12px 0 0;color:#6B6B73">and ${more} more in your Inbox.</p>` : ""}`,
          cta: { label: "Open Inbox", url: d.inboxUrl },
          footnote: `You get this digest because email is on for these notifications. <a href="${esc(d.settingsUrl)}" style="color:#6B6B73">Change your notification settings</a>.`,
        }),
        text: `You have ${d.total} unread ${noun} in ${d.workspaceName}:\n\n${d.items
          .map((i) => `- ${i.headline}${i.detail ? `\n  ${i.detail}` : ""}\n  ${i.url}`)
          .join(
            "\n",
          )}${more > 0 ? `\n\nand ${more} more.` : ""}\n\nOpen your Inbox: ${d.inboxUrl}\nNotification settings: ${d.settingsUrl}`,
      };
    }
    case "system.test": {
      const d = data as EmailTemplateData<"system.test">;
      return {
        subject: `Test email from ${d.workspaceName} on Dopl`,
        html: layout({
          appUrl,
          heading: "Email works",
          body: `${esc(d.sentBy)} sent this test from Settings → Email log. If you can read it, Dopl's outbound email reaches this inbox.`,
          footnote: "Nothing to do: you can delete this email.",
        }),
        text: `${d.sentBy} sent this test from Settings → Email log. If you can read it, Dopl's outbound email reaches this inbox.`,
      };
    }
    default:
      throw new Error(`Unknown email template: ${String(key)}`);
  }
}
