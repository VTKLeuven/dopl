"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { FolderGit2 } from "lucide-react";
import type { ProjectCode } from "@/server/queries/code";
import { saveProjectCodeAction } from "@/server/actions/code";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { SettingsSection } from "@/components/settings/section";
import { Field, selectClass } from "@/features/agent/settings/agent-settings";

/**
 * Project settings → Code (D-152, D-153): which repositories its tickets are
 * fixed in, which code agent takes them, and whether items follow their pull
 * requests (In review when one opens, Done when it merges).
 */
export function ProjectCodeSection({
  ws,
  projectId,
  code,
  states,
}: {
  ws: string;
  projectId: string;
  code: ProjectCode;
  states: Array<{ id: string; name: string; group: string }>;
}) {
  const t = useTranslations("projectCode");
  const te = useTranslations("codeSettings.errors");
  const router = useRouter();
  const [linked, setLinked] = useState(code.linked);
  const [agentUserId, setAgentUserId] = useState(code.settings.agentUserId ?? "");
  const [autoStates, setAutoStates] = useState(code.settings.autoStates);
  const [reviewStateId, setReviewStateId] = useState(code.settings.reviewStateId ?? "");
  const [doneStateId, setDoneStateId] = useState(code.settings.doneStateId ?? "");
  const [pending, start] = useTransition();
  const isLinked = (id: string) => linked.some((l) => l.repositoryId === id);
  const defaultId =
    linked.find((l) => l.isDefault)?.repositoryId ??
    (linked.length === 1 ? linked[0]!.repositoryId : "");
  const lead = code.agents.find((a) => a.ownerId === code.leadId && a.status === "ACTIVE");

  return (
    <SettingsSection title={t("title")} description={t("intro")}>
      {code.repositories.length === 0 ? (
        <div className="flex flex-col items-start gap-2 rounded-card border border-dashed border-border p-4 text-small text-fg-muted">
          <FolderGit2 className="size-5 text-icon" aria-hidden />
          {t("noRepositories")}
          {code.canManageWorkspace ? (
            <Button asChild variant="secondary" size="sm">
              <Link href={`/${ws}/settings/code` as never}>{t("connect")}</Link>
            </Button>
          ) : null}
        </div>
      ) : (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-small font-medium text-fg">{t("repositories")}</legend>
          {code.repositories.map((r) => (
            <div key={r.id} className="flex items-center gap-2 text-body">
              <Checkbox
                id={`repo-${r.id}`}
                checked={isLinked(r.id)}
                data-testid="project-repo"
                onCheckedChange={(on) =>
                  setLinked((l) =>
                    on
                      ? [...l, { repositoryId: r.id, isDefault: l.length === 0 }]
                      : l.filter((x) => x.repositoryId !== r.id),
                  )
                }
              />
              <label htmlFor={`repo-${r.id}`} className="min-w-0 flex-1 truncate font-mono">
                {r.fullName}
              </label>
              {isLinked(r.id) && linked.length > 1 ? (
                <label className="flex items-center gap-1.5 text-small text-fg-muted">
                  <input
                    type="radio"
                    name="default-repo"
                    checked={defaultId === r.id}
                    onChange={() =>
                      setLinked((l) => l.map((x) => ({ ...x, isDefault: x.repositoryId === r.id })))
                    }
                  />
                  {t("default")}
                </label>
              ) : null}
            </div>
          ))}
        </fieldset>
      )}

      <Field
        id="code-agent"
        label={t("agent")}
        hint={lead ? t("agentLeadHint", { name: lead.name }) : t("agentSharedHint")}
      >
        <select
          id="code-agent"
          value={agentUserId}
          onChange={(e) => setAgentUserId(e.target.value)}
          className={selectClass}
        >
          <option value="">{t("agentAuto")}</option>
          {code.agents.map((a) => (
            <option key={a.userId} value={a.userId} disabled={a.status !== "ACTIVE"}>
              {a.name}
              {a.ownerName ? ` (${a.ownerName})` : ` (${t("shared")})`}
              {a.status !== "ACTIVE" ? ` · ${t("off")}` : ""}
            </option>
          ))}
        </select>
      </Field>

      <label className="flex items-center justify-between gap-3 text-body">
        <span className="flex flex-col">
          {t("autoStates")}
          <span className="text-small text-fg-muted">{t("autoStatesHint")}</span>
        </span>
        <Switch checked={autoStates} onCheckedChange={setAutoStates} />
      </label>
      {autoStates ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="code-review-state" label={t("reviewState")}>
            <select
              id="code-review-state"
              value={reviewStateId}
              onChange={(e) => setReviewStateId(e.target.value)}
              className={selectClass}
            >
              <option value="">{t("automatic")}</option>
              {states
                .filter((s) => s.group === "STARTED")
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field id="code-done-state" label={t("doneState")}>
            <select
              id="code-done-state"
              value={doneStateId}
              onChange={(e) => setDoneStateId(e.target.value)}
              className={selectClass}
            >
              <option value="">{t("automatic")}</option>
              {states
                .filter((s) => s.group === "COMPLETED")
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </Field>
        </div>
      ) : null}

      <Button
        variant="primary"
        className="self-start"
        loading={pending}
        data-testid="save-project-code"
        onClick={() =>
          start(async () => {
            const res = await saveProjectCodeAction(ws, {
              projectId,
              repositories: linked.map((l) => ({
                repositoryId: l.repositoryId,
                isDefault: l.repositoryId === defaultId,
              })),
              agentUserId: agentUserId || null,
              autoStates,
              reviewStateId: reviewStateId || null,
              doneStateId: doneStateId || null,
            });
            if (res.ok) {
              toast.success(t("saved"));
              router.refresh();
            } else
              toast.error(
                res.error === "conflict" &&
                  (res.message === "invalid_repository" ||
                    res.message === "invalid_agent" ||
                    res.message === "invalid_state")
                  ? te(res.message)
                  : te("generic"),
              );
          })
        }
      >
        {t("save")}
      </Button>
    </SettingsSection>
  );
}
