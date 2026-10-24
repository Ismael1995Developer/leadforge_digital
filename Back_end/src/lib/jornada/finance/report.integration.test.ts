/**
 * Teste de INTEGRAÇÃO do relatório financeiro da Jornada (Fase 9.3B) — não é
 * um dos 12 itens obrigatórios (esses estão em `repository.integration.test.ts`
 * e `valuation.test.ts`), mas valida a FIAÇÃO de `getJornadaFinanceReport`:
 * busca em lote de TaskTimeEntry + LaborCostRate + BillableRate, hierarquia
 * aplicada por entry, e agregação correta por colaborador/tarefa/cliente.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- jornada/finance/report.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getJornadaFinanceReport } from "./report";
import { setLaborCostRate, setBillableRate } from "./repository";

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue("marketing");
});

const SPACE = "marketing";
const TENANT_ID = "leadforge";
const DAY = "2026-08-01";

const createdUserIds: string[] = [];
const createdTaskIds: string[] = [];
const createdClientIds: string[] = [];

async function createTestUser(name: string) {
  const user = await prisma.user.create({
    data: {
      email: `finance-report-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name,
      role: "colaborador",
      spaces: ["marketing"],
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Cliente relatório ${randomUUID()}`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestTask(clientId?: string) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa relatório ${randomUUID()}`,
      clientId,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  const userIds = createdUserIds.splice(0);

  if (taskIds.length) {
    await prisma.billableRate.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  if (clientIds.length) {
    await prisma.billableRate.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  if (userIds.length) {
    await prisma.laborCostRate.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.billableRate.deleteMany({
      where: { userId: { in: userIds } },
    });
    for (const id of userIds) {
      await prisma.user.delete({ where: { id } }).catch(() => {});
    }
  }
  vi.restoreAllMocks();
});

describe("getJornadaFinanceReport — fiação end-to-end (Fase 9.3B)", () => {
  it("apura 1 entry classificada (regular+overtime) contra custo/hora + faturável do CLIENTE, agregando em byUser/byTask/byClient/totals", async () => {
    const user = await createTestUser("Colaboradora Relatório");
    const client = await createTestClient();
    const task = await createTestTask(client.id);
    const at = new Date(`${DAY}T09:00:00.000Z`);

    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 3000, // R$ 30,00/h
      overtimeMultiplierBasisPoints: 15000, // 1,5x
      effectiveFrom: at,
    });
    await setBillableRate({
      scope: "CLIENT",
      clientId: client.id,
      billableCentsPerHour: 12000, // R$ 120,00/h
      effectiveFrom: at,
      space: SPACE,
    });

    // 2h regular + 1h overtime.
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        executor: "HUMAN",
        seconds: 3 * 3600,
        regularSeconds: 2 * 3600,
        overtimeSeconds: 1 * 3600,
        startedAt: at,
        endedAt: new Date(at.getTime() + 3 * 3600 * 1000),
        performedById: user.id,
        createdById: user.id,
      },
    });

    const report = await getJornadaFinanceReport(DAY, DAY);

    // custo: regular 2*3000=6000 + overtime 1h a 3000*1.5=4500 → 10500
    // faturável: 3h * 12000 = 36000 (sem multiplier no faturável)
    expect(report.totals.laborCostCents).toBe(10500);
    expect(report.totals.billableAmountCents).toBe(36000);
    expect(report.totals.grossMarginCents).toBe(36000 - 10500);
    expect(report.totals.regularSeconds).toBe(2 * 3600);
    expect(report.totals.overtimeSeconds).toBe(1 * 3600);
    expect(report.totals.unclassifiedSeconds).toBe(0);

    expect(report.byUser).toHaveLength(1);
    expect(report.byUser[0]).toMatchObject({
      userId: user.id,
      name: "Colaboradora Relatório",
      laborCostCents: 10500,
      billableAmountCents: 36000,
    });

    expect(report.byTask).toHaveLength(1);
    expect(report.byTask[0].laborCostCents).toBe(10500);

    expect(report.byClient).toHaveLength(1);
    expect(report.byClient[0]).toMatchObject({
      clientId: client.id,
      billableAmountCents: 36000,
    });

    // Sem contrato vinculado à task → byContract vazio, nunca inventado.
    expect(report.byContract).toHaveLength(0);
  });

  it("entry não classificada aparece em unclassifiedSeconds, sem custo/faturável inventado, mesmo com taxas configuradas", async () => {
    const user = await createTestUser("Colaborador Não Classificado");
    const task = await createTestTask();
    const at = new Date(`${DAY}T14:00:00.000Z`);

    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 5000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: at,
    });

    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        executor: "HUMAN",
        seconds: 1800,
        // regularSeconds/overtimeSeconds ausentes = não classificado.
        startedAt: at,
        endedAt: new Date(at.getTime() + 1800 * 1000),
        performedById: user.id,
        createdById: user.id,
      },
    });

    const report = await getJornadaFinanceReport(DAY, DAY, user.id);

    expect(report.totals.unclassifiedSeconds).toBe(1800);
    expect(report.totals.regularSeconds).toBe(0);
    expect(report.totals.overtimeSeconds).toBe(0);
    expect(report.totals.laborCostCents).toBe(0); // nada classificado pra valorar
  });

  it("AI/SYSTEM/MONITORING nunca entram na apuração financeira (só HUMAN tem custo/hora)", async () => {
    const task = await createTestTask();
    const at = new Date(`${DAY}T10:00:00.000Z`);

    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        executor: "AI",
        seconds: 3600,
        startedAt: at,
        endedAt: new Date(at.getTime() + 3600 * 1000),
      },
    });

    const report = await getJornadaFinanceReport(DAY, DAY);

    expect(report.byUser).toHaveLength(0);
    expect(report.totals.regularSeconds).toBe(0);
    expect(report.totals.overtimeSeconds).toBe(0);
    expect(report.totals.unclassifiedSeconds).toBe(0);
  });
});
