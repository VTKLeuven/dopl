/**
 * Inputs for code agents (Phase 9): repositories, a project's code settings,
 * code agents, GitHub's webhook payloads (the parts Dopl reads) and the
 * code-only MCP tools. Every boundary parses with these.
 */
import { z } from "zod";
import { isRepoFullName } from "../domain/code";

const command = z.string().trim().max(500).nullable().default(null);

export const RepositorySettingsSchema = z.object({
  /** Run once after cloning, e.g. `pnpm i`. */
  setupCommand: command,
  /** What proves a fix, e.g. `pnpm test`. */
  testCommand: command,
  /** Extra guidance for the agent about this repository. */
  instructions: z.string().trim().max(4000).nullable().default(null),
});
export type RepositorySettings = z.infer<typeof RepositorySettingsSchema>;

/** Lenient read of `Repository.settings`. */
export function parseRepositorySettings(json: unknown): RepositorySettings {
  return RepositorySettingsSchema.safeParse(json ?? {}).data ?? RepositorySettingsSchema.parse({});
}

export const RepositorySchema = z.object({
  id: z.uuid().optional(),
  fullName: z
    .string()
    .trim()
    .transform((v) => v.replace(/^https:\/\/github\.com\//i, "").replace(/\.git$|\/+$/g, ""))
    .refine(isRepoFullName, "Use owner/name, e.g. VTKLeuven/dopl"),
  defaultBranch: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9._/-]+$/),
  description: z.string().trim().max(300).nullable().default(null),
  setupCommand: command,
  testCommand: command,
  instructions: z.string().trim().max(4000).nullable().default(null),
});
export type RepositoryInput = z.input<typeof RepositorySchema>;

/** `Project.settings.code` (D-152, D-153). */
export const ProjectCodeSettingsSchema = z.object({
  /** The code agent that fixes this project's tickets; null = the lead's, else a shared one. */
  agentUserId: z.uuid().nullable().default(null),
  /** Move items along with their pull requests. */
  autoStates: z.boolean().default(true),
  reviewStateId: z.uuid().nullable().default(null),
  doneStateId: z.uuid().nullable().default(null),
});
export type ProjectCodeSettings = z.infer<typeof ProjectCodeSettingsSchema>;

export function parseProjectCodeSettings(projectSettings: unknown): ProjectCodeSettings {
  const code = (projectSettings as { code?: unknown } | null)?.code;
  return (
    ProjectCodeSettingsSchema.safeParse(code ?? {}).data ?? ProjectCodeSettingsSchema.parse({})
  );
}

export const SaveProjectCodeSchema = ProjectCodeSettingsSchema.extend({
  projectId: z.uuid(),
  repositories: z
    .array(z.object({ repositoryId: z.uuid(), isDefault: z.boolean() }))
    .max(20)
    .refine((r) => r.filter((x) => x.isDefault).length <= 1, "One default repository")
    .refine((r) => new Set(r.map((x) => x.repositoryId)).size === r.length, "Listed twice"),
});

export const CodeAgentSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(80),
  /** The member whose server and Claude account it runs on; null = shared (Seppe). */
  ownerId: z.uuid().nullable(),
  baseUrl: z.url().max(300),
  apiKeyEnv: z
    .string()
    .trim()
    .regex(/^[A-Z][A-Z0-9_]{1,63}$/),
  model: z.string().trim().max(120).nullable().default(null),
  instructions: z.string().max(8000).nullable().default(null),
  runTimeoutSec: z
    .number()
    .int()
    .min(300)
    .max(6 * 3600),
  /** Concurrent code runs on its server (each in its own container). */
  maxConcurrentRuns: z.number().int().min(1).max(4),
});
export type CodeAgentInput = z.input<typeof CodeAgentSchema>;

export const CodeAgentStatusSchema = z.object({
  id: z.uuid(),
  status: z.enum(["ACTIVE", "DISABLED"]),
});

export const CodeTokenSchema = z.object({
  agentId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  expiresInDays: z.number().int().min(1).max(3650).nullable(),
});

/** "Fix with code agent" on an item, or a re-run. */
export const StartCodeRunSchema = z.object({
  workItemId: z.uuid(),
  agentUserId: z.uuid().nullable().default(null),
  repositoryId: z.uuid().nullable().default(null),
  /** Asking about an untrusted item needs this explicit confirmation (D-033). */
  confirmUntrusted: z.boolean().default(false),
});

/* ───────────────────────── GitHub webhooks (D-153) ───────────────────────── */

const ghRepo = z.object({
  full_name: z.string().max(200),
});

const ghPull = z.object({
  number: z.number().int().positive(),
  html_url: z.string().max(500),
  title: z.string().max(1000),
  body: z.string().max(65_536).nullable().optional(),
  state: z.enum(["open", "closed"]),
  draft: z.boolean().optional(),
  merged: z.boolean().nullable().optional(),
  merged_at: z.string().nullable().optional(),
  closed_at: z.string().nullable().optional(),
  created_at: z.string().optional(),
  additions: z.number().int().optional(),
  deletions: z.number().int().optional(),
  changed_files: z.number().int().optional(),
  user: z
    .object({ login: z.string().max(100) })
    .nullable()
    .optional(),
  head: z.object({ ref: z.string().max(255), sha: z.string().max(64).optional() }),
  base: z.object({ ref: z.string().max(255) }),
});
export type GithubPull = z.infer<typeof ghPull>;

export const GithubPullRequestEventSchema = z.object({
  action: z.string().max(60),
  pull_request: ghPull,
  repository: ghRepo,
});

export const GithubReviewEventSchema = z.object({
  action: z.string().max(60),
  review: z.object({
    state: z.string().max(40),
    body: z.string().max(65_536).nullable().optional(),
    author_association: z.string().max(40).optional(),
    user: z
      .object({ login: z.string().max(100) })
      .nullable()
      .optional(),
    html_url: z.string().max(500).optional(),
  }),
  pull_request: ghPull,
  repository: ghRepo,
});

export const GithubCheckSuiteEventSchema = z.object({
  action: z.string().max(60),
  check_suite: z.object({
    head_branch: z.string().max(255).nullable().optional(),
    head_sha: z.string().max(64),
    status: z.string().max(40).nullable().optional(),
    conclusion: z.string().max(40).nullable().optional(),
    pull_requests: z.array(z.object({ number: z.number().int().positive() })).default([]),
    app: z
      .object({ name: z.string().max(200) })
      .nullable()
      .optional(),
  }),
  repository: ghRepo,
});
