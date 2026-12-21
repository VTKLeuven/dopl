import "server-only";
import { canWorkspace, ForbiddenError } from "@dopl/shared/policy";
import { z } from "zod";
import { ConflictError, NotFoundError } from "../action-result";
import { queueEmail } from "../email/outbox";
import { enqueue } from "../jobs";
import { audit, withMutation } from "../mutation";
import { emailLogScope } from "../queries/email-log";
import type { WorkspaceCtx } from "../session";

const NO_RETRY = new Set(["auth.magic_link", "auth.reset_password"]);

function assertAdmin(ctx: WorkspaceCtx) {
  if (!canWorkspace(ctx.policyActor, "workspace.settings")) throw new ForbiddenError();
}

/** Settings → Email log: a test email to yourself, through the same outbox and worker (D-160). */
export async function sendTestEmail(ctx: WorkspaceCtx) {
  assertAdmin(ctx);
  return withMutation(ctx, async (m) => {
    const id = await queueEmail(m.tx, {
      template: "system.test",
      to: ctx.actor.email,
      workspaceId: ctx.workspace.id,
      userId: ctx.actor.userId,
      data: { workspaceName: ctx.workspace.name, sentBy: ctx.actor.name },
    });
    await audit(m.tx, ctx, {
      action: "email.test_sent",
      targetType: "outbound_email",
      targetId: id,
      metadata: { to: ctx.actor.email },
    });
    return { id, to: ctx.actor.email };
  });
}

/**
 * Send a failed email again. Sign-in and reset links have expired by then, so
 * those aren't retried; the person asks for a new one instead.
 */
export async function retryEmail(ctx: WorkspaceCtx, rawId: string) {
  assertAdmin(ctx);
  const id = z.uuid().parse(rawId);
  const scope = await emailLogScope(ctx);
  return withMutation(ctx, async (m) => {
    const row = await m.tx.outboundEmail.findFirst({
      where: { AND: [scope, { id }] },
      select: { id: true, status: true, templateKey: true, toAddress: true },
    });
    if (!row) throw new NotFoundError();
    if (row.status !== "FAILED" || NO_RETRY.has(row.templateKey))
      throw new ConflictError("not_retryable");
    // The worker claims QUEUED or FAILED rows; QUEUED shows it's on its way again.
    await m.tx.outboundEmail.update({ where: { id }, data: { status: "QUEUED", error: null } });
    await enqueue(m.tx, "email.send", { outboundEmailId: id });
    await audit(m.tx, ctx, {
      action: "email.retried",
      targetType: "outbound_email",
      targetId: id,
      metadata: { kind: row.templateKey, to: row.toAddress },
    });
    return { id };
  });
}
