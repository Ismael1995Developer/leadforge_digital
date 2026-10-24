/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada nos demais `*.integration.test.ts` do projeto.
 *
 * Cobre `markPaid` (baixa manual de fatura pelo painel) — não tinha nenhum
 * teste direto até aqui. Foco desta suíte é o efeito colateral novo (Fase
 * 9-PR2): `advanceDealAfterInitialChargeSettled` roda depois da baixa, sem
 * nunca desfazê-la se falhar. A matriz completa do gate financeiro em si
 * (quantas invoices iniciais, PAID/PENDING/CANCELLED, concorrência) já está
 * coberta em `../crm/repository.deal-advance.integration.test.ts` — aqui só
 * confirma que `markPaid` de fato aciona o gate ponta a ponta.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.markPaid.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// Mesma justificativa dos demais testes de integração deste fluxo:
// markPaid → advanceDealAfterInitialChargeSettled → crm/repository, que
// importa spaces/server e tenant/context — puxam next/headers + @/auth,
// server-only, fora do runtime de requisição do Next.js. Nenhum dos dois é
// chamado de fato (o gate resolve tudo por proposalId/dealId explícitos).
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
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import { markPaid } from "./repository";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";
// O repositório exige tenant explícito desde o hotfix financeiro: nada de
// herdar "leadforge" por omissão. Aqui os lançamentos nascem no tenant padrão
// e o teste diz isso em voz alta. `canSeeSensitive: true` porque a baixa em si
// não é o objeto destes testes — a proteção de remuneração tem suíte própria.
const ESCOPO = { tenantId: systemFinanceTenantId(), canSeeSensitive: true };

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const createdInvoiceIds: string[] = [];
const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste markPaid ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestDeal(clientId: string) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Deal de teste (markPaid) ${randomUUID()}`,
      clientId,
      stage: "PROPOSAL_SENT",
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

async function createTestProposal(clientId: string, dealId: string) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      dealId,
      shareToken: randomUUID(),
      title: `Proposta de teste (markPaid) ${randomUUID()}`,
      items: [],
      total: 500,
      status: "ACCEPTED",
    },
  });
  createdProposalIds.push(proposal.id);
  return proposal;
}

async function createTestInvoice(params: {
  clientId: string;
  proposalId: string;
  isInitialCharge: boolean;
}) {
  const invoice = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      proposalId: params.proposalId,
      type: "RECEIVABLE",
      description: "Fatura de teste (markPaid)",
      amount: 500,
      dueDate: new Date(),
      status: "PENDING",
      shareToken: randomUUID(),
      isInitialCharge: params.isInitialCharge,
    },
  });
  createdInvoiceIds.push(invoice.id);
  return invoice;
}

afterEach(async () => {
  const invoiceIds = createdInvoiceIds.splice(0);
  if (invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }
  const proposalIds = createdProposalIds.splice(0);
  if (proposalIds.length) {
    await prisma.commercialFlowEvent
      .deleteMany({ where: { proposalId: { in: proposalIds } } })
      .catch(() => undefined);
    await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  }
  const dealIds = createdDealIds.splice(0);
  if (dealIds.length) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  const clientIds = createdClientIds.splice(0);
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
});

describe("markPaid — financial gate (Fase 9-PR2)", () => {
  it("baixa manual de Invoice inicial avança o Deal pra WON", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
    });

    const updated = await markPaid(invoice.id, ESCOPO);
    expect(updated.status).toBe("PAID");

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).toBe("WON");
  });

  it("baixa manual de Invoice NÃO-inicial não avança o Deal", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: false,
    });

    await markPaid(invoice.id, ESCOPO);

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
  });
});
