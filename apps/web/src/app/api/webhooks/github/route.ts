import { handleGithubEvent, verifyGithubSignature } from "@/server/code/github";
import { env } from "@/server/env";
import { clientIp, hitRateLimit } from "@/server/rate-limit";

/** GitHub sends at most 25 MB; Dopl reads pull-request events, far smaller. */
const MAX_BODY = 1024 * 1024;

/**
 * GitHub's webhook for pull requests, reviews and check suites (D-153).
 * Signed with GITHUB_WEBHOOK_SECRET (HMAC-SHA256 over the raw body); without
 * the secret configured the endpoint doesn't exist. Answers quickly: the
 * work is a few rows in one transaction per workspace.
 */
export async function POST(req: Request) {
  const secret = env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return new Response(null, { status: 404 });
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_BODY) return new Response(null, { status: 413 });
  const body = await req.text();
  if (body.length > MAX_BODY) return new Response(null, { status: 413 });
  if (!verifyGithubSignature(body, req.headers.get("x-hub-signature-256"), secret)) {
    // Unsigned noise is cheap to refuse, but don't let it hammer the database either.
    await hitRateLimit(`github-webhook:bad:${clientIp(req.headers)}`, {
      limit: 60,
      windowSec: 60,
    });
    return new Response(null, { status: 401 });
  }
  const event = req.headers.get("x-github-event") ?? "";
  if (event === "ping") return Response.json({ ok: true, event });
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const outcome = await handleGithubEvent(event, payload);
  return Response.json(
    { ok: outcome !== "invalid_payload", outcome },
    { status: outcome === "invalid_payload" ? 400 : 202 },
  );
}
