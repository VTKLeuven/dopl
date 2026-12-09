"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Copy, KeyRound, Plus } from "lucide-react";
import { PERSONAL_MCP_SCOPES, type PersonalMcpScope } from "@dopl/shared/domain/agent";
import type { PersonalTokens } from "@/server/queries/personal-tokens";
import {
  createPersonalTokenAction,
  revokePersonalTokenAction,
} from "@/server/actions/personal-tokens";
import { cn } from "@/lib/cn";
import { useRelativeTime } from "@/lib/use-relative-time";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldHint, Input, Label } from "@/components/ui/input";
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

const selectClass =
  "h-9 rounded-control border border-border-field bg-surface px-3 text-body shadow-xs focus-ring";

/**
 * Settings → Account → MCP access (D-157): personal tokens that let an MCP
 * client (Claude Code, a desktop assistant) act as this member.
 */
export function PersonalTokensSection({
  ws,
  data,
  mcpUrl,
}: {
  ws: string;
  data: PersonalTokens;
  mcpUrl: string;
}) {
  const t = useTranslations("settings.account.tokens");
  const relative = useRelativeTime();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  return (
    <SettingsSection title={t("title")} description={t("hint")}>
      {data.tokens.length === 0 ? (
        <p className="text-small text-fg-muted">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
          {data.tokens.map((tok) => (
            <li
              key={tok.id}
              className="flex items-center gap-3 px-4 py-3"
              data-testid="personal-token"
            >
              <KeyRound className="size-4 shrink-0 text-icon" aria-hidden />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body font-medium text-fg">{tok.name}</span>
                <span className="truncate text-small text-fg-muted" suppressHydrationWarning>
                  <span className="font-mono">{tok.tokenPrefix}…</span>
                  {" · "}
                  {tok.scopes.length === PERSONAL_MCP_SCOPES.length
                    ? t("allScopes")
                    : tok.scopes.join(", ")}
                  {" · "}
                  {tok.projectIds.length
                    ? t("projects", { count: tok.projectIds.length })
                    : t("allProjects")}
                  {" · "}
                  {tok.lastUsedAt
                    ? t("lastUsed", { when: relative(tok.lastUsedAt) })
                    : t("neverUsed")}
                  {tok.expiresAt ? ` · ${t("expires", { when: relative(tok.expiresAt) })}` : ""}
                </span>
              </div>
              <Button
                variant="danger-ghost"
                size="xs"
                loading={revoking === tok.id}
                disabled={revoking !== null}
                onClick={async () => {
                  setRevoking(tok.id);
                  const res = await revokePersonalTokenAction(ws, tok.id);
                  setRevoking(null);
                  if (res.ok) {
                    toast(t("revoked"));
                    router.refresh();
                  } else toast.error(t("revokeError"));
                }}
              >
                {t("revoke")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button
        variant="secondary"
        className="self-start"
        onClick={() => setCreating(true)}
        data-testid="add-personal-token"
      >
        <Plus />
        {t("create")}
      </Button>
      {creating ? (
        <CreateTokenDialog
          ws={ws}
          projects={data.projects}
          onClose={() => setCreating(false)}
          onCreated={(token) => {
            setCreating(false);
            setCreated(token);
            router.refresh();
          }}
        />
      ) : null}
      <CreatedTokenDialog token={created} mcpUrl={mcpUrl} onClose={() => setCreated(null)} />
    </SettingsSection>
  );
}

function CreateTokenDialog({
  ws,
  projects,
  onClose,
  onCreated,
}: {
  ws: string;
  projects: PersonalTokens["projects"];
  onClose: () => void;
  onCreated: (token: string) => void;
}) {
  const t = useTranslations("settings.account.tokens");
  const ts = useTranslations("settings.account.tokens.scope");
  const [name, setName] = useState("Claude Code");
  const [scopes, setScopes] = useState<PersonalMcpScope[]>([...PERSONAL_MCP_SCOPES]);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [expires, setExpires] = useState("90");
  const [pending, start] = useTransition();
  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  return (
    <Dialog open onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("createTitle")}</DialogTitle>
          <DialogDescription>{t("createHint")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="personal-token-name">{t("name")}</Label>
            <Input
              id="personal-token-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-small font-medium text-fg">{t("scopes")}</legend>
            {PERSONAL_MCP_SCOPES.map((s) => (
              <label key={s} className="flex items-center gap-2 text-body">
                <Checkbox
                  checked={scopes.includes(s)}
                  onCheckedChange={() => setScopes((x) => toggle(x, s))}
                />
                <span>{ts(s.replace(/[:]/g, "_") as "work_items_read")}</span>
                <span className="font-mono text-caption text-fg-muted">{s}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-small font-medium text-fg">{t("projectLimit")}</legend>
            <FieldHint>{t("projectLimitHint")}</FieldHint>
            <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
              {projects.map((p) => (
                <label key={p.id} className="flex items-center gap-2 text-body">
                  <Checkbox
                    checked={projectIds.includes(p.id)}
                    onCheckedChange={() => setProjectIds((x) => toggle(x, p.id))}
                  />
                  <span className="font-medium text-fg-muted tabular">{p.identifier}</span>
                  <span className="truncate">{p.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="personal-token-expiry">{t("expiry")}</Label>
            <select
              id="personal-token-expiry"
              value={expires}
              onChange={(e) => setExpires(e.target.value)}
              className={cn(selectClass)}
            >
              <option value="30">{t("days", { count: 30 })}</option>
              <option value="90">{t("days", { count: 90 })}</option>
              <option value="365">{t("days", { count: 365 })}</option>
              <option value="">{t("never")}</option>
            </select>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            loading={pending}
            disabled={!name.trim() || scopes.length === 0}
            data-testid="create-personal-token"
            onClick={() =>
              start(async () => {
                const res = await createPersonalTokenAction(ws, {
                  name,
                  scopes,
                  projectIds,
                  expiresInDays: expires ? Number(expires) : null,
                });
                if (res.ok) onCreated(res.data.token);
                else if (res.error === "conflict" && res.message === "too_many_tokens")
                  toast.error(t("tooMany"));
                else toast.error(t("error"));
              })
            }
          >
            {t("createButton")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Shown once: the token, and the command that adds it to Claude Code. */
function CreatedTokenDialog({
  token,
  mcpUrl,
  onClose,
}: {
  token: string | null;
  mcpUrl: string;
  onClose: () => void;
}) {
  const t = useTranslations("settings.account.tokens");
  const command = `claude mcp add --transport http dopl ${mcpUrl} --header "Authorization: Bearer ${token ?? ""}"`;
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast(t("copied"));
  };
  return (
    <Dialog open={Boolean(token)} onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("createdTitle")}</DialogTitle>
          <DialogDescription>{t("createdBody")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={token ?? ""}
              className="font-mono"
              aria-label={t("tokenLabel")}
              data-testid="new-personal-token"
            />
            <Button
              variant="secondary"
              size="icon"
              aria-label={t("copy")}
              onClick={() => copy(token ?? "")}
            >
              <Copy />
            </Button>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-small font-medium text-fg">{t("claudeCode")}</span>
            <div className="flex items-start gap-2">
              <pre className="min-w-0 flex-1 overflow-x-auto rounded-control border border-border bg-surface-muted px-3 py-2 font-mono text-caption text-fg-secondary">
                {command}
              </pre>
              <Button
                variant="secondary"
                size="icon"
                aria-label={t("copyCommand")}
                onClick={() => copy(command)}
              >
                <Copy />
              </Button>
            </div>
            <FieldHint>{t("claudeCodeHint")}</FieldHint>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="primary" onClick={onClose}>
            {t("done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
