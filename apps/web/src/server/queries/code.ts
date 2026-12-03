import "server-only";
import { canWorkspace, ForbiddenError } from "@dopl/shared/policy";
import { parseProjectCodeSettings, parseRepositorySettings } from "@dopl/shared/schemas/code";
import { db } from "../db";
import { env } from "../env";
import type { ConnectionCheck } from "../services/agent";
import type { WorkspaceCtx } from "../session";

/** Settings → Code agents (D-152): the agents, their tokens, repositories and the webhook. */
export async function getCodeSettings(ctx: WorkspaceCtx) {
  if (!canWorkspace(ctx.policyActor, "agent.manage")) throw new ForbiddenError();
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [agents, repositories, members, prCounts] = await Promise.all([
    db.agentProfile.findMany({
      where: { workspaceId: ctx.workspace.id, role: "CODE" },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        status: true,
        baseUrl: true,
        apiKeyEnv: true,
        model: true,
        instructions: true,
        runTimeoutSec: true,
        maxConcurrentRuns: true,
        settings: true,
        ownerId: true,
        owner: { select: { name: true } },
        user: {
          select: {
            id: true,
            name: true,
            image: true,
            apiTokens: {
              where: { kind: "MCP" },
              orderBy: { createdAt: "desc" },
              select: {
                id: true,
                name: true,
                tokenPrefix: true,
                expiresAt: true,
                lastUsedAt: true,
                revokedAt: true,
                createdAt: true,
              },
            },
            agentRunsAsAgent: {
              where: { kind: "CODE", createdAt: { gte: since } },
              select: { status: true },
            },
          },
        },
      },
    }),
    db.repository.findMany({
      where: { workspaceId: ctx.workspace.id, archivedAt: null },
      orderBy: { fullNameLower: "asc" },
      select: {
        id: true,
        fullName: true,
        defaultBranch: true,
        description: true,
        settings: true,
        projects: {
          select: {
            isDefault: true,
            project: {
              select: { id: true, name: true, identifier: true, icon: true, color: true },
            },
          },
        },
      },
    }),
    db.workspaceMember.findMany({
      where: {
        workspaceId: ctx.workspace.id,
        status: "ACTIVE",
        role: { not: "GUEST" },
        user: { kind: "HUMAN" },
      },
      orderBy: { user: { name: "asc" } },
      select: { user: { select: { id: true, name: true, image: true } } },
    }),
    db.pullRequest.groupBy({
      by: ["state"],
      where: { workspaceId: ctx.workspace.id, agentRunId: { not: null }, openedAt: { gte: since } },
      _count: { _all: true },
    }),
  ]);
  return {
    agents: agents.map((a) => {
      const runs = a.user.agentRunsAsAgent;
      return {
        id: a.id,
        userId: a.user.id,
        name: a.user.name,
        image: a.user.image,
        status: a.status,
        ownerId: a.ownerId,
        ownerName: a.owner?.name ?? null,
        baseUrl: a.baseUrl,
        apiKeyEnv: a.apiKeyEnv,
        model: a.model,
        instructions: a.instructions,
        runTimeoutSec: a.runTimeoutSec,
        maxConcurrentRuns: a.maxConcurrentRuns,
        lastCheck: ((a.settings as { lastCheck?: ConnectionCheck } | null)?.lastCheck ??
          null) as ConnectionCheck | null,
        tokens: a.user.apiTokens.map((t) => ({
          ...t,
          expiresAt: t.expiresAt?.toISOString() ?? null,
          lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
          revokedAt: t.revokedAt?.toISOString() ?? null,
          createdAt: t.createdAt.toISOString(),
        })),
        runs30d: {
          total: runs.length,
          completed: runs.filter((r) => r.status === "COMPLETED").length,
          failed: runs.filter((r) => r.status === "FAILED").length,
        },
      };
    }),
    repositories: repositories.map((r) => ({
      id: r.id,
      fullName: r.fullName,
      defaultBranch: r.defaultBranch,
      description: r.description,
      ...parseRepositorySettings(r.settings),
      projects: r.projects.map((p) => ({ ...p.project, isDefault: p.isDefault })),
    })),
    members: members.map((m) => m.user),
    pullRequests30d: {
      open: prCounts.find((c) => c.state === "OPEN")?._count._all ?? 0,
      merged: prCounts.find((c) => c.state === "MERGED")?._count._all ?? 0,
      closed: prCounts.find((c) => c.state === "CLOSED")?._count._all ?? 0,
    },
    webhook: {
      url: new URL("/api/webhooks/github", env.APP_URL).toString(),
      configured: Boolean(env.GITHUB_WEBHOOK_SECRET),
    },
    mcpUrl: new URL("/api/mcp", env.APP_URL).toString(),
  };
}
export type CodeSettings = Awaited<ReturnType<typeof getCodeSettings>>;

/** Project settings → Code: its repositories, its agent, and where items go with their pull requests. */
export async function getProjectCode(ctx: WorkspaceCtx, projectId: string) {
  const [project, repositories, agents] = await Promise.all([
    db.project.findUniqueOrThrow({
      where: { id: projectId },
      select: {
        settings: true,
        leadId: true,
        repositories: { select: { repositoryId: true, isDefault: true } },
      },
    }),
    db.repository.findMany({
      where: { workspaceId: ctx.workspace.id, archivedAt: null },
      orderBy: { fullNameLower: "asc" },
      select: { id: true, fullName: true, defaultBranch: true },
    }),
    db.agentProfile.findMany({
      where: { workspaceId: ctx.workspace.id, role: "CODE" },
      orderBy: { createdAt: "asc" },
      select: {
        status: true,
        ownerId: true,
        owner: { select: { name: true } },
        user: { select: { id: true, name: true, image: true } },
      },
    }),
  ]);
  return {
    settings: parseProjectCodeSettings(project.settings),
    leadId: project.leadId,
    linked: project.repositories,
    repositories,
    agents: agents.map((a) => ({
      userId: a.user.id,
      name: a.user.name,
      image: a.user.image,
      status: a.status,
      ownerId: a.ownerId,
      ownerName: a.owner?.name ?? null,
    })),
    canManageWorkspace: canWorkspace(ctx.policyActor, "agent.manage"),
  };
}
export type ProjectCode = Awaited<ReturnType<typeof getProjectCode>>;

const prSelect = {
  id: true,
  number: true,
  url: true,
  title: true,
  state: true,
  draft: true,
  headBranch: true,
  checks: true,
  review: true,
  additions: true,
  deletions: true,
  changedFiles: true,
  authorLogin: true,
  openedAt: true,
  mergedAt: true,
  closedAt: true,
  repository: { select: { fullName: true } },
  agentRun: { select: { id: true, agentUser: { select: { name: true, image: true } } } },
} as const;

/** An item's pull requests for its timeline and sidebar (the item's access was checked by the caller). */
export async function listPullRequestsForItem(workItemId: string) {
  const rows = await db.pullRequest.findMany({
    where: { workItemId },
    orderBy: { openedAt: "asc" },
    select: prSelect,
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    url: r.url,
    title: r.title,
    state: r.state,
    draft: r.draft,
    branch: r.headBranch,
    checks: r.checks,
    review: r.review,
    additions: r.additions,
    deletions: r.deletions,
    changedFiles: r.changedFiles,
    author: r.authorLogin,
    repository: r.repository.fullName,
    agent: r.agentRun
      ? { runId: r.agentRun.id, name: r.agentRun.agentUser.name, image: r.agentRun.agentUser.image }
      : null,
    openedAt: r.openedAt.toISOString(),
    mergedAt: r.mergedAt?.toISOString() ?? null,
    closedAt: r.closedAt?.toISOString() ?? null,
  }));
}
export type PullRequestView = Awaited<ReturnType<typeof listPullRequestsForItem>>[number];

/** Code agents to offer in "Fix with a code agent" on an item, with the project's default first. */
export async function codeAgentsForItem(ctx: WorkspaceCtx, projectId: string) {
  const [agents, linked] = await Promise.all([
    db.agentProfile.findMany({
      where: { workspaceId: ctx.workspace.id, role: "CODE", status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
      select: { ownerId: true, user: { select: { id: true, name: true, image: true } } },
    }),
    db.projectRepository.count({ where: { projectId, repository: { archivedAt: null } } }),
  ]);
  return {
    agents: agents.map((a) => ({ userId: a.user.id, name: a.user.name, image: a.user.image })),
    hasRepository: linked > 0,
  };
}

/** The form builder's auto-fix section (D-155): the project's repositories and whether any agent can take it. */
export async function formCodeOptions(workspaceId: string, projectId: string) {
  const [linked, agents] = await Promise.all([
    db.projectRepository.findMany({
      where: { projectId, repository: { archivedAt: null } },
      orderBy: { repository: { fullNameLower: "asc" } },
      select: { isDefault: true, repository: { select: { id: true, fullName: true } } },
    }),
    db.agentProfile.count({ where: { workspaceId, role: "CODE", status: "ACTIVE" } }),
  ]);
  return {
    repositories: linked.map((l) => ({ ...l.repository, isDefault: l.isDefault })),
    activeAgents: agents,
  };
}
export type FormCodeOptions = Awaited<ReturnType<typeof formCodeOptions>>;
