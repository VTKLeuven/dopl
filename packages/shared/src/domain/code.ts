/**
 * Code agents (Phase 9, D-152 to D-155) as pure functions: which agent fixes
 * a ticket, what its branch is called, how GitHub's pull requests are linked
 * back to work items, and where an item moves when its pull request does.
 * Shared by the web app (webhook, MCP tools, routing) and the worker (run
 * instructions).
 */

/** Scopes a code agent's MCP token may hold, and the only ones (D-152). */
export const CODE_AGENT_SCOPES = ["work_items:read", "comments:write", "code:report"] as const;

/** True when every scope is one a code agent may hold. */
export function isCodeAgentScopes(scopes: readonly string[]): boolean {
  return (
    scopes.length > 0 &&
    scopes.every((s) => (CODE_AGENT_SCOPES as readonly string[]).includes(s)) &&
    scopes.includes("code:report")
  );
}

/** How many follow-up runs (review feedback, red checks) one pull request may start (D-154). */
export const MAX_PR_FOLLOW_UPS = 3;

/** Auto-fix runs per form per day unless the form says otherwise (D-155). */
export const DEFAULT_AUTOFIX_DAILY_LIMIT = 10;

/* ───────────────────────── branches ───────────────────────── */

/** Lowercase ASCII words joined by dashes, at most `max` characters, cut at a word. */
export function slugify(text: string, max = 40): string {
  const words = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  let out = "";
  for (const w of words) {
    const next = out ? `${out}-${w}` : w;
    if (next.length > max) break;
    out = next;
  }
  return out || words[0]?.slice(0, max) || "";
}

/**
 * The branch a code run pushes to: `dopl/<identifier>-<title words>`, e.g.
 * `dopl/help-r12-login-page-shows-blank-screen`. The run stores it, so a
 * pull request is linked by its head branch even after the request is
 * accepted and gets a new identifier.
 */
export function codeBranchName(identifier: string, title: string): string {
  const slug = slugify(title, 40);
  return `dopl/${identifier.toLowerCase()}${slug ? `-${slug}` : ""}`;
}

/** A branch name git and GitHub both accept, kept to what Dopl itself would produce. */
export function isSafeBranchName(branch: string): boolean {
  return (
    /^[A-Za-z0-9._/-]{1,200}$/.test(branch) &&
    !branch.includes("..") &&
    !branch.startsWith("/") &&
    !branch.endsWith("/") &&
    !branch.endsWith(".lock") &&
    !branch.includes("//")
  );
}

/* ───────────────────────── GitHub ───────────────────────── */

const FULL_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

export function isRepoFullName(v: string): boolean {
  return FULL_NAME.test(v) && !v.endsWith(".git");
}

/** `https://github.com/<owner>/<repo>/pull/<n>` → its parts, or null. */
export function parsePullRequestUrl(url: string): { fullName: string; number: number } | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname.toLowerCase() !== "github.com") return null;
  const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/pull\/(\d{1,9})\/?$/);
  if (!m) return null;
  const fullName = `${m[1]}/${m[2]}`;
  if (!isRepoFullName(fullName)) return null;
  return { fullName, number: Number(m[3]) };
}

/**
 * Work-item references in a pull request's title, body or branch: `INFRA-42`,
 * `#INFRA-42`, `Fixes infra-42`, `dopl/infra-42-…`. Request numbers
 * (`HELP-R12`) are left out; those are linked through the run's branch.
 */
export function extractIdentifiers(text: string): Array<{ project: string; sequence: number }> {
  const seen = new Set<string>();
  const out: Array<{ project: string; sequence: number }> = [];
  for (const m of text.matchAll(
    /(?:^|[^A-Za-z0-9])([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,9})(?![A-Za-z0-9])/g,
  )) {
    const project = (m[1] ?? "").toUpperCase();
    const sequence = Number(m[2]);
    const key = `${project}-${sequence}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ project, sequence });
  }
  return out;
}

/** GitHub's author_association values that belong to the repository's own people. */
const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/**
 * Review feedback starts a follow-up run only when it comes from someone
 * with a stake in the repository (D-154): anyone can comment on a public
 * pull request, and that text would otherwise steer the agent.
 */
export function isTrustedReviewer(association: string | null | undefined): boolean {
  return TRUSTED_ASSOCIATIONS.has((association ?? "").toUpperCase());
}

/* ───────────────────────── routing ───────────────────────── */

export interface CodeAgentLike {
  userId: string;
  ownerId: string | null;
  status: "ACTIVE" | "PAUSED" | "DISABLED";
}

export type RouteReason = "project" | "lead" | "shared" | "any" | "requested";

/**
 * Which code agent fixes a ticket (D-152):
 * 1. the one asked for (an assignment), if it's active;
 * 2. the project's chosen agent, if it's active;
 * 3. the agent of the project's lead (their server, their Claude account);
 * 4. a shared agent (no owner, like Seppe);
 * 5. any active code agent.
 * A paused or disabled agent is skipped, so work falls through to the shared one.
 */
export function routeCodeAgent(input: {
  agents: readonly CodeAgentLike[];
  requestedUserId?: string | null;
  projectAgentUserId?: string | null;
  leadId?: string | null;
}): { userId: string; reason: RouteReason } | null {
  const active = input.agents.filter((a) => a.status === "ACTIVE");
  const byId = (id: string | null | undefined) =>
    id ? active.find((a) => a.userId === id) : undefined;
  const requested = byId(input.requestedUserId);
  if (requested) return { userId: requested.userId, reason: "requested" };
  const chosen = byId(input.projectAgentUserId);
  if (chosen) return { userId: chosen.userId, reason: "project" };
  const lead = input.leadId ? active.find((a) => a.ownerId === input.leadId) : undefined;
  if (lead) return { userId: lead.userId, reason: "lead" };
  const shared = active.find((a) => a.ownerId === null);
  if (shared) return { userId: shared.userId, reason: "shared" };
  const any = active[0];
  return any ? { userId: any.userId, reason: "any" } : null;
}

/** A runtime error that means "this account is out of quota for now" (D-155). */
export function looksRateLimited(error: string | null | undefined): boolean {
  return /rate.?limit|usage limit|quota|too many requests|\b429\b|limit reached|overloaded/i.test(
    error ?? "",
  );
}

/* ───────────────────────── item states ───────────────────────── */

export type StateGroupName =
  "TRIAGE" | "BACKLOG" | "UNSTARTED" | "STARTED" | "COMPLETED" | "CANCELLED";

export interface StateLike {
  id: string;
  name: string;
  group: StateGroupName;
}

export interface PrStateSettings {
  /** Move items along with their pull requests at all. */
  autoStates: boolean;
  /** Where an item goes when its pull request opens; null = a started state named like "review". */
  reviewStateId: string | null;
  /** Where it goes when the last open pull request is merged; null = the first completed state. */
  doneStateId: string | null;
}

/** The state "in review" means for a project: the chosen one, else a started state called "…review…", else none. */
export function reviewState(states: readonly StateLike[], settings: PrStateSettings) {
  const chosen = settings.reviewStateId
    ? states.find((s) => s.id === settings.reviewStateId && s.group !== "TRIAGE")
    : undefined;
  return chosen ?? states.find((s) => s.group === "STARTED" && /review/i.test(s.name)) ?? null;
}

export function doneState(states: readonly StateLike[], settings: PrStateSettings) {
  const chosen = settings.doneStateId
    ? states.find((s) => s.id === settings.doneStateId && s.group === "COMPLETED")
    : undefined;
  return chosen ?? states.find((s) => s.group === "COMPLETED") ?? null;
}

/**
 * Where a work item moves when one of its pull requests changes (D-153).
 * Items only move forward and never out of triage (accepting a request is
 * its own step), and a closed-unmerged pull request moves nothing.
 *
 * - opened / ready for review → the review state (if the item isn't done)
 * - merged, and no other pull request of the item is still open → done
 */
export function prStateTarget(input: {
  event: "opened" | "merged" | "closed";
  draft: boolean;
  item: { stateId: string; group: StateGroupName };
  otherOpenPrs: number;
  states: readonly StateLike[];
  settings: PrStateSettings;
}): StateLike | null {
  const { item, settings } = input;
  if (!settings.autoStates) return null;
  if (item.group === "TRIAGE" || item.group === "COMPLETED" || item.group === "CANCELLED")
    return null;
  if (input.event === "opened") {
    if (input.draft) return null;
    const target = reviewState(input.states, settings);
    if (!target || target.id === item.stateId) return null;
    return target;
  }
  if (input.event === "merged") {
    if (input.otherOpenPrs > 0) return null;
    const target = doneState(input.states, settings);
    return target && target.id !== item.stateId ? target : null;
  }
  return null;
}
