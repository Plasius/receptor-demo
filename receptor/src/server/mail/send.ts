import "server-only";
import nodemailer from "nodemailer";
import { logger } from "@/server/logger";
import { writeAuditLog } from "@/server/audit/log";

/**
 * Outgoing e-mail (anti-theft alerts now, the partners' monthly report later).
 * Google Workspace SMTP as operator@example.com with an app password; the sender
 * is the Workspace alias noreply@example.com (docs/plan-anti-theft.md §1).
 *
 * Only production has SMTP_USER / SMTP_PASS. Staging is a copy of the
 * production database — partner addresses included — so it must never send:
 * without credentials, or with RECEPTOR_ENV=staging, a mail is only logged.
 */

export type Mail = { to: string[]; subject: string; text: string };

export function mailEnabled(): boolean {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS) && process.env.RECEPTOR_ENV !== "staging";
}

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

function getTransport() {
  transport ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST ?? "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: false,
    requireTLS: true,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  return transport;
}

/** Sends (or, where mail is off, logs) one e-mail. True when it went out. Never throws. */
export async function sendMail(mail: Mail, entity: { type: string; id: string }): Promise<boolean> {
  const to = mail.to.filter(Boolean);
  if (to.length === 0) return false;
  if (!mailEnabled()) {
    logger.info({ to, subject: mail.subject }, "e-mail nem küldve (nincs SMTP beállítva / staging)");
    return false;
  }
  try {
    await getTransport().sendMail({
      from: process.env.MAIL_FROM ?? `Receptor <${process.env.SMTP_USER}>`,
      to,
      subject: mail.subject,
      text: mail.text,
    });
    await writeAuditLog({
      userId: null,
      action: "mail_sent",
      entityType: entity.type,
      entityId: entity.id,
      changes: { to: { old: null, new: to.join(", ") }, subject: { old: null, new: mail.subject } },
    });
    return true;
  } catch (e) {
    logger.error({ err: e, to, subject: mail.subject }, "e-mail küldési hiba");
    return false;
  }
}
