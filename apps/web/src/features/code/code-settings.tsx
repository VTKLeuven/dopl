"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Copy, FolderGit2, KeyRound, Pencil, PlugZap, Plus } from "lucide-react";
import type { CodeSettings } from "@/server/queries/code";
import type { ConnectionCheck } from "@/server/services/agent";
import {
  archiveRepositoryAction,
  checkCodeAgentAction,
  createCodeTokenAction,
  revokeCodeTokenAction,
  setCodeAgentStatusAction,
  upsertCodeAgentAction,
  upsertRepositoryAction,
} from "@/server/actions/code";
import { cn } from "@/lib/cn";
import { useRelativeTime } from "@/lib/use-relative-time";
import { AgentAvatar } from "@/components/ui/avatar";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SettingsSection } from "@/components/settings/section";
import { ProjectBadge } from "@/components/shell/project-badge";
import { Field, selectClass } from "@/features/agent/settings/agent-settings";

type Agent = CodeSettings["agents"][number];
type Repo = CodeSettings["repositories"][number];

/** Settings → Code agents (Phase 9, D-152/D-153): agents, repositories, the GitHub webhook. */
export function CodeSettingsView({ ws, settings }: { ws: string; settings: CodeSettings }) {
  return (
    <>
      <AgentsSection ws={ws} settings={settings} />
      <RepositoriesSection ws={ws} repositories={settings.repositories} />
      <WebhookSection settings={settings} />
    </>
  );
}

function useErrorText() {
  const t = useTranslations("codeSettings.errors");
  return (res: { error: string; message?: string }) => {
    const known = [
      "duplicate",
      "invalid_owner",
      "invalid_repository",
      "invalid_agent",
      "invalid_state",
    ] as const;
    const m = res.message as (typeof known)[number] | undefined;
    return m && known.includes(m) ? t(m) : t("generic");
  };
}

/* ───────────────────────────── Agents ───────────────────────────── */

function AgentsSection({ ws, settings }: { ws: string; settings: CodeSettings }) {
  const t = useTranslations("codeSettings.agents");
  const [editing, setEditing] = useState<Agent | "new" | null>(null);
  return (
    <SettingsSection title={t("title")} description={t("intro")}>
      {settings.agents.length === 0 ? (
        <EmptyState
          icon={<FolderGit2 />}
          title={t("emptyTitle")}
          description={t("emptyBody")}
          action={
            <Button
              variant="primary"
              onClick={() => setEditing("new")}
              data-testid="add-code-agent"
            >
              <Plus />
              {t("add")}
            </Button>
          }
        />
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {settings.agents.map((a) => (
              <AgentCard
                key={a.id}
                ws={ws}
                agent={a}
                mcpUrl={settings.mcpUrl}
                onEdit={() => setEditing(a)}
              />
            ))}
          </ul>
          <Button
            variant="secondary"
            className="self-start"
            onClick={() => setEditing("new")}
            data-testid="add-code-agent"
          >
            <Plus />
            {t("add")}
          </Button>
        </>
      )}
      {editing ? (
        <AgentDialog
          ws={ws}
          agent={editing === "new" ? null : editing}
          members={settings.members}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </SettingsSection>
  );
}

function AgentCard({
  ws,
  agent,
  mcpUrl,
  onEdit,
}: {
  ws: string;
  agent: Agent;
  mcpUrl: string;
  onEdit: () => void;
}) {
  const t = useTranslations("codeSettings.agents");
  const tc = useTranslations("agentSettings.check");
  const relative = useRelativeTime();
  const router = useRouter();
  const errorText = useErrorText();
  const [check, setCheck] = useState<ConnectionCheck | null>(agent.lastCheck);
  const [checking, startCheck] = useTransition();
  const [created, setCreated] = useState<string | null>(null);
  const [minting, startMint] = useTransition();
  const active = agent.status === "ACTIVE";
  const live = agent.tokens.filter((x) => !x.revokedAt);

  return (
    <li
      className="flex flex-col gap-3 rounded-card border border-border p-3"
      data-testid="code-agent"
    >
      <div className="flex items-center gap-3">
        <AgentAvatar size="lg" name={agent.name} image={agent.image} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium text-fg">{agent.name}</span>
          <span className="truncate text-small text-fg-muted">
            {agent.ownerName ? t("ownedBy", { name: agent.ownerName }) : t("shared")}
            {" · "}
            {t("runs30d", {
              total: agent.runs30d.total,
              completed: agent.runs30d.completed,
              failed: agent.runs30d.failed,
            })}
          </span>
          <span className="truncate font-mono text-caption text-fg-muted">
            {agent.baseUrl} · {agent.apiKeyEnv}
          </span>
        </div>
        <Button variant="ghost" size="icon" aria-label={t("edit")} onClick={onEdit}>
          <Pencil />
        </Button>
        <Switch
          checked={active}
          aria-label={t("enabled")}
          onCheckedChange={async (on) => {
            const res = await setCodeAgentStatusAction(ws, {
              id: agent.id,
              status: on ? "ACTIVE" : "DISABLED",
            });
            if (res.ok) router.refresh();
            else toast.error(errorText(res));
          }}
        />
      </div>

      {check ? (
        <Banner
          tone={check.ok ? "success" : "danger"}
          title={check.ok ? tc("ok", { model: check.model ?? "?" }) : tc("failed")}
        >
          <span suppressHydrationWarning>
            {check.error === "worker_timeout" ? tc("workerTimeout") : (check.error ?? "")}
            {check.error ? " · " : ""}
            {relative(check.at)}
          </span>
        </Banner>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <span className="text-small font-medium text-fg-secondary">{t("tokens")}</span>
        {live.length === 0 ? (
          <p className="text-small text-fg-muted">{t("noTokens")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-control border border-border">
            {live.map((tok) => (
              <li key={tok.id} className="flex items-center gap-2 px-2.5 py-1.5">
                <KeyRound className="size-4 shrink-0 text-icon" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-small" suppressHydrationWarning>
                  <span className="font-medium text-fg">{tok.name}</span>
                  <span className="text-fg-muted">
                    {" · "}
                    <span className="font-mono">{tok.tokenPrefix}…</span>
                    {" · "}
                    {tok.lastUsedAt
                      ? t("lastUsed", { when: relative(tok.lastUsedAt) })
                      : t("neverUsed")}
                  </span>
                </span>
                <Button
                  variant="danger-ghost"
                  size="xs"
                  onClick={async () => {
                    const res = await revokeCodeTokenAction(ws, tok.id);
                    if (res.ok) router.refresh();
                    else toast.error(errorText(res));
                  }}
                >
                  {t("revoke")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          loading={minting}
          onClick={() =>
            startMint(async () => {
              const res = await createCodeTokenAction(ws, {
                agentId: agent.id,
                name: "Hermes",
                expiresInDays: null,
              });
              if (res.ok) {
                setCreated(res.data.token);
                router.refresh();
              } else toast.error(errorText(res));
            })
          }
        >
          <KeyRound />
          {t("createToken")}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          loading={checking}
          onClick={() =>
            startCheck(async () => {
              const res = await checkCodeAgentAction(ws, agent.id);
              if (res.ok) setCheck(res.data);
              else toast.error(errorText(res));
            })
          }
        >
          <PlugZap />
          {t("check")}
        </Button>
      </div>

      <details className="rounded-control border border-border bg-surface-muted px-3 py-2">
        <summary className="cursor-pointer text-small font-medium text-fg-secondary">
          {t("hermesConfig")}
        </summary>
        <pre className="mt-2 overflow-x-auto font-mono text-caption text-fg-secondary">{`# ~/.hermes/profiles/code/config.yaml  (${agent.name})
mcp_servers:
  dopl:
    url: "${mcpUrl}"
    headers:
      Authorization: "Bearer <code token>"
    timeout: 900
# Terminal tools on, in a sandbox: the agent clones,
# runs Claude Code headless, pushes, and opens the PR.
terminal:
  backend: docker
approvals:
  mode: off   # no infra here; the PR review is the gate`}</pre>
      </details>

      <Dialog open={Boolean(created)} onOpenChange={(o) => (o ? null : setCreated(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("tokenCreatedTitle")}</DialogTitle>
            <DialogDescription>{t("tokenCreatedBody")}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="flex items-center gap-2">
              <Input
                readOnly
                value={created ?? ""}
                className="font-mono"
                data-testid="new-code-token"
              />
              <Button
                variant="secondary"
                size="icon"
                aria-label={t("copy")}
                onClick={async () => {
                  await navigator.clipboard.writeText(created ?? "");
                  toast(t("copied"));
                }}
              >
                <Copy />
              </Button>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="primary" onClick={() => setCreated(null)}>
              {t("done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}

function AgentDialog({
  ws,
  agent,
  members,
  onClose,
}: {
  ws: string;
  agent: Agent | null;
  members: CodeSettings["members"];
  onClose: () => void;
}) {
  const t = useTranslations("codeSettings.agents");
  const router = useRouter();
  const errorText = useErrorText();
  const [form, setForm] = useState({
    name: agent?.name ?? "",
    ownerId: agent?.ownerId ?? "",
    baseUrl: agent?.baseUrl ?? "http://",
    apiKeyEnv: agent?.apiKeyEnv ?? "",
    model: agent?.model ?? "",
    instructions: agent?.instructions ?? "",
    runTimeoutMin: Math.round((agent?.runTimeoutSec ?? 3600) / 60),
    maxConcurrentRuns: agent?.maxConcurrentRuns ?? 1,
  });
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [pending, start] = useTransition();
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  return (
    <Dialog open onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{agent ? t("editTitle", { name: agent.name }) : t("add")}</DialogTitle>
          <DialogDescription>{t("dialogHint")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="ca-name" label={t("name")} error={errors.name}>
              <Input
                id="ca-name"
                value={form.name}
                placeholder="Seppe"
                onChange={(e) => set("name", e.target.value)}
              />
            </Field>
            <Field id="ca-owner" label={t("owner")} hint={t("ownerHint")} error={errors.ownerId}>
              <select
                id="ca-owner"
                value={form.ownerId}
                onChange={(e) => set("ownerId", e.target.value)}
                className={cn(selectClass)}
              >
                <option value="">{t("sharedOption")}</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="ca-url" label={t("baseUrl")} hint={t("baseUrlHint")} error={errors.baseUrl}>
              <Input
                id="ca-url"
                value={form.baseUrl}
                className="font-mono"
                onChange={(e) => set("baseUrl", e.target.value)}
              />
            </Field>
            <Field
              id="ca-key"
              label={t("apiKeyEnv")}
              hint={t("apiKeyEnvHint")}
              error={errors.apiKeyEnv}
            >
              <Input
                id="ca-key"
                value={form.apiKeyEnv}
                placeholder="SEPPE_HERMES_API_KEY"
                className="font-mono"
                onChange={(e) => set("apiKeyEnv", e.target.value.toUpperCase())}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-[1fr_128px_96px]">
            <Field id="ca-model" label={t("model")} hint={t("modelHint")} error={errors.model}>
              <Input
                id="ca-model"
                value={form.model}
                placeholder="claude (Claude Code)"
                onChange={(e) => set("model", e.target.value)}
              />
            </Field>
            <Field id="ca-timeout" label={t("runTimeout")} error={errors.runTimeoutSec}>
              <Input
                id="ca-timeout"
                type="number"
                min={5}
                max={360}
                value={form.runTimeoutMin}
                onChange={(e) => set("runTimeoutMin", Number(e.target.value))}
              />
            </Field>
            <Field id="ca-conc" label={t("concurrent")} error={errors.maxConcurrentRuns}>
              <Input
                id="ca-conc"
                type="number"
                min={1}
                max={4}
                value={form.maxConcurrentRuns}
                onChange={(e) => set("maxConcurrentRuns", Number(e.target.value))}
              />
            </Field>
          </div>
          <Field
            id="ca-instructions"
            label={t("instructions")}
            hint={t("instructionsHint")}
            error={errors.instructions}
          >
            <Textarea
              id="ca-instructions"
              rows={3}
              value={form.instructions}
              onChange={(e) => set("instructions", e.target.value)}
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            loading={pending}
            disabled={!form.name.trim()}
            data-testid="save-code-agent"
            onClick={() =>
              start(async () => {
                const res = await upsertCodeAgentAction(ws, {
                  id: agent?.id,
                  name: form.name,
                  ownerId: form.ownerId || null,
                  baseUrl: form.baseUrl,
                  apiKeyEnv: form.apiKeyEnv,
                  model: form.model || null,
                  instructions: form.instructions || null,
                  runTimeoutSec: form.runTimeoutMin * 60,
                  maxConcurrentRuns: form.maxConcurrentRuns,
                });
                if (res.ok) {
                  toast.success(agent ? t("saved") : t("created"));
                  onClose();
                  router.refresh();
                } else if (res.error === "invalid_input") setErrors(res.fields ?? {});
                else toast.error(errorText(res));
              })
            }
          >
            {agent ? t("save") : t("create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ─────────────────────────── Repositories ─────────────────────────── */

function RepositoriesSection({ ws, repositories }: { ws: string; repositories: Repo[] }) {
  const t = useTranslations("codeSettings.repositories");
  const router = useRouter();
  const errorText = useErrorText();
  const [editing, setEditing] = useState<Repo | "new" | null>(null);
  return (
    <SettingsSection title={t("title")} description={t("intro")}>
      {repositories.length === 0 ? (
        <p className="text-small text-fg-muted">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
          {repositories.map((r) => (
            <li key={r.id} className="flex items-start gap-3 px-3 py-2.5" data-testid="repository">
              <FolderGit2 className="mt-0.5 size-4 shrink-0 text-icon" aria-hidden />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate font-mono text-body text-fg">{r.fullName}</span>
                <span className="truncate text-small text-fg-muted">
                  {t("base", { branch: r.defaultBranch })}
                  {r.testCommand ? ` · ${t("tests", { command: r.testCommand })}` : ""}
                </span>
                {r.projects.length ? (
                  <span className="flex flex-wrap gap-1.5">
                    {r.projects.map((p) => (
                      <span
                        key={p.id}
                        className="inline-flex items-center gap-1 text-small text-fg-secondary"
                      >
                        <ProjectBadge icon={p.icon} color={p.color} size={14} />
                        {p.identifier}
                        {p.isDefault ? (
                          <span className="text-caption text-fg-muted">{t("default")}</span>
                        ) : null}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="text-small text-fg-muted">{t("noProjects")}</span>
                )}
              </div>
              <Button variant="ghost" size="xs" onClick={() => setEditing(r)}>
                {t("edit")}
              </Button>
              <Button
                variant="danger-ghost"
                size="xs"
                onClick={async () => {
                  const res = await archiveRepositoryAction(ws, r.id);
                  if (res.ok) router.refresh();
                  else toast.error(errorText(res));
                }}
              >
                {t("remove")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button
        variant="secondary"
        className="self-start"
        onClick={() => setEditing("new")}
        data-testid="add-repository"
      >
        <Plus />
        {t("add")}
      </Button>
      {editing ? (
        <RepositoryDialog
          ws={ws}
          repo={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </SettingsSection>
  );
}

function RepositoryDialog({
  ws,
  repo,
  onClose,
}: {
  ws: string;
  repo: Repo | null;
  onClose: () => void;
}) {
  const t = useTranslations("codeSettings.repositories");
  const router = useRouter();
  const errorText = useErrorText();
  const [form, setForm] = useState({
    fullName: repo?.fullName ?? "",
    defaultBranch: repo?.defaultBranch ?? "main",
    description: repo?.description ?? "",
    setupCommand: repo?.setupCommand ?? "",
    testCommand: repo?.testCommand ?? "",
    instructions: repo?.instructions ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [pending, start] = useTransition();
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  return (
    <Dialog open onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{repo ? repo.fullName : t("add")}</DialogTitle>
          <DialogDescription>{t("dialogHint")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
            <Field
              id="repo-name"
              label={t("fullName")}
              hint={t("fullNameHint")}
              error={errors.fullName}
            >
              <Input
                id="repo-name"
                value={form.fullName}
                placeholder="VTKLeuven/website"
                className="font-mono"
                onChange={(e) => set("fullName", e.target.value)}
              />
            </Field>
            <Field id="repo-branch" label={t("defaultBranch")} error={errors.defaultBranch}>
              <Input
                id="repo-branch"
                value={form.defaultBranch}
                className="font-mono"
                onChange={(e) => set("defaultBranch", e.target.value)}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="repo-setup" label={t("setupCommand")} error={errors.setupCommand}>
              <Input
                id="repo-setup"
                value={form.setupCommand}
                placeholder="pnpm i"
                className="font-mono"
                onChange={(e) => set("setupCommand", e.target.value)}
              />
            </Field>
            <Field id="repo-test" label={t("testCommand")} error={errors.testCommand}>
              <Input
                id="repo-test"
                value={form.testCommand}
                placeholder="pnpm test"
                className="font-mono"
                onChange={(e) => set("testCommand", e.target.value)}
              />
            </Field>
          </div>
          <Field
            id="repo-instructions"
            label={t("instructions")}
            hint={t("instructionsHint")}
            error={errors.instructions}
          >
            <Textarea
              id="repo-instructions"
              rows={3}
              value={form.instructions}
              onChange={(e) => set("instructions", e.target.value)}
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            loading={pending}
            disabled={!form.fullName.trim()}
            data-testid="save-repository"
            onClick={() =>
              start(async () => {
                const res = await upsertRepositoryAction(ws, {
                  id: repo?.id,
                  fullName: form.fullName,
                  defaultBranch: form.defaultBranch,
                  description: form.description || null,
                  setupCommand: form.setupCommand || null,
                  testCommand: form.testCommand || null,
                  instructions: form.instructions || null,
                });
                if (res.ok) {
                  onClose();
                  router.refresh();
                } else if (res.error === "invalid_input") setErrors(res.fields ?? {});
                else toast.error(errorText(res));
              })
            }
          >
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ───────────────────────────── Webhook ───────────────────────────── */

function WebhookSection({ settings }: { settings: CodeSettings }) {
  const t = useTranslations("codeSettings.webhook");
  const pr = settings.pullRequests30d;
  return (
    <SettingsSection title={t("title")} description={t("intro")}>
      {settings.webhook.configured ? (
        <Banner tone="success" title={t("configured")}>
          {t("stats", { open: pr.open, merged: pr.merged, closed: pr.closed })}
        </Banner>
      ) : (
        <Banner tone="warning" title={t("missingTitle")}>
          {t("missingBody")}
        </Banner>
      )}
      <div className="flex items-center gap-2">
        <Input readOnly value={settings.webhook.url} className="font-mono" aria-label={t("url")} />
        <Button
          variant="secondary"
          size="icon"
          aria-label={t("copy")}
          onClick={async () => {
            await navigator.clipboard.writeText(settings.webhook.url);
            toast(t("copied"));
          }}
        >
          <Copy />
        </Button>
      </div>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-fg-secondary">
        <li>{t("stepApp")}</li>
        <li>{t("stepEvents")}</li>
        <li>{t("stepProtect")}</li>
      </ul>
    </SettingsSection>
  );
}
