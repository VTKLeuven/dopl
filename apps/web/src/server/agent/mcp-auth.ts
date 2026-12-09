import "server-only";
import { hashToken } from "@dopl/shared/crypto";
import { isRunlessTokenScopes, runTokenHash, type McpScope } from "@dopl/shared/domain/agent";
import { skipsApprovals } from "@dopl/shared/schemas/agent";
import type { WorkspaceRole } from "@dopl/db";
import { db } from "../db";
import type { WorkspaceCtx } from "../session";

export interface McpPrincipal {
  tokenId: string;
  /**
   * AGENT: an AI teammate's MCP token (D-032). PERSON: a member's personal
   * token, acting as that member with their own permissions (D-157).
   */
  kind: "AGENT" | "PERSON";
  workspace: WorkspaceCtx["workspace"];
  /** Who acts: the AI teammate, or the member who owns a personal token. */
  user: {
    userId: string;
    name: string;
    email: string;
    image: string | null;
    twoFactorEnabled: boolean;
  };
  /** The person's workspace role; agents act as MEMBER. */
  memberRole: WorkspaceRole;
  /** GENERAL (Phase 8) or CODE (D-152): a code agent only ever works inside its own code runs. */
  role: "GENERAL" | "CODE";
  scopes: Set<McpScope>;
  /**
   * Its tools work without a run_token: an agent token with only runless
   * scopes (D-144, D-145), or any personal token (people have no runs).
   */
  runless: boolean;
  /** Empty = every project it can see. */
  projectIds: string[];
}

/**
 * `Authorization: Bearer …` (D-032, D-157): an unrevoked, unexpired token
 * that is either an MCP token whose user is an active AGENT member, or a
 * personal token whose user is an active member who isn't a guest. Anything
 * else is 401.
 */
export async function authenticateMcp(header: string | null): Promise<McpPrincipal | null> {
  const match = header?.match(/^Bearer\s+(\S{20,300})$/i);
  if (!match?.[1]) return null;
  return loadPrincipal({ tokenHash: hashToken(match[1]) }, { touch: true });
}

/**
 * The principal behind a token id, for a signed file link it issued (D-156):
 * the same checks as the bearer token, so revoking the token kills its links.
 */
export async function principalByTokenId(tokenId: string): Promise<McpPrincipal | null> {
  return loadPrincipal({ id: tokenId }, { touch: false });
}

async function loadPrincipal(
  where: { tokenHash: string } | { id: string },
  opts: { touch: boolean },
): Promise<McpPrincipal | null> {
  const token = await db.apiToken.findUnique({
    where,
    select: {
      id: true,
      kind: true,
      scopes: true,
      projectIds: true,
      revokedAt: true,
      expiresAt: true,
      lastUsedAt: true,
      workspace: {
        select: { id: true, slug: true, name: true, timezone: true, weekStartsOn: true },
      },
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
          kind: true,
          twoFactorEnabled: true,
          memberships: { where: { status: "ACTIVE" }, select: { workspaceId: true, role: true } },
          agentProfile: { select: { role: true } },
        },
      },
    },
  });
  if (!token || token.revokedAt) return null;
  if (token.expiresAt && token.expiresAt < new Date()) return null;
  const kind =
    token.kind === "MCP" && token.user.kind === "AGENT"
      ? "AGENT"
      : token.kind === "PERSONAL" && token.user.kind === "HUMAN"
        ? "PERSON"
        : null;
  if (!kind) return null;
  const membership = token.user.memberships.find((m) => m.workspaceId === token.workspace.id);
  if (!membership) return null;
  // Guests can't hold personal tokens; one who became a guest loses them.
  if (kind === "PERSON" && membership.role === "GUEST") return null;
  // At most one write a minute per token.
  if (opts.touch && (!token.lastUsedAt || Date.now() - token.lastUsedAt.getTime() > 60_000))
    await db.apiToken.update({ where: { id: token.id }, data: { lastUsedAt: new Date() } });
  return {
    tokenId: token.id,
    kind,
    workspace: token.workspace,
    user: {
      userId: token.user.id,
      name: token.user.name,
      email: token.user.email,
      image: token.user.image,
      twoFactorEnabled: token.user.twoFactorEnabled ?? false,
    },
    memberRole: kind === "PERSON" ? membership.role : "MEMBER",
    role: (kind === "AGENT" && token.user.agentProfile?.role) || "GENERAL",
    scopes: new Set(token.scopes as McpScope[]),
    runless: kind === "PERSON" || isRunlessTokenScopes(token.scopes),
    projectIds: token.projectIds,
  };
}

export class McpError extends Error {
  constructor(
    readonly code:
      | "invalid_run_token"
      | "run_token_required"
      | "run_not_active"
      | "agent_paused"
      | "missing_scope"
      | "not_found"
      | "forbidden"
      | "invalid_input",
    message?: string,
  ) {
    super(message ?? code);
  }
}

export const runSelect = {
  id: true,
  workspaceId: true,
  agentUserId: true,
  status: true,
  untrusted: true,
  untrustedReasons: true,
  workItemId: true,
  channelId: true,
  triggeredById: true,
  kind: true,
  repositoryId: true,
  branch: true,
  followUpOfId: true,
} as const;

/**
 * The run behind a `run_token`: it must belong to this token's agent and be
 * running (red team 7: a finished run's token is useless). The workspace
 * must not be paused (red team 4).
 */
export async function resolveRun(principal: McpPrincipal, runToken: string) {
  const run = await db.agentRun.findUnique({
    where: { runTokenHash: runTokenHash(runToken) },
    select: runSelect,
  });
  if (
    !run ||
    run.agentUserId !== principal.user.userId ||
    run.workspaceId !== principal.workspace.id
  )
    throw new McpError("invalid_run_token");
  if (run.status !== "RUNNING" && run.status !== "WAITING_FOR_APPROVAL")
    throw new McpError("run_not_active", `This run is ${run.status.toLowerCase()}.`);
  const [ws, profile] = await Promise.all([
    db.workspace.findUniqueOrThrow({
      where: { id: run.workspaceId },
      select: { agentPausedAt: true },
    }),
    db.agentProfile.findUnique({ where: { userId: run.agentUserId }, select: { settings: true } }),
  ]);
  if (ws.agentPausedAt) throw new McpError("agent_paused", "The AI teammate is paused.");
  /** An admin switched approvals off (D-140): nothing this run does waits for a person. */
  return { ...run, skipApprovals: skipsApprovals(profile?.settings) };
}
export type McpRun = Awaited<ReturnType<typeof resolveRun>>;

/**
 * A call without a run_token (D-144, D-145): only a token whose scopes all
 * work outside runs may, so an agent holding a token that can create items or
 * run commands can't read untrusted content outside its run and keep the run
 * untainted (D-033). Pause still stops it (red team 4).
 */
export async function requireRunless(principal: McpPrincipal) {
  if (!principal.runless)
    throw new McpError(
      "run_token_required",
      "This token can create items or run commands, so every call needs the run_token. Working outside a run needs a token with only outside-run scopes.",
    );
  // Pausing the AI teammate doesn't stop people (D-157).
  if (principal.kind === "PERSON") return;
  const ws = await db.workspace.findUniqueOrThrow({
    where: { id: principal.workspace.id },
    select: { agentPausedAt: true },
  });
  if (ws.agentPausedAt) throw new McpError("agent_paused", "The AI teammate is paused.");
}

/**
 * The token's owner as a workspace actor, so MCP calls reuse the normal
 * services and policy. `runId` is null for a call outside a run (D-144,
 * D-145) and always for a person (D-157).
 */
export function mcpCtx(principal: McpPrincipal, runId: string | null): WorkspaceCtx {
  if (principal.kind === "PERSON") {
    const { userId, name, email, image, twoFactorEnabled } = principal.user;
    return {
      actor: { userId, name, email, image, kind: "HUMAN", twoFactorEnabled },
      workspace: principal.workspace,
      role: principal.memberRole,
      // Nothing is approved over MCP, whatever the person may do in the app.
      canApproveAgentActions: false,
      policyActor: {
        userId,
        kind: "HUMAN",
        workspaceRole: principal.memberRole,
        canApproveAgentActions: false,
      },
    };
  }
  return {
    actor: {
      userId: principal.user.userId,
      name: principal.user.name,
      email: principal.user.email,
      image: principal.user.image,
      kind: "AGENT",
      twoFactorEnabled: false,
    },
    workspace: principal.workspace,
    role: "MEMBER",
    canApproveAgentActions: false,
    policyActor: {
      userId: principal.user.userId,
      kind: "AGENT",
      workspaceRole: "MEMBER",
      canApproveAgentActions: false,
    },
    ...(runId ? { agentRunId: runId } : {}),
  };
}

/** One scope, or any one of several (`create_work_item`: write or create, D-156). */
export function requireScope(principal: McpPrincipal, scope: McpScope | readonly McpScope[]) {
  const anyOf: readonly McpScope[] = typeof scope === "string" ? [scope] : scope;
  if (!anyOf.some((s) => principal.scopes.has(s)))
    throw new McpError("missing_scope", `This token lacks the ${anyOf.join(" or ")} scope.`);
}

export function requireProject(principal: McpPrincipal, projectId: string) {
  if (principal.projectIds.length > 0 && !principal.projectIds.includes(projectId))
    throw new McpError("forbidden", "This token isn't allowed in that project.");
}
