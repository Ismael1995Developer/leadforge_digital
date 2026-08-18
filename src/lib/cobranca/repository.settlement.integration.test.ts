/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção já documentada em `../contratos/repository.sign.integration.test.ts`
 * (concorrência/estado real de banco não dá pra provar com mock de Prisma).
 *
 * Cobre `settleInvoiceFromApprovedPayment` (Fase 7.9 — observabilidade de
 * domínio em Pagamentos/Mercado Pago): a baixa da fatura em si sempre
 * acontece (idempotente); o que este teste prova é o log técnico CRITICAL
 * do catch silencioso de liberação de serviço avulso — sucesso não gera
 * nenhum, falha gera exatamente 1, sem nunca reverter a baixa da fatura.
 *
 * `activateServicesForPaidProposal` é mockada cirurgicamente (mesmo padrão
 * de `createInvoice` em
 * `../../app/api/painel/contratos/[id]/reprocessar-cobranca/route.integration.test.ts`)
 * — não preciso de um Service/ContractedService real pra testar o
 * roteamento do log, só o resultado sucesso/falha dessa função.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.settlement.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// Mesma justificativa dos outros testes de integração deste fluxo:
// cobranca/repository.ts importa (via propostas/contratos) spaces/server,
// que puxa next/headers + @/auth — quebra fora do runtime de requisição do
// Next.js. Nenhum dos dois é chamado de fato (settleInvoiceFromApprovedPayment
// resolve `space` a partir do Invoice, nunca via cookie/sessão).
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});

vi.mock("@/lib/contratos/repository", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/contratos/repository")>();
  return {
    ...actual,
    activateServicesForPaidProposal: vi.fn(),
  };
});

vi.mock("@/lib/observability/logger", () => ({
  logCritical: vi.fn(),
}));

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@/lib/spaces/config";
import type { ProposalItem } from "@/lib/propostas/types";
import { activateServicesForPaidProposal } from "@/lib/contratos/repository";
import { logCritical } from "@/lib/observability/logger";
import { settleInvoiceFromApprovedPayment } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const activateMock = activateServicesForPaidProposal as unknown as ReturnType<
  typeof vi.fn
>;
const logCriticalMock = logCritical as unknown as ReturnType<typeof vi.fn>;

const createdInvoiceIds: string[] = [];
const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Settlement ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
      personType: "PJ",
      cpfCnpj: "00000000000191",
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestProposal(clientId: string) {
  const item: ProposalItem = {
    kind: "service",
    refId: randomUUID(),
    name: "Serviço avulso de teste",
    price: 500,
    billingType: "ONE_TIME",
  };
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      shareToken: randomUUID(),
      title: `Proposta de teste (settlement) ${randomUUID()}`,
      items: [item] as unknown as Prisma.InputJsonValue,
      total: 500,
      status: "ACCEPTED",
    },
  });
  createdProposalIds.push(proposal.id);
  return proposal;
}

function tomorrow(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d;
}

async function createTestInvoice(params: {
  clientId: string;
  proposalId: string;
}) {
  const invoice = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      proposalId: params.proposalId,
      type: "RECEIVABLE",
      description: "Fatura de teste (settlement)",
      amount: 500,
      dueDate: tomorrow(), // no prazo — entra no ramo de liberação de serviço
      status: "PENDING",
    },
  });
  createdInvoiceIds.push(invoice.id);
  return invoice;
}

async function cleanup() {
  const invoiceIds = createdInvoiceIds.splice(0);
  const proposalIds = createdProposalIds.splice(0);
  const clientIds = createdClientIds.splice(0);

  if (invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }
  if (proposalIds.length) {
    await prisma.commercialFlowEvent
      .deleteMany({ where: { proposalId: { in: proposalIds } } })
      .catch(() => undefined);
    await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
}

afterEach(async () => {
  vi.clearAllMocks();
  await cleanup();
});

describe("settleInvoiceFromApprovedPayment — observabilidade (Fase 7.9)", () => {
  it("1. pagamento aprovado + liberação de serviço com sucesso → fatura PAID, nenhum CRITICAL", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    activateMock.mockResolvedValueOnce(undefined);

    const result = await settleInvoiceFromApprovedPayment(
      `invoice:${invoice.id}`,
      "mp-payment-ok-1",
    );

    expect(result).toBe(true);
    const updated = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(updated.status).toBe("PAID");
    expect(updated.paymentId).toBe("mp-payment-ok-1");
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it("2. pagamento aprovado + liberação de serviço falha → fatura AINDA fica PAID, exatamente 1 CRITICAL", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    activateMock.mockRejectedValueOnce(
      new Error("falha simulada na ativação do serviço"),
    );

    const result = await settleInvoiceFromApprovedPayment(
      `invoice:${invoice.id}`,
      "mp-payment-fail-1",
    );

    // A baixa da fatura NUNCA é revertida por essa falha — regra preservada.
    expect(result).toBe(true);
    const updated = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(updated.status).toBe("PAID");

    expect(logCriticalMock).toHaveBeenCalledTimes(1);
    const input = logCriticalMock.mock.calls[0][0];
    expect(input.scope).toBe("pagamentos");
    expect(input.action).toBe("payment-settlement");
    expect(input.space).toBe("marketing");
    expect(input.metadata).toMatchObject({
      invoiceId: invoice.id,
      proposalId: proposal.id,
      paymentIdExterno: "mp-payment-fail-1",
    });
  });

  it("3. fatura já paga (idempotência) não é erro de negócio — não gera CRITICAL mesmo chamando de novo", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    activateMock.mockResolvedValue(undefined);

    await settleInvoiceFromApprovedPayment(
      `invoice:${invoice.id}`,
      "mp-payment-idem-1",
    );
    logCriticalMock.mockClear();

    // Reenvio do mesmo webhook (MP reenvia em timeout/retry) — idempotente,
    // não deveria gerar log nenhum, muito menos CRITICAL.
    const second = await settleInvoiceFromApprovedPayment(
      `invoice:${invoice.id}`,
      "mp-payment-idem-1",
    );

    expect(second).toBe(true);
    expect(logCriticalMock).not.toHaveBeenCalled();
  });
});
