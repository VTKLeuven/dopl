import { Suspense } from "react";
import { notFound } from "next/navigation";
import { canWorkspace } from "@dopl/shared/policy";
import { getCodeSettings } from "@/server/queries/code";
import { requireWorkspaceCtx } from "@/server/session";
import { RowsSkeleton } from "@/components/shell/page-skeletons";
import { CodeSettingsView } from "@/features/code/code-settings";

export const metadata = { title: "Code agents" };

export default function CodeSettingsPage({ params }: PageProps<"/[ws]/settings/code">) {
  return (
    <Suspense fallback={<RowsSkeleton rows={6} />}>
      <CodeSettings params={params} />
    </Suspense>
  );
}

async function CodeSettings({ params }: { params: PageProps<"/[ws]/settings/code">["params"] }) {
  const { ws } = await params;
  const ctx = await requireWorkspaceCtx(ws);
  if (!canWorkspace(ctx.policyActor, "agent.manage")) notFound();
  return <CodeSettingsView ws={ws} settings={await getCodeSettings(ctx)} />;
}
