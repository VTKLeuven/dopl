/**
 * Code agents seed (Phase 9): Seppe, the team's shared code agent, and
 * Bram's own; the website repository linked to WEB; and a published
 * "Website bug" form on WEB with auto-fix on. In dev and CI every code agent
 * points at the worker's fake Hermes and gets an MCP token the fake derives
 * from HERMES_FAKE_MCP_TOKEN (`<token>-code-<agent slug>`), so the whole
 * flow (request → run → pull request → review) works without GitHub.
 */
import { createHash } from "node:crypto";
import { keysBetween } from "@dopl/shared/sort-keys";
import type { DbClient } from "../client";

const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** Must match the fake Hermes (apps/worker/src/agent/fake-hermes.ts). */
export const fakeCodeToken = (base: string, agentName: string) =>
  `${base}-code-${agentName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

export const SEED_REPOSITORY = {
  fullName: "VTKLeuven/website",
  defaultBranch: "main",
  description: "vtk.be: the public website",
  settings: {
    setupCommand: "pnpm i",
    testCommand: "pnpm test",
    instructions: "Next.js app. Pages live in src/app; keep copy in Dutch and English in sync.",
  },
};

const doc = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

export async function seedCode(
  db: DbClient,
  opts: { workspaceId: string; ownerEmail: string },
): Promise<{ agents: number; token: boolean; form: boolean }> {
  const { workspaceId } = opts;
  const port = process.env.HERMES_FAKE_PORT;
  const baseUrl = `http://127.0.0.1:${port || "8642"}`;
  const owner = await db.user.findUnique({ where: { email: opts.ownerEmail } });
  const specs = [
    {
      email: "agent+seppe@dopl.invalid",
      name: "Seppe",
      ownerId: null,
      apiKeyEnv: "SEPPE_HERMES_API_KEY",
      instructions: "Shared code agent on the AI server. Prefer small, well-tested fixes.",
    },
    ...(owner
      ? [
          {
            email: "agent+bram@dopl.invalid",
            name: "Bram's agent",
            ownerId: owner.id,
            apiKeyEnv: "BRAM_HERMES_API_KEY",
            instructions: null,
          },
        ]
      : []),
  ];
  const base = process.env.HERMES_FAKE_MCP_TOKEN;
  for (const s of specs) {
    const user = await db.user.upsert({
      where: { email: s.email },
      create: { email: s.email, name: s.name, kind: "AGENT", emailVerified: true },
      update: {},
    });
    await db.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
      create: { workspaceId, userId: user.id, role: "MEMBER", status: "ACTIVE" },
      update: {},
    });
    await db.agentProfile.upsert({
      where: { userId: user.id },
      create: {
        workspaceId,
        userId: user.id,
        role: "CODE",
        ownerId: s.ownerId,
        baseUrl,
        // The fake accepts its own key whatever the env var; real agents each have one.
        apiKeyEnv: port ? "HERMES_API_KEY" : s.apiKeyEnv,
        model: "claude (Claude Code)",
        instructions: s.instructions,
        status: "ACTIVE",
        runTimeoutSec: 3600,
        maxConcurrentRuns: 1,
        settings: {},
      },
      update: port ? { baseUrl, apiKeyEnv: "HERMES_API_KEY" } : {},
    });
    if (base) {
      const token = fakeCodeToken(base, s.name);
      await db.apiToken.upsert({
        where: { tokenHash: hash(token) },
        create: {
          workspaceId,
          userId: user.id,
          kind: "MCP",
          name: "Fake Hermes (dev)",
          tokenPrefix: token.slice(0, 15),
          tokenHash: hash(token),
          scopes: ["work_items:read", "comments:write", "code:report"],
          projectIds: [],
        },
        update: { revokedAt: null, userId: user.id, workspaceId },
      });
    }
  }

  const repo = await db.repository.upsert({
    where: {
      workspaceId_fullNameLower: {
        workspaceId,
        fullNameLower: SEED_REPOSITORY.fullName.toLowerCase(),
      },
    },
    create: {
      ...SEED_REPOSITORY,
      fullNameLower: SEED_REPOSITORY.fullName.toLowerCase(),
      workspaceId,
    },
    update: {},
  });
  const web = await db.project.findFirst({
    where: { workspaceId, identifier: "WEB", deletedAt: null },
    select: { id: true, leadId: true },
  });
  let form = false;
  if (web) {
    await db.projectRepository.upsert({
      where: { projectId_repositoryId: { projectId: web.id, repositoryId: repo.id } },
      create: { workspaceId, projectId: web.id, repositoryId: repo.id, isDefault: true },
      update: {},
    });
    const exists = await db.intakeForm.findUnique({ where: { slug: "website-bug" } });
    if (!exists) {
      const fields = [
        {
          key: "summary",
          label: "What's wrong?",
          type: "SHORT_TEXT" as const,
          required: true,
          target: "TITLE" as const,
          placeholder: "The agenda page shows last year's events",
        },
        {
          key: "details",
          label: "Where and how",
          type: "LONG_TEXT" as const,
          required: true,
          target: "DESCRIPTION" as const,
          placeholder: "Which page, what you did, what you expected",
        },
        {
          key: "page",
          label: "Page address",
          type: "SHORT_TEXT" as const,
          required: false,
          target: "NONE" as const,
          placeholder: "https://vtk.be/…",
        },
      ];
      const keys = keysBetween(null, null, fields.length);
      await db.intakeForm.create({
        data: {
          workspaceId,
          projectId: web.id,
          slug: "website-bug",
          title: "Website bug",
          description: doc(
            "Found something broken on vtk.be? Tell us. A code agent looks at it right away and the team reviews the fix.",
          ),
          isPublished: true,
          settings: {
            successMessage: "Thanks! We're on it; you'll get an email when it's fixed.",
            defaults: { typeId: null, priority: "NONE", labelIds: [] },
            notifyUserIds: [],
            turnstileEnabled: false,
            allowedEmbedOrigins: [],
            maxFileSizeMb: 10,
            maxFiles: 5,
            allowedMimeTypes: [],
            showOnFeedbackPage: true,
            autoFix: { enabled: true, repositoryId: repo.id, dailyLimit: 20 },
          },
          theme: { buttonText: "Report a bug", position: "bottom-right" },
          createdById: web.leadId,
          fields: {
            createMany: {
              data: fields.map((f, i) => ({
                key: f.key,
                label: f.label,
                type: f.type,
                required: f.required,
                placeholder: f.placeholder,
                helpText: null,
                options: [],
                target: f.target,
                sortKey: keys[i]!,
              })),
            },
          },
        },
      });
      form = true;
    }
  }
  return { agents: specs.length, token: Boolean(base), form };
}
