import "server-only";
import { db } from "../db";
import type { WorkspaceCtx } from "../session";
import { accessibleProjectsWhere } from "./projects";

/**
 * Settings → Account → MCP access (D-157): the member's own live tokens and
 * the projects a new one can be limited to. Guests can't have tokens.
 */
export async function getPersonalTokens(ctx: WorkspaceCtx) {
  if (ctx.role === "GUEST") return null;
  const [tokens, projects] = await Promise.all([
    db.apiToken.findMany({
      where: {
        workspaceId: ctx.workspace.id,
        userId: ctx.actor.userId,
        kind: "PERSONAL",
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        tokenPrefix: true,
        scopes: true,
        projectIds: true,
        expiresAt: true,
        lastUsedAt: true,
        createdAt: true,
      },
    }),
    db.project.findMany({
      where: { ...accessibleProjectsWhere(ctx), archivedAt: null },
      orderBy: { identifier: "asc" },
      select: { id: true, identifier: true, name: true },
    }),
  ]);
  return { tokens, projects };
}
export type PersonalTokens = NonNullable<Awaited<ReturnType<typeof getPersonalTokens>>>;
