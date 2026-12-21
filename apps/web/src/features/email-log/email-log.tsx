"use client";

import { Fragment, useEffect, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { ChevronDown, MailCheck, RotateCcw, Send } from "lucide-react";
import type { EmailLogRow, EmailLogStats } from "@/server/queries/email-log";
import { retryEmailAction, sendTestEmailAction } from "@/server/actions/email-log";
import { cn } from "@/lib/cn";
import { useRelativeTime } from "@/lib/use-relative-time";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { selectClass } from "@/features/agent/settings/agent-settings";

interface Page {
  rows: EmailLogRow[];
  nextCursor: string | null;
  stats: EmailLogStats | null;
}

interface Filter {
  status: "" | "SENT" | "FAILED" | "PENDING";
  to: string;
}

/** Message keys can't contain dots: "intake.completed" → "intake_completed". */
const kindKey = (k: string) => k.replace(/\./g, "_");

const qs = (f: Filter, cursor: string | null) =>
  new URLSearchParams(
    Object.entries({ ...f, cursor: cursor ?? "" }).filter(([, v]) => v) as Array<[string, string]>,
  ).toString();

/**
 * Settings → Email log (D-160): every email Dopl queued, whether it went out
 * and why not, with a health line on top and a test email to yourself. The
 * list refreshes on its own while emails are still on their way.
 */
export function EmailLogView({ ws, initial }: { ws: string; initial: Page }) {
  const t = useTranslations("emailLog");
  const format = useFormatter();
  const relative = useRelativeTime();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>({ status: "", to: "" });
  const [to, setTo] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Debounce the recipient search.
  useEffect(() => {
    const id = setTimeout(() => setFilter((f) => ({ ...f, to: to.trim() })), 300);
    return () => clearTimeout(id);
  }, [to]);
  const empty = !filter.status && !filter.to;
  const queryKey = ["emailLog", ws, filter];
  const query = useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam }) => {
      const res = await fetch(`/api/v1/${ws}/email-log?${qs(filter, pageParam)}`);
      if (!res.ok) throw new Error(String(res.status));
      return (await res.json()) as Page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    initialData: empty ? { pages: [initial], pageParams: [null] } : undefined,
    // While something is still on its way, look again every few seconds.
    refetchInterval: (q) =>
      q.state.data?.pages.some((p) =>
        p.rows.some((r) => r.status === "QUEUED" || r.status === "SENDING"),
      )
        ? 5_000
        : false,
  });
  const rows = query.data?.pages.flatMap((p) => p.rows) ?? [];
  const stats = query.data?.pages[0]?.stats ?? initial.stats;
  const refresh = () => qc.invalidateQueries({ queryKey: ["emailLog", ws] });

  const sendTest = async () => {
    setBusy(true);
    const res = await sendTestEmailAction(ws);
    setBusy(false);
    if (res.ok) {
      toast(t("testQueued", { to: res.data.to }));
      void refresh();
    } else toast.error(t("error"));
  };
  const retry = async (id: string) => {
    const res = await retryEmailAction(ws, id);
    if (res.ok) {
      toast(t("retried"));
      void refresh();
    } else toast.error(t("error"));
  };

  return (
    <section className="flex flex-col gap-4 px-5 py-6 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-body font-semibold text-fg">{t("title")}</h2>
          <p className="max-w-[640px] text-small text-fg-muted">{t("hint")}</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          loading={busy}
          onClick={() => void sendTest()}
          data-testid="email-log-test"
        >
          <Send />
          {t("sendTest")}
        </Button>
      </div>

      {stats ? <Health stats={stats} /> : null}

      <div className="flex flex-wrap items-end gap-2">
        <select
          aria-label={t("filter.status")}
          value={filter.status}
          onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value as Filter["status"] }))}
          className={selectClass}
          data-testid="email-log-status"
        >
          <option value="">{t("filter.all")}</option>
          <option value="SENT">{t("status.SENT")}</option>
          <option value="FAILED">{t("status.FAILED")}</option>
          <option value="PENDING">{t("filter.pending")}</option>
        </select>
        <Input
          type="search"
          aria-label={t("filter.to")}
          placeholder={t("filter.toPlaceholder")}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="w-64"
        />
      </div>

      {query.isPending ? (
        <p className="text-small text-fg-muted">{t("loading")}</p>
      ) : query.isError ? (
        <Banner tone="danger">{t("loadError")}</Banner>
      ) : rows.length === 0 ? (
        <EmptyState
          compact
          icon={<MailCheck />}
          title={empty ? t("emptyTitle") : t("noMatchesTitle")}
          description={empty ? t("emptyBody") : t("noMatchesBody")}
        />
      ) : (
        <div className="overflow-x-auto rounded-card border border-border">
          <table className="w-full text-small" data-testid="email-log-table">
            <thead className="bg-surface-muted text-left text-caption text-fg-muted">
              <tr>
                <th className="px-3 py-2 font-medium">{t("col.when")}</th>
                <th className="px-3 py-2 font-medium">{t("col.to")}</th>
                <th className="px-3 py-2 font-medium">{t("col.email")}</th>
                <th className="px-3 py-2 font-medium">{t("col.status")}</th>
                <th className="w-8 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Fragment key={r.id}>
                  <tr
                    className="cursor-pointer border-t border-border hover:bg-surface-hover"
                    onClick={() => setOpen((o) => (o === r.id ? null : r.id))}
                    data-testid="email-log-row"
                  >
                    <td
                      className="px-3 py-2 whitespace-nowrap text-fg-muted tabular"
                      title={format.dateTime(new Date(r.createdAt), {
                        dateStyle: "medium",
                        timeStyle: "medium",
                      })}
                    >
                      {relative(r.createdAt)}
                    </td>
                    <td className="max-w-56 truncate px-3 py-2 text-fg">{r.to}</td>
                    <td className="max-w-80 px-3 py-2">
                      <div className="truncate text-fg">{r.subject}</div>
                      <div className="truncate text-caption text-fg-muted">
                        {t.has(`kind.${kindKey(r.kind)}` as "kind.system_test")
                          ? t(`kind.${kindKey(r.kind)}` as "kind.system_test")
                          : r.kind}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <StatusPill status={r.status} />
                    </td>
                    <td className="px-2 py-2">
                      <ChevronDown
                        className={cn(
                          "size-3.5 text-icon transition-transform",
                          open === r.id && "rotate-180",
                        )}
                        aria-hidden
                      />
                    </td>
                  </tr>
                  {open === r.id ? (
                    <tr className="border-t border-border bg-surface-muted">
                      <td colSpan={5} className="px-3 py-3">
                        <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-1.5 text-small">
                          <dt className="text-fg-muted">{t("detail.queued")}</dt>
                          <dd className="text-fg tabular">
                            {format.dateTime(new Date(r.createdAt), {
                              dateStyle: "medium",
                              timeStyle: "medium",
                            })}
                          </dd>
                          <dt className="text-fg-muted">{t("detail.sent")}</dt>
                          <dd className="text-fg tabular">
                            {r.sentAt
                              ? format.dateTime(new Date(r.sentAt), {
                                  dateStyle: "medium",
                                  timeStyle: "medium",
                                })
                              : "—"}
                          </dd>
                          <dt className="text-fg-muted">{t("detail.attempts")}</dt>
                          <dd className="text-fg tabular">{r.attempts}</dd>
                          {r.error ? (
                            <>
                              <dt className="text-fg-muted">{t("detail.error")}</dt>
                              <dd className="font-mono text-caption break-all whitespace-pre-wrap text-danger-text">
                                {r.error}
                              </dd>
                            </>
                          ) : null}
                        </dl>
                        {r.status === "FAILED" ? (
                          <div className="mt-3 flex items-center gap-3">
                            {r.canRetry ? (
                              <Button
                                variant="secondary"
                                size="xs"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void retry(r.id);
                                }}
                                data-testid="email-log-retry"
                              >
                                <RotateCcw />
                                {t("retry")}
                              </Button>
                            ) : (
                              <span className="text-caption text-fg-muted">{t("noRetry")}</span>
                            )}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {query.hasNextPage ? (
        <Button
          variant="secondary"
          className="self-start"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </section>
  );
}

function Health({ stats }: { stats: EmailLogStats }) {
  const t = useTranslations("emailLog.health");
  const relative = useRelativeTime();
  const last = stats.lastSentAt ? t("lastSent", { when: relative(stats.lastSentAt) }) : t("never");
  const counts = t("counts", { sent: stats.sent24h, failed: stats.failed24h });
  if (stats.stuck > 0)
    return (
      <Banner tone="danger" title={t("stuckTitle", { count: stats.stuck })}>
        {t("stuckBody")} {last}
      </Banner>
    );
  if (stats.failed24h > 0)
    return (
      <Banner tone="warning" title={t("failingTitle")}>
        {counts}{" "}
        {stats.lastFailure?.error ? t("lastError", { error: stats.lastFailure.error }) : ""}
      </Banner>
    );
  if (!stats.lastSentAt)
    return (
      <Banner tone="info" title={t("noneTitle")}>
        {t("noneBody")}
      </Banner>
    );
  return (
    <Banner tone="success" title={t("okTitle")}>
      {counts} {last}
    </Banner>
  );
}

function StatusPill({ status }: { status: EmailLogRow["status"] }) {
  const t = useTranslations("emailLog.status");
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-[6px] border px-1.5 text-caption font-medium whitespace-nowrap",
        status === "SENT" && "border-success-border bg-success-bg text-success-text",
        status === "FAILED" && "border-danger-border bg-danger-bg text-danger-text",
        (status === "QUEUED" || status === "SENDING" || status === "DRAFT") &&
          "border-border-strong bg-neutral-100 text-fg-muted",
      )}
    >
      {t(status)}
    </span>
  );
}
