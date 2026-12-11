import "server-only";
import { createHmac } from "node:crypto";
import { safeEqual } from "@dopl/shared/crypto";
import { formatIdentifier } from "@dopl/shared/schemas/work-item";
import { db } from "../db";
import { env } from "../env";
import { projectAccessById } from "../queries/projects";
import { blobStore } from "../storage";
import { resolveEmailAttachment } from "../services/mail";
import { readableMailboxWhere } from "../queries/mail";
import { mcpCtx, McpError, requireProject, type McpPrincipal, type McpRun } from "./mcp-auth";

/**
 * Files on work items for MCP clients (D-156): which ones a token may read,
 * a short-lived signed link to download one, and small images inline so the
 * model can look at them.
 */

/** How long a download link works. */
export const FILE_LINK_TTL_SEC = 10 * 60;

/**
 * A tool result with images after its JSON (get_attachment, get_email_attachment).
 * Only the JSON goes on the run's timeline.
 */
export class WithImages {
  constructor(
    readonly data: object,
    readonly images: Array<{ data: string; mimeType: string }>,
  ) {}
}

export const wrapUntrusted = (source: string, text: string) =>
  `<untrusted source="${source}">\n${text.replaceAll("</untrusted>", "")}\n</untrusted>`;

/** Images up to this size come back inline (base64 stays under 5 MB). */
export const INLINE_IMAGE_MAX_BYTES = 3_750_000;
const INLINE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** Model APIs refuse images larger than this on either side. */
const INLINE_IMAGE_MAX_SIDE = 8000;

const itemSelect = {
  id: true,
  projectId: true,
  untrusted: true,
  deletedAt: true,
  sequence: true,
  project: { select: { identifier: true } },
  intakeItem: { select: { number: true } },
} as const;

/** `INFRA-42`, or `INFRA-R12` for a request still in triage. */
function itemIdentifier(item: {
  sequence: number | null;
  project: { identifier: string };
  intakeItem: { number: number } | null;
}) {
  return item.sequence == null && item.intakeItem
    ? `${item.project.identifier}-R${item.intakeItem.number}`
    : formatIdentifier(item.project.identifier, item.sequence);
}

/**
 * A file on a work item (or one of its comments) that this token may read:
 * the token's project limit and the agent's access to the project apply.
 * Chat, note and mailbox files are out of reach. Anything else looks like it
 * doesn't exist.
 */
export async function findAttachment(principal: McpPrincipal, runId: string | null, id: string) {
  const missing = new McpError("not_found", "That file doesn't exist or isn't visible to you.");
  const a = await db.attachment.findFirst({
    where: { id, workspaceId: principal.workspace.id, deletedAt: null, status: "READY" },
    select: {
      id: true,
      storageKey: true,
      filename: true,
      mimeType: true,
      size: true,
      width: true,
      height: true,
      createdAt: true,
      uploadedByContactId: true,
      uploadedByContact: { select: { name: true, email: true } },
      uploadedBy: {
        select: {
          name: true,
          memberships: {
            where: { workspaceId: principal.workspace.id, status: "ACTIVE" },
            select: { role: true },
            take: 1,
          },
        },
      },
      workItem: { select: itemSelect },
      comment: { select: { deletedAt: true, workItem: { select: itemSelect } } },
    },
  });
  const item = a?.workItem ?? a?.comment?.workItem;
  // A deleted comment takes its files with it.
  if (!a || !item || item.deletedAt || a.comment?.deletedAt) throw missing;
  requireProject(principal, item.projectId);
  const access = await projectAccessById(mcpCtx(principal, runId), item.projectId).catch(
    () => null,
  );
  if (!access?.can("project.view")) throw missing;
  // Sent by someone outside the team: a form, the status page or a guest (D-033).
  const outside = Boolean(a.uploadedByContactId) || a.uploadedBy?.memberships[0]?.role === "GUEST";
  return {
    id: a.id,
    storageKey: a.storageKey,
    filename: a.filename,
    mimeType: a.mimeType,
    size: a.size,
    width: a.width,
    height: a.height,
    createdAt: a.createdAt,
    uploadedBy:
      a.uploadedBy?.name ??
      a.uploadedByContact?.name ??
      a.uploadedByContact?.email ??
      "someone outside the team",
    untrusted: item.untrusted || outside,
    workItem: { id: item.id, identifier: itemIdentifier(item) },
  };
}
export type McpAttachment = Awaited<ReturnType<typeof findAttachment>>;

function sign(attachmentId: string, tokenId: string, exp: number) {
  return createHmac("sha256", env.DOPL_ENCRYPTION_KEY)
    .update(`mcp-file:${attachmentId}:${tokenId}:${exp}`)
    .digest("base64url");
}

/**
 * A link that downloads the file without signing in, for FILE_LINK_TTL_SEC.
 * It names the token that asked for it, so revoking the token kills it, and
 * the download checks access again.
 */
export function fileLink(principal: McpPrincipal, attachmentId: string, now = Date.now()) {
  const exp = Math.floor(now / 1000) + FILE_LINK_TTL_SEC;
  const url = new URL(`/api/mcp/files/${attachmentId}`, env.APP_URL);
  url.searchParams.set("tid", principal.tokenId);
  url.searchParams.set("exp", String(exp));
  url.searchParams.set("sig", sign(attachmentId, principal.tokenId, exp));
  return { url: url.toString(), expiresAt: new Date(exp * 1000) };
}

/** The token id a valid, unexpired link was issued to; null otherwise. */
export function verifyFileLink(
  attachmentId: string,
  params: URLSearchParams,
  now = Date.now(),
): string | null {
  const tokenId = params.get("tid") ?? "";
  const exp = Number(params.get("exp"));
  const sig = params.get("sig") ?? "";
  if (!tokenId || !sig || !Number.isInteger(exp)) return null;
  const nowSec = Math.floor(now / 1000);
  // Expired, or claims to last longer than a link ever does.
  if (exp < nowSec || exp > nowSec + FILE_LINK_TTL_SEC + 60) return null;
  return safeEqual(sig, sign(attachmentId, tokenId, exp)) ? tokenId : null;
}

/** The image's bytes as base64, when it's a type and size a model can look at. */
export async function inlineImage(a: {
  storageKey: string;
  mimeType: string;
  size: number;
  width?: number | null;
  height?: number | null;
}): Promise<{ data: string; mimeType: string } | null> {
  if (!INLINE_IMAGE_TYPES.has(a.mimeType) || a.size > INLINE_IMAGE_MAX_BYTES) return null;
  if ((a.width ?? 0) > INLINE_IMAGE_MAX_SIDE || (a.height ?? 0) > INLINE_IMAGE_MAX_SIDE)
    return null;
  const bytes = await blobStore().read(a.storageKey);
  if (!bytes || bytes.length > INLINE_IMAGE_MAX_BYTES) return null;
  return { data: bytes.toString("base64"), mimeType: a.mimeType };
}

/* ───────────────────────── email attachments (D-158) ───────────────────────── */

function signMail(attachmentId: string, tokenId: string, exp: number) {
  return createHmac("sha256", env.DOPL_ENCRYPTION_KEY)
    .update(`mcp-mail-file:${attachmentId}:${tokenId}:${exp}`)
    .digest("base64url");
}

export function emailFileLink(principal: McpPrincipal, attachmentId: string, now = Date.now()) {
  const exp = Math.floor(now / 1000) + FILE_LINK_TTL_SEC;
  const url = new URL(`/api/mcp/mail-files/${attachmentId}`, env.APP_URL);
  url.searchParams.set("tid", principal.tokenId);
  url.searchParams.set("exp", String(exp));
  url.searchParams.set("sig", signMail(attachmentId, principal.tokenId, exp));
  return { url: url.toString(), expiresAt: new Date(exp * 1000) };
}

export function verifyEmailFileLink(
  attachmentId: string,
  params: URLSearchParams,
  now = Date.now(),
): string | null {
  const tokenId = params.get("tid") ?? "";
  const exp = Number(params.get("exp"));
  const sig = params.get("sig") ?? "";
  if (!tokenId || !sig || !Number.isInteger(exp)) return null;
  const nowSec = Math.floor(now / 1000);
  if (exp < nowSec || exp > nowSec + FILE_LINK_TTL_SEC + 60) return null;
  return safeEqual(sig, signMail(attachmentId, tokenId, exp)) ? tokenId : null;
}

/**
 * An attachment on a shared-mailbox email thread this token may read.
 * Personal mailboxes stay closed (D-138). When `fetchIfMissing` is true and
 * the caller is a person, lazy-fetches uncached Gmail attachments.
 */
export async function findEmailAttachment(
  principal: McpPrincipal,
  run: McpRun | null,
  id: string,
  opts: { fetchIfMissing?: boolean } = {},
) {
  const missing = new McpError(
    "not_found",
    "That email attachment doesn't exist or isn't visible to you.",
  );
  const allowAllShared = principal.kind === "PERSON" && principal.scopes.has("email_threads:read");
  const mailbox =
    principal.kind === "PERSON"
      ? { AND: [readableMailboxWhere(mcpCtx(principal, null)), { ownerId: null }] }
      : { ownerId: null, deletedAt: null };
  const threadFilter = allowAllShared
    ? { workspaceId: principal.workspace.id, mailbox }
    : {
        workspaceId: principal.workspace.id,
        mailbox,
        OR: [
          { assigneeId: principal.user.userId },
          ...(run?.workItemId ? [{ references: { some: { workItemId: run.workItemId } } }] : []),
        ],
      };
  const a = await db.emailAttachment.findFirst({
    where: { id, message: { workspaceId: principal.workspace.id, thread: threadFilter } },
    select: {
      id: true,
      filename: true,
      mimeType: true,
      size: true,
      storageKey: true,
      createdAt: true,
      message: {
        select: {
          threadId: true,
          fromAddress: true,
          fromName: true,
        },
      },
    },
  });
  if (!a) throw missing;
  let storageKey = a.storageKey;
  if (!storageKey && opts.fetchIfMissing && principal.kind === "PERSON") {
    const resolved = await resolveEmailAttachment(mcpCtx(principal, null), a.id).catch(() => null);
    storageKey = resolved?.storageKey ?? null;
  }
  return {
    id: a.id,
    threadId: a.message.threadId,
    filename: a.filename,
    mimeType: a.mimeType,
    size: a.size,
    storageKey,
    createdAt: a.createdAt,
    from: a.message.fromName
      ? `${a.message.fromName} <${a.message.fromAddress}>`
      : a.message.fromAddress,
  };
}
