import { Suspense } from "react";
import { notFound } from "next/navigation";
import { canWorkspace } from "@dopl/shared/policy";
import { emailLogStats, listEmailLog } from "@/server/queries/email-log";
import { requireWorkspaceCtx } from "@/server/session";
import { RowsSkeleton } from "@/components/shell/page-skeletons";
import { EmailLogView } from "@/features/email-log/email-log";

export const metadata = { title: "Email log" };

export default function EmailLogPage({ params }: PageProps<"/[ws]/settings/email">) {
  return (
    <Suspense fallback={<RowsSkeleton rows={10} />}>
      <EmailLog params={params} />
    </Suspense>
  );
}

async function EmailLog({ params }: { params: PageProps<"/[ws]/settings/email">["params"] }) {
  const { ws } = await params;
  const ctx = await requireWorkspaceCtx(ws);
  if (!canWorkspace(ctx.policyActor, "workspace.audit.view")) notFound();
  const [first, stats] = await Promise.all([listEmailLog(ctx, {}), emailLogStats(ctx)]);
  return <EmailLogView ws={ws} initial={{ ...first, stats }} />;
}
