import "server-only";
import type { AgentRunTrigger, Prisma, TransactionClient } from "@dopl/db";
import { deriveRunToken, runTokenHash } from "@dopl/shared/domain/agent";
import { codeBranchName } from "@dopl/shared/domain/code";
import { uuidv7 } from "@dopl/shared/ids";
import { parseRepositorySettings } from "@dopl/shared/schemas/code";
import { formatIdentifier } from "@dopl/shared/schemas/work-item";
import { emitRun } from "../agent/runs";
import { env } from "../env";
import { enqueue } from "../jobs";
import type { BaseMutation } from "../mutation";
import { readAnswers } from "../queries/intake";
import type { CodeAgent, RunRepository } from "./agents";

/** Characters of the ticket sent with a code run; the agent reads the repository itself. */
const TICKET_BUDGET = 30_000;

const untrustedBlock = (source: string, text: string) =>
  `<untrusted source="${source}">\n${text.replaceAll("</untrusted>", "")}\n</untrusted>`;

/** `HELP-12`, or `HELP-R7` for a request still in triage (it has no number yet). */
export function branchIdentifier(project: string, sequence: number | null, intake: number | null) {
  return sequence != null ? `${project}-${sequence}` : `${project}-R${intake ?? 0}`;
}

export interface CodeRunInput {
  agent: Pick<CodeAgent, "userId" | "status">;
  workItemId: string;
  repository: RunRepository;
  trigger: AgentRunTrigger;
  /** The member who asked; null for automation and pull-request feedback. */
  requestedBy: { userId: string; name: string } | null;
  /** Why it runs, in a line: "Auto-fix on the form “IT support”". */
  reason: string;
  /** A member's extra words (a mention), trusted. */
  request?: string | null;
  /** The run this one follows up on, and the feedback that started it. */
  followUp?: {
    runId: string;
    branch: string;
    pullRequest: { number: number; url: string };
    feedback: string;
    /** Review text from GitHub is the reviewer's, not the team's own app. */
    feedbackTrusted: boolean;
  } | null;
}

/**
 * Builds a code run's prompt (the ticket, the repository, the task) and
 * queues it (D-152). Works in any mutation: a member's, a public form's
 * (auto-fix, D-155) or the GitHub webhook's (follow-ups, D-154).
 *
 * The ticket's own text goes in wrapped in <untrusted> when it came from
 * outside the team, and the run starts tainted. That's expected for code
 * runs: their safety comes from what a code agent can't do (no servers, no
 * mail, no other items, no merging), not from approvals.
 */
export async function queueCodeRun(m: BaseMutation, input: CodeRunInput) {
  const { tx } = m;
  const item = await tx.workItem.findUniqueOrThrow({
    where: { id: input.workItemId },
    select: {
      id: true,
      sequence: true,
      title: true,
      descriptionText: true,
      untrusted: true,
      origin: true,
      priority: true,
      project: { select: { identifier: true, name: true } },
      intakeItem: {
        select: {
          number: true,
          submission: {
            select: { values: true, fieldSnapshot: true, form: { select: { title: true } } },
          },
        },
      },
      attachments: {
        where: { status: "READY", deletedAt: null },
        select: { filename: true },
        take: 20,
      },
    },
  });
  const workspace = await tx.workspace.findUniqueOrThrow({
    where: { id: m.workspaceId },
    select: { agentPausedAt: true },
  });

  const identifier = formatIdentifier(
    item.project.identifier,
    item.sequence,
    item.intakeItem?.number,
  );
  const branch =
    input.followUp?.branch ??
    codeBranchName(
      branchIdentifier(item.project.identifier, item.sequence, item.intakeItem?.number ?? null),
      item.untrusted ? "" : item.title,
    );
  const repo = parseRepositorySettings(input.repository.settings);
  const source = item.origin.toLowerCase();
  const text = (t: string) => (item.untrusted ? untrustedBlock(source, t) : t);

  const parts: string[] = [];
  parts.push(`Ticket ${identifier} in ${item.project.name}: ${text(item.title)}`);
  parts.push(`Why you're running: ${input.reason}`);
  if (input.request?.trim()) parts.push(`What they asked:\n${input.request.trim()}`);
  parts.push(
    [
      `Repository: ${input.repository.fullName} (base branch ${input.repository.defaultBranch})`,
      `Branch to push: ${branch}`,
      repo.setupCommand ? `Setup: ${repo.setupCommand}` : null,
      repo.testCommand ? `Tests: ${repo.testCommand}` : null,
      repo.instructions ? `About this repository:\n${repo.instructions}` : null,
    ]
      .filter(Boolean)
      .join("\n"),
  );
  if (input.followUp) {
    const fb = input.followUp;
    parts.push(
      `This follows up on pull request #${fb.pullRequest.number} (${fb.pullRequest.url}). Push to the same branch; don't open a new pull request.\n` +
        (fb.feedbackTrusted ? fb.feedback : untrustedBlock("github", fb.feedback)),
    );
  }
  let budget = TICKET_BUDGET - parts.join("\n\n").length;
  if (item.descriptionText) {
    const d = item.descriptionText.slice(0, Math.max(0, budget));
    parts.push(`Description:\n${text(d)}`);
    budget -= d.length;
  }
  const submission = item.intakeItem?.submission ?? null;
  if (submission && budget > 0) {
    const answers = readAnswers(submission.fieldSnapshot, submission.values)
      .filter((a) => a.value !== null && a.value !== "")
      .map((a) => `- ${a.label}: ${Array.isArray(a.value) ? a.value.join(", ") : String(a.value)}`)
      .join("\n")
      .slice(0, budget);
    if (answers)
      parts.push(
        `Form answers (${submission.form.title}):\n${untrustedBlock("intake_form", answers)}`,
      );
  }
  if (item.attachments.length)
    parts.push(
      `Attachments in Dopl (not sent; ask the team if you need one): ${item.attachments
        .map((a) => a.filename)
        .join(", ")}`,
    );
  // Recent comments by the team: often the best hint where to look.
  const comments = await tx.comment.findMany({
    where: { workItemId: item.id, deletedAt: null, authorContactId: null, author: { isNot: null } },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: {
      bodyText: true,
      author: {
        select: {
          name: true,
          memberships: {
            where: { workspaceId: m.workspaceId, status: "ACTIVE" },
            select: { role: true },
            take: 1,
          },
        },
      },
    },
  });
  const team = comments
    .reverse()
    .filter((c) => c.author && c.author.memberships[0]?.role !== "GUEST")
    .map((c) => `- ${c.author!.name}: ${c.bodyText.slice(0, 1500)}`);
  if (team.length) parts.push(`Comments by the team:\n${team.join("\n")}`);

  const untrusted =
    item.untrusted ||
    Boolean(submission) ||
    (input.followUp ? !input.followUp.feedbackTrusted : false);
  const reasons = untrusted
    ? [
        ...(item.untrusted || submission ? [`work_item:${identifier}`] : []),
        ...(input.followUp && !input.followUp.feedbackTrusted ? ["github_feedback"] : []),
      ]
    : [];

  const id = uuidv7();
  const blocked = workspace.agentPausedAt
    ? "agent_paused"
    : input.agent.status !== "ACTIVE"
      ? "agent_unavailable"
      : null;
  const run = await tx.agentRun.create({
    data: {
      id,
      workspaceId: m.workspaceId,
      agentUserId: input.agent.userId,
      triggeredById: input.requestedBy?.userId ?? null,
      trigger: input.trigger,
      kind: "CODE",
      status: blocked ? "CANCELLED" : "QUEUED",
      cancelReason: blocked,
      finishedAt: blocked ? new Date() : null,
      prompt: parts.join("\n\n"),
      context: {
        parts: [{ kind: "work_item", id: item.id, trusted: !item.untrusted }],
        repository: input.repository.fullName,
      } as Prisma.InputJsonValue,
      untrusted: reasons.length > 0,
      untrustedReasons: reasons,
      taintedAt: reasons.length > 0 ? new Date() : null,
      runTokenHash: runTokenHash(deriveRunToken(env.DOPL_ENCRYPTION_KEY, id)),
      workItemId: item.id,
      repositoryId: input.repository.id,
      branch,
      followUpOfId: input.followUp?.runId ?? null,
    },
    select: { id: true, status: true, branch: true },
  });
  if (!blocked) await enqueue(tx, "agent.run", { runId: run.id }, { singletonKey: run.id });
  emitRun(m, { id: run.id, workItemId: item.id }, "agentRun.created");
  return run;
}

/** Code runs a form started today (Europe/Brussels midnight), for its daily limit (D-155). */
export async function autoFixRunsToday(tx: TransactionClient, workspaceId: string, formId: string) {
  const now = new Date();
  const local = new Date(now.toLocaleString("en-US", { timeZone: "Europe/Brussels" }));
  const midnight = new Date(
    now.getTime() -
      (local.getHours() * 3600 + local.getMinutes() * 60 + local.getSeconds()) * 1000 -
      now.getMilliseconds(),
  );
  return tx.agentRun.count({
    where: {
      workspaceId,
      kind: "CODE",
      trigger: "AUTOMATION",
      createdAt: { gte: midnight },
      workItem: { intakeItem: { is: { formId } } },
    },
  });
}
