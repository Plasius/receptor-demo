import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/client";
import { runDeadlineSweep } from "@/server/jobs/handlers/deadlines";
import { STATUTORY_DEADLINE_TYPES } from "@/server/compliance/statutory";
import { createTestUser } from "./fixtures";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("runDeadlineSweep — statutory obligations (REQ-M8-06)", () => {
  it("creates a Deadline row for every statutory obligation type", async () => {
    await createTestUser("admin");
    await runDeadlineSweep();

    for (const type of STATUTORY_DEADLINE_TYPES) {
      const deadline = await prisma.deadline.findUnique({
        where: {
          entityType_entityId_kind: { entityType: "StatutoryObligation", entityId: type.entityId, kind: type.kind },
        },
      });
      expect(deadline).not.toBeNull();
      expect(deadline!.dueAt.getTime()).toBeGreaterThan(Date.now());
    }
  });

  it("does not touch a still-valid statutory deadline on re-run (respects manual resolution within the period)", async () => {
    await createTestUser("admin");
    await runDeadlineSweep();

    const before = await prisma.deadline.findUniqueOrThrow({
      where: { entityType_entityId_kind: { entityType: "StatutoryObligation", entityId: "vat", kind: "statutory_vat" } },
    });
    await prisma.deadline.update({ where: { id: before.id }, data: { resolvedAt: new Date(), outcome: "Bevallva." } });

    await runDeadlineSweep();

    const after = await prisma.deadline.findUniqueOrThrow({
      where: { entityType_entityId_kind: { entityType: "StatutoryObligation", entityId: "vat", kind: "statutory_vat" } },
    });
    expect(after.resolvedAt).not.toBeNull(); // a sweep nem törölte a kézi lezárást, mert a periódus még nem járt le
    expect(after.dueAt.getTime()).toBe(before.dueAt.getTime());
  });
});
