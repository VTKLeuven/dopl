import { api } from "@/server/api";
import { EmailLogFilterSchema, emailLogStats, listEmailLog } from "@/server/queries/email-log";

/** Settings → Email log: one page, newest first (?status=&to=&cursor=), plus the health line. */
export async function GET(req: Request, { params }: RouteContext<"/api/v1/[ws]/email-log">) {
  const { ws } = await params;
  const sp = new URL(req.url).searchParams;
  const filter = EmailLogFilterSchema.parse({
    status: sp.get("status") || undefined,
    to: sp.get("to") || undefined,
    cursor: sp.get("cursor") || undefined,
  });
  return api(ws, async (ctx) => {
    const [page, stats] = await Promise.all([
      listEmailLog(ctx, filter),
      filter.cursor ? null : emailLogStats(ctx),
    ]);
    return { ...page, stats };
  });
}
