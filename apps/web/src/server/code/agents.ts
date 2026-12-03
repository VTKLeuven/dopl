import "server-only";
import type { TransactionClient } from "@dopl/db";
import { routeCodeAgent, type RouteReason } from "@dopl/shared/domain/code";
import { parseProjectCodeSettings } from "@dopl/shared/schemas/code";

export interface CodeAgent {
  userId: string;
  name: string;
  image: string | null;
  profileId: string;
  ownerId: string | null;
  ownerName: string | null;
  status: "ACTIVE" | "PAUSED" | "DISABLED";
}

/** Every code agent of the workspace that is an active member (D-152). */
export async function listCodeAgents(
  tx: TransactionClient,
  workspaceId: string,
): Promise<CodeAgent[]> {
  const rows = await tx.agentProfile.findMany({
    where: {
      workspaceId,
      role: "CODE",
      user: { memberships: { some: { workspaceId, status: "ACTIVE" } } },
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      status: true,
      ownerId: true,
      owner: { select: { name: true } },
      user: { select: { id: true, name: true, image: true } },
    },
  });
  return rows.map((r) => ({
    userId: r.user.id,
    name: r.user.name,
    image: r.user.image,
    profileId: r.id,
    ownerId: r.ownerId,
    ownerName: r.owner?.name ?? null,
    status: r.status,
  }));
}

/** The code agents among these user ids (mentions, assignees). */
export async function codeAgentsAmong(
  tx: TransactionClient,
  workspaceId: string,
  userIds: string[],
): Promise<CodeAgent[]> {
  if (userIds.length === 0) return [];
  const ids = new Set(userIds);
  return (await listCodeAgents(tx, workspaceId)).filter((a) => ids.has(a.userId));
}

export interface RoutedAgent {
  agent: CodeAgent;
  reason: RouteReason;
}

/**
 * Picks the code agent for a project's ticket (`routeCodeAgent`, D-152):
 * the one asked for, the project's, the lead's, a shared one, any.
 */
export async function routeForProject(
  tx: TransactionClient,
  workspaceId: string,
  projectId: string,
  requestedUserId?: string | null,
): Promise<RoutedAgent | null> {
  const [agents, project] = await Promise.all([
    listCodeAgents(tx, workspaceId),
    tx.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { leadId: true, settings: true },
    }),
  ]);
  const route = routeCodeAgent({
    agents,
    requestedUserId,
    projectAgentUserId: parseProjectCodeSettings(project.settings).agentUserId,
    leadId: project.leadId,
  });
  if (!route) return null;
  const agent = agents.find((a) => a.userId === route.userId);
  return agent ? { agent, reason: route.reason } : null;
}

export interface RunRepository {
  id: string;
  fullName: string;
  defaultBranch: string;
  settings: unknown;
}

/**
 * The repository a code run works in: the one asked for (if the project is
 * linked to it), else the project's default, else its only one. A project
 * with several repositories and no default needs a choice.
 */
export async function resolveRepository(
  tx: TransactionClient,
  projectId: string,
  preferredId?: string | null,
): Promise<RunRepository | null> {
  const links = await tx.projectRepository.findMany({
    where: { projectId, repository: { archivedAt: null } },
    orderBy: { createdAt: "asc" },
    select: {
      isDefault: true,
      repository: { select: { id: true, fullName: true, defaultBranch: true, settings: true } },
    },
  });
  const pick =
    (preferredId ? links.find((l) => l.repository.id === preferredId) : undefined) ??
    links.find((l) => l.isDefault) ??
    (links.length === 1 ? links[0] : undefined);
  return pick?.repository ?? null;
}
