import "server-only";
import nodemailer from "nodemailer";
import { logger } from "@/server/logger";
import { writeAuditLog } from "@/server/audit/log";

/**
 * Outgoing e-mail (anti-theft alerts now, the partners' monthly report later),
 * sent from the Workspace alias noreply@example.com (docs/plan-anti-theft.md §1).
 *
 * Production uses the Google Workspace **SMTP relay** (SMTP_HOST=smtp-relay.gmail.com):
 * no password — Google accepts mail from our server's IP addresses, set in the
 * Admin console. Workspace no longer accepts password sign-in from apps. SMTP_USER /
 * SMTP_PASS remain for any other provider that wants a login.
 *
 * Only production's .env has SMTP_HOST. Staging is a copy of the production
 * database — partner addresses included — so it must never send: without
 * SMTP_HOST, or with RECEPTOR_ENV=staging, a mail is only logged.
 */

export type Mail = {
  to: string[];
  subject: string;
  text: string;
  /** Where a reply goes, e.g. the visitor who filled in the website's offer form. */
  replyTo?: string;
  attachments?: { filename: string; content: Buffer }[];
};

export function mailEnabled(): boolean {
  return Boolean(process.env.SMTP_HOST) && process.env.RECEPTOR_ENV !== "staging";
}

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

function getTransport() {
  transport ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: false,
    requireTLS: true,
    // The relay checks who we are by IP; a real EHLO name avoids rejections.
    name: process.env.SMTP_HELO ?? "receptor.example.com",
    ...(process.env.SMTP_USER && process.env.SMTP_PASS ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } } : {}),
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
      from: process.env.MAIL_FROM ?? "Receptor <noreply@example.com>",
      to,
      subject: mail.subject,
      text: mail.text,
      replyTo: mail.replyTo,
      attachments: mail.attachments,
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
