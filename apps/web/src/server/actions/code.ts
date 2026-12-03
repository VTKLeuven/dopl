"use server";

import { run } from "../action-result";
import { checkAgentConnection, revokeMcpToken } from "../services/agent";
import {
  archiveRepository,
  createCodeToken,
  saveProjectCode,
  setCodeAgentStatus,
  startCodeRun,
  upsertCodeAgent,
  upsertRepository,
} from "../services/code";
import { requireWorkspaceCtx } from "../session";

export async function upsertRepositoryAction(ws: string, input: unknown) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => upsertRepository(ctx, input));
}
export async function archiveRepositoryAction(ws: string, id: string) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => archiveRepository(ctx, id));
}
export async function saveProjectCodeAction(ws: string, input: unknown) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => saveProjectCode(ctx, input));
}
export async function upsertCodeAgentAction(ws: string, input: unknown) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => upsertCodeAgent(ctx, input));
}
export async function setCodeAgentStatusAction(ws: string, input: unknown) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => setCodeAgentStatus(ctx, input));
}
export async function createCodeTokenAction(ws: string, input: unknown) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => createCodeToken(ctx, input));
}
export async function revokeCodeTokenAction(ws: string, id: string) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => revokeMcpToken(ctx, id));
}
export async function checkCodeAgentAction(ws: string, profileId: string) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => checkAgentConnection(ctx, profileId));
}
export async function startCodeRunAction(ws: string, input: unknown) {
  const ctx = await requireWorkspaceCtx(ws);
  return run(() => startCodeRun(ctx, input));
}
