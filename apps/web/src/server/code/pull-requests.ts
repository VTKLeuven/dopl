import "server-only";
import type { Prisma, PullRequestState } from "@dopl/db";
import { extractIdentifiers, prStateTarget, type StateGroupName } from "@dopl/shared/domain/code";
import { parseProjectCodeSettings } from "@dopl/shared/schemas/code";
import { formatIdentifier } from "@dopl/shared/schemas/work-item";
import type { BaseMutation } from "../mutation";
import { notify } from "../notifications/notify";
import { changeItemState } from "../services/work-items";

/** A pull request as Dopl keeps it, from a webhook or an agent's report. */
export interface PrData {
  number: number;
  url: string;
  title: string;
  body: string;
  state: PullRequestState;
  draft: boolean;
  headBranch: string;
  headSha: string | null;
  baseBranch: string | null;
  authorLogin: string | null;
  additions?: number | null;
  deletions?: number | null;
  changedFiles?: number | null;
  openedAt?: Date | null;
  mergedAt?: Date | null;
  closedAt?: Date | null;
}

export interface PrRepo {
  id: string;
  fullName: string;
}

const ACTIVE_RUN = ["QUEUED", "RUNNING", "WAITING_FOR_APPROVAL"] as const;

/**
 * Which item and run a pull request belongs to (D-153): the code run that
 * pushed its head branch, else work-item identifiers in its title, body or
 * branch (projects linked to the repository first).
 */
async function findLink(
  m: BaseMutation,
  repo: PrRepo,
  pr: PrData,
): Promise<{ workItemId: string | null; agentRunId: string | null }> {
  const run = await m.tx.agentRun.findFirst({
    where: {
      workspaceId: m.workspaceId,
      repositoryId: repo.id,
      branch: pr.headBranch,
      kind: "CODE",
      followUpOfId: null,
      workItemId: { not: null },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, workItemId: true },
  });
  if (run) return { workItemId: run.workItemId, agentRunId: run.id };
  const refs = extractIdentifiers(`${pr.title}\n${pr.headBranch}\n${pr.body}`).slice(0, 10);
  if (refs.length === 0) return { workItemId: null, agentRunId: null };
  const candidates = await m.tx.workItem.findMany({
    where: {
      workspaceId: m.workspaceId,
      deletedAt: null,
      OR: refs.map((r) => ({
        sequence: r.sequence,
        project: {
          OR: [{ identifier: r.project }, { previousIdentifiers: { has: r.project } }],
        },
      })),
    },
    select: {
      id: true,
      project: {
        select: { repositories: { where: { repositoryId: repo.id }, select: { id: true } } },
      },
    },
  });
  const linked = candidates.find((c) => c.project.repositories.length > 0) ?? candidates[0];
  return { workItemId: linked?.id ?? null, agentRunId: null };
}

export interface RecordResult {
  id: string;
  workItemId: string | null;
  agentRunId: string | null;
  created: boolean;
  /** The item was linked by this call. */
  linkedNow: boolean;
  previous: { state: PullRequestState; draft: boolean } | null;
}

/**
 * Creates or updates Dopl's copy of a pull request, links it to its item,
 * and moves the item along (D-153). Idempotent: GitHub redelivers, and an
 * agent's report and the webhook race.
 */
export async function recordPullRequest(
  m: BaseMutation,
  repo: PrRepo,
  pr: PrData,
  link: { workItemId?: string | null; agentRunId?: string | null } = {},
): Promise<RecordResult> {
  const { tx } = m;
  const existing = await tx.pullRequest.findUnique({
    where: { repositoryId_number: { repositoryId: repo.id, number: pr.number } },
    select: { id: true, state: true, draft: true, workItemId: true, agentRunId: true },
  });
  let workItemId = link.workItemId ?? existing?.workItemId ?? null;
  let agentRunId = link.agentRunId ?? existing?.agentRunId ?? null;
  if (!workItemId) {
    const found = await findLink(m, repo, pr);
    workItemId = found.workItemId;
    agentRunId = agentRunId ?? found.agentRunId;
  }
  const fields = {
    url: pr.url,
    title: pr.title.slice(0, 1000),
    state: pr.state,
    draft: pr.draft,
    headBranch: pr.headBranch,
    headSha: pr.headSha,
    baseBranch: pr.baseBranch,
    authorLogin: pr.authorLogin,
    ...(pr.additions != null ? { additions: pr.additions } : {}),
    ...(pr.deletions != null ? { deletions: pr.deletions } : {}),
    ...(pr.changedFiles != null ? { changedFiles: pr.changedFiles } : {}),
    mergedAt: pr.mergedAt ?? null,
    closedAt: pr.closedAt ?? null,
    workItemId,
    agentRunId,
  };
  const row = existing
    ? await tx.pullRequest.update({
        where: { id: existing.id },
        data: fields,
        select: { id: true },
      })
    : await tx.pullRequest.create({
        data: {
          ...fields,
          workspaceId: m.workspaceId,
          repositoryId: repo.id,
          number: pr.number,
          openedAt: pr.openedAt ?? new Date(),
        },
        select: { id: true },
      });
  const linkedNow = Boolean(workItemId) && existing?.workItemId !== workItemId;
  const result: RecordResult = {
    id: row.id,
    workItemId,
    agentRunId,
    created: !existing,
    linkedNow,
    previous: existing ? { state: existing.state, draft: existing.draft } : null,
  };
  if (!workItemId) return result;

  const item = await tx.workItem.findUniqueOrThrow({
    where: { id: workItemId },
    select: { id: true, projectId: true },
  });
  const meta = {
    number: pr.number,
    url: pr.url,
    repository: repo.fullName,
    title: pr.title.slice(0, 200),
  };
  const activity = (verb: string) =>
    m.activity({
      entityType: "WORK_ITEM",
      entityId: item.id,
      workItemId: item.id,
      projectId: item.projectId,
      verb,
      meta,
    });
  const was = existing?.state;
  if (linkedNow) activity("pr_linked");
  if (pr.state === "MERGED" && was !== "MERGED") {
    if (!linkedNow) activity("pr_merged");
    await syncItemState(m, item.id, row.id, "merged", pr);
  } else if (pr.state === "CLOSED" && was === "OPEN") {
    activity("pr_closed");
  } else if (
    pr.state === "OPEN" &&
    !pr.draft &&
    (linkedNow || was !== "OPEN" || existing?.draft === true)
  ) {
    if (was === "CLOSED") activity("pr_reopened");
    await syncItemState(m, item.id, row.id, "opened", pr);
    await notifyReady(m, item.id, item.projectId, agentRunId, pr, repo);
  }
  m.emit({ topic: `workItem:${item.id}`, type: "pullRequest.updated", payload: { id: row.id } });
  m.emit({
    topic: `project:${item.projectId}`,
    type: "workItem.updated",
    payload: { id: item.id, fields: ["pullRequests"] },
  });
  return result;
}

/** Moves the item when its pull request opens or merges (prStateTarget). */
export async function syncItemState(
  m: BaseMutation,
  workItemId: string,
  pullRequestId: string,
  event: "opened" | "merged",
  pr: Pick<PrData, "draft" | "number">,
) {
  const { tx } = m;
  const item = await tx.workItem.findUniqueOrThrow({
    where: { id: workItemId },
    select: {
      id: true,
      projectId: true,
      parentId: true,
      sequence: true,
      stateId: true,
      stateGroup: true,
      startedAt: true,
      completedAt: true,
      title: true,
      deletedAt: true,
      state: { select: { name: true, group: true } },
      project: { select: { identifier: true, settings: true } },
    },
  });
  if (item.deletedAt) return;
  const [states, otherOpenPrs] = await Promise.all([
    tx.workflowState.findMany({
      where: { projectId: item.projectId },
      orderBy: { sortKey: "asc" },
      select: { id: true, name: true, group: true },
    }),
    tx.pullRequest.count({
      where: { workItemId, state: "OPEN", id: { not: pullRequestId } },
    }),
  ]);
  const settings = parseProjectCodeSettings(item.project.settings);
  const target = prStateTarget({
    event,
    draft: pr.draft,
    item: { stateId: item.stateId, group: item.stateGroup as StateGroupName },
    otherOpenPrs,
    states: states as Array<{ id: string; name: string; group: StateGroupName }>,
    settings,
  });
  if (!target) return;
  const identifier = formatIdentifier(item.project.identifier, item.sequence);
  const data = await changeItemState(m, item, target, identifier, {
    via: "pull_request",
    number: pr.number,
  } satisfies Prisma.InputJsonObject);
  await tx.workItem.update({ where: { id: item.id }, data: { ...data, updatedAt: new Date() } });
  m.emit({
    topic: `project:${item.projectId}`,
    type: "workItem.updated",
    payload: { id: item.id, fields: ["state"] },
  });
}

/**
 * "Ready for review" goes to the people who'll merge it: the project's lead,
 * the agent's owner (their agent, their review), whoever asked for the run,
 * and the item's assignees.
 */
async function notifyReady(
  m: BaseMutation,
  workItemId: string,
  projectId: string,
  agentRunId: string | null,
  pr: PrData,
  repo: PrRepo,
) {
  const { tx } = m;
  const [item, run] = await Promise.all([
    tx.workItem.findUniqueOrThrow({
      where: { id: workItemId },
      select: {
        sequence: true,
        title: true,
        untrusted: true,
        intakeItem: { select: { number: true } },
        project: { select: { identifier: true, leadId: true } },
        assignees: { select: { userId: true, user: { select: { kind: true } } } },
      },
    }),
    agentRunId
      ? tx.agentRun.findUnique({
          where: { id: agentRunId },
          select: {
            triggeredById: true,
            agentUser: { select: { agentProfile: { select: { ownerId: true } } } },
          },
        })
      : null,
  ]);
  const recipients = [
    item.project.leadId,
    run?.agentUser.agentProfile?.ownerId ?? null,
    run?.triggeredById ?? null,
    ...item.assignees.filter((a) => a.user.kind === "HUMAN").map((a) => a.userId),
  ].filter((id): id is string => Boolean(id));
  await notify(m, {
    recipientIds: recipients,
    type: "PULL_REQUEST_READY",
    entityType: "WORK_ITEM",
    entityId: workItemId,
    workItemId,
    projectId,
    groupKey: `workItem:${workItemId}:PULL_REQUEST_READY`,
    data: {
      identifier: formatIdentifier(item.project.identifier, item.sequence, item.intakeItem?.number),
      // A pull request's title is the agent's or a member's; the item's may be outside text.
      title: pr.title.slice(0, 200),
      number: pr.number,
      repository: repo.fullName,
      url: pr.url,
    },
  });
}

/** True when a run is still working on this branch (a follow-up would race it). */
export async function branchBusy(m: BaseMutation, repositoryId: string, branch: string) {
  const n = await m.tx.agentRun.count({
    where: { repositoryId, branch, status: { in: [...ACTIVE_RUN] } },
  });
  return n > 0;
}
