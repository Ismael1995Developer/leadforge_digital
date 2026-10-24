/**
 * Claim CAS da EmailDeliveryQueue — dois workers, um SMTP.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

const updateMany = vi.hoisted(() => vi.fn());
const findUnique = vi.hoisted(() => vi.fn());

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    emailDeliveryQueue: {
      updateMany,
      findUnique,
      findUniqueOrThrow: findUnique,
      create: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
  },
}));

import { claimEmailDelivery, enqueueEmailDelivery } from "./delivery-queue";

beforeEach(() => {
  updateMany.mockReset();
  findUnique.mockReset();
});

describe("claimEmailDelivery — concorrência", () => {
  it("só um updateMany vence (count=1)", async () => {
    updateMany.mockResolvedValueOnce({ count: 1 });
    const a = await claimEmailDelivery("q1", new Date("2026-09-28T12:00:00Z"));
    expect(a).toEqual({ kind: "CLAIMED", id: "q1" });

    updateMany.mockResolvedValueOnce({ count: 0 });
    findUnique.mockResolvedValueOnce({
      status: "PROCESSING",
      scheduledFor: new Date("2026-09-28T11:00:00Z"),
      claimedAt: new Date("2026-09-28T12:00:00Z"),
    });
    const b = await claimEmailDelivery("q1", new Date("2026-09-28T12:00:01Z"));
    expect(b).toEqual({ kind: "SKIP", reason: "busy" });
  });
});

describe("enqueueEmailDelivery — idempotência", () => {
  it("reusa linha existente (não cria segunda)", async () => {
    findUnique.mockResolvedValueOnce({ id: "q-existing", status: "WAITING" });
    const r = await enqueueEmailDelivery({
      tenantId: "leadforge",
      space: "marketing",
      eventKey: "client.welcome",
      idempotencyKey: "client.welcome:c1",
      scheduledFor: new Date(),
      eventOccurredAt: new Date(),
      payload: { subject: "x" },
      recipientHint: { kind: "fixed", to: "a@b.c" },
    });
    expect(r).toEqual({
      id: "q-existing",
      created: false,
      status: "WAITING",
    });
  });
});
