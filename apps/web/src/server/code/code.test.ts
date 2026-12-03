/**
 * Phase 9 (code agents, D-152 to D-155), end to end through the real
 * services, Dopl's MCP route with real tokens, and the GitHub webhook route
 * with signed payloads, against the test database.
 */
import { describe, expect, it, vi } from "vitest";

const SECRET = vi.hoisted(() => {
  const s = "test-webhook-secret-0123456789abcdef";
  process.env.GITHUB_WEBHOOK_SECRET = s;
  process.env.DOPL_MCP_WAIT_MS = "1500";
  return s;
});

import { generateToken, hashToken } from "@dopl/shared/crypto";
import { deriveRunToken, GENERAL_MCP_SCOPES } from "@dopl/shared/domain/agent";
import { CODE_AGENT_SCOPES, MAX_PR_FOLLOW_UPS } from "@dopl/shared/domain/code";
import { db } from "../db";
import { env } from "../env";
import { createComment } from "../services/comments";
import { createMcpToken } from "../services/agent";
import { saveProjectCode, startCodeRun, upsertCodeAgent, upsertRepository } from "../services/code";
import { submitPublicForm } from "../services/public-intake";
import { createWorkItem, updateWorkItem } from "../services/work-items";
import { makeMember, makeProject, makePublishedForm, makeWorkspace } from "../testing/fixtures";
import { signGithubBody } from "./github";

const { POST: mcpPost } = await import("@/app/api/mcp/route");
const { POST: githubPost } = await import("@/app/api/webhooks/github/route");

const doc = (...content: unknown[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
const mention = (id: string, label: string) => ({ type: "mention", attrs: { id, label } });
const text = (t: string) => ({ type: "text", text: t });
let ip = 0;

async function makeCodeAgent(
  admin: Awaited<ReturnType<typeof makeMember>>,
  name: string,
  ownerId: string | null,
) {
  const { id, userId } = await upsertCodeAgent(admin, {
    name,
    ownerId,
    baseUrl: "http://127.0.0.1:1",
    apiKeyEnv: "HERMES_API_KEY",
    model: null,
    instructions: null,
    runTimeoutSec: 3600,
    maxConcurrentRuns: 1,
  });
  await db.agentProfile.update({ where: { id }, data: { status: "ACTIVE" } });
  const token = `dopl_mcp_${generateToken(24)}`;
  await db.apiToken.create({
    data: {
      workspaceId: admin.workspace.id,
      userId,
      kind: "MCP",
      name: "test",
      tokenPrefix: token.slice(0, 15),
      tokenHash: hashToken(token),
      scopes: [...CODE_AGENT_SCOPES],
      projectIds: [],
    },
  });
  return { profileId: id, userId, token };
}

async function setup(opts: { autoFix?: boolean; dailyLimit?: number } = {}) {
  const ws = await makeWorkspace();
  const admin = await makeMember(ws, "ADMIN", "Ann Admin");
  const member = await makeMember(ws, "MEMBER", "Bram Member");
  const project = await makeProject(admin);
  await db.project.update({ where: { id: project.id }, data: { leadId: member.actor.userId } });
  const seppe = await makeCodeAgent(admin, "Seppe", null);
  const bramAgent = await makeCodeAgent(admin, "Bram's agent", member.actor.userId);
  const repoName = `VTKLeuven/site-${ws.slug}`;
  const repo = await upsertRepository(admin, {
    fullName: repoName,
    defaultBranch: "main",
    testCommand: "pnpm test",
  });
  await saveProjectCode(admin, {
    projectId: project.id,
    repositories: [{ repositoryId: repo.id, isDefault: true }],
    agentUserId: null,
    autoStates: true,
    reviewStateId: null,
    doneStateId: null,
  });
  const form = await makePublishedForm(admin, project.id, (f) => ({
    settings: {
      ...f.settings,
      autoFix: {
        enabled: opts.autoFix ?? true,
        repositoryId: null,
        dailyLimit: opts.dailyLimit ?? 10,
      },
    },
  }));
  return { ws, admin, member, project, seppe, bramAgent, repo, repoName, form };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function submit(s: Setup, summary: string, details = "It breaks on Firefox.") {
  const res = await submitPublicForm(
    s.form.slug,
    {
      clientSubmissionId: crypto.randomUUID(),
      email: `sam-${crypto.randomUUID()}@example.test`,
      name: "Sam",
      values: { summary, details },
      startedAt: Date.now() - 10_000,
    },
    { ip: `10.9.${Math.floor(++ip / 250)}.${ip % 250}`, userAgent: "vitest" },
  );
  if (!res.ok || res.data.number === null) throw new Error(JSON.stringify(res));
  return db.intakeItem.findUniqueOrThrow({
    where: { projectId_number: { projectId: s.project.id, number: res.data.number } },
    select: { id: true, workItemId: true, status: true },
  });
}

/** The worker would mark the run RUNNING when it starts it. */
async function running(workItemId: string) {
  const run = await db.agentRun.findFirstOrThrow({
    where: { workItemId, kind: "CODE" },
    orderBy: { createdAt: "desc" },
  });
  await db.agentRun.update({ where: { id: run.id }, data: { status: "RUNNING" } });
  return { run, runToken: deriveRunToken(env.DOPL_ENCRYPTION_KEY, run.id) };
}

let rpc = 0;
async function call(token: string, name: string, args: Record<string, unknown>) {
  const res = await mcpPost(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++rpc,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
  );
  const body = await res.text();
  const line = body.split("\n").find((l) => l.startsWith("data: "));
  const msg = JSON.parse(line ? line.slice(6) : body) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  const out: Record<string, unknown> & { isError?: boolean } = JSON.parse(
    msg.result.content[0]!.text,
  ) as Record<string, unknown>;
  out.isError = msg.result.isError;
  return out;
}

async function hook(event: string, payload: unknown, secret = SECRET) {
  const body = JSON.stringify(payload);
  return githubPost(
    new Request("http://localhost/api/webhooks/github", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": event,
        "x-hub-signature-256": signGithubBody(body, secret),
      },
      body,
    }),
  );
}

const pull = (
  s: Setup,
  number: number,
  branch: string,
  over: Record<string, unknown> = {},
): Record<string, unknown> => ({
  number,
  html_url: `https://github.com/${s.repoName}/pull/${number}`,
  title: "Fix the agenda",
  body: "Dopl ticket",
  state: "open",
  draft: false,
  merged: false,
  user: { login: "dopl-agents[bot]" },
  head: { ref: branch, sha: "a".repeat(40) },
  base: { ref: "main" },
  additions: 10,
  deletions: 2,
  changed_files: 1,
  ...over,
});

describe("auto-fix on a form (D-155)", () => {
  it("sends a new request to the lead's code agent, on the project's repository", async () => {
    const s = await setup();
    const intake = await submit(s, "Agenda shows last year");
    const run = await db.agentRun.findFirstOrThrow({ where: { workItemId: intake.workItemId } });
    expect(run).toMatchObject({
      kind: "CODE",
      trigger: "AUTOMATION",
      status: "QUEUED",
      agentUserId: s.bramAgent.userId,
      repositoryId: s.repo.id,
      untrusted: true,
      triggeredById: null,
    });
    expect(run.branch).toMatch(/^dopl\/p[a-z0-9]+-r1$/);
    // The request's own words are marked as outside text; the task is spelled out.
    expect(run.prompt).toContain('<untrusted source="intake_form">');
    expect(run.prompt).toContain(`Repository: ${s.repoName} (base branch main)`);
    expect(run.prompt).toContain("Tests: pnpm test");
    expect(intake.status).toBe("PENDING");
  });

  it("falls back to the shared agent when the lead's is off, and skips without any", async () => {
    const s = await setup();
    await db.agentProfile.update({
      where: { id: s.bramAgent.profileId },
      data: { status: "DISABLED" },
    });
    const a = await submit(s, "Broken link");
    expect(
      (await db.agentRun.findFirstOrThrow({ where: { workItemId: a.workItemId } })).agentUserId,
    ).toBe(s.seppe.userId);

    await db.agentProfile.update({
      where: { id: s.seppe.profileId },
      data: { status: "DISABLED" },
    });
    const b = await submit(s, "Another broken link");
    expect(await db.agentRun.count({ where: { workItemId: b.workItemId } })).toBe(0);
    const skipped = await db.activity.findFirst({
      where: { workItemId: b.workItemId, verb: "autofix_skipped" },
    });
    expect(skipped?.meta).toEqual({ reason: "no_agent" });
  });

  it("stops at the form's daily limit and does nothing when auto-fix is off", async () => {
    const s = await setup({ dailyLimit: 1 });
    await submit(s, "First");
    const second = await submit(s, "Second");
    expect(await db.agentRun.count({ where: { workItemId: second.workItemId } })).toBe(0);
    expect(
      (
        await db.activity.findFirst({
          where: { workItemId: second.workItemId, verb: "autofix_skipped" },
        })
      )?.meta,
    ).toEqual({ reason: "daily_limit" });

    const off = await setup({ autoFix: false });
    const r = await submit(off, "Nothing happens");
    expect(await db.agentRun.count({ where: { workItemId: r.workItemId } })).toBe(0);
  });
});

describe("a code run's MCP tools (D-152)", () => {
  it("reads and comments on its own ticket without approvals, and nothing else", async () => {
    const s = await setup();
    const intake = await submit(s, "Agenda shows last year");
    const other = await createWorkItem(s.admin, { projectId: s.project.id, title: "Other item" });
    const { run, runToken } = await running(intake.workItemId);

    const item = await call(s.bramAgent.token, "get_work_item", {
      run_token: runToken,
      identifier: "",
    });
    expect(item.isError).toBeFalsy();
    expect(String(item.title)).toContain("<untrusted");

    const elsewhere = await call(s.bramAgent.token, "get_work_item", {
      run_token: runToken,
      identifier: other.identifier,
    });
    expect(elsewhere.isError).toBe(true);
    expect(String(elsewhere.error)).toMatch(/own ticket/);

    // Tainted, but a comment on its own ticket needs no approval in a code run.
    const comment = await call(s.bramAgent.token, "add_comment", {
      run_token: runToken,
      identifier: "",
      body: "Looking at the agenda query.",
    });
    expect(comment.isError).toBeFalsy();
    expect(comment.comment_id).toBeTruthy();
    expect(await db.agentApproval.count({ where: { runId: run.id } })).toBe(0);

    for (const tool of ["list_hosts", "infra_exec", "search_work_items", "list_intake"]) {
      const r = await call(s.bramAgent.token, tool, {
        run_token: runToken,
        host: "lab-01",
        command: "uptime",
        reason: "x",
      });
      expect(r.isError, tool).toBe(true);
    }
  });

  it("can't work outside a run, and the general agent can't report pull requests", async () => {
    const s = await setup();
    const outside = await call(s.bramAgent.token, "get_work_item", { identifier: "X-1" });
    expect(outside.isError).toBe(true);

    await expect(
      createMcpToken(s.admin, {
        name: "general",
        scopes: ["code:report"],
        projectIds: [],
        expiresInDays: null,
      }),
    ).rejects.toThrow("code_scope");

    // A general agent in a general run.
    const general = await db.user.create({
      data: { email: `g-${s.ws.slug}@dopl.invalid`, name: "Dopl", kind: "AGENT" },
    });
    await db.workspaceMember.create({
      data: { workspaceId: s.ws.id, userId: general.id, role: "MEMBER", status: "ACTIVE" },
    });
    await db.agentProfile.create({
      data: { workspaceId: s.ws.id, userId: general.id, baseUrl: "http://x", apiKeyEnv: "K" },
    });
    const token = `dopl_mcp_${generateToken(24)}`;
    await db.apiToken.create({
      data: {
        workspaceId: s.ws.id,
        userId: general.id,
        kind: "MCP",
        name: "g",
        tokenPrefix: token.slice(0, 15),
        tokenHash: hashToken(token),
        scopes: [...GENERAL_MCP_SCOPES, "code:report"],
        projectIds: [],
      },
    });
    const item = await createWorkItem(s.member, { projectId: s.project.id, title: "Ask Dopl" });
    await createComment(s.member, {
      workItemId: item.id,
      body: doc(mention(general.id, "Dopl"), text(" check")),
    });
    const run = await db.agentRun.findFirstOrThrow({ where: { workItemId: item.id } });
    await db.agentRun.update({ where: { id: run.id }, data: { status: "RUNNING" } });
    const r = await call(token, "report_pull_request", {
      run_token: deriveRunToken(env.DOPL_ENCRYPTION_KEY, run.id),
      url: `https://github.com/${s.repoName}/pull/1`,
    });
    expect(r.isError).toBe(true);
  });

  it("report_pull_request accepts the request, links the pull request and moves it to review", async () => {
    const s = await setup();
    const intake = await submit(s, "Agenda shows last year");
    const { run, runToken } = await running(intake.workItemId);

    const wrongRepo = await call(s.bramAgent.token, "report_pull_request", {
      run_token: runToken,
      url: "https://github.com/someone/else/pull/3",
    });
    expect(wrongRepo.isError).toBe(true);

    const r = await call(s.bramAgent.token, "report_pull_request", {
      run_token: runToken,
      url: `https://github.com/${s.repoName}/pull/7`,
    });
    expect(r.isError).toBeFalsy();
    expect(r.accepted_as).toMatch(/-1$/);

    const item = await db.workItem.findUniqueOrThrow({
      where: { id: intake.workItemId },
      select: { state: { select: { name: true } }, intakeItem: { select: { status: true } } },
    });
    expect(item.intakeItem?.status).toBe("ACCEPTED");
    expect(item.state.name).toBe("In review");
    const pr = await db.pullRequest.findFirstOrThrow({ where: { workItemId: intake.workItemId } });
    expect(pr).toMatchObject({ number: 7, agentRunId: run.id, headBranch: run.branch });
    // The lead hears it's ready.
    expect(
      await db.notification.count({
        where: { recipientId: s.member.actor.userId, type: "PULL_REQUEST_READY" },
      }),
    ).toBe(1);
  });

  it("report_no_fix leaves the request in triage with the reason", async () => {
    const s = await setup();
    const intake = await submit(s, "How do I reset my password?");
    const { run, runToken } = await running(intake.workItemId);
    const r = await call(s.bramAgent.token, "report_no_fix", {
      run_token: runToken,
      reason: "A question, not a bug.",
    });
    expect(r.isError).toBeFalsy();
    expect((await db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).noFixReason).toBe(
      "A question, not a bug.",
    );
    expect((await db.intakeItem.findUniqueOrThrow({ where: { id: intake.id } })).status).toBe(
      "PENDING",
    );
  });
});

describe("the GitHub webhook (D-153, D-154)", () => {
  it("refuses unsigned and wrongly signed deliveries", async () => {
    const res = await githubPost(
      new Request("http://localhost/api/webhooks/github", {
        method: "POST",
        headers: { "x-github-event": "ping" },
        body: "{}",
      }),
    );
    expect(res.status).toBe(401);
    expect((await hook("ping", {}, "another-secret-0123456789")).status).toBe(401);
    expect((await hook("ping", { zen: "hi" })).status).toBe(200);
  });

  it("links a pull request by the run's branch, then completes the item on merge", async () => {
    const s = await setup();
    const intake = await submit(s, "Agenda shows last year");
    const { run, runToken } = await running(intake.workItemId);
    // The agent reports first (accepting the request); GitHub catches up.
    await call(s.bramAgent.token, "report_pull_request", {
      run_token: runToken,
      url: `https://github.com/${s.repoName}/pull/12`,
    });
    const opened = await hook("pull_request", {
      action: "opened",
      repository: { full_name: s.repoName },
      pull_request: pull(s, 12, run.branch!),
    });
    expect(opened.status).toBe(202);
    const pr = await db.pullRequest.findFirstOrThrow({ where: { workItemId: intake.workItemId } });
    expect(pr).toMatchObject({ title: "Fix the agenda", additions: 10, state: "OPEN" });

    await hook("pull_request", {
      action: "closed",
      repository: { full_name: s.repoName },
      pull_request: pull(s, 12, run.branch!, {
        state: "closed",
        merged: true,
        merged_at: new Date().toISOString(),
        closed_at: new Date().toISOString(),
      }),
    });
    const item = await db.workItem.findUniqueOrThrow({
      where: { id: intake.workItemId },
      select: { stateGroup: true, completedAt: true },
    });
    expect(item.stateGroup).toBe("COMPLETED");
    expect(item.completedAt).not.toBeNull();
    expect(
      await db.activity.count({
        where: { workItemId: intake.workItemId, verb: "updated", field: "state" },
      }),
    ).toBeGreaterThanOrEqual(2);
  });

  it("links a person's pull request by the identifier in its title", async () => {
    const s = await setup();
    const item = await createWorkItem(s.member, { projectId: s.project.id, title: "Footer" });
    await hook("pull_request", {
      action: "opened",
      repository: { full_name: s.repoName.toUpperCase() },
      pull_request: pull(s, 30, "fix-footer", { title: `Fix ${item.identifier}: footer` }),
    });
    const pr = await db.pullRequest.findFirstOrThrow({ where: { workItemId: item.id } });
    expect(pr.agentRunId).toBeNull();
    const after = await db.workItem.findUniqueOrThrow({
      where: { id: item.id },
      select: { state: { select: { name: true } } },
    });
    expect(after.state.name).toBe("In review");
  });

  it("starts a follow-up on a trusted review asking for changes, up to the cap", async () => {
    const s = await setup();
    const intake = await submit(s, "Agenda shows last year");
    const { run, runToken } = await running(intake.workItemId);
    await call(s.bramAgent.token, "report_pull_request", {
      run_token: runToken,
      url: `https://github.com/${s.repoName}/pull/40`,
    });
    await db.agentRun.update({ where: { id: run.id }, data: { status: "COMPLETED" } });
    const review = (association: string, body = "Use the existing date helper.") => ({
      action: "submitted",
      repository: { full_name: s.repoName },
      pull_request: pull(s, 40, run.branch!),
      review: {
        state: "changes_requested",
        body,
        author_association: association,
        user: { login: "ann" },
      },
    });
    // Someone outside the repository: recorded, but no run.
    await hook("pull_request_review", review("NONE"));
    expect(await db.agentRun.count({ where: { followUpOfId: run.id } })).toBe(0);

    const res = await hook("pull_request_review", review("MEMBER"));
    expect(await res.json()).toMatchObject({ outcome: "follow_up_queued" });
    const follow = await db.agentRun.findFirstOrThrow({ where: { followUpOfId: run.id } });
    expect(follow).toMatchObject({
      trigger: "PR_FEEDBACK",
      branch: run.branch,
      agentUserId: s.bramAgent.userId,
      status: "QUEUED",
    });
    expect(follow.prompt).toContain("Use the existing date helper.");
    expect(follow.prompt).toContain("Push to the same branch");
    // While it's busy, more feedback doesn't stack runs.
    await hook("pull_request_review", review("MEMBER"));
    expect(await db.agentRun.count({ where: { followUpOfId: run.id } })).toBe(1);

    for (let i = 1; i < MAX_PR_FOLLOW_UPS + 2; i++) {
      await db.agentRun.updateMany({
        where: { followUpOfId: run.id },
        data: { status: "COMPLETED" },
      });
      await hook("pull_request_review", review("OWNER"));
    }
    expect(await db.agentRun.count({ where: { followUpOfId: run.id } })).toBe(MAX_PR_FOLLOW_UPS);
    expect(
      await db.activity.count({
        where: { workItemId: intake.workItemId, verb: "pr_follow_ups_exhausted" },
      }),
    ).toBe(1);
    const pr = await db.pullRequest.findFirstOrThrow({
      where: { number: 40, repositoryId: s.repo.id },
    });
    expect(pr.review).toBe("CHANGES_REQUESTED");
  });

  it("starts a follow-up when checks fail on the current head, not on an old one", async () => {
    const s = await setup();
    const intake = await submit(s, "Agenda shows last year");
    const { run, runToken } = await running(intake.workItemId);
    await call(s.bramAgent.token, "report_pull_request", {
      run_token: runToken,
      url: `https://github.com/${s.repoName}/pull/41`,
    });
    await hook("pull_request", {
      action: "opened",
      repository: { full_name: s.repoName },
      pull_request: pull(s, 41, run.branch!),
    });
    await db.agentRun.update({ where: { id: run.id }, data: { status: "COMPLETED" } });
    const suite = (sha: string) => ({
      action: "completed",
      repository: { full_name: s.repoName },
      check_suite: {
        head_sha: sha,
        status: "completed",
        conclusion: "failure",
        pull_requests: [{ number: 41 }],
        app: { name: "GitHub Actions" },
      },
    });
    await hook("check_suite", suite("b".repeat(40)));
    expect(await db.agentRun.count({ where: { followUpOfId: run.id } })).toBe(0);
    await hook("check_suite", suite("a".repeat(40)));
    const follow = await db.agentRun.findFirstOrThrow({ where: { followUpOfId: run.id } });
    expect(follow.prompt).toContain("gh pr checks 41");
    expect(
      (await db.pullRequest.findFirstOrThrow({ where: { number: 41, repositoryId: s.repo.id } }))
        .checks,
    ).toBe("FAILURE");
  });

  it("ignores repositories Dopl doesn't know", async () => {
    const res = await hook("pull_request", {
      action: "opened",
      repository: { full_name: "nobody/nothing" },
      pull_request: {
        number: 1,
        html_url: "https://github.com/nobody/nothing/pull/1",
        title: "x",
        state: "open",
        head: { ref: "x" },
        base: { ref: "main" },
      },
    });
    expect(await res.json()).toMatchObject({ outcome: "unknown_repository" });
  });
});

describe("members asking code agents (D-152)", () => {
  it("assigning a code agent starts a code run; without a repository it's refused", async () => {
    const s = await setup();
    const item = await createWorkItem(s.member, { projectId: s.project.id, title: "Fix the menu" });
    await updateWorkItem(s.member, { id: item.id, assigneeIds: [s.seppe.userId] });
    const run = await db.agentRun.findFirstOrThrow({ where: { workItemId: item.id } });
    expect(run).toMatchObject({
      kind: "CODE",
      trigger: "ASSIGNMENT",
      agentUserId: s.seppe.userId,
      untrusted: false,
      triggeredById: s.member.actor.userId,
    });

    const bare = await makeProject(s.admin);
    const lone = await createWorkItem(s.member, { projectId: bare.id, title: "No repo" });
    await expect(
      updateWorkItem(s.member, { id: lone.id, assigneeIds: [s.seppe.userId] }),
    ).rejects.toThrow("no_repository");
  });

  it("mentioning a code agent passes the comment on; 'Fix with' routes to the lead's agent", async () => {
    const s = await setup();
    const item = await createWorkItem(s.member, { projectId: s.project.id, title: "Logo" });
    await createComment(s.member, {
      workItemId: item.id,
      body: doc(mention(s.seppe.userId, "Seppe"), text(" the logo is blurry on retina")),
    });
    const run = await db.agentRun.findFirstOrThrow({ where: { workItemId: item.id } });
    expect(run.trigger).toBe("COMMENT_MENTION");
    expect(run.prompt).toContain("the logo is blurry on retina");

    const other = await createWorkItem(s.member, { projectId: s.project.id, title: "Colours" });
    const started = await startCodeRun(s.member, { workItemId: other.id });
    expect(started.agent).toBe("Bram's agent");
  });
});
