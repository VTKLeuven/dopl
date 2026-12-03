import "server-only";
import type { AgentRunTrigger } from "@dopl/db";
import { canAskAgent } from "@dopl/shared/policy";
import { ConflictError } from "../action-result";
import type { Mutation } from "../mutation";
import { codeAgentsAmong, resolveRepository, type CodeAgent } from "./agents";
import { queueCodeRun } from "./runs";

/**
 * A code agent among newly added assignees or mentions, if a member added it
 * (D-152). Untrusted items (intake, email) need the same explicit
 * confirmation as the general agent (D-033); the UI asks and retries.
 */
export async function codeAgentAmong(
  m: Mutation,
  userIds: string[],
  opts: { untrusted: boolean; confirmed: boolean | undefined },
): Promise<CodeAgent | null> {
  if (userIds.length === 0 || !canAskAgent(m.ctx.policyActor)) return null;
  const [agent] = await codeAgentsAmong(m.tx, m.ctx.workspace.id, userIds);
  if (!agent) return null;
  if (opts.untrusted && !opts.confirmed) throw new ConflictError("agent_untrusted");
  return agent;
}

/**
 * A member asked a code agent to fix an item (assignment, mention, "Fix with
 * code agent"): queue a code run on the project's repository. Without one
 * there's nothing to fix in, and the member is told so.
 */
export async function startMemberCodeRun(
  m: Mutation,
  input: {
    agent: CodeAgent;
    workItemId: string;
    projectId: string;
    trigger: AgentRunTrigger;
    request?: string | null;
    repositoryId?: string | null;
  },
) {
  const repository = await resolveRepository(m.tx, input.projectId, input.repositoryId);
  if (!repository) throw new ConflictError("no_repository");
  return queueCodeRun(m, {
    agent: input.agent,
    workItemId: input.workItemId,
    repository,
    trigger: input.trigger,
    requestedBy: { userId: m.ctx.actor.userId, name: m.ctx.actor.name },
    reason:
      input.trigger === "ASSIGNMENT"
        ? `${m.ctx.actor.name} assigned you this ticket.`
        : input.trigger === "COMMENT_MENTION"
          ? `${m.ctx.actor.name} mentioned you on this ticket.`
          : `${m.ctx.actor.name} asked you to fix this ticket.`,
    request: input.request ?? null,
  });
}
