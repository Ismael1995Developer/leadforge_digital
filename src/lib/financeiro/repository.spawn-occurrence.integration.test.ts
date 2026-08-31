/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção deliberada dos demais `*.integration.test.ts` do projeto
 * (concorrência/materialização real de banco não dá pra provar com mock de
 * Prisma).
 *
 * Cobre `spawnNextOccurrence` (financeiro/repository.ts) — não exportada,
 * exercitada aqui via `createInvoice` (que dispara `materializeProposalYear`/
 * `materializeThroughYearEnd`, ambas também não exportadas, quando o
 * lançamento é `recurring: true`). Não havia teste prévio desta função —
 * arquivo novo, não paralelo a nenhum existente.
 *
 * Achado corrigido: as ocorrências futuras materializadas por
 * `spawnNextOccurrence` copiavam `contractId`/`recurringGroupId` da semente
 * mas NÃO `proposalId` — perdiam o vínculo com a Proposta de origem a partir
 * da 2ª ocorrência em diante (descoberto em
 * src/lib/contratos/repository.sign.integration.test.ts e
 * src/app/api/painel/contratos/[id]/reprocessar-cobranca/route.integration.test.ts,
 * cujas limpezas precisaram filtrar por `contractId` além de `proposalId`
 * por causa disso).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.spawn-occurrence.integration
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

import { prisma } from "@/lib/prisma";
import type { SpaceId } from "@/lib/spaces/config";
import { createInvoice } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const createdRecurringGroupIds: string[] = [];
const createdClientIds: string[] = [];
const createdContractIds: string[] = [];

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Recorrência ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

/** Contract SIGNED mínimo — só pra passar pelo portão de cobrança
 *  (assertContractBillable) quando o teste passa contractId. */
async function createTestSignedContract(clientId: string) {
  const start = new Date();
  const end = new Date(start);
  end.setMonth(end.getMonth() + 1);
  const contract = await prisma.contract.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      title: "Contrato de teste (recorrência)",
      duration: "MONTHLY",
      startDate: start,
      endDate: end,
      status: "SIGNED",
      content: "conteúdo de teste",
    },
  });
  createdContractIds.push(contract.id);
  return contract;
}

async function cleanup() {
  const groupIds = createdRecurringGroupIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  const contractIds = createdContractIds.splice(0);
  if (
    groupIds.length === 0 &&
    clientIds.length === 0 &&
    contractIds.length === 0
  ) {
    return;
  }
  await prisma.invoice.deleteMany({
    where: { recurringGroupId: { in: groupIds } },
  });
  // ContractVersion cascade ao apagar Contract.
  await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
  for (const clientId of clientIds) {
    await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
  }
}

afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
});

describe("spawnNextOccurrence (via createInvoice) — integração Postgres real", () => {
  it("1. Invoice recorrente vinculada à Proposal → a próxima ocorrência mantém o mesmo proposalId", async () => {
    const client = await createTestClient();
    const contract = await createTestSignedContract(client.id);
    const proposalId = randomUUID(); // soft-FK — não precisa de Proposal real

    const seed = await createInvoice(
      {
        type: "RECEIVABLE",
        description: "Mensalidade de teste",
        amount: 500,
        dueDate: "2026-01-15",
        clientId: client.id,
        recurring: true,
        recurrenceCadence: "MONTHLY",
        proposalId,
        contractId: contract.id,
        lineType: "RECURRING_FEE",
      },
      undefined,
      SPACE,
    );
    expect(seed.recurringGroupId).toBeTruthy();
    createdRecurringGroupIds.push(seed.recurringGroupId as string);

    const occurrences = await prisma.invoice.findMany({
      where: { recurringGroupId: seed.recurringGroupId, id: { not: seed.id } },
      orderBy: { dueDate: "asc" },
    });
    expect(occurrences.length).toBeGreaterThan(0);
    // A próxima ocorrência (a primeira materializada depois da semente).
    expect(occurrences[0].proposalId).toBe(proposalId);
  });

  it("2. materialização de múltiplas ocorrências → o vínculo com a Proposal permanece em TODAS", async () => {
    const client = await createTestClient();
    const contract = await createTestSignedContract(client.id);
    const proposalId = randomUUID();

    // Cadência mensal + vencimento em janeiro: materializeProposalYear gera
    // 11 ocorrências além da semente (front-load de 12 meses de contrato).
    const seed = await createInvoice(
      {
        type: "RECEIVABLE",
        description: "Mensalidade de teste (múltiplas ocorrências)",
        amount: 300,
        dueDate: "2026-01-10",
        clientId: client.id,
        recurring: true,
        recurrenceCadence: "MONTHLY",
        proposalId,
        contractId: contract.id,
        lineType: "RECURRING_FEE",
      },
      undefined,
      SPACE,
    );
    createdRecurringGroupIds.push(seed.recurringGroupId as string);

    const allOccurrences = await prisma.invoice.findMany({
      where: { recurringGroupId: seed.recurringGroupId },
    });
    // Semente + 11 materializadas = 12 (cadência mensal, front-load de 1 ano).
    expect(allOccurrences).toHaveLength(12);
    for (const occ of allOccurrences) {
      expect(occ.proposalId).toBe(proposalId);
    }
  });

  it("3. Invoice recorrente SEM Proposal → continua funcionando, proposalId permanece null em todas as ocorrências", async () => {
    // Sem proposalId: createInvoice materializa via materializeThroughYearEnd
    // (não materializeProposalYear) — mesmo caminho de uma despesa/receita
    // recorrente que não nasce de uma Proposta (ex.: ferramenta, salário).
    const seed = await createInvoice(
      {
        type: "PAYABLE",
        description: "Assinatura de ferramenta de teste",
        amount: 80,
        dueDate: "2026-02-05",
        recurring: true,
        recurrenceCadence: "MONTHLY",
      },
      undefined,
      SPACE,
    );
    expect(seed.proposalId ?? null).toBeNull();
    createdRecurringGroupIds.push(seed.recurringGroupId as string);

    const allOccurrences = await prisma.invoice.findMany({
      where: { recurringGroupId: seed.recurringGroupId },
    });
    expect(allOccurrences.length).toBeGreaterThan(1);
    for (const occ of allOccurrences) {
      expect(occ.proposalId).toBeNull();
    }
  }, 15_000);

  it("4. contractId, recurringGroupId, valor, cadência e datas continuam propagando conforme a regra atual (não regrediu)", async () => {
    const client = await createTestClient();
    const contract = await createTestSignedContract(client.id);
    const proposalId = randomUUID();

    const seed = await createInvoice(
      {
        type: "RECEIVABLE",
        description: "Mensalidade de teste (campos preservados)",
        amount: 425.5,
        dueDate: "2026-03-20",
        clientId: client.id,
        recurring: true,
        recurrenceCadence: "QUARTERLY",
        proposalId,
        contractId: contract.id,
        lineType: "RECURRING_FEE",
      },
      undefined,
      SPACE,
    );
    createdRecurringGroupIds.push(seed.recurringGroupId as string);

    const occurrences = await prisma.invoice.findMany({
      where: { recurringGroupId: seed.recurringGroupId },
      orderBy: { dueDate: "asc" },
    });
    // proposalId setado → materializeProposalYear: cadência trimestral dá
    // occurrencesPerYear = 12/3 = 4 (semente + 3 materializadas) —
    // front-load de 12 meses de contrato, não "até dezembro".
    expect(occurrences).toHaveLength(4);

    for (const occ of occurrences) {
      expect(occ.contractId).toBe(contract.id);
      expect(occ.recurringGroupId).toBe(seed.recurringGroupId);
      expect(Number(occ.amount)).toBe(425.5);
      expect(occ.recurrenceCadence).toBe("QUARTERLY");
      expect(occ.lineType).toBe("RECURRING_FEE");
    }

    // Datas avançam exatamente 3 meses (QUARTERLY) por ocorrência.
    expect(occurrences[0].dueDate.toISOString().slice(0, 10)).toBe(
      "2026-03-20",
    );
    expect(occurrences[1].dueDate.toISOString().slice(0, 10)).toBe(
      "2026-06-20",
    );
    expect(occurrences[2].dueDate.toISOString().slice(0, 10)).toBe(
      "2026-09-20",
    );
    expect(occurrences[3].dueDate.toISOString().slice(0, 10)).toBe(
      "2026-12-20",
    );
  });

  it("5. Fase 9-PR2: isInitialCharge NUNCA propaga pra ocorrência futura, mesmo quando a semente é a obrigação inicial", async () => {
    const client = await createTestClient();
    const contract = await createTestSignedContract(client.id);
    const proposalId = randomUUID();

    const seed = await createInvoice(
      {
        type: "RECEIVABLE",
        description: "Mensalidade de teste (isInitialCharge)",
        amount: 600,
        dueDate: "2026-02-10",
        clientId: client.id,
        recurring: true,
        recurrenceCadence: "MONTHLY",
        proposalId,
        contractId: contract.id,
        lineType: "RECURRING_FEE",
        isInitialCharge: true,
      },
      undefined,
      SPACE,
    );
    createdRecurringGroupIds.push(seed.recurringGroupId as string);
    expect(seed.isInitialCharge).toBe(true);

    const occurrences = await prisma.invoice.findMany({
      where: { recurringGroupId: seed.recurringGroupId, id: { not: seed.id } },
    });
    expect(occurrences.length).toBeGreaterThan(0);
    expect(occurrences.every((occ) => occ.isInitialCharge === false)).toBe(
      true,
    );

    // A query real do financial gate (crm/repository.advanceDealAfterInitialChargeSettled)
    // isola exatamente 1 linha por proposta, mesmo com a série inteira materializada.
    const initialForProposal = await prisma.invoice.findMany({
      where: { proposalId, isInitialCharge: true, deletedAt: null },
    });
    expect(initialForProposal).toHaveLength(1);
    expect(initialForProposal[0].id).toBe(seed.id);
  });
});
