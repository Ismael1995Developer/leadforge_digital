import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import type { CommercialTermsV2 } from "./commercial-terms";
import {
  createProposal,
  getProposal,
  listProposalVersions,
  sendProposal,
  updateProposal,
} from "./repository";

const proposalIds: string[] = [];
const serviceIds: string[] = [];
const clientIds: string[] = [];

const initialTerms: CommercialTermsV2 = {
  version: 2,
  paymentMethods: {
    pix: { enabled: true, discountBps: 0 },
    creditCard: { enabled: true, maxInstallments: 6 },
    boleto: { enabled: false },
  },
};

afterEach(async () => {
  await prisma.proposal.deleteMany({
    where: { id: { in: proposalIds.splice(0) } },
  });
  await prisma.service.deleteMany({
    where: { id: { in: serviceIds.splice(0) } },
  });
  await prisma.client.deleteMany({
    where: { id: { in: clientIds.splice(0) } },
  });
  vi.clearAllMocks();
});

/** Cliente qualificado (PR 5) — este arquivo testa o snapshot de condições
 *  comerciais v2, não qualificação; precisa só de um Client que passe no
 *  gate pra não confundir os dois testes. */
async function createQualifiedTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: "leadforge",
      space: "marketing",
      companyName: `Cliente P1A ${randomUUID()}`,
      personType: "PF",
      cpfCnpj: "111.444.777-35",
      email: `cliente-${randomUUID()}@example.com`,
      whatsapp: "51999999999",
    },
  });
  clientIds.push(client.id);
  return client;
}

async function createCatalogService() {
  const service = await prisma.service.create({
    data: {
      tenantId: "leadforge",
      space: "marketing",
      name: `Serviço P1A ${randomUUID()}`,
      type: "RECURRING",
      recurrence: "MONTHLY",
      idealPrice: 330,
    },
  });
  serviceIds.push(service.id);
  return service;
}

describe("Proposal v2 — persistência e ProposalVersion", () => {
  it("congela cada versão das condições comerciais sem alterar o snapshot anterior", async () => {
    const service = await createCatalogService();
    const client = await createQualifiedTestClient();
    const created = await createProposal({
      title: "Proposta comercial v2",
      clientId: client.id,
      items: [{ kind: "service", refId: service.id }],
      billingPlanVersion: 2,
      contractTermMonths: 3,
      recurringCadenceMonths: 1,
      setupInstallmentCount: 1,
      setupInstallmentCadenceMonths: 1,
      commercialTermsSnapshot: initialTerms,
    });
    proposalIds.push(created.id);

    const changedTerms: CommercialTermsV2 = {
      ...initialTerms,
      paymentMethods: {
        ...initialTerms.paymentMethods,
        pix: { enabled: true, discountBps: 500 },
        creditCard: { enabled: true, maxInstallments: 12 },
      },
    };
    const updated = await updateProposal(created.id, {
      contractTermMonths: 6,
      commercialTermsSnapshot: changedTerms,
    });

    expect(updated).toMatchObject({
      billingPlanVersion: 2,
      contractTermMonths: 6,
      recurringCadenceMonths: 1,
      setupInstallmentCount: 1,
      setupInstallmentCadenceMonths: 1,
      commercialTermsSnapshot: changedTerms,
      version: 2,
    });

    const versions = await listProposalVersions(created.id);
    expect(versions).toHaveLength(2);
    expect(versions[0]?.snapshot).toMatchObject({
      billingPlanVersion: 2,
      contractTermMonths: 6,
      commercialTermsSnapshot: changedTerms,
      billingPlan: {
        version: 2,
        termMonths: 6,
        recurringTotalCents: 198_000,
        contractTotalCents: 198_000,
      },
    });
    expect(versions[1]?.snapshot).toMatchObject({
      billingPlanVersion: 2,
      contractTermMonths: 3,
      commercialTermsSnapshot: initialTerms,
    });
  });

  it("congela o plano no envio e uma edição posterior volta a DRAFT com novo token", async () => {
    const service = await createCatalogService();
    const client = await createQualifiedTestClient();
    const created = await createProposal({
      title: "Proposta v2 para envio",
      clientId: client.id,
      items: [{ kind: "service", refId: service.id }],
      billingPlanVersion: 2,
      contractTermMonths: 3,
      recurringCadenceMonths: 1,
      setupInstallmentCount: 1,
      setupInstallmentCadenceMonths: 1,
      commercialTermsSnapshot: initialTerms,
    });
    proposalIds.push(created.id);

    const sent = await sendProposal(created.id);
    const sentVersions = await listProposalVersions(created.id);
    expect(sentVersions[0]?.snapshot).toMatchObject({
      status: "SENT",
      billingPlan: {
        cycles: [
          { monthOffset: 0, totalCents: 33_000 },
          { monthOffset: 1, totalCents: 33_000 },
          { monthOffset: 2, totalCents: 33_000 },
        ],
        contractTotalCents: 99_000,
      },
    });

    const edited = await updateProposal(created.id, {
      contractTermMonths: 6,
    });
    expect(edited.status).toBe("DRAFT");
    expect(edited.shareToken).not.toBe(sent.shareToken);
    expect(edited.version).toBe(2);
  });

  it("Proposal v1 persistida com campos null continua legível", async () => {
    const legacy = await prisma.proposal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        title: `Proposal v1 ${randomUUID()}`,
        items: [],
        total: 0,
      },
    });
    proposalIds.push(legacy.id);

    await expect(getProposal(legacy.id)).resolves.toMatchObject({
      billingPlanVersion: null,
      contractTermMonths: null,
      recurringCadenceMonths: null,
      setupInstallmentCount: null,
      setupInstallmentCadenceMonths: null,
      commercialTermsSnapshot: null,
    });
  });
});
