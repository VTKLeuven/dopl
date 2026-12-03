import { describe, expect, it } from "vitest";
import { isRunlessTokenScopes } from "./agent";
import {
  codeBranchName,
  extractIdentifiers,
  isCodeAgentScopes,
  isRepoFullName,
  isSafeBranchName,
  isTrustedReviewer,
  looksRateLimited,
  parsePullRequestUrl,
  prStateTarget,
  routeCodeAgent,
  slugify,
  type CodeAgentLike,
  type PrStateSettings,
  type StateLike,
} from "./code";

describe("branches", () => {
  it("slugifies titles to ASCII words within the limit", () => {
    expect(slugify("Login page shows a blank screen!")).toBe("login-page-shows-a-blank-screen");
    expect(slugify("Café – déjà vu")).toBe("cafe-deja-vu");
    expect(slugify("a".repeat(60))).toBe("a".repeat(40));
    expect(slugify("one two three four five six seven eight nine", 20)).toBe("one-two-three-four");
    expect(slugify("!!!")).toBe("");
  });

  it("names branches after the identifier and title", () => {
    expect(codeBranchName("HELP-R12", "Login page shows a blank screen")).toBe(
      "dopl/help-r12-login-page-shows-a-blank-screen",
    );
    expect(codeBranchName("INFRA-7", "")).toBe("dopl/infra-7");
    expect(isSafeBranchName(codeBranchName("HELP-R12", "Ünïcödé?? & `rm -rf`"))).toBe(true);
  });

  it("refuses branch names git would choke on", () => {
    expect(isSafeBranchName("dopl/help-r1")).toBe(true);
    for (const bad of ["../x", "a..b", "/a", "a/", "a b", "a;rm", "x.lock", "a//b", ""])
      expect(isSafeBranchName(bad)).toBe(false);
  });
});

describe("GitHub", () => {
  it("parses pull request URLs on github.com only", () => {
    expect(parsePullRequestUrl("https://github.com/VTKLeuven/dopl/pull/42")).toEqual({
      fullName: "VTKLeuven/dopl",
      number: 42,
    });
    expect(parsePullRequestUrl("https://github.com/VTKLeuven/dopl/pull/42/")).not.toBeNull();
    expect(parsePullRequestUrl("http://github.com/a/b/pull/1")).toBeNull();
    expect(parsePullRequestUrl("https://evil.com/a/b/pull/1")).toBeNull();
    expect(parsePullRequestUrl("https://github.com/a/b/issues/1")).toBeNull();
    expect(parsePullRequestUrl("https://github.com/a/b/pull/1/files")).toBeNull();
    expect(parsePullRequestUrl("not a url")).toBeNull();
  });

  it("validates owner/name", () => {
    expect(isRepoFullName("VTKLeuven/dopl")).toBe(true);
    expect(isRepoFullName("a/b.c_d-e")).toBe(true);
    expect(isRepoFullName("dopl")).toBe(false);
    expect(isRepoFullName("a/b/c")).toBe(false);
    expect(isRepoFullName("a/b.git")).toBe(false);
    expect(isRepoFullName("-a/b")).toBe(false);
  });

  it("finds work-item identifiers but not request numbers", () => {
    expect(extractIdentifiers("Fixes INFRA-42 and #web-7; see INFRA-42")).toEqual([
      { project: "INFRA", sequence: 42 },
      { project: "WEB", sequence: 7 },
    ]);
    expect(extractIdentifiers("dopl/infra-42-fix-login")).toEqual([
      { project: "INFRA", sequence: 42 },
    ]);
    expect(extractIdentifiers("dopl/help-r12-login")).toEqual([]);
    expect(extractIdentifiers("UTF-8 and SHA-256")).toEqual([
      { project: "UTF", sequence: 8 },
      { project: "SHA", sequence: 256 },
    ]);
  });

  it("trusts reviews only from the repository's own people", () => {
    expect(isTrustedReviewer("MEMBER")).toBe(true);
    expect(isTrustedReviewer("owner")).toBe(true);
    expect(isTrustedReviewer("COLLABORATOR")).toBe(true);
    expect(isTrustedReviewer("CONTRIBUTOR")).toBe(false);
    expect(isTrustedReviewer("NONE")).toBe(false);
    expect(isTrustedReviewer(undefined)).toBe(false);
  });
});

describe("scopes", () => {
  it("accepts only code scopes for code agents, with code:report", () => {
    expect(isCodeAgentScopes(["work_items:read", "comments:write", "code:report"])).toBe(true);
    expect(isCodeAgentScopes(["code:report"])).toBe(true);
    expect(isCodeAgentScopes(["work_items:read"])).toBe(false);
    expect(isCodeAgentScopes(["code:report", "infra:exec"])).toBe(false);
    expect(isCodeAgentScopes(["code:report", "email_threads:read_assigned"])).toBe(false);
    expect(isCodeAgentScopes([])).toBe(false);
  });

  it("never lets a code token work outside a run", () => {
    expect(isRunlessTokenScopes(["work_items:read", "comments:write", "code:report"])).toBe(false);
  });
});

describe("routing", () => {
  const ann: CodeAgentLike = { userId: "agent-ann", ownerId: "ann", status: "ACTIVE" };
  const bram: CodeAgentLike = { userId: "agent-bram", ownerId: "bram", status: "ACTIVE" };
  const seppe: CodeAgentLike = { userId: "seppe", ownerId: null, status: "ACTIVE" };
  const agents = [ann, bram, seppe];

  it("prefers the requested agent, then the project's, then the lead's", () => {
    expect(routeCodeAgent({ agents, requestedUserId: "agent-bram", leadId: "ann" })).toEqual({
      userId: "agent-bram",
      reason: "requested",
    });
    expect(routeCodeAgent({ agents, projectAgentUserId: "seppe", leadId: "ann" })).toEqual({
      userId: "seppe",
      reason: "project",
    });
    expect(routeCodeAgent({ agents, leadId: "bram" })).toEqual({
      userId: "agent-bram",
      reason: "lead",
    });
  });

  it("falls back to the shared agent when the lead has none or theirs is off", () => {
    expect(routeCodeAgent({ agents, leadId: "chloe" })).toEqual({
      userId: "seppe",
      reason: "shared",
    });
    expect(
      routeCodeAgent({
        agents: [{ ...ann, status: "DISABLED" }, seppe],
        leadId: "ann",
        projectAgentUserId: "agent-ann",
      }),
    ).toEqual({ userId: "seppe", reason: "shared" });
  });

  it("uses any active agent without a shared one, and none when all are off", () => {
    expect(routeCodeAgent({ agents: [bram], leadId: null })).toEqual({
      userId: "agent-bram",
      reason: "any",
    });
    expect(routeCodeAgent({ agents: [{ ...seppe, status: "PAUSED" }] })).toBeNull();
    expect(routeCodeAgent({ agents: [] })).toBeNull();
  });
});

describe("rate limits", () => {
  it("recognises quota errors", () => {
    expect(looksRateLimited("Claude usage limit reached; resets at 18:00")).toBe(true);
    expect(looksRateLimited("HTTP 429 Too Many Requests")).toBe(true);
    expect(looksRateLimited("rate_limit_error")).toBe(true);
    expect(looksRateLimited("tests failed")).toBe(false);
    expect(looksRateLimited(null)).toBe(false);
  });
});

describe("item states follow pull requests", () => {
  const states: StateLike[] = [
    { id: "triage", name: "Triage", group: "TRIAGE" },
    { id: "backlog", name: "Backlog", group: "BACKLOG" },
    { id: "todo", name: "Todo", group: "UNSTARTED" },
    { id: "doing", name: "In progress", group: "STARTED" },
    { id: "review", name: "In review", group: "STARTED" },
    { id: "done", name: "Done", group: "COMPLETED" },
    { id: "cancelled", name: "Cancelled", group: "CANCELLED" },
  ];
  const settings: PrStateSettings = { autoStates: true, reviewStateId: null, doneStateId: null };
  const base = { draft: false, otherOpenPrs: 0, states, settings };

  it("moves to review when a ready pull request opens", () => {
    expect(
      prStateTarget({ ...base, event: "opened", item: { stateId: "todo", group: "UNSTARTED" } })
        ?.id,
    ).toBe("review");
    expect(
      prStateTarget({ ...base, event: "opened", item: { stateId: "doing", group: "STARTED" } })?.id,
    ).toBe("review");
  });

  it("leaves drafts, items already there and projects without a review state alone", () => {
    const item = { stateId: "todo", group: "UNSTARTED" as const };
    expect(prStateTarget({ ...base, event: "opened", draft: true, item })).toBeNull();
    expect(
      prStateTarget({ ...base, event: "opened", item: { stateId: "review", group: "STARTED" } }),
    ).toBeNull();
    expect(
      prStateTarget({
        ...base,
        states: states.filter((s) => s.id !== "review"),
        event: "opened",
        item,
      }),
    ).toBeNull();
  });

  it("honours the chosen states", () => {
    const chosen = { autoStates: true, reviewStateId: "doing", doneStateId: "done" };
    expect(
      prStateTarget({
        ...base,
        settings: chosen,
        event: "opened",
        item: { stateId: "todo", group: "UNSTARTED" },
      })?.id,
    ).toBe("doing");
  });

  it("completes on the last merge only", () => {
    const item = { stateId: "review", group: "STARTED" as const };
    expect(prStateTarget({ ...base, event: "merged", item })?.id).toBe("done");
    expect(prStateTarget({ ...base, event: "merged", otherOpenPrs: 1, item })).toBeNull();
  });

  it("never moves triage, done or cancelled items, closed pull requests, or with autoStates off", () => {
    expect(
      prStateTarget({ ...base, event: "opened", item: { stateId: "triage", group: "TRIAGE" } }),
    ).toBeNull();
    expect(
      prStateTarget({ ...base, event: "merged", item: { stateId: "done", group: "COMPLETED" } }),
    ).toBeNull();
    expect(
      prStateTarget({
        ...base,
        event: "merged",
        item: { stateId: "cancelled", group: "CANCELLED" },
      }),
    ).toBeNull();
    expect(
      prStateTarget({ ...base, event: "closed", item: { stateId: "review", group: "STARTED" } }),
    ).toBeNull();
    expect(
      prStateTarget({
        ...base,
        settings: { ...settings, autoStates: false },
        event: "merged",
        item: { stateId: "review", group: "STARTED" },
      }),
    ).toBeNull();
  });
});
