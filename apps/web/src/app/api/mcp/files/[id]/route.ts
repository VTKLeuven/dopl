import { z } from "zod";
import { findAttachment, verifyFileLink } from "@/server/agent/mcp-files";
import { principalByTokenId } from "@/server/agent/mcp-auth";
import { db } from "@/server/db";
import { clientIp, hitRateLimit, keyHash } from "@/server/rate-limit";
import { serveAttachment } from "@/server/storage/serve";

/**
 * A file from a link get_attachment handed out (D-156): signed for one file
 * and one MCP token, valid for 10 minutes. The token must still be valid
 * (and, for the AI teammate, not paused), and access is checked again, so
 * revoking the token or losing access kills the link early.
 */
export async function GET(req: Request, { params }: RouteContext<"/api/mcp/files/[id]">) {
  const limited = await hitRateLimit(`mcp-file:${keyHash(clientIp(req.headers))}`, {
    limit: 120,
    windowSec: 60,
  });
  if (!limited.ok)
    return new Response("Too many requests", {
      status: 429,
      headers: { "Retry-After": String(limited.retryAfterSec) },
    });
  const { id } = await params;
  const denied = new Response("This link has expired or isn't valid.", { status: 403 });
  if (!z.uuid().safeParse(id).success) return denied;
  const tokenId = verifyFileLink(id, new URL(req.url).searchParams);
  if (!tokenId || !z.uuid().safeParse(tokenId).success) return denied;
  const principal = await principalByTokenId(tokenId);
  // get_attachment needs work_items:read; the link never outlasts it.
  if (!principal?.scopes.has("work_items:read")) return denied;
  if (principal.kind === "AGENT") {
    const ws = await db.workspace.findUniqueOrThrow({
      where: { id: principal.workspace.id },
      select: { agentPausedAt: true },
    });
    if (ws.agentPausedAt) return denied;
  }
  const a = await findAttachment(principal, null, id).catch(() => null);
  if (!a) return new Response("Not found", { status: 404 });
  return serveAttachment(a);
}
