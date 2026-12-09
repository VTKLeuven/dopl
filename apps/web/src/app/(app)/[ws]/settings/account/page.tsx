import { Suspense } from "react";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { getPersonalTokens } from "@/server/queries/personal-tokens";
import { needsTwoFactorEnrollment, requireWorkspaceCtx } from "@/server/session";
import { RowsSkeleton } from "@/components/shell/page-skeletons";
import { AccountSettings } from "./account-settings";
import { PersonalTokensSection } from "./personal-tokens";

export const metadata = { title: "Account & security" };

export default function AccountPage({ params }: PageProps<"/[ws]/settings/account">) {
  return (
    <Suspense fallback={<RowsSkeleton rows={6} />}>
      <Account params={params} />
    </Suspense>
  );
}

async function Account({ params }: { params: PageProps<"/[ws]/settings/account">["params"] }) {
  const { ws } = await params;
  const ctx = await requireWorkspaceCtx(ws, { allowWithout2fa: true });
  const [credential, tokens, enrollmentRequired] = await Promise.all([
    db.account.findFirst({
      where: { userId: ctx.actor.userId, providerId: "credential" },
      select: { id: true },
    }),
    getPersonalTokens(ctx),
    needsTwoFactorEnrollment(ctx),
  ]);
  return (
    <>
      <AccountSettings
        ws={ws}
        user={{ name: ctx.actor.name, email: ctx.actor.email }}
        hasPassword={Boolean(credential)}
        twoFactorEnabled={ctx.actor.twoFactorEnabled}
        enrollmentRequired={enrollmentRequired}
      />
      {/* Guests can't hold personal tokens (D-157); nor can someone who still has to set up 2FA. */}
      {tokens && !enrollmentRequired ? (
        <PersonalTokensSection
          ws={ws}
          data={tokens}
          mcpUrl={`${env.APP_URL.replace(/\/$/, "")}/api/mcp`}
        />
      ) : null}
    </>
  );
}
