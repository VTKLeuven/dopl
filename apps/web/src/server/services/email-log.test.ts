import { describe, expect, it } from "vitest";
import { db } from "../db";
import { emailLogStats, listEmailLog } from "../queries/email-log";
import { makeMember, makeWorkspace } from "../testing/fixtures";
import { retryEmail, sendTestEmail } from "./email-log";

const row = (data: {
  workspaceId?: string | null;
  userId?: string | null;
  templateKey: string;
  to: string;
  status?: "QUEUED" | "SENT" | "FAILED";
  error?: string;
  createdAt?: Date;
}) =>
  db.outboundEmail.create({
    data: {
      workspaceId: data.workspaceId ?? null,
      userId: data.userId ?? null,
      kind: data.templateKey,
      templateKey: data.templateKey,
      toAddress: data.to,
      subject: data.templateKey,
      payload: { url: "https://dopl.test/secret-link" },
      status: data.status ?? "SENT",
      error: data.error ?? null,
      sentAt: data.status === "SENT" || !data.status ? new Date() : null,
      ...(data.createdAt ? { createdAt: data.createdAt } : {}),
    },
  });

describe("email log (D-160)", () => {
  it("lists the workspace's emails and its members' sign-in links, never others'", async () => {
    const ws = await makeWorkspace();
    const admin = await makeMember(ws, "ADMIN", "Ann Admin");
    const other = await makeMember(await makeWorkspace(), "ADMIN", "Olga Other");
    await row({ workspaceId: ws.id, templateKey: "intake.accepted", to: "sam@example.test" });
    await row({
      userId: admin.actor.userId,
      templateKey: "auth.magic_link",
      to: admin.actor.email,
    });
    await row({
      userId: other.actor.userId,
      templateKey: "auth.magic_link",
      to: other.actor.email,
    });
    await row({
      workspaceId: ws.id,
      templateKey: "intake.completed",
      to: "kim@example.test",
      status: "FAILED",
      error: "550 mailbox unavailable",
    });

    const all = await listEmailLog(admin, {});
    expect(all.rows.map((r) => r.to).sort()).toEqual(
      [admin.actor.email, "kim@example.test", "sam@example.test"].sort(),
    );
    // Payloads (live links) never leave the server.
    expect(JSON.stringify(all)).not.toContain("secret-link");
    const failed = await listEmailLog(admin, { status: "FAILED" });
    expect(failed.rows).toMatchObject([{ to: "kim@example.test", canRetry: true }]);
    expect((await listEmailLog(admin, { to: "SAM@" })).rows).toHaveLength(1);

    const stats = await emailLogStats(admin);
    expect(stats).toMatchObject({ sent24h: 2, failed24h: 1, stuck: 0 });
    expect(stats.lastFailure?.error).toBe("550 mailbox unavailable");
  });

  it("flags emails stuck in the queue", async () => {
    const ws = await makeWorkspace();
    const admin = await makeMember(ws, "ADMIN");
    await row({
      workspaceId: ws.id,
      templateKey: "intake.accepted",
      to: "sam@example.test",
      status: "QUEUED",
      createdAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    expect((await emailLogStats(admin)).stuck).toBe(1);
  });

  it("sends a test email to yourself and retries failed ones, but not expired links", async () => {
    const ws = await makeWorkspace();
    const admin = await makeMember(ws, "ADMIN");
    const member = await makeMember(ws, "MEMBER");
    const test = await sendTestEmail(admin);
    const queued = await db.outboundEmail.findUniqueOrThrow({ where: { id: test.id } });
    expect(queued).toMatchObject({ templateKey: "system.test", toAddress: admin.actor.email });

    const failed = await row({
      workspaceId: ws.id,
      templateKey: "intake.completed",
      to: "kim@example.test",
      status: "FAILED",
      error: "timeout",
    });
    await retryEmail(admin, failed.id);
    expect(await db.outboundEmail.findUniqueOrThrow({ where: { id: failed.id } })).toMatchObject({
      status: "QUEUED",
      error: null,
    });
    const link = await row({
      userId: member.actor.userId,
      templateKey: "auth.magic_link",
      to: member.actor.email,
      status: "FAILED",
    });
    await expect(retryEmail(admin, link.id)).rejects.toThrow("not_retryable");

    await expect(sendTestEmail(member)).rejects.toThrow();
    await expect(listEmailLog(member, {})).rejects.toThrow();
    const audits = await db.auditLog.findMany({
      where: { workspaceId: ws.id, action: { startsWith: "email." } },
      select: { action: true },
      orderBy: { id: "asc" },
    });
    expect(audits.map((a) => a.action)).toEqual(["email.test_sent", "email.retried"]);
  });
});
