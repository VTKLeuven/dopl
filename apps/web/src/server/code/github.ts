import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { PullRequestChecks } from "@dopl/db";
import { isTrustedReviewer, MAX_PR_FOLLOW_UPS } from "@dopl/shared/domain/code";
import {
  GithubCheckSuiteEventSchema,
  GithubPullRequestEventSchema,
  GithubReviewEventSchema,
  type GithubPull,
} from "@dopl/shared/schemas/code";
import { db } from "../db";
import { withPublicMutation, type BaseMutation } from "../mutation";
import { listCodeAgents, routeForProject } from "./agents";
import { branchBusy, recordPullRequest, type PrData, type PrRepo } from "./pull-requests";
import { queueCodeRun } from "./runs";

/** `X-Hub-Signature-256: sha256=<hex HMAC of the raw body>`, compared in constant time. */
export function verifyGithubSignature(body: string, header: string | null, secret: string) {
  const m = header?.match(/^sha256=([0-9a-f]{64})$/i);
  if (!m) return false;
  const expected = createHmac("sha256", secret).update(body, "utf8").digest();
  const given = Buffer.from(m[1]!, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function signGithubBody(body: string, secret: string) {
  return `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

const SYSTEM = { type: "SYSTEM" as const, userId: null };

function toPrData(pr: GithubPull): PrData {
  const merged = Boolean(pr.merged || pr.merged_at);
  return {
    number: pr.number,
    url: pr.html_url,
    title: pr.title,
    body: pr.body ?? "",
    state: pr.state === "open" ? "OPEN" : merged ? "MERGED" : "CLOSED",
    draft: Boolean(pr.draft),
    headBranch: pr.head.ref,
    headSha: pr.head.sha ?? null,
    baseBranch: pr.base.ref,
    authorLogin: pr.user?.login ?? null,
    additions: pr.additions ?? null,
    deletions: pr.deletions ?? null,
    changedFiles: pr.changed_files ?? null,
    openedAt: pr.created_at ? new Date(pr.created_at) : null,
    mergedAt: pr.merged_at ? new Date(pr.merged_at) : null,
    closedAt: pr.closed_at ? new Date(pr.closed_at) : null,
  };
}

/** The workspaces' copies of a repository (normally one). */
async function reposNamed(fullName: string) {
  return db.repository.findMany({
    where: { fullNameLower: fullName.toLowerCase(), archivedAt: null },
    select: { id: true, fullName: true, workspaceId: true },
  });
}

export type GithubOutcome =
  "ignored" | "unknown_repository" | "recorded" | "follow_up_queued" | "invalid_payload";

/**
 * One webhook delivery (D-153). Dopl listens to `pull_request`,
 * `pull_request_review` and `check_suite`, plus GitHub's `ping`. Everything
 * else is acknowledged and ignored. Each repository's workspace gets its own
 * transaction with a SYSTEM actor.
 */
export async function handleGithubEvent(event: string, payload: unknown): Promise<GithubOutcome> {
  if (event === "pull_request") {
    const parsed = GithubPullRequestEventSchema.safeParse(payload);
    if (!parsed.success) return "invalid_payload";
    const repos = await reposNamed(parsed.data.repository.full_name);
    if (repos.length === 0) return "unknown_repository";
    const data = toPrData(parsed.data.pull_request);
    for (const repo of repos)
      await withPublicMutation(repo.workspaceId, SYSTEM, async (m) => {
        await recordPullRequest(m, repo, data);
        // New commits: the old check results no longer apply.
        if (parsed.data.action === "synchronize")
          await m.tx.pullRequest.update({
            where: { repositoryId_number: { repositoryId: repo.id, number: data.number } },
            data: { checks: "PENDING" },
          });
      });
    return "recorded";
  }

  if (event === "pull_request_review") {
    const parsed = GithubReviewEventSchema.safeParse(payload);
    if (!parsed.success) return "invalid_payload";
    const { review, pull_request: pull, action } = parsed.data;
    if (action !== "submitted") return "ignored";
    const repos = await reposNamed(parsed.data.repository.full_name);
    if (repos.length === 0) return "unknown_repository";
    const state = review.state.toLowerCase();
    let outcome: GithubOutcome = "recorded";
    for (const repo of repos)
      await withPublicMutation(repo.workspaceId, SYSTEM, async (m) => {
        const rec = await recordPullRequest(m, repo, toPrData(pull));
        if (state === "approved" || state === "changes_requested")
          await m.tx.pullRequest.update({
            where: { id: rec.id },
            data: { review: state === "approved" ? "APPROVED" : "CHANGES_REQUESTED" },
          });
        if (state !== "changes_requested" || !isTrustedReviewer(review.author_association)) return;
        const who = review.user?.login ? `@${review.user.login}` : "A reviewer";
        const queued = await followUp(m, repo, rec.id, {
          feedback: [
            `${who} requested changes on the pull request${review.body?.trim() ? ":" : "."}`,
            review.body?.trim() ?? "",
            `Read every review comment (also the inline ones) with \`gh pr view ${pull.number} --comments\` or the GitHub API, address them, run the tests and push to the same branch.`,
          ]
            .filter(Boolean)
            .join("\n\n"),
        });
        if (queued) outcome = "follow_up_queued";
      });
    return outcome;
  }

  if (event === "check_suite") {
    const parsed = GithubCheckSuiteEventSchema.safeParse(payload);
    if (!parsed.success) return "invalid_payload";
    const suite = parsed.data.check_suite;
    if (suite.pull_requests.length === 0) return "ignored";
    const repos = await reposNamed(parsed.data.repository.full_name);
    if (repos.length === 0) return "unknown_repository";
    const action = parsed.data.action;
    const conclusion = (suite.conclusion ?? "").toLowerCase();
    const failed = ["failure", "timed_out", "startup_failure"].includes(conclusion);
    const checks: PullRequestChecks | null =
      action === "completed"
        ? failed
          ? "FAILURE"
          : conclusion === "success" || conclusion === "neutral" || conclusion === "skipped"
            ? "SUCCESS"
            : null
        : action === "requested" || action === "rerequested"
          ? "PENDING"
          : null;
    if (!checks) return "ignored";
    let outcome: GithubOutcome = "recorded";
    for (const repo of repos)
      await withPublicMutation(repo.workspaceId, SYSTEM, async (m) => {
        for (const { number } of suite.pull_requests.slice(0, 10)) {
          const pr = await m.tx.pullRequest.findUnique({
            where: { repositoryId_number: { repositoryId: repo.id, number } },
            select: { id: true, headSha: true, checks: true, workItemId: true, url: true },
          });
          // Only the current head counts; an old suite finishing late changes nothing.
          if (!pr || (pr.headSha && pr.headSha !== suite.head_sha)) continue;
          // One failing suite among several keeps the pull request red.
          if (checks === "SUCCESS" && pr.checks === "FAILURE") continue;
          await m.tx.pullRequest.update({ where: { id: pr.id }, data: { checks } });
          if (pr.workItemId)
            m.emit({
              topic: `workItem:${pr.workItemId}`,
              type: "pullRequest.updated",
              payload: { id: pr.id },
            });
          if (!failed) continue;
          const app = suite.app?.name ? ` (${suite.app.name})` : "";
          const queued = await followUp(m, repo, pr.id, {
            feedback: `The checks${app} failed on ${suite.head_sha.slice(0, 12)}. Find out why with \`gh pr checks ${number}\` and the failing run's log, fix it, run the tests and push to the same branch. If the failure has nothing to do with your change, say so in your final message instead.`,
          });
          if (queued) outcome = "follow_up_queued";
        }
      });
    return outcome;
  }
  return "ignored";
}

/**
 * Starts a follow-up code run on an agent's pull request (D-154): only for
 * pull requests a code run opened, while they're open, when no run is
 * already working on the branch, and at most MAX_PR_FOLLOW_UPS times.
 */
async function followUp(
  m: BaseMutation,
  repo: PrRepo,
  pullRequestId: string,
  input: { feedback: string },
): Promise<boolean> {
  const { tx } = m;
  const pr = await tx.pullRequest.findUniqueOrThrow({
    where: { id: pullRequestId },
    select: {
      id: true,
      number: true,
      url: true,
      state: true,
      headBranch: true,
      followUpCount: true,
      workItemId: true,
      agentRun: {
        select: {
          id: true,
          agentUserId: true,
          branch: true,
          workItem: { select: { projectId: true, deletedAt: true } },
        },
      },
      repository: { select: { id: true, fullName: true, defaultBranch: true, settings: true } },
    },
  });
  const run = pr.agentRun;
  if (!run || !pr.workItemId || pr.state !== "OPEN") return false;
  if (!run.workItem || run.workItem.deletedAt) return false;
  if (pr.followUpCount >= MAX_PR_FOLLOW_UPS) {
    if (pr.followUpCount === MAX_PR_FOLLOW_UPS) {
      // Say it once, then stay quiet: a person takes it from here.
      await tx.pullRequest.update({
        where: { id: pr.id },
        data: { followUpCount: { increment: 1 } },
      });
      m.activity({
        entityType: "WORK_ITEM",
        entityId: pr.workItemId,
        workItemId: pr.workItemId,
        projectId: run.workItem.projectId,
        verb: "pr_follow_ups_exhausted",
        meta: { number: pr.number, url: pr.url, repository: repo.fullName, max: MAX_PR_FOLLOW_UPS },
      });
    }
    return false;
  }
  if (await branchBusy(m, pr.repository.id, pr.headBranch)) return false;
  // The same agent, if it's still active; else whoever the project routes to.
  const agents = await listCodeAgents(tx, m.workspaceId);
  const same = agents.find((a) => a.userId === run.agentUserId && a.status === "ACTIVE");
  const agent = same ?? (await routeForProject(tx, m.workspaceId, run.workItem.projectId))?.agent;
  if (!agent) return false;
  await tx.pullRequest.update({ where: { id: pr.id }, data: { followUpCount: { increment: 1 } } });
  await queueCodeRun(m, {
    agent,
    workItemId: pr.workItemId,
    repository: pr.repository,
    trigger: "PR_FEEDBACK",
    requestedBy: null,
    reason: `Feedback on pull request #${pr.number} (follow-up ${pr.followUpCount + 1} of ${MAX_PR_FOLLOW_UPS})`,
    followUp: {
      runId: run.id,
      branch: pr.headBranch,
      pullRequest: { number: pr.number, url: pr.url },
      feedback: input.feedback,
      feedbackTrusted: true,
    },
  });
  return true;
}
