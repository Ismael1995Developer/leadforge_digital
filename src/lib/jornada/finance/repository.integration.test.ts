/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../../tarefas/repository.timer.integration.test.ts`.
 *
 * Cobre os itens de teste obrigatórios da base financeira da Jornada (Fase
 * 9.3B): 1 (vigência correta por data), 2 (mudança não altera passado), 3
 * (sobreposição rejeitada), 4 (isolamento tenant/space), 5 (hierarquia Task >
 * Contract > Client > UserSpace), 6 (ausência de taxa → null) e 12 (vigência
 * histórica encerrada não pode ser "editada").
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- jornada/finance/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ConflictError } from "@/lib/api";
import {
  setLaborCostRate,
  resolveLaborCostRate,
  setBillableRate,
  resolveBillableRate,
} from "./repository";

const SPACE = "marketing";
const OTHER_SPACE = "solar";

const createdUserIds: string[] = [];
const createdTaskIds: string[] = [];
const createdContractIds: string[] = [];
const createdClientIds: string[] = [];

async function createTestUser(name: string) {
  const user = await prisma.user.create({
    data: {
      email: `finance-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name,
      role: "colaborador",
      spaces: ["marketing"],
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function createTestTask(
  overrides: {
    clientId?: string;
    contractId?: string;
  } = {},
) {
  const task = await prisma.task.create({
    data: {
      tenantId: "leadforge",
      space: SPACE,
      title: `Tarefa finance ${randomUUID()}`,
      clientId: overrides.clientId,
      contractId: overrides.contractId,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

async function createTestClient() {
  const client = await prisma.client.create({
    data: {
      tenantId: "leadforge",
      space: SPACE,
      companyName: `Cliente finance ${randomUUID()}`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestContract(clientId: string) {
  const start = new Date();
  const end = new Date(start.getTime() + 30 * 24 * 3600 * 1000);
  const contract = await prisma.contract.create({
    data: {
      tenantId: "leadforge",
      space: SPACE,
      clientId,
      title: "Contrato de teste (finance)",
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

afterEach(async () => {
  await prisma.billableRate.deleteMany({
    where: {
      OR: [
        { taskId: { in: createdTaskIds } },
        { contractId: { in: createdContractIds } },
        { clientId: { in: createdClientIds } },
        { userId: { in: createdUserIds } },
      ],
    },
  });
  await prisma.laborCostRate.deleteMany({
    where: { userId: { in: createdUserIds } },
  });
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  const contractIds = createdContractIds.splice(0);
  if (contractIds.length) {
    await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
  }
  const clientIds = createdClientIds.splice(0);
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  const userIds = createdUserIds.splice(0);
  if (userIds.length) {
    for (const id of userIds) {
      await prisma.user.delete({ where: { id } }).catch(() => {});
    }
  }
});

describe("LaborCostRate — vigência (Fase 9.3B)", () => {
  it("1. taxa vigente correta por data — resolve a que estava valendo NO INSTANTE pedido", async () => {
    const user = await createTestUser("Colaboradora Vigência");
    const day1 = new Date("2026-01-01T00:00:00.000Z");
    const day10 = new Date("2026-01-10T00:00:00.000Z");

    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 3000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: day1,
    });
    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 4000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: day10,
    });

    const beforeChange = await resolveLaborCostRate({
      space: SPACE,
      userId: user.id,
      at: new Date("2026-01-05T00:00:00.000Z"),
    });
    const afterChange = await resolveLaborCostRate({
      space: SPACE,
      userId: user.id,
      at: new Date("2026-01-15T00:00:00.000Z"),
    });

    expect(beforeChange?.costCentsPerHour).toBe(3000);
    expect(afterChange?.costCentsPerHour).toBe(4000);
  });

  it("2. mudança de taxa NÃO altera período passado — a vigência antiga continua resolvendo igual antes e depois da mudança", async () => {
    const user = await createTestUser("Colaborador Passado Intacto");
    const day1 = new Date("2026-02-01T00:00:00.000Z");
    const pastInstant = new Date("2026-02-03T00:00:00.000Z");

    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 2500,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: day1,
    });

    const beforeSecondRate = await resolveLaborCostRate({
      space: SPACE,
      userId: user.id,
      at: pastInstant,
    });
    expect(beforeSecondRate?.costCentsPerHour).toBe(2500);

    // Muda a taxa a partir de uma data BEM depois — não deve mexer em nada
    // que já tinha sido resolvido pra `pastInstant`.
    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 9999,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: new Date("2026-03-01T00:00:00.000Z"),
    });

    const afterSecondRate = await resolveLaborCostRate({
      space: SPACE,
      userId: user.id,
      at: pastInstant,
    });
    expect(afterSecondRate?.costCentsPerHour).toBe(2500); // idêntico a antes
  });

  it("3. duas vigências sobrepostas são rejeitadas (mesmo início, e início antes da existente)", async () => {
    const user = await createTestUser("Colaborador Sobreposição");
    const day10 = new Date("2026-04-10T00:00:00.000Z");

    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 3000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: day10,
    });

    await expect(
      setLaborCostRate({
        space: SPACE,
        userId: user.id,
        costCentsPerHour: 5000,
        overtimeMultiplierBasisPoints: null,
        effectiveFrom: day10, // exatamente o mesmo início
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    await expect(
      setLaborCostRate({
        space: SPACE,
        userId: user.id,
        costCentsPerHour: 5000,
        overtimeMultiplierBasisPoints: null,
        effectiveFrom: new Date("2026-04-05T00:00:00.000Z"), // antes da existente
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("4. isolamento tenant/space — linha de outro tenant ou outro space nunca é resolvida", async () => {
    const user = await createTestUser("Colaborador Isolamento");
    const at = new Date("2026-05-01T00:00:00.000Z");

    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 3000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: at,
    });
    // Linha de OUTRO tenant, inserida direto (bypassa setLaborCostRate) —
    // simula dado legado/cross-tenant; nunca deveria ser resolvida pro
    // tenant "leadforge".
    await prisma.laborCostRate.create({
      data: {
        tenantId: "outro-tenant",
        space: SPACE,
        userId: user.id,
        costCentsPerHour: 7777,
        effectiveFrom: at,
      },
    });
    // Vigência da mesma pessoa, mas OUTRO space.
    await setLaborCostRate({
      space: OTHER_SPACE,
      userId: user.id,
      costCentsPerHour: 8888,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: at,
    });

    const resolved = await resolveLaborCostRate({
      space: SPACE,
      userId: user.id,
      at,
    });
    expect(resolved?.costCentsPerHour).toBe(3000); // só a linha certa

    const resolvedOtherSpace = await resolveLaborCostRate({
      space: OTHER_SPACE,
      userId: user.id,
      at,
    });
    expect(resolvedOtherSpace?.costCentsPerHour).toBe(8888); // isolado por space também

    // limpeza da linha cross-tenant inserida à mão (fora do padrão de createdUserIds)
    await prisma.laborCostRate.deleteMany({
      where: { tenantId: "outro-tenant", userId: user.id },
    });
  });

  it("6. ausência de taxa retorna null (nunca inventa um valor)", async () => {
    const user = await createTestUser("Colaborador Sem Taxa");

    const resolved = await resolveLaborCostRate({
      space: SPACE,
      userId: user.id,
      at: new Date(),
    });

    expect(resolved).toBeNull();
  });

  it("12. taxa histórica encerrada não pode ser 'editada' — inserir uma vigência dentro de um período já fechado é rejeitado", async () => {
    const user = await createTestUser("Colaborador Histórico Protegido");
    const day1 = new Date("2026-06-01T00:00:00.000Z");
    const day10 = new Date("2026-06-10T00:00:00.000Z");
    const day5 = new Date("2026-06-05T00:00:00.000Z"); // dentro de [day1, day10)

    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 3000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: day1,
    });
    // Fecha a primeira vigência em day10 — [day1, day10) vira HISTÓRICO.
    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 4000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: day10,
    });

    // Tentar inserir uma 3ª vigência com effectiveFrom DENTRO do período já
    // encerrado é rejeitado — não existe forma de "editar" o histórico.
    await expect(
      setLaborCostRate({
        space: SPACE,
        userId: user.id,
        costCentsPerHour: 1,
        overtimeMultiplierBasisPoints: null,
        effectiveFrom: day5,
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    // O histórico continua intacto — resolver `day5` ainda dá o valor
    // ORIGINAL (3000), nunca o 4000 nem nada da tentativa rejeitada.
    const stillHistorical = await resolveLaborCostRate({
      space: SPACE,
      userId: user.id,
      at: day5,
    });
    expect(stillHistorical?.costCentsPerHour).toBe(3000);
  });
});

describe("BillableRate — hierarquia Task > Contract > Client > User+Space (Fase 9.3B item 5)", () => {
  it("resolve no nível mais específico disponível, e cai pro próximo quando um nível não tem taxa", async () => {
    const user = await createTestUser("Colaboradora Hierarquia");
    const client = await createTestClient();
    const contract = await createTestContract(client.id);
    const task = await createTestTask({
      clientId: client.id,
      contractId: contract.id,
    });
    const at = new Date("2026-07-01T00:00:00.000Z");

    await setBillableRate({
      scope: "USER_SPACE",
      userId: user.id,
      billableCentsPerHour: 10000,
      effectiveFrom: at,
      space: SPACE,
    });
    await setBillableRate({
      scope: "CLIENT",
      clientId: client.id,
      billableCentsPerHour: 12000,
      effectiveFrom: at,
      space: SPACE,
    });
    await setBillableRate({
      scope: "CONTRACT",
      contractId: contract.id,
      billableCentsPerHour: 14000,
      effectiveFrom: at,
      space: SPACE,
    });
    await setBillableRate({
      scope: "TASK",
      taskId: task.id,
      billableCentsPerHour: 20000,
      effectiveFrom: at,
      space: SPACE,
    });

    // Todos os 4 níveis disponíveis → TASK vence.
    const withTask = await resolveBillableRate({
      space: SPACE,
      at,
      taskId: task.id,
      contractId: contract.id,
      clientId: client.id,
      userId: user.id,
    });
    expect(withTask?.resolvedScope).toBe("TASK");
    expect(withTask?.rate.billableCentsPerHour).toBe(20000);

    // Sem taskId (task sem override específico) → cai pro CONTRACT.
    const withoutTask = await resolveBillableRate({
      space: SPACE,
      at,
      contractId: contract.id,
      clientId: client.id,
      userId: user.id,
    });
    expect(withoutTask?.resolvedScope).toBe("CONTRACT");
    expect(withoutTask?.rate.billableCentsPerHour).toBe(14000);

    // Sem taskId nem contractId → cai pro CLIENT.
    const withoutContract = await resolveBillableRate({
      space: SPACE,
      at,
      clientId: client.id,
      userId: user.id,
    });
    expect(withoutContract?.resolvedScope).toBe("CLIENT");
    expect(withoutContract?.rate.billableCentsPerHour).toBe(12000);

    // Só o colaborador → cai pro USER_SPACE (último nível).
    const onlyUser = await resolveBillableRate({
      space: SPACE,
      at,
      userId: user.id,
    });
    expect(onlyUser?.resolvedScope).toBe("USER_SPACE");
    expect(onlyUser?.rate.billableCentsPerHour).toBe(10000);

    // 6. Nenhum escopo informado → null, nunca inventa.
    const none = await resolveBillableRate({ space: SPACE, at });
    expect(none).toBeNull();
  });

  it("projectName (Task) nunca é usado como chave financeira — Task sem clientId/contractId só resolve por TASK ou USER_SPACE", async () => {
    const user = await createTestUser("Colaborador Sem Projeto Formal");
    const task = await createTestTask(); // sem clientId/contractId
    const at = new Date("2026-07-15T00:00:00.000Z");

    await setBillableRate({
      scope: "USER_SPACE",
      userId: user.id,
      billableCentsPerHour: 8000,
      effectiveFrom: at,
      space: SPACE,
    });

    const resolved = await resolveBillableRate({
      space: SPACE,
      at,
      taskId: task.id,
      contractId: task.contractId ?? undefined,
      clientId: task.clientId ?? undefined,
      userId: user.id,
    });

    expect(resolved?.resolvedScope).toBe("USER_SPACE");
    expect(resolved?.rate.billableCentsPerHour).toBe(8000);
  });
});
