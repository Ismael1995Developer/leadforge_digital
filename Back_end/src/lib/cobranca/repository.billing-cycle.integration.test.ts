/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `repository.settlement.integration.test.ts` (mesma
 * pasta): cobranca/repository.ts puxa spaces/server → @/auth via
 * contratos/repository, então @/auth e @backend/lib/spaces/server são mockados só
 * pra destravar a importação (nenhum dos dois é chamado de fato por
 * `runBillingCycle`, que recebe `space` como parâmetro direto).
 *
 * Cobre os dois catches por item de `runBillingCycle` (Fase 7.9E —
 * observabilidade, sem novo retry/compensação/status HTTP):
 * 1) envio de cobrança (sendChargeEmail) falhando por uma exceção TÉCNICA
 *    (provedor de e-mail lançando, não o caminho `{success:false}` que já
 *    grava `billing.emission_failed` sozinho);
 * 2) expiração de cobrança avulsa vencida, que hoje não tem NENHUM log
 *    (nem CommercialFlowEvent nem técnico) no caminho de falha.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.billing-cycle.integration
 */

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
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn() };
});
vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn(),
  logCritical: vi.fn(),
}));

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import { sendEmail } from "@backend/lib/email/sender";
import { logWarn } from "@backend/lib/observability/logger";
import { runBillingCycle, CHARGE_LEAD_DAYS } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;
const logWarnMock = logWarn as unknown as ReturnType<typeof vi.fn>;

const createdInvoiceIds: string[] = [];
const createdClientIds: string[] = [];

function daysFromNow(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d;
}

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Billing Cycle ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createChargeableInvoice(clientId: string) {
  const inv = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      type: "RECEIVABLE",
      description: `Cobrança de teste ${randomUUID()}`,
      amount: 300,
      dueDate: daysFromNow(CHARGE_LEAD_DAYS - 1),
      status: "PENDING",
    },
  });
  createdInvoiceIds.push(inv.id);
  return inv;
}

const createdProposalIds: string[] = [];

/** Proposta avulsa ACEITA + cobrança inicial já VENCIDA (D3: vencer não muda a proposta). */
async function createOverdueInitialCharge(clientId: string) {
  const proposal = await prisma.proposal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      title: `Proposta vencida de teste ${randomUUID()}`,
      status: "ACCEPTED",
      items: [
        {
          kind: "service",
          refId: randomUUID(),
          name: "Serviço de teste",
          price: 150,
          billingType: "ONE_TIME",
        },
      ],
      total: 150,
    },
  });
  createdProposalIds.push(proposal.id);
  const inv = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      type: "RECEIVABLE",
      description: `Cobrança inicial vencida de teste ${randomUUID()}`,
      amount: 150,
      dueDate: daysFromNow(-1),
      status: "PENDING",
      proposalId: proposal.id,
      lineType: "SETUP",
      isInitialCharge: true,
    },
  });
  createdInvoiceIds.push(inv.id);
  return { proposal, inv };
}

afterEach(async () => {
  const invoiceIds = createdInvoiceIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  const proposalIds = createdProposalIds.splice(0);
  if (invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }
  if (proposalIds.length) {
    await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
  }
  for (const clientId of clientIds) {
    await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
  }
  vi.clearAllMocks();
});

// `runBillingCycle` varre TODAS as faturas "due"/vencidas do espaço — outros
// arquivos de teste de integração rodando em paralelo contra o mesmo Postgres
// de dev também criam faturas reais em "marketing". Por isso as asserções
// abaixo filtram pelo `invoiceId` desta fatura especificamente (nunca por
// contagem total/`toHaveBeenCalledTimes` global) e leem o estado da MESMA
// fatura direto do banco em vez de confiar em `result.charged`/`result.expired`
// agregados, que podem incluir faturas de outros testes.
function warnCallsFor(invoiceId: string) {
  return logWarnMock.mock.calls.filter(
    (c) => c[0].metadata?.invoiceId === invoiceId,
  );
}

describe("runBillingCycle — envio de cobrança (Fase 7.9E)", () => {
  it("1. sendEmail lança (falha técnica, não coberta pelo billing.emission_failed) → 1 WARN, fatura não fica marcada como enviada", async () => {
    const client = await createTestClient();
    const inv = await createChargeableInvoice(client.id);
    sendEmailMock.mockRejectedValue(new Error("provedor de e-mail fora do ar"));

    await runBillingCycle(SPACE);

    const after = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(after.chargeSentAt).toBeNull();

    const calls = warnCallsFor(inv.id);
    expect(calls).toHaveLength(1);
    const input = calls[0][0];
    expect(input.scope).toBe("financeiro");
    expect(input.action).toBe("billing-cycle");
    expect(input.space).toBe(SPACE);
  });

  it("2. sendEmail funciona → fatura fica marcada como enviada, nenhum WARN para ela", async () => {
    const client = await createTestClient();
    const inv = await createChargeableInvoice(client.id);
    sendEmailMock.mockResolvedValue({ success: true });

    await runBillingCycle(SPACE);

    const after = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(after.chargeSentAt).not.toBeNull();
    expect(warnCallsFor(inv.id)).toHaveLength(0);
  });

  it("3. falha do próprio logger (logWarn rejeita) não altera o resultado do ciclo pra esta fatura", async () => {
    const client = await createTestClient();
    const inv = await createChargeableInvoice(client.id);
    sendEmailMock.mockRejectedValue(new Error("falha simulada"));
    logWarnMock.mockRejectedValueOnce(new Error("logger indisponível"));

    await runBillingCycle(SPACE);

    const after = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(after.chargeSentAt).toBeNull();
  });
});

describe("runBillingCycle — fatura vencida NÃO desfaz o aceite (FIX.12, D3)", () => {
  it("4. cobrança inicial vencida: a fatura segue PENDING (inadimplência) e a proposta segue ACCEPTED", async () => {
    const client = await createTestClient();
    const { proposal, inv } = await createOverdueInitialCharge(client.id);
    sendEmailMock.mockResolvedValue({ success: true });

    await runBillingCycle(SPACE);

    const invoiceAfter = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(invoiceAfter.status).toBe("PENDING");
    const proposalAfter = await prisma.proposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
    expect(proposalAfter.status).toBe("ACCEPTED");
  });

  it("5. nunca envia e-mail/nome de cliente/token ao logger — só IDs", async () => {
    const client = await createTestClient();
    const inv = await createChargeableInvoice(client.id);
    sendEmailMock.mockRejectedValue(new Error("falha simulada"));

    await runBillingCycle(SPACE);

    const calls = warnCallsFor(inv.id);
    expect(calls).toHaveLength(1);
    const serialized = JSON.stringify(calls[0][0]);
    expect(serialized).not.toContain(client.email);
    expect(serialized).not.toContain(client.companyName);
  });
});
