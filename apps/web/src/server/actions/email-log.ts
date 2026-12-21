"use server";

import { run } from "../action-result";
import { requireWorkspaceCtx } from "../session";
import { retryEmail, sendTestEmail } from "../services/email-log";

export async function sendTestEmailAction(ws: string) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => sendTestEmail(ctx));
}
export async function retryEmailAction(ws: string, id: string) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => retryEmail(ctx, id));
}
