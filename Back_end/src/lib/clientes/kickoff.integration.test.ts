/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `./identity.integration.test.ts`.
 *
 * Cobre `ensureKickoffTask` (PR11): idempotência por origem estruturada
 * (nunca por `clientId+type` sozinho — auditoria PR11 §3), concorrência real
 * via `pg_advisory_xact_lock`, e os fail-closed de escopo (Client não
 * ACTIVE, soft-deletado, Deal fora de tenant/space).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- clientes/kickoff.integration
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
import { ensureKickoffTask, type KickoffOrigin } from "./kickoff";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdClientIds: string[] = [];
const createdDealIds: string[] = [];
const createdContractIds: string[] = [];

async function createTestClient(
  overrides: Partial<Prisma.ClientCreateInput> = {},
) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Teste Kickoff ${randomUUID()}`,
      email: `kickoff-${randomUUID()}@example.com`,
      status: "ACTIVE",
      ...overrides,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestDeal(
  clientId: string,
  overrides: Partial<Prisma.DealUncheckedCreateInput> = {},
) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Negócio de teste (kickoff) ${randomUUID()}`,
      clientId,
      stage: "WON",
      ...overrides,
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

async function createTestContract(clientId: string) {
  const now = new Date();
  const contract = await prisma.contract.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      title: `Contrato de teste (kickoff) ${randomUUID()}`,
      duration: "MONTHLY",
      startDate: now,
      endDate: now,
      content: "Conteúdo de teste.",
      status: "SIGNED",
      totalValue: 500,
    },
  });
  createdContractIds.push(contract.id);
  return contract;
}

async function findKickoffTasks(clientId: string) {
  return prisma.task.findMany({
    where: { clientId, type: "MEETING", deletedAt: null },
  });
}

afterEach(async () => {
  const clientIds = createdClientIds.splice(0);
  const dealIds = createdDealIds.splice(0);
  const contractIds = createdContractIds.splice(0);
  if (clientIds.length) {
    await prisma.task.deleteMany({ where: { clientId: { in: clientIds } } });
  }
  if (contractIds.length) {
    await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
  }
  if (dealIds.length) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
});

describe("ensureKickoffTask — PR11 (idempotência, concorrência, fail-closed)", () => {
  it("Client ACTIVE + origem contract: cria exatamente 1 Task de Kickoff com o formato esperado", async () => {
    const client = await createTestClient();
    const contract = await createTestContract(client.id);

    await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: null,
      origin: { kind: "contract", contractId: contract.id, proposalId: null },
    });

    const tasks = await findKickoffTasks(client.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toBe(`Agendar Kickoff — ${client.companyName}`);
    expect(tasks[0].priority).toBe("MEDIUM");
    expect(tasks[0].contractId).toBe(contract.id);
    expect(tasks[0].dealId).toBeNull();
    // PR12: Kickoff é sempre CLIENT_OPERATIONAL, nunca inferido de
    // type=MEETING sozinho.
    expect(tasks[0].workContext).toBe("CLIENT_OPERATIONAL");
  });

  it("replay com a MESMA origem (contract): idempotente, nunca duplica", async () => {
    const client = await createTestClient();
    const contract = await createTestContract(client.id);
    const origin: KickoffOrigin = {
      kind: "contract",
      contractId: contract.id,
      proposalId: null,
    };

    await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: null,
      origin,
    });
    await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: null,
      origin,
    });

    const tasks = await findKickoffTasks(client.id);
    expect(tasks).toHaveLength(1);
  });

  it("concorrência real (Promise.all, MESMA origem): pg_advisory_xact_lock serializa — exatamente 1 Task, nunca 2", async () => {
    const client = await createTestClient();
    const contract = await createTestContract(client.id);
    const origin: KickoffOrigin = {
      kind: "contract",
      contractId: contract.id,
      proposalId: null,
    };

    await Promise.all([
      ensureKickoffTask({
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        dealId: null,
        origin,
      }),
      ensureKickoffTask({
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        dealId: null,
        origin,
      }),
    ]);

    const tasks = await findKickoffTasks(client.id);
    expect(tasks).toHaveLength(1);
  });

  it("Task MANUAL pré-existente (MEETING, clientId, SEM contractId/proposalId) NUNCA bloqueia um Kickoff real — idempotência é por origem estruturada, nunca por clientId+type sozinho (auditoria PR11 §3)", async () => {
    const client = await createTestClient();
    const contract = await createTestContract(client.id);

    // Task manual criada por um operador via TarefaForm comum — MEETING,
    // vinculada ao Client, mas sem nenhuma origem estruturada.
    await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: "Reunião qualquer marcada manualmente",
        type: "MEETING",
        priority: "MEDIUM",
        status: "BACKLOG",
        clientId: client.id,
      },
    });

    await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: null,
      origin: { kind: "contract", contractId: contract.id, proposalId: null },
    });

    const tasks = await findKickoffTasks(client.id);
    // 1 manual + 1 Kickoff real — a manual não impediu a criação, e o
    // Kickoff real não sobrescreveu/reaproveitou a manual.
    expect(tasks).toHaveLength(2);
    const realKickoff = tasks.find((t) => t.contractId === contract.id);
    expect(realKickoff).toBeDefined();
  });

  it("origens diferentes (contract e depois proposal) pro MESMO Client: regra de negócio final é 1 Kickoff INICIAL por Client, não 1 por origem (correção pós-#294, item 5) — a segunda origem NUNCA cria um segundo Kickoff", async () => {
    const client = await createTestClient();
    const contract = await createTestContract(client.id);
    const deal = await createTestDeal(client.id);
    const proposal = await prisma.proposal.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        clientId: client.id,
        dealId: deal.id,
        shareToken: randomUUID(),
        title: `Proposta de teste (kickoff) ${randomUUID()}`,
        items: [] as unknown as Prisma.InputJsonValue,
        total: 500,
        status: "ACCEPTED",
      },
    });

    const first = await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: null,
      origin: { kind: "contract", contractId: contract.id, proposalId: null },
    });
    const second = await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: deal.id,
      origin: { kind: "proposal", proposalId: proposal.id },
    });
    expect(first.kind).toBe("created");
    expect(second.kind).toBe("existing");

    // Continua exatamente 1 — a Task criada pela primeira origem (contract)
    // preserva seu contractId real, nunca é sobrescrita pela segunda.
    const tasks = await findKickoffTasks(client.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].contractId).toBe(contract.id);
    expect(tasks[0].proposalId).toBeNull();

    await prisma.proposal.delete({ where: { id: proposal.id } });
  });

  it("Client não ACTIVE (ex.: LEAD): não cria Kickoff", async () => {
    const client = await createTestClient({ status: "LEAD" });
    const contract = await createTestContract(client.id);

    await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: null,
      origin: { kind: "contract", contractId: contract.id, proposalId: null },
    });

    const tasks = await findKickoffTasks(client.id);
    expect(tasks).toHaveLength(0);
  });

  it("Client soft-deletado: não cria Kickoff", async () => {
    const client = await createTestClient({ deletedAt: new Date() });
    const contract = await createTestContract(client.id);

    await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: null,
      origin: { kind: "contract", contractId: contract.id, proposalId: null },
    });

    const tasks = await findKickoffTasks(client.id);
    expect(tasks).toHaveLength(0);
  });

  it("sem Deal: Kickoff client-only, dealId null (fail-open — nunca bloqueia por falta de Deal)", async () => {
    const client = await createTestClient();
    const contract = await createTestContract(client.id);

    await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: undefined,
      origin: { kind: "contract", contractId: contract.id, proposalId: null },
    });

    const tasks = await findKickoffTasks(client.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].dealId).toBeNull();
  });

  it("Task de outro TENANT com o mesmo clientId e origem estruturada NÃO bloqueia o Kickoff local (idempotência cross-tenant, correção pós-#294 item 4)", async () => {
    const client = await createTestClient();
    const contract = await createTestContract(client.id);

    // Dado inconsistente de propósito (nunca deveria existir na prática,
    // mas `idempotencyWhere` precisa escopar por tenant mesmo assim):
    // mesma clientId, MEETING, com origem estruturada, tenant DIFERENTE.
    await prisma.task.create({
      data: {
        tenantId: "tenant-B",
        space: SPACE,
        title: "Kickoff de outro tenant (dado inconsistente)",
        type: "MEETING",
        priority: "MEDIUM",
        status: "BACKLOG",
        clientId: client.id,
        contractId: "contract-de-outro-tenant",
      },
    });

    const outcome = await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: null,
      origin: { kind: "contract", contractId: contract.id, proposalId: null },
    });
    expect(outcome.kind).toBe("created");

    const localTasks = await prisma.task.findMany({
      where: {
        clientId: client.id,
        tenantId: TENANT_ID,
        type: "MEETING",
        deletedAt: null,
      },
    });
    expect(localTasks).toHaveLength(1);
    expect(localTasks[0].contractId).toBe(contract.id);
  });

  it("Task de outro SPACE com o mesmo clientId e origem estruturada NÃO bloqueia o Kickoff local (idempotência cross-space, correção pós-#294 item 4)", async () => {
    const client = await createTestClient();
    const contract = await createTestContract(client.id);

    await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        title: "Kickoff de outro espaço (dado inconsistente)",
        type: "MEETING",
        priority: "MEDIUM",
        status: "BACKLOG",
        clientId: client.id,
        contractId: "contract-de-outro-espaco",
      },
    });

    const outcome = await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: null,
      origin: { kind: "contract", contractId: contract.id, proposalId: null },
    });
    expect(outcome.kind).toBe("created");

    const localTasks = await prisma.task.findMany({
      where: {
        clientId: client.id,
        space: SPACE,
        type: "MEETING",
        deletedAt: null,
      },
    });
    expect(localTasks).toHaveLength(1);
    expect(localTasks[0].contractId).toBe(contract.id);
  });

  it("dealId fora do tenant/space (nunca deveria acontecer hoje, mas é defesa em profundidade): a Task NUNCA grava esse dealId cru, fica client-only", async () => {
    const client = await createTestClient();
    const contract = await createTestContract(client.id);
    const otherClient = await createTestClient();
    const foreignDeal = await createTestDeal(otherClient.id, {
      space: "solar",
    });

    await ensureKickoffTask({
      tenantId: TENANT_ID,
      space: SPACE,
      clientId: client.id,
      dealId: foreignDeal.id,
      origin: { kind: "contract", contractId: contract.id, proposalId: null },
    });

    const tasks = await findKickoffTasks(client.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].dealId).toBeNull();
    expect(tasks[0].assigneeId).toBeNull();
  });
});
