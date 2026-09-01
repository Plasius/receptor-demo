import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import {
  checkCampaignApproval,
  computeProofSentDueAt,
  computeAcceptanceDueAt,
  isAcceptanceAutoCloseDue,
} from "@/server/campaign/queries";
import { checkInvoiceIssueGate } from "@/server/invoicing/gates";
import { createMonthlyDraftInvoiceForCampaign } from "@/server/invoicing/issue";
import { runDeadlineSweep } from "@/server/jobs/handlers/deadlines";
import { monthRange } from "@/lib/dates";
import { createTestNetwork, createTestClient, createTestCampaign, createTestBooking, createTestUser } from "./fixtures";

afterAll(async () => {
  await prisma.$disconnect();
});

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("checkCampaignApproval (four-eyes on new campaigns)", () => {
  it("rejects approval by the same user who created the campaign", () => {
    const result = checkCampaignApproval({ approvalStatus: "pending_approval", createdById: "user-1" }, "user-1");
    expect(result.ok).toBe(false);
  });

  it("accepts approval by a different user", () => {
    const result = checkCampaignApproval({ approvalStatus: "pending_approval", createdById: "user-1" }, "user-2");
    expect(result).toEqual({ ok: true });
  });

  it("rejects approving an already-approved campaign", () => {
    const result = checkCampaignApproval({ approvalStatus: "approved", createdById: "user-1" }, "user-2");
    expect(result.ok).toBe(false);
  });
});

describe("proof-of-play date math", () => {
  it("proof-sent due date is exactly 48 hours after first publication", () => {
    const due = computeProofSentDueAt(d("2026-08-10"));
    expect(due.toISOString()).toBe(new Date(d("2026-08-10").getTime() + 48 * 3600_000).toISOString());
  });

  it("acceptance due date skips weekends (2 working days from a Friday lands on Tuesday)", () => {
    const friday = d("2026-08-14"); // 2026-08-14 is a Friday
    const due = computeAcceptanceDueAt(friday);
    expect(due.getUTCDay()).toBe(2); // Tuesday
    expect(due.toISOString().slice(0, 10)).toBe("2026-08-18");
  });

  it("acceptance auto-close is not due before the 2 working days elapse", () => {
    const friday = d("2026-08-14");
    const monday = d("2026-08-17"); // only 1 working day later
    expect(isAcceptanceAutoCloseDue(friday, monday)).toBe(false);
  });

  it("acceptance auto-close is due once the 2 working days have elapsed", () => {
    const friday = d("2026-08-14");
    const tuesday = d("2026-08-18");
    expect(isAcceptanceAutoCloseDue(friday, tuesday)).toBe(true);
  });
});

describe("checkInvoiceIssueGate (REQ-M7-01)", () => {
  it("allows a non-campaign (manual) invoice through unconditionally", () => {
    expect(checkInvoiceIssueGate(null)).toEqual({ ok: true });
  });

  it("rejects when the campaign has no first publication date", () => {
    expect(checkInvoiceIssueGate({ firstPublicationDate: null }).ok).toBe(false);
  });

  it("rejects when the first publication date is in the future", () => {
    const now = d("2026-08-01");
    const result = checkInvoiceIssueGate({ firstPublicationDate: d("2026-09-01") }, now);
    expect(result.ok).toBe(false);
  });

  it("allows once the first publication date has passed", () => {
    const now = d("2026-08-01");
    const result = checkInvoiceIssueGate({ firstPublicationDate: d("2026-07-01") }, now);
    expect(result).toEqual({ ok: true });
  });
});

describe("createMonthlyDraftInvoiceForCampaign skips unapproved campaigns (four-eyes gate)", () => {
  it("does not bill a campaign still pending approval, even with active bookings", async () => {
    const network = await createTestNetwork();
    const client = await createTestClient();
    const campaign = await createTestCampaign({
      clientId: client.id,
      startDate: d("2026-09-01"),
      endDate: d("2026-11-01"),
      approvalStatus: "pending_approval",
    });
    await createTestBooking({
      networkId: network.id,
      clientId: client.id,
      campaignId: campaign.id,
      slotIndex: 0,
      startDate: d("2026-09-01"),
      endDate: d("2026-11-01"),
      priceMinor: 100000,
    });

    const september = monthRange(2026, 8);
    const invoiceId = await createMonthlyDraftInvoiceForCampaign(campaign.id, september.start, september.end);
    expect(invoiceId).toBeNull();

    const invoices = await prisma.invoice.findMany({ where: { campaignId: campaign.id } });
    expect(invoices).toHaveLength(0);
  });
});

describe("runDeadlineSweep — proof-of-play (REQ: 48h proof-sent + 2 working day acceptance)", () => {
  it("creates a proof_sent deadline once first publication date is set", async () => {
    await createTestUser("admin");
    const client = await createTestClient();
    const campaign = await createTestCampaign({
      clientId: client.id,
      startDate: d("2026-08-01"),
      endDate: d("2026-09-01"),
      firstPublicationDate: d("2026-08-10"),
    });

    await runDeadlineSweep();

    const deadline = await prisma.deadline.findUnique({
      where: { entityType_entityId_kind: { entityType: "Campaign", entityId: campaign.id, kind: "proof_sent" } },
    });
    expect(deadline).not.toBeNull();
    expect(deadline!.resolvedAt).toBeNull();
    expect(deadline!.dueAt.toISOString()).toBe(computeProofSentDueAt(d("2026-08-10")).toISOString());
  });

  it("resolves proof_sent and opens proof_acceptance once the proof is recorded as sent", async () => {
    await createTestUser("admin");
    const client = await createTestClient();
    const campaign = await createTestCampaign({
      clientId: client.id,
      startDate: d("2026-08-01"),
      endDate: d("2026-09-01"),
      firstPublicationDate: d("2026-08-10"),
    });
    await runDeadlineSweep();

    // Relative to "now", not a hard-coded date: the assertion below requires the
    // 2-working-day acceptance window to still be OPEN, which a fixed past date
    // stops satisfying as soon as real time moves past it.
    await prisma.campaign.update({ where: { id: campaign.id }, data: { proofSentAt: new Date() } });
    await runDeadlineSweep();

    const proofSent = await prisma.deadline.findUnique({
      where: { entityType_entityId_kind: { entityType: "Campaign", entityId: campaign.id, kind: "proof_sent" } },
    });
    expect(proofSent!.resolvedAt).not.toBeNull();

    const acceptance = await prisma.deadline.findUnique({
      where: { entityType_entityId_kind: { entityType: "Campaign", entityId: campaign.id, kind: "proof_acceptance" } },
    });
    expect(acceptance).not.toBeNull();
    expect(acceptance!.resolvedAt).toBeNull();
  });

  it("auto-closes acceptance to 'accepted' once the campaign's proof was sent long enough ago", async () => {
    await createTestUser("admin");
    const client = await createTestClient();
    const campaign = await createTestCampaign({
      clientId: client.id,
      startDate: d("2020-01-01"),
      endDate: d("2020-02-01"),
      firstPublicationDate: d("2020-01-01"),
    });
    // Régen elküldve — a mai naphoz képest garantáltan letelt már a 2 munkanap.
    await prisma.campaign.update({ where: { id: campaign.id }, data: { proofSentAt: d("2020-01-02") } });

    await runDeadlineSweep();

    const updated = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(updated.acceptanceStatus).toBe("accepted");

    const acceptance = await prisma.deadline.findUnique({
      where: { entityType_entityId_kind: { entityType: "Campaign", entityId: campaign.id, kind: "proof_acceptance" } },
    });
    expect(acceptance!.resolvedAt).not.toBeNull();
  });
});
