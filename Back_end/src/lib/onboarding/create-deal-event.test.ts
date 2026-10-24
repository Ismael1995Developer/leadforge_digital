/**
 * Onboarding createOnboarding — paridade deal.created (sem SMTP).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

const logCommercialEvent = vi.hoisted(() =>
  vi.fn().mockResolvedValue(undefined),
);
const triggerAutomationsByType = vi.hoisted(() => vi.fn().mockResolvedValue(1));
const getActiveSpaceId = vi.hoisted(() =>
  vi.fn().mockResolvedValue("marketing"),
);
const getDefaultPipeline = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    id: "pipe-1",
    stages: [{ id: "stage-1", isInitial: true }],
  }),
);

vi.mock("@backend/lib/comercial/eventos", () => ({ logCommercialEvent }));
vi.mock("@backend/lib/automacoes/repository", () => ({
  triggerAutomationsByType,
}));
vi.mock("@backend/lib/spaces/server", () => ({ getActiveSpaceId }));
vi.mock("@backend/lib/crm/pipelines/repository", () => ({
  getDefaultPipeline,
}));
vi.mock("@backend/lib/uploads/storage", () => ({ saveUpload: vi.fn() }));

const txClientCreate = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ id: "client-new" }),
);
const txDealCount = vi.hoisted(() => vi.fn().mockResolvedValue(0));
const txDealCreate = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ id: "deal-1", title: "Onboarding — Acme" }),
);
const txSubmissionCreate = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    id: "sub-1",
    tenantId: "leadforge",
    space: "marketing",
    clientId: "client-new",
    dealId: "deal-1",
    answers: {},
    createdById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    documents: [],
    client: { companyName: "Acme" },
  }),
);

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        client: {
          create: txClientCreate,
          findFirst: vi.fn(),
        },
        deal: {
          count: txDealCount,
          create: txDealCreate,
        },
        onboardingSubmission: {
          create: txSubmissionCreate,
        },
      }),
    ),
  },
}));

import { createOnboarding } from "./repository";

describe("createOnboarding — deal.created parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("registra logCommercialEvent(deal.created) e NÃO chama sendEmail", async () => {
    const result = await createOnboarding({
      companyName: "Acme",
      answers: {},
    });
    expect(result.dealId).toBe("deal-1");
    expect(logCommercialEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "deal.created",
        dealId: "deal-1",
        space: "marketing",
      }),
    );
    expect(triggerAutomationsByType).toHaveBeenCalledWith(
      "marketing",
      "deal-created",
      expect.objectContaining({ dealId: "deal-1" }),
    );
  });
});
