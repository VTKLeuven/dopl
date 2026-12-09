import "server-only";
import { generateToken, hashToken } from "@dopl/shared/crypto";
import { MAX_PERSONAL_TOKENS, PERSONAL_TOKEN_PREFIX } from "@dopl/shared/domain/agent";
import { ForbiddenError } from "@dopl/shared/policy";
import { PersonalTokenSchema } from "@dopl/shared/schemas/agent";
import { ConflictError, NotFoundError } from "../action-result";
import { audit, withMutation } from "../mutation";
import { accessibleProjectsWhere } from "../queries/projects";
import type { WorkspaceCtx } from "../session";

/**
 * Personal tokens (D-157): a member's own token for an MCP client, acting as
 * them with their own permissions. Only its hash is stored. Guests can't
 * have one.
 */
function assertCanHold(ctx: WorkspaceCtx) {
  if (ctx.actor.kind !== "HUMAN" || ctx.role === "GUEST") throw new ForbiddenError();
}

/** Returns the plain token once. */
export async function createPersonalToken(ctx: WorkspaceCtx, raw: unknown) {
  assertCanHold(ctx);
  const parsed = PersonalTokenSchema.parse(raw);
  const input = {
    ...parsed,
    scopes: [...new Set(parsed.scopes)],
    projectIds: [...new Set(parsed.projectIds)],
  };
  const token = `${PERSONAL_TOKEN_PREFIX}${generateToken(32)}`;
  return withMutation(ctx, async (m) => {
    if (input.projectIds.length) {
      // Only projects the member can see, so a token can't confirm a private one exists.
      const n = await m.tx.project.count({
        where: { ...accessibleProjectsWhere(ctx), id: { in: input.projectIds } },
      });
      if (n !== input.projectIds.length) throw new ConflictError("invalid_project");
    }
    const live = await m.tx.apiToken.count({
      where: {
        workspaceId: ctx.workspace.id,
        userId: ctx.actor.userId,
        kind: "PERSONAL",
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
    });
    if (live >= MAX_PERSONAL_TOKENS) throw new ConflictError("too_many_tokens");
    const row = await m.tx.apiToken.create({
      data: {
        workspaceId: ctx.workspace.id,
        userId: ctx.actor.userId,
        kind: "PERSONAL",
        name: input.name,
        tokenPrefix: token.slice(0, PERSONAL_TOKEN_PREFIX.length + 6),
        tokenHash: hashToken(token),
        scopes: input.scopes,
        projectIds: input.projectIds,
        expiresAt: input.expiresInDays
          ? new Date(Date.now() + input.expiresInDays * 86_400_000)
          : null,
        createdById: ctx.actor.userId,
      },
      select: { id: true },
    });
    await audit(m.tx, ctx, {
      action: "token.personal.created",
      targetType: "api_token",
      targetId: row.id,
      metadata: { name: input.name, scopes: input.scopes, projectIds: input.projectIds },
    });
    return { id: row.id, token };
  });
}

/** Only its owner revokes it here; removing the member also stops it. */
export async function revokePersonalToken(ctx: WorkspaceCtx, id: string) {
  return withMutation(ctx, async (m) => {
    const n = await m.tx.apiToken.updateMany({
      where: {
        id,
        workspaceId: ctx.workspace.id,
        userId: ctx.actor.userId,
        kind: "PERSONAL",
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    if (!n.count) throw new NotFoundError();
    await audit(m.tx, ctx, {
      action: "token.personal.revoked",
      targetType: "api_token",
      targetId: id,
    });
    return { id };
  });
}
