/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `repository.settlement.integration.test.ts` (mesma
 * pasta): cobranca/repository.ts puxa spaces/server → @/auth via
 * contratos/repository, então @/auth e @/lib/spaces/server são mockados só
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
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
vi.mock("@/lib/email/sender", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn() };
});
vi.mock("@/lib/propostas/repository", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/propostas/repository")>();
  return { ...actual, getProposal: vi.fn(actual.getProposal) };
});
vi.mock("@/lib/observability/logger", () => ({
  logWarn: vi.fn(),
  logCritical: vi.fn(),
}));

import { prisma } from "@/lib/prisma";
import type { SpaceId } from "@/lib/spaces/config";
import { sendEmail } from "@/lib/email/sender";
import { getProposal } from "@/lib/propostas/repository";
import { logWarn } from "@/lib/observability/logger";
import { runBillingCycle, CHARGE_LEAD_DAYS } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;
const getProposalMock = getProposal as unknown as ReturnType<typeof vi.fn>;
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

async function createStaleAvulsoCharge(proposalId: string) {
  const inv = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      type: "RECEIVABLE",
      description: `Cobrança avulsa vencida de teste ${randomUUID()}`,
      amount: 150,
      dueDate: daysFromNow(-1),
      status: "PENDING",
      proposalId,
    },
  });
  createdInvoiceIds.push(inv.id);
  return inv;
}

afterEach(async () => {
  const invoiceIds = createdInvoiceIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  if (invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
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

describe("runBillingCycle — expiração de cobrança avulsa (Fase 7.9E)", () => {
  it("4. getProposal lança → 1 WARN (não havia nenhum log neste caminho antes), fatura não é cancelada", async () => {
    const proposalId = randomUUID();
    const inv = await createStaleAvulsoCharge(proposalId);
    // `mockImplementation` (não `...Once`) filtrando pelo proposalId desta
    // fatura: outras cobranças avulsas vencidas de testes concorrentes
    // (mesmo Postgres de dev) também passam por `getProposal` neste mesmo
    // `runBillingCycle` — um `...Once` cru pode "roubar" a falha simulada
    // pra uma delas em vez desta, dependendo da ordem de iteração.
    const realGetProposal = await vi.importActual<
      typeof import("@/lib/propostas/repository")
    >("@/lib/propostas/repository");
    getProposalMock.mockImplementation(async (id: string, space?: SpaceId) => {
      if (id === proposalId) {
        throw new Error("falha simulada no banco");
      }
      return realGetProposal.getProposal(id, space);
    });

    await runBillingCycle(SPACE);

    const after = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(after.status).toBe("PENDING");

    const calls = warnCallsFor(inv.id);
    expect(calls).toHaveLength(1);
    const input = calls[0][0];
    expect(input.scope).toBe("financeiro");
    expect(input.action).toBe("billing-cycle");
    expect(input.metadata).toMatchObject({
      invoiceId: inv.id,
      proposalId,
    });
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
