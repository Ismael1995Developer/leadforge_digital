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
 * Hardening (2ª rodada) — testes adicionais: sobreposição com intervalo
 * FECHADO (não só vigências abertas), concorrência real sob advisory lock, e
 * onDelete: Restrict bloqueando delete de User/Task/Contract/Client
 * referenciado.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- jornada/finance/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { ConflictError } from "@backend/lib/api";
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

describe("BillableRate — escopo SPACE (taxa padrão do espaço)", () => {
  // Espaço próprio por teste: a taxa SPACE não tem FK, então não seria
  // varrida pelo afterEach por id e vazaria pros outros testes deste
  // arquivo — inclusive pro que exige `resolveBillableRate` devolver null.
  const usedSpaces: string[] = [];
  function freshSpace(): string {
    const space = `space-${randomUUID()}`;
    usedSpaces.push(space);
    return space;
  }

  // Sem FK, ninguém apaga estas linhas em cascata — a limpeza é por espaço.
  afterEach(async () => {
    const spaces = usedSpaces.splice(0);
    if (spaces.length) {
      await prisma.billableRate.deleteMany({
        where: { space: { in: spaces } },
      });
    }
  });

  const at = new Date("2026-08-01T00:00:00.000Z");

  it("resolve SPACE quando não há Task, Contract, Client nem User", async () => {
    const space = freshSpace();
    await setBillableRate({
      scope: "SPACE",
      billableCentsPerHour: 15000,
      effectiveFrom: at,
      space,
    });

    const resolved = await resolveBillableRate({ space, at });

    expect(resolved?.resolvedScope).toBe("SPACE");
    expect(resolved?.rate.billableCentsPerHour).toBe(15000);
  });

  it("é o ÚLTIMO nível: uma taxa de colaborador ainda vence a do espaço", async () => {
    const space = freshSpace();
    const user = await createTestUser("Colaborador Com Taxa Própria");

    await setBillableRate({
      scope: "SPACE",
      billableCentsPerHour: 15000,
      effectiveFrom: at,
      space,
    });
    await setBillableRate({
      scope: "USER_SPACE",
      userId: user.id,
      billableCentsPerHour: 9000,
      effectiveFrom: at,
      space,
    });

    const resolved = await resolveBillableRate({ space, at, userId: user.id });

    expect(resolved?.resolvedScope).toBe("USER_SPACE");
    expect(resolved?.rate.billableCentsPerHour).toBe(9000);
  });

  it("a taxa de um espaço NÃO vaza para outro", async () => {
    const space = freshSpace();
    await setBillableRate({
      scope: "SPACE",
      billableCentsPerHour: 15000,
      effectiveFrom: at,
      space,
    });

    await expect(
      resolveBillableRate({ space: freshSpace(), at }),
    ).resolves.toBeNull();
  });

  it("sem taxa do espaço configurada devolve null — nunca zero", async () => {
    // A distinção importa: quem chama precisa recusar a operação e pedir
    // configuração, e não faturar R$ 0 por esquecimento de cadastro.
    await expect(
      resolveBillableRate({ space: freshSpace(), at }),
    ).resolves.toBeNull();
  });

  it("respeita a vigência: antes do effectiveFrom não resolve", async () => {
    const space = freshSpace();
    await setBillableRate({
      scope: "SPACE",
      billableCentsPerHour: 15000,
      effectiveFrom: at,
      space,
    });

    await expect(
      resolveBillableRate({ space, at: new Date("2026-07-31T23:59:59.000Z") }),
    ).resolves.toBeNull();
  });

  it("nova vigência fecha a anterior — o histórico não é reescrito", async () => {
    const space = freshSpace();
    const depois = new Date("2026-09-01T00:00:00.000Z");

    await setBillableRate({
      scope: "SPACE",
      billableCentsPerHour: 15000,
      effectiveFrom: at,
      space,
    });
    await setBillableRate({
      scope: "SPACE",
      billableCentsPerHour: 18000,
      effectiveFrom: depois,
      space,
    });

    // Consultar uma data ANTIGA continua devolvendo a taxa daquela época.
    const antes = await resolveBillableRate({
      space,
      at: new Date("2026-08-15T00:00:00.000Z"),
    });
    expect(antes?.rate.billableCentsPerHour).toBe(15000);

    const agora = await resolveBillableRate({ space, at: depois });
    expect(agora?.rate.billableCentsPerHour).toBe(18000);
  });
});

describe("Sobreposição com intervalo FECHADO, não só vigências abertas (Fase 9.3B hardening)", () => {
  it("histórico com 3 vigências (2 fechadas + 1 aberta) — inserir dentro da vigência FECHADA do MEIO (não a mais recente) ainda é rejeitado", async () => {
    const user = await createTestUser("Colaborador Histórico Profundo");
    const day1 = new Date("2026-10-01T00:00:00.000Z");
    const day10 = new Date("2026-10-10T00:00:00.000Z");
    const day20 = new Date("2026-10-20T00:00:00.000Z");
    const day15 = new Date("2026-10-15T00:00:00.000Z"); // dentro de [day10,day20)

    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 1000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: day1,
    }); // vira [day1, day10) — FECHADA pela próxima
    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 2000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: day10,
    }); // vira [day10, day20) — FECHADA pela próxima
    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 3000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: day20,
    }); // [day20, null) — aberta

    // day15 cai dentro da vigência FECHADA do MEIO ([day10,day20)) — não é
    // "a mais recente" nem a aberta; testa que o hardening enxerga TODO o
    // histórico, não só a última linha.
    await expect(
      setLaborCostRate({
        space: SPACE,
        userId: user.id,
        costCentsPerHour: 1,
        overtimeMultiplierBasisPoints: null,
        effectiveFrom: day15,
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Histórico intacto: day15 continua resolvendo pro valor original (2000).
    const stillHistorical = await resolveLaborCostRate({
      space: SPACE,
      userId: user.id,
      at: day15,
    });
    expect(stillHistorical?.costCentsPerHour).toBe(2000);

    // E a vigência ABERTA continua aberta e correta.
    const current = await resolveLaborCostRate({
      space: SPACE,
      userId: user.id,
      at: new Date("2026-11-01T00:00:00.000Z"),
    });
    expect(current?.costCentsPerHour).toBe(3000);
  });

  it("BillableRate: mesma proteção contra sobreposição de intervalo fechado (não só vigências abertas)", async () => {
    const client = await createTestClient();
    const day1 = new Date("2026-11-01T00:00:00.000Z");
    const day10 = new Date("2026-11-10T00:00:00.000Z");
    const day5 = new Date("2026-11-05T00:00:00.000Z"); // dentro de [day1,day10)

    await setBillableRate({
      scope: "CLIENT",
      clientId: client.id,
      billableCentsPerHour: 5000,
      effectiveFrom: day1,
      space: SPACE,
    });
    await setBillableRate({
      scope: "CLIENT",
      clientId: client.id,
      billableCentsPerHour: 6000,
      effectiveFrom: day10,
      space: SPACE,
    });

    await expect(
      setBillableRate({
        scope: "CLIENT",
        clientId: client.id,
        billableCentsPerHour: 1,
        effectiveFrom: day5,
        space: SPACE,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("Concorrência sob advisory lock (Fase 9.3B hardening)", () => {
  it("duas chamadas SIMULTÂNEAS pro mesmo escopo e mesma data — só uma vence, a outra é rejeitada, nunca 2 vigências abertas", async () => {
    const user = await createTestUser("Colaborador Concorrência");
    const at = new Date("2026-12-01T00:00:00.000Z");

    const results = await Promise.allSettled([
      setLaborCostRate({
        space: SPACE,
        userId: user.id,
        costCentsPerHour: 1000,
        overtimeMultiplierBasisPoints: null,
        effectiveFrom: at,
      }),
      setLaborCostRate({
        space: SPACE,
        userId: user.id,
        costCentsPerHour: 2000,
        overtimeMultiplierBasisPoints: null,
        effectiveFrom: at,
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const openRows = await prisma.laborCostRate.findMany({
      where: {
        tenantId: "leadforge",
        space: SPACE,
        userId: user.id,
        effectiveTo: null,
      },
    });
    expect(openRows).toHaveLength(1); // nunca 2 vigências abertas ao mesmo tempo
  });

  it("duas chamadas simultâneas com datas DIFERENTES e sequenciais — o lock serializa, resultado final é consistente (0 sobreposição)", async () => {
    const client = await createTestClient();
    const day1 = new Date("2027-01-01T00:00:00.000Z");
    const day10 = new Date("2027-01-10T00:00:00.000Z");

    await Promise.allSettled([
      setBillableRate({
        scope: "CLIENT",
        clientId: client.id,
        billableCentsPerHour: 5000,
        effectiveFrom: day1,
        space: SPACE,
      }),
      setBillableRate({
        scope: "CLIENT",
        clientId: client.id,
        billableCentsPerHour: 7000,
        effectiveFrom: day10,
        space: SPACE,
      }),
    ]);

    // Não importa qual "ganhou" a corrida — o que importa é que o resultado
    // final nunca tem 2 vigências abertas nem intervalos sobrepostos.
    const rows = await prisma.billableRate.findMany({
      where: { tenantId: "leadforge", space: SPACE, clientId: client.id },
      orderBy: { effectiveFrom: "asc" },
    });
    const openRows = rows.filter((r) => r.effectiveTo == null);
    expect(openRows.length).toBeLessThanOrEqual(1);
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1];
      const curr = rows[i];
      if (prev.effectiveTo != null) {
        expect(prev.effectiveTo.getTime()).toBeLessThanOrEqual(
          curr.effectiveFrom.getTime(),
        );
      }
    }
  });
});

describe("onDelete: Restrict — delete de referência bloqueado (Fase 9.3B hardening)", () => {
  it("delete de User referenciado por LaborCostRate é bloqueado", async () => {
    const user = await createTestUser("Colaborador Restrict");
    await setLaborCostRate({
      space: SPACE,
      userId: user.id,
      costCentsPerHour: 1000,
      overtimeMultiplierBasisPoints: null,
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    });

    await expect(
      prisma.user.delete({ where: { id: user.id } }),
    ).rejects.toThrow();
  });

  it("delete de Task referenciado por BillableRate (escopo TASK) é bloqueado", async () => {
    const task = await createTestTask();
    await setBillableRate({
      scope: "TASK",
      taskId: task.id,
      billableCentsPerHour: 5000,
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      space: SPACE,
    });

    await expect(
      prisma.task.delete({ where: { id: task.id } }),
    ).rejects.toThrow();
  });

  it("delete de Contract referenciado por BillableRate (escopo CONTRACT) é bloqueado", async () => {
    const client = await createTestClient();
    const contract = await createTestContract(client.id);
    await setBillableRate({
      scope: "CONTRACT",
      contractId: contract.id,
      billableCentsPerHour: 6000,
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      space: SPACE,
    });

    await expect(
      prisma.contract.delete({ where: { id: contract.id } }),
    ).rejects.toThrow();
  });

  it("delete de Client referenciado por BillableRate (escopo CLIENT) é bloqueado", async () => {
    // Cliente "solto" — sem Task/Contract apontando pra ele, pra isolar
    // especificamente a FK de BillableRate (Client já tem outras FKs
    // Restrict/NoAction no schema, ex.: Contract.clientId).
    const client = await createTestClient();
    await setBillableRate({
      scope: "CLIENT",
      clientId: client.id,
      billableCentsPerHour: 7000,
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      space: SPACE,
    });

    await expect(
      prisma.client.delete({ where: { id: client.id } }),
    ).rejects.toThrow();
  });
});
