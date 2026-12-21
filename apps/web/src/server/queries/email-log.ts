import "server-only";
import type { Prisma } from "@dopl/db";
import { canWorkspace, ForbiddenError } from "@dopl/shared/policy";
import { emailTemplates, renderEmail, type EmailTemplateKey } from "@dopl/shared/emails";
import { z } from "zod";
import { db } from "../db";
import { env } from "../env";
import type { WorkspaceCtx } from "../session";

export const EmailLogFilterSchema = z.object({
  status: z.enum(["SENT", "FAILED", "PENDING"]).optional(),
  to: z.string().trim().max(200).optional(),
  cursor: z.uuid().optional(),
});
export type EmailLogFilter = z.infer<typeof EmailLogFilterSchema>;

export interface EmailLogRow {
  id: string;
  kind: string;
  to: string;
  subject: string;
  status: "QUEUED" | "SENDING" | "SENT" | "FAILED" | "DRAFT";
  error: string | null;
  attempts: number;
  createdAt: string;
  sentAt: string | null;
  /** Links in sign-in and reset emails expire fast: those are never re-sent. */
  canRetry: boolean;
}

/** A QUEUED email this old means the worker isn't picking jobs up (held ones wait 30 s, D-146). */
export const STUCK_AFTER_MS = 5 * 60 * 1000;
const NO_RETRY = new Set(["auth.magic_link", "auth.reset_password"]);

function assertCanView(ctx: WorkspaceCtx) {
  if (!canWorkspace(ctx.policyActor, "workspace.audit.view")) throw new ForbiddenError();
}

/**
 * The workspace's outbound email: rows it queued, plus sign-in emails to its
 * members (those carry no workspace). Payloads are never returned: sign-in
 * and invite emails hold live links (D-160).
 */
export async function emailLogScope(ctx: WorkspaceCtx): Promise<Prisma.OutboundEmailWhereInput> {
  const members = await db.workspaceMember.findMany({
    where: { workspaceId: ctx.workspace.id },
    select: { userId: true },
  });
  return {
    OR: [
      { workspaceId: ctx.workspace.id },
      { workspaceId: null, userId: { in: members.map((m) => m.userId) } },
    ],
  };
}

function subjectOf(row: {
  status: string;
  subject: string;
  templateKey: string;
  payload: unknown;
}) {
  if (row.status === "SENT") return row.subject;
  // Not sent yet: render the subject the same way the worker will.
  if (!(row.templateKey in emailTemplates)) return row.templateKey;
  const key = row.templateKey as EmailTemplateKey;
  const parsed = emailTemplates[key].safeParse(row.payload);
  if (!parsed.success) return row.templateKey;
  try {
    return renderEmail(key, parsed.data as never, env.APP_URL).subject;
  } catch {
    return row.templateKey;
  }
}

export async function listEmailLog(ctx: WorkspaceCtx, f: EmailLogFilter) {
  assertCanView(ctx);
  const PAGE = 50;
  const scope = await emailLogScope(ctx);
  const status: Prisma.OutboundEmailWhereInput =
    f.status === "PENDING"
      ? { status: { in: ["QUEUED", "SENDING"] } }
      : f.status
        ? { status: f.status }
        : {};
  const rows = await db.outboundEmail.findMany({
    where: {
      AND: [
        scope,
        status,
        f.to ? { toAddress: { contains: f.to, mode: "insensitive" } } : {},
        f.cursor ? { id: { lt: f.cursor } } : {},
      ],
    },
    // uuidv7 ids are time-ordered, so id order is creation order.
    orderBy: { id: "desc" },
    take: PAGE + 1,
    select: {
      id: true,
      kind: true,
      templateKey: true,
      toAddress: true,
      subject: true,
      payload: true,
      status: true,
      error: true,
      attempts: true,
      createdAt: true,
      sentAt: true,
    },
  });
  return {
    rows: rows.slice(0, PAGE).map((r): EmailLogRow => ({
      id: r.id,
      kind: r.kind,
      to: r.toAddress,
      subject: subjectOf(r),
      status: r.status,
      error: r.error,
      attempts: r.attempts,
      createdAt: r.createdAt.toISOString(),
      sentAt: r.sentAt?.toISOString() ?? null,
      canRetry: r.status === "FAILED" && !NO_RETRY.has(r.templateKey),
    })),
    nextCursor: rows.length > PAGE ? rows[PAGE - 1]!.id : null,
  };
}

export interface EmailLogStats {
  sent24h: number;
  failed24h: number;
  /** Waiting longer than STUCK_AFTER_MS: the worker or SMTP relay is down. */
  stuck: number;
  lastSentAt: string | null;
  lastFailure: { at: string; error: string | null } | null;
}

/** The health line above the log: is email getting out right now? */
export async function emailLogStats(ctx: WorkspaceCtx): Promise<EmailLogStats> {
  assertCanView(ctx);
  const scope = await emailLogScope(ctx);
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [sent24h, failed24h, stuck, lastSent, lastFailed] = await Promise.all([
    db.outboundEmail.count({ where: { AND: [scope, { status: "SENT", sentAt: { gte: since } }] } }),
    db.outboundEmail.count({
      where: { AND: [scope, { status: "FAILED", createdAt: { gte: since } }] },
    }),
    db.outboundEmail.count({
      where: {
        AND: [
          scope,
          {
            status: { in: ["QUEUED", "SENDING"] },
            createdAt: { lt: new Date(Date.now() - STUCK_AFTER_MS) },
          },
        ],
      },
    }),
    db.outboundEmail.findFirst({
      where: { AND: [scope, { status: "SENT" }] },
      orderBy: { sentAt: "desc" },
      select: { sentAt: true },
    }),
    db.outboundEmail.findFirst({
      where: { AND: [scope, { status: "FAILED" }] },
      orderBy: { id: "desc" },
      select: { createdAt: true, error: true },
    }),
  ]);
  return {
    sent24h,
    failed24h,
    stuck,
    lastSentAt: lastSent?.sentAt?.toISOString() ?? null,
    lastFailure: lastFailed
      ? { at: lastFailed.createdAt.toISOString(), error: lastFailed.error }
      : null,
  };
}
