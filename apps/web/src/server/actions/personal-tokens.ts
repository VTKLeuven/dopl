"use server";

import { run } from "../action-result";
import { requireWorkspaceCtx } from "../session";
import { createPersonalToken, revokePersonalToken } from "../services/personal-tokens";

export async function createPersonalTokenAction(ws: string, input: unknown) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => createPersonalToken(ctx, input));
}
export async function revokePersonalTokenAction(ws: string, id: string) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => revokePersonalToken(ctx, id));
}
