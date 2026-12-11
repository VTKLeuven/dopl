import { z } from "zod";
import { findEmailAttachment, verifyEmailFileLink } from "@/server/agent/mcp-files";
import { principalByTokenId } from "@/server/agent/mcp-auth";
import { db } from "@/server/db";
import { clientIp, hitRateLimit, keyHash } from "@/server/rate-limit";
import { serveAttachment } from "@/server/storage/serve";

/**
 * An email attachment from a link get_email_attachment handed out (D-158):
 * signed for one email attachment and one MCP token, valid for 10 minutes.
 */
export async function GET(req: Request, { params }: RouteContext<"/api/mcp/mail-files/[id]">) {
  const limited = await hitRateLimit(`mcp-mail-file:${keyHash(clientIp(req.headers))}`, {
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
  const tokenId = verifyEmailFileLink(id, new URL(req.url).searchParams);
  if (!tokenId || !z.uuid().safeParse(tokenId).success) return denied;
  const principal = await principalByTokenId(tokenId);
  if (
    !principal ||
    (!principal.scopes.has("email_threads:read") &&
      !principal.scopes.has("email_threads:read_assigned"))
  )
    return denied;
  if (principal.kind === "AGENT") {
    const ws = await db.workspace.findUniqueOrThrow({
      where: { id: principal.workspace.id },
      select: { agentPausedAt: true },
    });
    if (ws.agentPausedAt) return denied;
  }
  const a = await findEmailAttachment(principal, null, id, { fetchIfMissing: true }).catch(
    () => null,
  );
  if (!a || !a.storageKey) return new Response("Not found", { status: 404 });
  return serveAttachment({ storageKey: a.storageKey, filename: a.filename, mimeType: a.mimeType });
}
