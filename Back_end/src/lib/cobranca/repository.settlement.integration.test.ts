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
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
// afterInvoiceSettled dispara billing.payment_confirmed — sem mock o
// smtp-guard registra tentativa e o afterEach global falha.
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

vi.mock("@backend/lib/contratos/repository", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/contratos/repository")>();
  return {
    ...actual,
    activateServicesForPaidProposal: vi.fn(),
  };
});

vi.mock("@backend/lib/observability/logger", () => ({
  logCritical: vi.fn(),
}));

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@backend/lib/spaces/config";
import type { ProposalItem } from "@backend/lib/propostas/types";
import { activateServicesForPaidProposal } from "@backend/lib/contratos/repository";
import { logCritical } from "@backend/lib/observability/logger";
import type { PaymentResult } from "@backend/lib/pagamentos/types";
import {
  settleInvoiceFromApprovedPayment,
  type InvoiceSettlementPayment,
} from "./repository";
import { resolveInvoiceCheckout } from "./gate";
import { markPaid } from "@backend/lib/financeiro/repository";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";
// O repositório exige tenant explícito desde o hotfix financeiro: nada de
// herdar "leadforge" por omissão. Aqui os lançamentos nascem no tenant padrão
// e o teste diz isso em voz alta. `canSeeSensitive: true` porque a baixa em si
// não é o objeto destes testes — a proteção de remuneração tem suíte própria.
const ESCOPO = { tenantId: systemFinanceTenantId(), canSeeSensitive: true };

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const activateMock = activateServicesForPaidProposal as unknown as ReturnType<
  typeof vi.fn
>;
const logCriticalMock = logCritical as unknown as ReturnType<typeof vi.fn>;

const createdInvoiceIds: string[] = [];
const createdPaymentIds: string[] = [];
const createdProposalIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];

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

async function createTestProposal(clientId: string, dealId?: string) {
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
      dealId: dealId ?? null,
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
  amount?: number;
  isInitialCharge?: boolean;
}) {
  const invoice = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: params.clientId,
      proposalId: params.proposalId,
      type: "RECEIVABLE",
      description: "Fatura de teste (settlement)",
      amount: params.amount ?? 500,
      dueDate: tomorrow(), // no prazo — entra no ramo de liberação de serviço
      status: "PENDING",
      shareToken: randomUUID(),
      isInitialCharge: params.isInitialCharge ?? false,
    },
  });
  createdInvoiceIds.push(invoice.id);
  return invoice;
}

async function createTestDeal(clientId: string) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Deal de teste (settlement) ${randomUUID()}`,
      clientId,
      stage: "PROPOSAL_SENT",
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

async function createTestPayment(
  invoiceId: string,
  amount = 500,
): Promise<InvoiceSettlementPayment> {
  const row = await prisma.payment.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      provider: "mercadopago",
      externalId: `ORD${randomUUID().replace(/-/g, "")}`,
      status: "approved",
      amount,
      currency: "BRL",
      description: "Fatura de teste (settlement)",
      method: "pix",
      reference: `invoice:${invoiceId}`,
    },
  });
  createdPaymentIds.push(row.id);
  return {
    id: row.id,
    tenantId: row.tenantId,
    space: row.space,
    provider: row.provider,
    externalId: row.externalId,
    reference: row.reference,
    status: row.status,
    amount: Number(row.amount),
    currency: row.currency,
    method: row.method,
  };
}

function verifiedPayment(
  payment: InvoiceSettlementPayment,
  overrides: Partial<PaymentResult> = {},
): PaymentResult {
  return {
    externalId: payment.externalId!,
    status: "approved",
    amount: payment.amount,
    paidAmount: payment.amount,
    currency: payment.currency,
    reference: payment.reference?.replace(/[^A-Za-z0-9_-]/g, ""),
    method: payment.method ?? undefined,
    ...overrides,
  };
}

async function cleanup() {
  const invoiceIds = createdInvoiceIds.splice(0);
  const paymentIds = createdPaymentIds.splice(0);
  const proposalIds = createdProposalIds.splice(0);
  const clientIds = createdClientIds.splice(0);

  if (invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }
  if (paymentIds.length) {
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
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
  const dealIds = createdDealIds.splice(0);
  if (dealIds.length) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
}

afterEach(async () => {
  vi.clearAllMocks();
  await cleanup();
});

describe("settleInvoiceFromApprovedPayment — validação e concorrência", () => {
  it("pagamento aprovado correto baixa a Invoice uma única vez", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const payment = await createTestPayment(invoice.id);
    activateMock.mockResolvedValue(undefined);

    const result = await settleInvoiceFromApprovedPayment(
      payment,
      verifiedPayment(payment),
    );

    expect(result).toBe(true);
    const updated = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(updated.status).toBe("PAID");
    expect(updated.paymentId).toBe(payment.id);
    expect(activateMock).toHaveBeenCalledTimes(1);
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it.each([
    ["menor", 99.99],
    ["maior", 100.01],
  ])("pagamento aprovado %s que o esperado não baixa", async (_label, paid) => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });
    const payment = await createTestPayment(invoice.id, 100);

    const result = await settleInvoiceFromApprovedPayment(
      payment,
      verifiedPayment(payment, { paidAmount: paid }),
    );

    expect(result).toBe(false);
    const unchanged = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(unchanged.status).toBe("PENDING");
    expect(unchanged.paymentId).toBeNull();
    expect(logCriticalMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payment-settlement-validation",
        metadata: expect.objectContaining({
          reason: "payment_amount_mismatch",
        }),
      }),
    );
  });

  it("Payment criado por fluxo antigo com R$1 não liquida Invoice de R$100", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });
    const payment = await createTestPayment(invoice.id, 1);

    expect(
      await settleInvoiceFromApprovedPayment(payment, verifiedPayment(payment)),
    ).toBe(false);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe("PENDING");
  });

  it("pagamento approved sem total_paid_amount falha fechado", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });
    const payment = await createTestPayment(invoice.id, 100);

    expect(
      await settleInvoiceFromApprovedPayment(
        payment,
        verifiedPayment(payment, { paidAmount: undefined }),
      ),
    ).toBe(false);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe("PENDING");
    expect(logCriticalMock).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          reason: "payment_amount_mismatch",
        }),
      }),
    );
  });

  it("pagamento approved em moeda diferente de BRL não baixa", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });
    const payment = await createTestPayment(invoice.id, 100);

    expect(
      await settleInvoiceFromApprovedPayment(
        payment,
        verifiedPayment(payment, { currency: "USD" }),
      ),
    ).toBe(false);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe("PENDING");
    expect(logCriticalMock).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          reason: "payment_currency_mismatch",
        }),
      }),
    );
  });

  it("referência do provedor divergente não baixa", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const payment = await createTestPayment(invoice.id);

    const result = await settleInvoiceFromApprovedPayment(
      payment,
      verifiedPayment(payment, { reference: "invoiceerrada" }),
    );

    expect(result).toBe(false);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe("PENDING");
  });

  it("webhook duplicado e polling concorrente não duplicam a BAIXA (status/paidAt/paymentId 1x), mas cada tentativa REEXECUTA a orquestração pós-pagamento com segurança (PR9B, item 6)", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const payment = await createTestPayment(invoice.id);
    const verified = verifiedPayment(payment);
    activateMock.mockResolvedValue(undefined);

    const results = await Promise.all([
      settleInvoiceFromApprovedPayment(payment, verified),
      settleInvoiceFromApprovedPayment(payment, verified),
    ]);
    const replay = await settleInvoiceFromApprovedPayment(payment, verified);

    expect(results).toEqual([true, true]);
    expect(replay).toBe(true);

    const finalInvoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(finalInvoice.status).toBe("PAID");
    expect(finalInvoice.paymentId).toBe(payment.id);

    // PR9B (item 6): replay/corrida perdida NÃO é mais um no-op silencioso —
    // reexecuta a orquestração pós-pagamento (financial gate, liberação de
    // serviço) pra poder reparar uma falha anterior sem tocar a baixa em
    // si. `activateServicesForPaidProposal` já é idempotente por
    // construção (checa `Task` existente antes de criar, contratos/
    // repository.ts) — chamar de novo em cada uma das 3 tentativas (2
    // concorrentes + 1 replay sequencial) é seguro e não duplica Task
    // nenhuma; só o valor do mock (dublê da função real) reflete essas 3
    // chamadas na contagem abaixo.
    expect(activateMock).toHaveBeenCalledTimes(3);
    expect(logCriticalMock).not.toHaveBeenCalled();
  });

  it("um Payment não pode liquidar outra Invoice", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const first = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const second = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const payment = await createTestPayment(first.id);

    expect(
      await settleInvoiceFromApprovedPayment(payment, verifiedPayment(payment)),
    ).toBe(true);
    const forged = {
      ...payment,
      reference: `invoice:${second.id}`,
    };
    expect(
      await settleInvoiceFromApprovedPayment(forged, verifiedPayment(forged)),
    ).toBe(false);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: second.id } }))
        .status,
    ).toBe("PENDING");
  });

  it("falha ao liberar serviço não reverte a baixa e gera CRITICAL seguro", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const payment = await createTestPayment(invoice.id);
    activateMock.mockRejectedValueOnce(new Error("falha simulada"));

    expect(
      await settleInvoiceFromApprovedPayment(payment, verifiedPayment(payment)),
    ).toBe(true);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe("PAID");
    expect(logCriticalMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payment-settlement",
        metadata: expect.objectContaining({
          invoiceId: invoice.id,
          paymentIdExterno: payment.externalId,
        }),
      }),
    );
  });

  it("Fase 9-PR2: Invoice inicial paga via Mercado Pago avança o Deal pra WON (financial gate ponta a ponta)", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
    });
    const payment = await createTestPayment(invoice.id);
    activateMock.mockResolvedValue(undefined);

    expect(
      await settleInvoiceFromApprovedPayment(payment, verifiedPayment(payment)),
    ).toBe(true);

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).toBe("WON");
  });

  it("Fase 9-PR2: Invoice NÃO-inicial paga sozinha não avança o Deal", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: false,
    });
    const payment = await createTestPayment(invoice.id);
    activateMock.mockResolvedValue(undefined);

    expect(
      await settleInvoiceFromApprovedPayment(payment, verifiedPayment(payment)),
    ).toBe(true);

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).not.toBe("WON");
  });
});

describe("resolveInvoiceCheckout — fonte canônica", () => {
  it("resolve valor/tenant/espaço pelo token e rejeita token inválido ou Invoice paga", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });

    const resolved = await resolveInvoiceCheckout(
      `invoice:${invoice.id}`,
      invoice.shareToken,
    );
    expect(resolved).toMatchObject({
      recognized: true,
      allowed: true,
      invoice: {
        id: invoice.id,
        tenantId: TENANT_ID,
        space: SPACE,
        amount: 100,
        currency: "BRL",
      },
    });
    expect(
      await resolveInvoiceCheckout(`invoice:${invoice.id}`, "token-errado"),
    ).toMatchObject({ recognized: true, allowed: false, invoice: null });
    expect(
      await resolveInvoiceCheckout(`invoice:${invoice.id}`, undefined),
    ).toMatchObject({ recognized: true, allowed: false, invoice: null });

    const otherInvoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      amount: 100,
    });
    expect(
      await resolveInvoiceCheckout(
        `invoice:${invoice.id}`,
        otherInvoice.shareToken,
      ),
    ).toMatchObject({ recognized: true, allowed: false, invoice: null });

    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { status: "PAID", paidAt: new Date() },
    });
    expect(
      await resolveInvoiceCheckout(`invoice:${invoice.id}`, invoice.shareToken),
    ).toMatchObject({ recognized: true, allowed: false, invoice: null });
  });
});

describe("PR9B — settlement unificado: baixa manual usa o MESMO claim condicional e a MESMA orquestração pós-pagamento do webhook", () => {
  it("manual × manual concorrentes na MESMA Invoice: 1 vence o CAS (PENDING→PAID), o outro vê PAID manual e entra no reparo — paidAt 1x, invoice.paid_manually 1x, financial gate efetivo 1x (hotfix pós-#281, item 6/10)", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
    });
    activateMock.mockResolvedValue(undefined);

    const results = await Promise.allSettled([
      markPaid(invoice.id, ESCOPO, "user-a"),
      markPaid(invoice.id, ESCOPO, "user-b"),
    ]);
    // Hotfix pós-#281 (item 6): quem perde o CAS não é mais um "já está
    // paga" genérico — vê PAID manual (paymentId null) e reexecuta a
    // orquestração pós-pagamento (reparo), então as DUAS resolvem com
    // sucesso agora. O CAS em si continua vencendo exatamente 1 vez (é o
    // que a Invoice em si prova abaixo: paidAt/paymentId/evento 1x).
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    expect(fulfilled).toHaveLength(2);

    const finalInvoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(finalInvoice.status).toBe("PAID");
    expect(finalInvoice.paymentId).toBeNull();

    const paidEvents = await prisma.commercialFlowEvent.findMany({
      where: { invoiceId: invoice.id, type: "invoice.paid_manually" },
    });
    // A baixa em si (o CAS) só aconteceu 1x — o reparo do perdedor nunca
    // cria um 2º evento de baixa manual.
    expect(paidEvents).toHaveLength(1);

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).toBe("WON");
    const stageChangedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    // O financial gate é reexecutado pelas DUAS chamadas (vencedora + o
    // reparo da perdedora) — idempotente por construção
    // (`advanceDealAfterInitialChargeSettled` só transiciona WON 1x, ver
    // NOT:{stage:"WON"} condicional) — WON exatamente 1 evento mesmo assim.
    expect(stageChangedEvents).toHaveLength(1);
  });

  it("baixa manual: falha na reavaliação de bloqueio por inadimplência (item 8) NÃO desfaz o PAID; o retry manual (MESMA chamada) reexecuta a orquestração, desbloqueia o Client e completa o financial gate sem duplicar o evento (hotfix pós-#281, item 6/9)", async () => {
    const client = await createTestClient();
    await prisma.client.update({
      where: { id: client.id },
      data: { billingBlocked: true, billingBlockedAt: new Date() },
    });
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
    });
    activateMock.mockResolvedValue(undefined);

    vi.doMock("@backend/lib/clientes/blocking", async (importOriginal) => {
      const actual =
        await importOriginal<typeof import("@backend/lib/clientes/blocking")>();
      return {
        ...actual,
        reevaluateClientBillingBlock: vi
          .fn()
          .mockRejectedValueOnce(
            new Error("falha simulada na reavaliação de bloqueio"),
          ),
      };
    });
    // Mesmo motivo do teste de replay do gate financeiro: sem resetar o
    // registro de módulos antes do 1º import, o mock não teria efeito (o
    // import ESTÁTICO no topo deste arquivo já colocou `financeiro/
    // repository` em cache).
    vi.resetModules();
    const { markPaid: markPaidFirstAttempt } = await import(
      "@backend/lib/financeiro/repository"
    );

    await expect(
      markPaidFirstAttempt(invoice.id, ESCOPO, "user-a"),
    ).rejects.toThrow(/falha simulada/);

    const afterFirst = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    // Item 7: a baixa em si (status/paidAt) já commitou ANTES da etapa que
    // falhou — nunca é desfeita por uma falha na orquestração pós-commit.
    expect(afterFirst.status).toBe("PAID");
    expect(afterFirst.paymentId).toBeNull();
    const paidAtFirst = afterFirst.paidAt?.getTime();
    expect(paidAtFirst).toBeDefined();

    const paidEventsAfterFirst = await prisma.commercialFlowEvent.findMany({
      where: { invoiceId: invoice.id, type: "invoice.paid_manually" },
    });
    expect(paidEventsAfterFirst).toHaveLength(1);

    const clientAfterFirst = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clientAfterFirst.billingBlocked).toBe(true); // ainda bloqueado

    // 2ª chamada — retry REAL (sem mock): mesma Invoice, já PAID manual.
    vi.resetModules();
    vi.doUnmock("@backend/lib/clientes/blocking");
    const { markPaid: markPaidRetry } = await import(
      "@backend/lib/financeiro/repository"
    );
    const retryResult = await markPaidRetry(invoice.id, ESCOPO, "user-a");
    expect(retryResult.status).toBe("PAID");

    const afterRetry = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    // Nunca reescreve o que já estava lá.
    expect(afterRetry.paidAt?.getTime()).toBe(paidAtFirst);
    expect(afterRetry.paymentId).toBeNull();

    const paidEventsAfterRetry = await prisma.commercialFlowEvent.findMany({
      where: { invoiceId: invoice.id, type: "invoice.paid_manually" },
    });
    // O retry NUNCA cria um 2º evento de baixa manual.
    expect(paidEventsAfterRetry).toHaveLength(1);

    const clientAfterRetry = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
    });
    expect(clientAfterRetry.billingBlocked).toBe(false); // reparado

    const dealAfter = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfter.stage).toBe("WON"); // financial gate concluído no retry
    const stageChangedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(stageChangedEvents).toHaveLength(1);
  });

  it("webhook vence primeiro; manual chega depois: no-op/conflito amigável, paidAt e paymentId nunca alterados, sem 2ª baixa (item 5, cenário A)", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    const payment = await createTestPayment(invoice.id);
    activateMock.mockResolvedValue(undefined);

    expect(
      await settleInvoiceFromApprovedPayment(payment, verifiedPayment(payment)),
    ).toBe(true);
    const afterGateway = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(afterGateway.status).toBe("PAID");
    expect(afterGateway.paymentId).toBe(payment.id);

    await expect(markPaid(invoice.id, ESCOPO, "user-a")).rejects.toThrow(
      /já está paga/,
    );

    const afterManual = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(afterManual.paidAt?.getTime()).toBe(afterGateway.paidAt?.getTime());
    expect(afterManual.paymentId).toBe(payment.id);
    const paidManuallyEvents = await prisma.commercialFlowEvent.findMany({
      where: { invoiceId: invoice.id, type: "invoice.paid_manually" },
    });
    expect(paidManuallyEvents).toHaveLength(0);
  });

  it("manual vence primeiro; webhook (Payment aprovado) chega depois: Invoice nunca é sobrescrita, Payment fica registrado, conflito de reconciliação logado, sem 2ª baixa (item 5, cenário B)", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    activateMock.mockResolvedValue(undefined);

    const manualResult = await markPaid(invoice.id, ESCOPO, "user-a");
    expect(manualResult.status).toBe("PAID");
    const afterManual = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(afterManual.paymentId).toBeNull();

    // O Payment aprovado chega DEPOIS — já teria sido registrado por
    // `recordPayment` antes desta chamada em produção; aqui só criamos a
    // linha diretamente pra testar o settle.
    const payment = await createTestPayment(invoice.id);
    const settled = await settleInvoiceFromApprovedPayment(
      payment,
      verifiedPayment(payment),
    );
    expect(settled).toBe(false);

    const afterWebhook = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    // Nunca sobrescrita: paidAt e paymentId continuam exatamente como a
    // baixa manual deixou.
    expect(afterWebhook.paidAt?.getTime()).toBe(afterManual.paidAt?.getTime());
    expect(afterWebhook.paymentId).toBeNull();

    // O Payment aprovado permanece registrado (nunca apagado/revertido).
    const paymentRow = await prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
    });
    expect(paymentRow.status).toBe("approved");

    const conflictEvents = await prisma.commercialFlowEvent.findMany({
      where: {
        invoiceId: invoice.id,
        type: "payment.invoice_already_paid_manually",
      },
    });
    expect(conflictEvents).toHaveLength(1);
    // Nunca PII — só ids.
    expect(JSON.stringify(conflictEvents[0].metadata)).not.toMatch(
      /@|\d{3}\.\d{3}/,
    );
  });

  it("replay do MESMO Payment repara 'Invoice PAID mas Deal ainda não WON' (falha simulada no financial gate na 1ª tentativa) sem alterar paidAt (item 6/11)", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const proposal = await createTestProposal(client.id, deal.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
      isInitialCharge: true,
    });
    const payment = await createTestPayment(invoice.id);
    activateMock.mockResolvedValue(undefined);

    vi.doMock("@backend/lib/crm/repository", async (importOriginal) => {
      const actual =
        await importOriginal<typeof import("@backend/lib/crm/repository")>();
      return {
        ...actual,
        advanceDealAfterInitialChargeSettled: vi
          .fn()
          .mockRejectedValueOnce(new Error("falha simulada no financial gate")),
      };
    });
    // Mesmo motivo dos demais testes desta base que mockam via import
    // dinâmico: sem resetar o registro de módulos ANTES do 1º import, o
    // mock não teria efeito (`./repository` já está em cache pelo import
    // ESTÁTICO no topo deste arquivo).
    vi.resetModules();
    const { settleInvoiceFromApprovedPayment: settleFirstAttempt } =
      await import("./repository");

    const firstResult = await settleFirstAttempt(
      payment,
      verifiedPayment(payment),
    );
    expect(firstResult).toBe(true); // a baixa em si NUNCA falha por isso

    const afterFirst = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(afterFirst.status).toBe("PAID");
    const dealAfterFirst = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfterFirst.stage).not.toBe("WON"); // gate falhou, Deal preso

    // Replay real (sem mock) do MESMO Payment — repara o gate sem tocar a
    // baixa em si.
    vi.resetModules();
    vi.doUnmock("@backend/lib/crm/repository");
    const { settleInvoiceFromApprovedPayment: settleReplay } = await import(
      "./repository"
    );
    const replayResult = await settleReplay(payment, verifiedPayment(payment));
    expect(replayResult).toBe(true);

    const afterReplay = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(afterReplay.paidAt?.getTime()).toBe(afterFirst.paidAt?.getTime());
    expect(afterReplay.paymentId).toBe(payment.id);

    const dealAfterReplay = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(dealAfterReplay.stage).toBe("WON");
    const stageChangedEvents = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.stage_changed" },
    });
    expect(stageChangedEvents).toHaveLength(1); // WON exatamente 1x
  });

  it("manual nunca paga Invoice CANCELLED", async () => {
    const client = await createTestClient();
    const proposal = await createTestProposal(client.id);
    const invoice = await createTestInvoice({
      clientId: client.id,
      proposalId: proposal.id,
    });
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { status: "CANCELLED" },
    });

    await expect(markPaid(invoice.id, ESCOPO, "user-a")).rejects.toThrow(
      /cancelada/,
    );
    const after = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(after.status).toBe("CANCELLED");
    expect(after.paidAt).toBeNull();
  });

  it("manual nunca alcança Invoice de outro espaço (fail closed via escopo, nunca confia em relação vinda do body)", async () => {
    const client = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        companyName: `Teste Settlement outro espaço ${randomUUID()}`,
        email: `cliente-${randomUUID()}@example.com`,
        personType: "PJ",
        cpfCnpj: "00000000000191",
      },
    });
    createdClientIds.push(client.id);
    const invoice = await prisma.invoice.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar", // getActiveSpaceId() está mockado pra "marketing" neste arquivo
        clientId: client.id,
        type: "RECEIVABLE",
        description: "Fatura de teste (outro espaço)",
        amount: 500,
        dueDate: tomorrow(),
        status: "PENDING",
        shareToken: randomUUID(),
      },
    });
    createdInvoiceIds.push(invoice.id);

    await expect(markPaid(invoice.id, ESCOPO, "user-a")).rejects.toThrow(
      /não encontrado/,
    );
    const after = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    expect(after.status).toBe("PENDING");
  });
});
