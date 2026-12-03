"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  CircleCheck,
  CircleDot,
  CircleX,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  MessageSquareWarning,
} from "lucide-react";
import type { PullRequestView } from "@/server/queries/code";
import { startCodeRunAction } from "@/server/actions/code";
import { cn } from "@/lib/cn";
import { useRelativeTime } from "@/lib/use-relative-time";
import { AgentAvatar } from "@/components/ui/avatar";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/input";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { selectClass } from "@/features/agent/settings/agent-settings";

const STATE = {
  OPEN: {
    Icon: GitPullRequest,
    className: "border-success-border bg-success-bg text-success-text",
  },
  DRAFT: {
    Icon: GitPullRequestDraft,
    className: "border-border bg-surface-muted text-fg-secondary",
  },
  MERGED: {
    Icon: GitMerge,
    className: "border-tag-purple-border bg-tag-purple-bg text-tag-purple-text",
  },
  CLOSED: {
    Icon: GitPullRequestClosed,
    className: "border-danger-border bg-danger-bg text-danger-text",
  },
} as const;

/** An item's pull requests (D-153): state, checks, review, and who opened it. */
export function PullRequestList({ pullRequests }: { pullRequests: PullRequestView[] }) {
  const t = useTranslations("items.pr");
  if (pullRequests.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" data-testid="pull-requests">
      <div className="flex h-8 items-center">
        <h3 className="text-body font-semibold text-fg">{t("title")}</h3>
      </div>
      <ul className="flex flex-col gap-2">
        {pullRequests.map((pr) => (
          <PullRequestCard key={pr.id} pr={pr} />
        ))}
      </ul>
    </section>
  );
}

function PullRequestCard({ pr }: { pr: PullRequestView }) {
  const t = useTranslations("items.pr");
  const relative = useRelativeTime();
  const key = pr.state === "OPEN" && pr.draft ? "DRAFT" : pr.state;
  const { Icon, className } = STATE[key];
  const label =
    key === "DRAFT"
      ? t("draft")
      : key === "MERGED"
        ? t("merged")
        : key === "CLOSED"
          ? t("closed")
          : t("open");
  return (
    <li
      className="flex flex-col gap-1.5 rounded-card border border-border bg-surface px-3.5 py-2.5"
      data-testid="pull-request"
      data-state={key}
    >
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "inline-flex h-5 shrink-0 items-center gap-1 rounded-[6px] border px-1.5 text-caption font-medium",
            className,
          )}
        >
          <Icon className="size-3" aria-hidden />
          {label}
        </span>
        <a
          href={pr.url}
          target="_blank"
          rel="noreferrer noopener"
          className="min-w-0 flex-1 truncate text-body font-medium text-fg focus-ring hover:underline"
        >
          {pr.title}
        </a>
        <Button variant="ghost" size="icon-xs" asChild aria-label={t("openOnGithub")}>
          <a href={pr.url} target="_blank" rel="noreferrer noopener">
            <ExternalLink />
          </a>
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-fg-muted">
        <span className="font-mono text-caption">
          {pr.repository}#{pr.number}
        </span>
        <span className="min-w-0 truncate font-mono text-caption">{pr.branch}</span>
        {pr.agent ? (
          <span className="inline-flex items-center gap-1">
            <AgentAvatar size="xs" name={pr.agent.name} image={pr.agent.image} />
            {t("byAgent", { name: pr.agent.name })}
          </span>
        ) : pr.author ? (
          <span>{t("byAuthor", { name: pr.author })}</span>
        ) : null}
        {pr.checks !== "NONE" ? <Checks checks={pr.checks} /> : null}
        {pr.review === "APPROVED" ? (
          <span className="inline-flex items-center gap-1 text-success-text">
            <CircleCheck className="size-3.5" aria-hidden />
            {t("approved")}
          </span>
        ) : pr.review === "CHANGES_REQUESTED" ? (
          <span className="inline-flex items-center gap-1 text-warning-text">
            <MessageSquareWarning className="size-3.5" aria-hidden />
            {t("changesRequested")}
          </span>
        ) : null}
        {pr.changedFiles ? (
          <span className="tabular">
            {t("diff", {
              additions: pr.additions ?? 0,
              deletions: pr.deletions ?? 0,
              files: pr.changedFiles,
            })}
          </span>
        ) : null}
        <span className="tabular" suppressHydrationWarning>
          {relative(pr.mergedAt ?? pr.closedAt ?? pr.openedAt)}
        </span>
      </div>
    </li>
  );
}

function Checks({ checks }: { checks: "PENDING" | "SUCCESS" | "FAILURE" | "NONE" }) {
  const t = useTranslations("items.pr");
  if (checks === "SUCCESS")
    return (
      <span className="inline-flex items-center gap-1 text-success-text">
        <CircleCheck className="size-3.5" aria-hidden />
        {t("checksSuccess")}
      </span>
    );
  if (checks === "FAILURE")
    return (
      <span className="inline-flex items-center gap-1 text-danger-text">
        <CircleX className="size-3.5" aria-hidden />
        {t("checksFailure")}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1">
      <CircleDot className="size-3.5 text-warning-text" aria-hidden />
      {t("checksPending")}
    </span>
  );
}

/** "Fix with code agent" (D-152): pick an agent, confirm untrusted content, start a code run. */
export function CodeFixDialog({
  ws,
  itemId,
  untrusted,
  options,
  onClose,
  onStarted,
}: {
  ws: string;
  itemId: string;
  untrusted: boolean;
  options: {
    agents: Array<{ userId: string; name: string; image: string | null }>;
    hasRepository: boolean;
  };
  onClose: () => void;
  onStarted: () => void;
}) {
  const t = useTranslations("items.codeFix");
  const [agentUserId, setAgentUserId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, start] = useTransition();
  const blocked = !options.hasRepository || options.agents.length === 0;
  return (
    <Dialog open onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("body")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {!options.hasRepository ? (
            <Banner tone="info">{t("noRepository")}</Banner>
          ) : options.agents.length === 0 ? (
            <Banner tone="warning">{t("noAgents")}</Banner>
          ) : (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="code-fix-agent">{t("agent")}</Label>
              <select
                id="code-fix-agent"
                value={agentUserId}
                onChange={(e) => setAgentUserId(e.target.value)}
                className={selectClass}
              >
                <option value="">{t("automatic")}</option>
                {options.agents.map((a) => (
                  <option key={a.userId} value={a.userId}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {untrusted && !blocked ? (
            <label className="flex items-start gap-2 text-body">
              <Checkbox
                className="mt-0.5"
                checked={confirmed}
                onCheckedChange={(v) => setConfirmed(v === true)}
                data-testid="code-fix-confirm"
              />
              {t("untrusted")}
            </label>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            loading={pending}
            disabled={blocked || (untrusted && !confirmed)}
            data-testid="code-fix-start"
            onClick={() =>
              start(async () => {
                const res = await startCodeRunAction(ws, {
                  workItemId: itemId,
                  agentUserId: agentUserId || null,
                  confirmUntrusted: confirmed,
                });
                if (res.ok) {
                  toast.success(t("started", { name: res.data.agent }));
                  onStarted();
                  onClose();
                  return;
                }
                const known = [
                  "no_repository",
                  "no_code_agent",
                  "agent_unavailable",
                  "agent_untrusted",
                ] as const;
                const m = res.message as (typeof known)[number] | undefined;
                toast.error(m && known.includes(m) ? t(`errors.${m}`) : t("errors.generic"));
              })
            }
          >
            {t("start")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
