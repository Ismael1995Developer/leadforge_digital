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
 * Back_end/src/lib/contratos/repository.sign.integration.test.ts e
 * Front_End/src/app/api/painel/contratos/[id]/reprocessar-cobranca/route.integration.test.ts,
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
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  createInvoice,
  generateRecurringInvoices,
  materializeProposalYear,
} from "./repository";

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

/**
 * Segura o MESMO claim condicional que `spawnNextOccurrence` faz
 * (`updateMany({where:{id,recurringSpawned:false}}`) e, ainda dentro da
 * transação (não commitada), executa `write` — mesma técnica já usada
 * nesta base pra provar concorrência real e determinística (Postgres de
 * verdade, sem mock, sem depender de timing de `Promise.all`): quem chama
 * `generateRecurringInvoices` depois só consegue reivindicar o MESMO seed
 * DEPOIS do commit abaixo, nunca por coincidência.
 */
function holdInvoiceClaimAndWrite(
  seedId: string,
  write: (tx: Prisma.TransactionClient) => Promise<unknown>,
) {
  let release!: () => void;
  const canRelease = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked!: () => void;
  const isLocked = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const held = prisma.$transaction(async (tx) => {
    const claim = await tx.invoice.updateMany({
      where: { id: seedId, recurringSpawned: false },
      data: { recurringSpawned: true },
    });
    if (claim.count !== 1) {
      throw new Error(
        "seed já estava reivindicado antes do teste segurar o lock — fixture mal configurada",
      );
    }
    await write(tx);
    locked();
    await canRelease;
  });
  return { release, isLocked, held };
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

  it("6. PR9A — cron × cron sobre o MESMO seed: só 1 próxima Invoice, seed recurringSpawned=true, ocorrência nova recurringSpawned=false, mesmo recurringGroupId/dueDate", async () => {
    const client = await createTestClient();
    const contract = await createTestSignedContract(client.id);
    const proposalId = randomUUID();
    const recurringGroupId = randomUUID();

    // Vencimento em novembro: materializeThroughYearEnd tenta EXATAMENTE 1
    // spawn (dezembro) antes de parar sozinha na virada de ano — isola a
    // corrida numa única tentativa de spawn, sem o front-load de várias
    // ocorrências confundir a asserção "só 1 nova Invoice".
    const seed = await prisma.invoice.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "RECEIVABLE",
        description: "Mensalidade de teste (cron x cron)",
        amount: 500,
        dueDate: new Date("2020-11-15"),
        clientId: client.id,
        recurring: true,
        recurringSpawned: false,
        recurrenceCadence: "MONTHLY",
        recurringGroupId,
        proposalId,
        contractId: contract.id,
        lineType: "RECURRING_FEE",
        status: "PENDING",
      },
    });
    createdRecurringGroupIds.push(recurringGroupId);

    // "cron A" reivindica o seed e cria a próxima ocorrência de verdade,
    // ainda dentro da transação (não commitada).
    let nextOccurrenceId!: string;
    const { release, isLocked, held } = holdInvoiceClaimAndWrite(
      seed.id,
      async (tx) => {
        const created = await tx.invoice.create({
          data: {
            tenantId: TENANT_ID,
            space: SPACE,
            type: "RECEIVABLE",
            description: seed.description,
            amount: seed.amount,
            dueDate: new Date("2020-12-15"),
            status: "PENDING",
            recurring: true,
            recurringSpawned: false,
            recurrenceCadence: "MONTHLY",
            recurringGroupId,
            contractId: contract.id,
            proposalId,
            lineType: "RECURRING_FEE",
          },
        });
        nextOccurrenceId = created.id;
      },
    );
    await isLocked;

    // "cron B" — precisa esperar o MESMO lock de linha do Postgres que
    // "cron A" já segura sobre a MESMA Invoice-semente.
    const pendingB = generateRecurringInvoices(undefined, SPACE);

    await new Promise((r) => setTimeout(r, 50));
    release();
    await held;
    await pendingB;

    const allForGroup = await prisma.invoice.findMany({
      where: { recurringGroupId },
      orderBy: { dueDate: "asc" },
    });
    // Semente + exatamente 1 próxima ocorrência — nunca duplicada por "cron B".
    expect(allForGroup).toHaveLength(2);
    expect(allForGroup[0].id).toBe(seed.id);
    expect(allForGroup[0].recurringSpawned).toBe(true);
    expect(allForGroup[1].id).toBe(nextOccurrenceId);
    expect(allForGroup[1].recurringSpawned).toBe(false);
    expect(allForGroup[1].recurringGroupId).toBe(recurringGroupId);
    expect(allForGroup[1].dueDate.toISOString().slice(0, 10)).toBe(
      "2020-12-15",
    );
  });

  it('7. PR9A — cron × chamada manual ("Gerar recorrentes") sobre o MESMO seed: mesma proteção, nunca duplica', async () => {
    const client = await createTestClient();
    const contract = await createTestSignedContract(client.id);
    const proposalId = randomUUID();
    const recurringGroupId = randomUUID();

    const seed = await prisma.invoice.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        type: "RECEIVABLE",
        description: "Mensalidade de teste (cron x manual)",
        amount: 700,
        dueDate: new Date("2021-11-20"),
        clientId: client.id,
        recurring: true,
        recurringSpawned: false,
        recurrenceCadence: "MONTHLY",
        recurringGroupId,
        proposalId,
        contractId: contract.id,
        lineType: "RECURRING_FEE",
        status: "PENDING",
      },
    });
    createdRecurringGroupIds.push(recurringGroupId);

    // "cron automático" (com spaceOverride, como o cron real chama) vence
    // e cria a próxima ocorrência primeiro.
    let nextOccurrenceId!: string;
    const { release, isLocked, held } = holdInvoiceClaimAndWrite(
      seed.id,
      async (tx) => {
        const created = await tx.invoice.create({
          data: {
            tenantId: TENANT_ID,
            space: SPACE,
            type: "RECEIVABLE",
            description: seed.description,
            amount: seed.amount,
            dueDate: new Date("2021-12-20"),
            status: "PENDING",
            recurring: true,
            recurringSpawned: false,
            recurrenceCadence: "MONTHLY",
            recurringGroupId,
            contractId: contract.id,
            proposalId,
            lineType: "RECURRING_FEE",
          },
        });
        nextOccurrenceId = created.id;
      },
    );
    await isLocked;

    // "clique manual" no botão "Gerar recorrentes" — sem spaceOverride,
    // resolve o espaço pelo `getActiveSpaceId()` mockado (mesma rota que o
    // botão do painel usa de verdade).
    const pendingManual = generateRecurringInvoices(undefined);

    await new Promise((r) => setTimeout(r, 50));
    release();
    await held;
    await pendingManual;

    const allForGroup = await prisma.invoice.findMany({
      where: { recurringGroupId },
      orderBy: { dueDate: "asc" },
    });
    expect(allForGroup).toHaveLength(2);
    expect(allForGroup[0].recurringSpawned).toBe(true);
    expect(allForGroup[1].id).toBe(nextOccurrenceId);
    expect(allForGroup[1].recurringSpawned).toBe(false);
  });
});

describe("spawnNextOccurrence — 'existing' continua a cadeia em vez de parar (hotfix pós-#279)", () => {
  function seedData(
    dueDate: Date,
    cadence: "MONTHLY" | "QUARTERLY",
    recurringGroupId: string,
    proposalId: string,
    contractId: string,
    clientId: string,
  ) {
    return {
      tenantId: TENANT_ID,
      space: SPACE,
      type: "RECEIVABLE" as const,
      description: "Mensalidade de teste (existing continua a cadeia)",
      amount: 500,
      dueDate,
      clientId,
      recurring: true,
      recurringSpawned: false,
      recurrenceCadence: cadence,
      recurringGroupId,
      proposalId,
      contractId,
      lineType: "RECURRING_FEE" as const,
      status: "PENDING" as const,
    };
  }

  it("7. CRON ganha o claim do primeiro seed — materializeProposalYear (Proposal) perde essa 1ª tentativa mas CONTINUA a cadeia: 12 ocorrências completas, só a última recurringSpawned=false", async () => {
    const client = await createTestClient();
    const contract = await createTestSignedContract(client.id);
    const proposalId = randomUUID();
    const recurringGroupId = randomUUID();

    const seed = await prisma.invoice.create({
      data: seedData(
        new Date("2020-04-15"),
        "MONTHLY",
        recurringGroupId,
        proposalId,
        contract.id,
        client.id,
      ),
    });
    createdRecurringGroupIds.push(recurringGroupId);

    // "cron" vence o claim do 1º spawn (abril → maio) e cria de verdade,
    // ainda dentro da transação (não commitada).
    const { release, isLocked, held } = holdInvoiceClaimAndWrite(
      seed.id,
      async (tx) => {
        await tx.invoice.create({
          data: seedData(
            new Date("2020-05-15"),
            "MONTHLY",
            recurringGroupId,
            proposalId,
            contract.id,
            client.id,
          ),
        });
      },
    );
    await isLocked;

    // "Proposal" (front-load real, materializeProposalYear) — sua 1ª
    // tentativa de spawnNextOccurrence(seed) precisa esperar o MESMO lock
    // de linha que o "cron" já segura.
    const pendingProposal = materializeProposalYear(seed, undefined);

    await new Promise((r) => setTimeout(r, 50));
    release();
    await held;
    const createdByProposal = await pendingProposal;

    // Só as 10 ocorrências que a Proposal REALMENTE criou (junho..março) —
    // maio (existing, criada pelo "cron") nunca conta como dela.
    expect(createdByProposal).toBe(10);

    const allForGroup = await prisma.invoice.findMany({
      where: { recurringGroupId },
      orderBy: { dueDate: "asc" },
    });
    // Semente + 11 ocorrências (12 meses completos) — nenhuma perdida por
    // causa da corrida no 1º spawn.
    expect(allForGroup).toHaveLength(12);

    const dueDates = allForGroup.map((i) =>
      i.dueDate.toISOString().slice(0, 10),
    );
    expect(dueDates).toEqual([
      "2020-04-15",
      "2020-05-15",
      "2020-06-15",
      "2020-07-15",
      "2020-08-15",
      "2020-09-15",
      "2020-10-15",
      "2020-11-15",
      "2020-12-15",
      "2021-01-15",
      "2021-02-15",
      "2021-03-15",
    ]);
    // Nenhuma dueDate duplicada.
    expect(new Set(dueDates).size).toBe(dueDates.length);
    for (const inv of allForGroup) {
      expect(inv.recurringGroupId).toBe(recurringGroupId);
    }
    // Só a ÚLTIMA (março/2021) continua recurringSpawned=false — todas as
    // outras (inclusive a maio, criada pelo "cron") já têm sucessor.
    expect(allForGroup.slice(0, 11).every((i) => i.recurringSpawned)).toBe(
      true,
    );
    expect(allForGroup[11].recurringSpawned).toBe(false);
  });

  it("8. PROPOSAL ganha o claim do primeiro seed — materializeThroughYearEnd (cron) perde essa 1ª tentativa mas CONTINUA a cadeia até o fim do ano civil, sem duplicar nem perder ocorrência", async () => {
    const client = await createTestClient();
    const contract = await createTestSignedContract(client.id);
    const proposalId = randomUUID();
    const recurringGroupId = randomUUID();

    const seed = await prisma.invoice.create({
      data: seedData(
        new Date("2020-04-15"),
        "MONTHLY",
        recurringGroupId,
        proposalId,
        contract.id,
        client.id,
      ),
    });
    createdRecurringGroupIds.push(recurringGroupId);

    // "Proposal" vence o claim do 1º spawn (abril → maio) e cria de
    // verdade, ainda dentro da transação (não commitada).
    const { release, isLocked, held } = holdInvoiceClaimAndWrite(
      seed.id,
      async (tx) => {
        await tx.invoice.create({
          data: seedData(
            new Date("2020-05-15"),
            "MONTHLY",
            recurringGroupId,
            proposalId,
            contract.id,
            client.id,
          ),
        });
      },
    );
    await isLocked;

    // "cron" (generateRecurringInvoices real) — sua seleção (findMany) roda
    // ANTES do commit acima (só vê o seed original, ainda elegível), e sua
    // 1ª tentativa de spawnNextOccurrence espera o MESMO lock de linha.
    const pendingCron = generateRecurringInvoices(undefined, SPACE);

    await new Promise((r) => setTimeout(r, 50));
    release();
    await held;
    const createdByCron = await pendingCron;

    // Só as 7 ocorrências que o cron REALMENTE criou (junho..dezembro) —
    // maio (existing, criada pela "Proposal") nunca conta como dele.
    expect(createdByCron).toBe(7);

    const allForGroup = await prisma.invoice.findMany({
      where: { recurringGroupId },
      orderBy: { dueDate: "asc" },
    });
    // Semente + 8 ocorrências até dezembro/2020 (materializeThroughYearEnd
    // para no fim do ano civil, nunca nos 12 meses corridos) — nenhuma
    // perdida nem duplicada por causa da corrida no 1º spawn.
    const dueDates = allForGroup.map((i) =>
      i.dueDate.toISOString().slice(0, 10),
    );
    expect(dueDates).toEqual([
      "2020-04-15",
      "2020-05-15",
      "2020-06-15",
      "2020-07-15",
      "2020-08-15",
      "2020-09-15",
      "2020-10-15",
      "2020-11-15",
      "2020-12-15",
    ]);
    expect(new Set(dueDates).size).toBe(dueDates.length);
    for (const inv of allForGroup) {
      expect(inv.recurringGroupId).toBe(recurringGroupId);
    }
    expect(allForGroup.slice(0, 8).every((i) => i.recurringSpawned)).toBe(true);
    expect(allForGroup[8].recurringSpawned).toBe(false);
  });

  it("9. cadência TRIMESTRAL atravessando o ano: cron ganha o 1º claim, Proposal continua — 4 ocorrências no ciclo anual, sem duplicar", async () => {
    const client = await createTestClient();
    const contract = await createTestSignedContract(client.id);
    const proposalId = randomUUID();
    const recurringGroupId = randomUUID();

    const seed = await prisma.invoice.create({
      data: seedData(
        new Date("2020-10-15"),
        "QUARTERLY",
        recurringGroupId,
        proposalId,
        contract.id,
        client.id,
      ),
    });
    createdRecurringGroupIds.push(recurringGroupId);

    const { release, isLocked, held } = holdInvoiceClaimAndWrite(
      seed.id,
      async (tx) => {
        await tx.invoice.create({
          data: seedData(
            new Date("2021-01-15"),
            "QUARTERLY",
            recurringGroupId,
            proposalId,
            contract.id,
            client.id,
          ),
        });
      },
    );
    await isLocked;

    const pendingProposal = materializeProposalYear(seed, undefined);

    await new Promise((r) => setTimeout(r, 50));
    release();
    await held;
    const createdByProposal = await pendingProposal;

    // Proposal só cria abril/2021 e julho/2021 — janeiro/2021 já existia
    // (criada pelo "cron").
    expect(createdByProposal).toBe(2);

    const allForGroup = await prisma.invoice.findMany({
      where: { recurringGroupId },
      orderBy: { dueDate: "asc" },
    });
    const dueDates = allForGroup.map((i) =>
      i.dueDate.toISOString().slice(0, 10),
    );
    expect(dueDates).toEqual([
      "2020-10-15",
      "2021-01-15",
      "2021-04-15",
      "2021-07-15",
    ]);
    expect(new Set(dueDates).size).toBe(4);
    for (const inv of allForGroup) {
      expect(inv.recurringGroupId).toBe(recurringGroupId);
    }
    expect(allForGroup.slice(0, 3).every((i) => i.recurringSpawned)).toBe(true);
    expect(allForGroup[3].recurringSpawned).toBe(false);
  });
});
