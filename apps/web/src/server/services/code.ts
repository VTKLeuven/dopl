import "server-only";
import type { Prisma } from "@dopl/db";
import { generateToken, hashToken } from "@dopl/shared/crypto";
import { MCP_TOKEN_PREFIX } from "@dopl/shared/domain/agent";
import { CODE_AGENT_SCOPES } from "@dopl/shared/domain/code";
import { canWorkspace, ForbiddenError } from "@dopl/shared/policy";
import {
  CodeAgentSchema,
  CodeAgentStatusSchema,
  CodeTokenSchema,
  RepositorySchema,
  SaveProjectCodeSchema,
  StartCodeRunSchema,
} from "@dopl/shared/schemas/code";
import { ConflictError, NotFoundError } from "../action-result";
import { routeForProject } from "../code/agents";
import { startMemberCodeRun } from "../code/start";
import { audit, withMutation, type Mutation } from "../mutation";
import { projectAccessById } from "../queries/projects";
import type { WorkspaceCtx } from "../session";

/**
 * Code agents (Phase 9, D-152 to D-155): repositories, the agents and their
 * tokens, a project's code settings, and asking for a fix by hand.
 */

function assertManage(ctx: WorkspaceCtx) {
  if (!canWorkspace(ctx.policyActor, "agent.manage")) throw new ForbiddenError();
}

const changed = (m: Mutation) =>
  m.emit({ topic: `agent:${m.workspaceId}`, type: "codeSettings.updated", payload: {} });

/* ───────────────────────── repositories ───────────────────────── */

export async function upsertRepository(ctx: WorkspaceCtx, raw: unknown) {
  assertManage(ctx);
  const input = RepositorySchema.parse(raw);
  const settings = {
    setupCommand: input.setupCommand,
    testCommand: input.testCommand,
    instructions: input.instructions,
  } satisfies Prisma.InputJsonObject;
  return withMutation(ctx, async (m) => {
    const lower = input.fullName.toLowerCase();
    const clash = await m.tx.repository.findUnique({
      where: { workspaceId_fullNameLower: { workspaceId: ctx.workspace.id, fullNameLower: lower } },
      select: { id: true, archivedAt: true },
    });
    if (clash && clash.id !== input.id && !clash.archivedAt) throw new ConflictError("duplicate");
    const data = {
      fullName: input.fullName,
      fullNameLower: lower,
      defaultBranch: input.defaultBranch,
      description: input.description,
      settings,
      archivedAt: null,
    };
    let id: string;
    if (input.id) {
      const n = await m.tx.repository.updateMany({
        where: { id: input.id, workspaceId: ctx.workspace.id },
        data,
      });
      if (!n.count) throw new NotFoundError();
      id = input.id;
    } else if (clash) {
      // Adding a repository that was archived brings it back.
      await m.tx.repository.update({ where: { id: clash.id }, data });
      id = clash.id;
    } else {
      id = (
        await m.tx.repository.create({
          data: { ...data, workspaceId: ctx.workspace.id },
          select: { id: true },
        })
      ).id;
    }
    await audit(m.tx, ctx, {
      action: input.id ? "repository.updated" : "repository.created",
      targetType: "repository",
      targetId: id,
      metadata: { fullName: input.fullName, defaultBranch: input.defaultBranch },
    });
    changed(m);
    return { id };
  });
}

/** Archived repositories stay linked to their pull requests, but get no new runs. */
export async function archiveRepository(ctx: WorkspaceCtx, id: string) {
  assertManage(ctx);
  return withMutation(ctx, async (m) => {
    const n = await m.tx.repository.updateMany({
      where: { id, workspaceId: ctx.workspace.id, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (!n.count) throw new NotFoundError();
    await m.tx.projectRepository.deleteMany({ where: { repositoryId: id } });
    await audit(m.tx, ctx, {
      action: "repository.archived",
      targetType: "repository",
      targetId: id,
    });
    changed(m);
    return { id };
  });
}

/* ───────────────────────── a project's code settings ───────────────────────── */

export async function saveProjectCode(ctx: WorkspaceCtx, raw: unknown) {
  const input = SaveProjectCodeSchema.parse(raw);
  const access = await projectAccessById(ctx, input.projectId);
  if (!access.can("project.manage")) throw new ForbiddenError();
  return withMutation(ctx, async (m) => {
    const { tx } = m;
    const repoIds = input.repositories.map((r) => r.repositoryId);
    const repos = await tx.repository.count({
      where: { id: { in: repoIds }, workspaceId: ctx.workspace.id, archivedAt: null },
    });
    if (repos !== repoIds.length) throw new ConflictError("invalid_repository");
    if (input.agentUserId) {
      const agent = await tx.agentProfile.findFirst({
        where: { userId: input.agentUserId, workspaceId: ctx.workspace.id, role: "CODE" },
        select: { id: true },
      });
      if (!agent) throw new ConflictError("invalid_agent");
    }
    for (const stateId of [input.reviewStateId, input.doneStateId].filter(Boolean) as string[]) {
      const ok = await tx.workflowState.count({
        where: { id: stateId, projectId: input.projectId, group: { not: "TRIAGE" } },
      });
      if (!ok) throw new ConflictError("invalid_state");
    }
    // Several defaults would make "the project's repository" ambiguous; one
    // repository is its own default.
    const withDefault =
      input.repositories.length === 1
        ? [{ ...input.repositories[0]!, isDefault: true }]
        : input.repositories;
    await tx.projectRepository.deleteMany({
      where: { projectId: input.projectId, repositoryId: { notIn: repoIds } },
    });
    for (const r of withDefault)
      await tx.projectRepository.upsert({
        where: {
          projectId_repositoryId: { projectId: input.projectId, repositoryId: r.repositoryId },
        },
        create: {
          workspaceId: ctx.workspace.id,
          projectId: input.projectId,
          repositoryId: r.repositoryId,
          isDefault: r.isDefault,
        },
        update: { isDefault: r.isDefault },
      });
    const project = await tx.project.findUniqueOrThrow({
      where: { id: input.projectId },
      select: { settings: true },
    });
    const code = {
      agentUserId: input.agentUserId,
      autoStates: input.autoStates,
      reviewStateId: input.reviewStateId,
      doneStateId: input.doneStateId,
    };
    await tx.project.update({
      where: { id: input.projectId },
      data: {
        settings: { ...((project.settings ?? {}) as Prisma.InputJsonObject), code },
      },
    });
    await audit(m.tx, ctx, {
      action: "project.code_settings.updated",
      targetType: "project",
      targetId: input.projectId,
      metadata: { ...code, repositories: withDefault },
    });
    m.emit({
      topic: `project:${input.projectId}`,
      type: "project.updated",
      payload: { id: input.projectId },
    });
    return { projectId: input.projectId };
  });
}

/* ───────────────────────── code agents ───────────────────────── */

async function assertOwner(m: Mutation, ownerId: string | null) {
  if (!ownerId) return;
  const member = await m.tx.workspaceMember.findFirst({
    where: {
      workspaceId: m.workspaceId,
      userId: ownerId,
      status: "ACTIVE",
      role: { not: "GUEST" },
      user: { kind: "HUMAN" },
    },
    select: { id: true },
  });
  if (!member) throw new ConflictError("invalid_owner");
}

/**
 * A code agent is an AGENT member with a CODE profile (D-152): its own name
 * and avatar on timelines, its own Hermes, its own token. New ones start
 * disabled until their runtime and token are set up.
 */
export async function upsertCodeAgent(ctx: WorkspaceCtx, raw: unknown) {
  assertManage(ctx);
  const input = CodeAgentSchema.parse(raw);
  return withMutation(ctx, async (m) => {
    await assertOwner(m, input.ownerId);
    const profileData = {
      ownerId: input.ownerId,
      baseUrl: input.baseUrl,
      apiKeyEnv: input.apiKeyEnv,
      model: input.model || null,
      instructions: input.instructions || null,
      runTimeoutSec: input.runTimeoutSec,
      maxConcurrentRuns: input.maxConcurrentRuns,
    };
    if (input.id) {
      const profile = await m.tx.agentProfile.findFirst({
        where: { id: input.id, workspaceId: ctx.workspace.id, role: "CODE" },
        select: { id: true, userId: true },
      });
      if (!profile) throw new NotFoundError();
      await m.tx.user.update({ where: { id: profile.userId }, data: { name: input.name } });
      await m.tx.agentProfile.update({ where: { id: profile.id }, data: profileData });
      await audit(m.tx, ctx, {
        action: "agent.code.updated",
        targetType: "agent_profile",
        targetId: profile.id,
        metadata: { name: input.name, ownerId: input.ownerId, baseUrl: input.baseUrl },
      });
      changed(m);
      m.emit({
        topic: `workspace:${ctx.workspace.id}`,
        type: "member.updated",
        payload: { userId: profile.userId },
      });
      return { id: profile.id, userId: profile.userId };
    }
    const user = await m.tx.user.create({
      data: {
        email: `agent+${ctx.workspace.slug}-${generateToken(6).toLowerCase()}@dopl.invalid`,
        name: input.name,
        kind: "AGENT",
        emailVerified: true,
      },
      select: { id: true },
    });
    await m.tx.workspaceMember.create({
      data: { workspaceId: ctx.workspace.id, userId: user.id, role: "MEMBER", status: "ACTIVE" },
    });
    const profile = await m.tx.agentProfile.create({
      data: {
        ...profileData,
        workspaceId: ctx.workspace.id,
        userId: user.id,
        role: "CODE",
        status: "DISABLED",
        approvalTimeoutSec: 3600,
        settings: {},
      },
      select: { id: true },
    });
    await audit(m.tx, ctx, {
      action: "agent.code.created",
      targetType: "agent_profile",
      targetId: profile.id,
      metadata: { name: input.name, ownerId: input.ownerId, baseUrl: input.baseUrl },
    });
    changed(m);
    m.emit({
      topic: `workspace:${ctx.workspace.id}`,
      type: "member.updated",
      payload: { userId: user.id },
    });
    return { id: profile.id, userId: user.id };
  });
}

export async function setCodeAgentStatus(ctx: WorkspaceCtx, raw: unknown) {
  assertManage(ctx);
  const { id, status } = CodeAgentStatusSchema.parse(raw);
  return withMutation(ctx, async (m) => {
    const n = await m.tx.agentProfile.updateMany({
      where: { id, workspaceId: ctx.workspace.id, role: "CODE" },
      data: { status },
    });
    if (!n.count) throw new NotFoundError();
    await audit(m.tx, ctx, {
      action: status === "ACTIVE" ? "agent.code.enabled" : "agent.code.disabled",
      targetType: "agent_profile",
      targetId: id,
    });
    changed(m);
    return { id, status };
  });
}

/**
 * A code agent's MCP token: always exactly the code scopes (D-152), so it
 * can read and comment on its run's ticket and report its outcome, and
 * nothing else. Returns the plain token once.
 */
export async function createCodeToken(ctx: WorkspaceCtx, raw: unknown) {
  assertManage(ctx);
  const input = CodeTokenSchema.parse(raw);
  const token = `${MCP_TOKEN_PREFIX}${generateToken(32)}`;
  return withMutation(ctx, async (m) => {
    const profile = await m.tx.agentProfile.findFirst({
      where: { id: input.agentId, workspaceId: ctx.workspace.id, role: "CODE" },
      select: { userId: true },
    });
    if (!profile) throw new NotFoundError();
    const row = await m.tx.apiToken.create({
      data: {
        workspaceId: ctx.workspace.id,
        userId: profile.userId,
        kind: "MCP",
        name: input.name,
        tokenPrefix: token.slice(0, MCP_TOKEN_PREFIX.length + 6),
        tokenHash: hashToken(token),
        scopes: [...CODE_AGENT_SCOPES],
        projectIds: [],
        expiresAt: input.expiresInDays
          ? new Date(Date.now() + input.expiresInDays * 86_400_000)
          : null,
        createdById: ctx.actor.userId,
      },
      select: { id: true },
    });
    await audit(m.tx, ctx, {
      action: "agent.token.created",
      targetType: "api_token",
      targetId: row.id,
      metadata: { name: input.name, scopes: [...CODE_AGENT_SCOPES], agentId: input.agentId },
    });
    changed(m);
    return { id: row.id, token };
  });
}

/* ───────────────────────── asking for a fix ───────────────────────── */

/**
 * "Fix with a code agent" on an item: the chosen agent, or the one the
 * project routes to (D-152). Untrusted items ask first (D-033).
 */
export async function startCodeRun(ctx: WorkspaceCtx, raw: unknown) {
  const input = StartCodeRunSchema.parse(raw);
  return withMutation(ctx, async (m) => {
    const item = await m.tx.workItem.findFirst({
      where: { id: input.workItemId, workspaceId: ctx.workspace.id, deletedAt: null },
      select: { id: true, projectId: true, untrusted: true },
    });
    if (!item) throw new NotFoundError();
    const access = await projectAccessById(ctx, item.projectId);
    if (!access.can("workItem.edit") || ctx.actor.kind !== "HUMAN" || ctx.role === "GUEST")
      throw new ForbiddenError();
    if (item.untrusted && !input.confirmUntrusted) throw new ConflictError("agent_untrusted");
    const routed = await routeForProject(m.tx, ctx.workspace.id, item.projectId, input.agentUserId);
    if (!routed) throw new ConflictError("no_code_agent");
    if (input.agentUserId && routed.agent.userId !== input.agentUserId)
      throw new ConflictError("agent_unavailable");
    const run = await startMemberCodeRun(m, {
      agent: routed.agent,
      workItemId: item.id,
      projectId: item.projectId,
      trigger: "MANUAL",
      repositoryId: input.repositoryId,
    });
    return { runId: run.id, agent: routed.agent.name };
  });
}
