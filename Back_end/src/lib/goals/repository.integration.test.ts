/**
 * Repositório de metas (GOALS.2) contra o Postgres real de TESTE.
 *
 * Prova o que o banco garante e o que a transação garante: Goal + 12 meses +
 * revisão nascem juntos ou não nascem; o índice único barra duplicata mesmo
 * em corrida; a trava otimista barra edição concorrente; mês travado não muda;
 * id fora do escopo é "não encontrada". `now` é explícito em toda escrita —
 * nada depende do relógio de quem roda.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run src/lib/goals/repository.integration
 */

import { randomUUID } from "crypto";
import type { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  archiveGoal,
  createGoal,
  getGoal,
  getGoalWithMonths,
  listGoalRevisions,
  listGoals,
  updateGoal,
} from "./repository";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const run = randomUUID().slice(0, 8);
const TENANT_A = `goals-a-${run}`;
const TENANT_B = `goals-b-${run}`;
const A = { tenantId: TENANT_A, space: "marketing" };
const A_MYFAMILY = { tenantId: TENANT_A, space: "myfamily" };
const B = { tenantId: TENANT_B, space: "marketing" };
const TZ = "America/Sao_Paulo";
/** 2030 ainda não começou: nenhum mês travado por data. */
const ANTES = new Date("2029-12-01T12:00:00-03:00");
/** 15/03/2030: janeiro e fevereiro já terminaram — travados por data. */
const MARCO = new Date("2030-03-15T12:00:00-03:00");
const ATOR = `ator-${run}`;
const ctx = (now: Date = ANTES) => ({ actorId: ATOR, timezone: TZ, now });

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

async function criar(
  scope = A,
  overrides: Partial<{
    year: number;
    metric: "SALES_COUNT" | "REVENUE_RECEIVED";
    annualTarget: number;
  }> = {},
  now: Date = ANTES,
) {
  return createGoal(
    scope,
    {
      year: 2030,
      metric: "REVENUE_RECEIVED",
      annualTarget: 12_000_000,
      ...overrides,
    },
    ctx(now),
  );
}

const revisoes = (goalId: string) =>
  prisma.goalRevision.findMany({
    where: { goalId },
    orderBy: [{ changedAt: "asc" }, { id: "asc" }],
  });

/** Troca o cliente da transação por um embrulho — falha NO MEIO da transação real. */
function interceptTransaction(
  wrap: (tx: Prisma.TransactionClient) => Prisma.TransactionClient,
) {
  type Fn = (tx: Prisma.TransactionClient) => Promise<unknown>;
  const original = prisma.$transaction.bind(prisma) as unknown as (
    fn: Fn,
    opts?: unknown,
  ) => Promise<unknown>;
  return vi
    .spyOn(prisma, "$transaction")
    .mockImplementation(((fn: Fn, opts?: unknown) =>
      original((tx) => fn(wrap(tx)), opts)) as never);
}

/** A gravação da revisão falha dentro da transação. */
function revisaoFalha() {
  return interceptTransaction(
    (tx) =>
      new Proxy(tx, {
        get(target, prop, receiver) {
          if (prop === "goalRevision") {
            return {
              create: () => Promise.reject(new Error("revisão falhou")),
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      }),
  );
}

beforeEach(() => {
  requireTestDatabaseUrl();
});

afterEach(async () => {
  vi.restoreAllMocks();
  const tenants = [TENANT_A, TENANT_B];
  const ids = (
    await prisma.goal.findMany({
      where: { tenantId: { in: tenants } },
      select: { id: true },
    })
  ).map((g) => g.id);
  await prisma.goalRevision.deleteMany({ where: { goalId: { in: ids } } });
  await prisma.goalMonth.deleteMany({ where: { goalId: { in: ids } } });
  await prisma.goal.deleteMany({ where: { id: { in: ids } } });
  await prisma.spaceGoalYearConfig.deleteMany({
    where: { tenantId: { in: tenants } },
  });
  await prisma.userActivityEvent.deleteMany({
    where: { tenantId: { in: tenants } },
  });
});

describe("createGoal", () => {
  it("(1) cria Goal + 12 meses (Σ exata) + revisão CREATED, versão 1", async () => {
    const goal = await criar(A, { annualTarget: 12_000_007 });
    expect(goal).toMatchObject({
      year: 2030,
      metric: "REVENUE_RECEIVED",
      unit: "CENTS",
      annualTarget: 12_000_007,
      distribution: "UNIFORM",
      version: 1,
      archivedAt: null,
      createdById: ATOR,
    });
    expect(goal.months).toHaveLength(12);
    expect(sum(goal.months.map((m) => m.target))).toBe(12_000_007);
    expect(sum(goal.months.map((m) => m.weightBps))).toBe(10_000);
    expect(goal.months.every((m) => m.closedAt === null)).toBe(true);
    expect(goal.months.every((m) => m.requiredTarget === null)).toBe(true);

    const rows = await revisoes(goal.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tenantId: TENANT_A,
      space: "marketing",
      kind: "CREATED",
      changedById: ATOR,
    });
    // A trilha secundária também registrou, sem o valor em R$ (D8).
    const atividade = await prisma.userActivityEvent.findFirst({
      where: { tenantId: TENANT_A, type: "GOAL_CREATED", entityId: goal.id },
    });
    expect(atividade).not.toBeNull();
    expect(JSON.stringify(atividade?.changes)).not.toContain("12000007");
  });

  it("(2) rollback atômico: se a revisão falha, nenhuma Goal nem mês fica", async () => {
    revisaoFalha();
    await expect(criar()).rejects.toThrow("revisão falhou");
    expect(await prisma.goal.count({ where: { tenantId: TENANT_A } })).toBe(0);
  });

  it("(3) único por tenant + espaço + ano + métrica — inclusive arquivada", async () => {
    const goal = await criar();
    await expect(criar()).rejects.toBeInstanceOf(ConflictError);
    // Outra métrica, outro ano, outro espaço e outro tenant convivem.
    await criar(A, { metric: "SALES_COUNT", annualTarget: 120 });
    await criar(A, { year: 2031 });
    await criar(A_MYFAMILY);
    await criar(B);
    await archiveGoal(A, goal.id, { version: 1 }, ctx());
    await expect(criar()).rejects.toBeInstanceOf(ConflictError);
  });

  it("(4) duplo clique concorrente: uma criada, a outra 409, uma revisão só", async () => {
    const results = await Promise.allSettled([criar(), criar()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.status === "rejected" && rejected.reason).toBeInstanceOf(
      ConflictError,
    );
    expect(await prisma.goal.count({ where: { tenantId: TENANT_A } })).toBe(1);
    expect(
      await prisma.goalRevision.count({ where: { tenantId: TENANT_A } }),
    ).toBe(1);
  });

  it("recusa ano já terminado e espaço sem metas (Particular)", async () => {
    await expect(criar(A, { year: 2029 }, MARCO)).rejects.toBeInstanceOf(
      BadRequestError,
    );
    await expect(
      criar({ tenantId: TENANT_A, space: "particular" }),
    ).rejects.toBeInstanceOf(BadRequestError);
    await expect(
      criar({ tenantId: TENANT_A, space: "inexistente" }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("updateGoal", () => {
  it("(5) nova anual: versão +1, meses redistribuídos com soma exata, revisão TARGET_CHANGED", async () => {
    const goal = await criar();
    const updated = await updateGoal(
      A,
      goal.id,
      { version: 1, annualTarget: 15_000_005, reason: "revisão do plano" },
      ctx(),
    );
    expect(updated.version).toBe(2);
    expect(updated.annualTarget).toBe(15_000_005);
    expect(sum(updated.months.map((m) => m.target))).toBe(15_000_005);

    const rows = await revisoes(goal.id);
    expect(rows.map((r) => r.kind)).toEqual(["CREATED", "TARGET_CHANGED"]);
    expect(rows[1]).toMatchObject({ reason: "revisão do plano" });
    expect(rows[1].changes).toMatchObject({
      fields: [{ field: "annualTarget", from: 12_000_000, to: 15_000_005 }],
      lockedMonths: [],
    });
  });

  it("(6) versão velha: 409 e nada muda", async () => {
    const goal = await criar();
    await updateGoal(A, goal.id, { version: 1, annualTarget: 1 }, ctx());
    await expect(
      updateGoal(A, goal.id, { version: 1, annualTarget: 2 }, ctx()),
    ).rejects.toBeInstanceOf(ConflictError);
    const atual = await getGoal(A, goal.id);
    expect(atual).toMatchObject({ version: 2, annualTarget: 1 });
    expect(await revisoes(goal.id)).toHaveLength(2);
  });

  it("(7)(8) mês fechado (closedAt) e mês já terminado ficam; só os abertos mudam, soma exata", async () => {
    const goal = await criar(A, {}, ANTES); // 1.000.000 por mês
    await prisma.goalMonth.updateMany({
      where: { goalId: goal.id, month: 4 },
      data: { closedAt: new Date("2030-05-01T03:00:00Z"), realizedAtClose: 7 },
    });
    // Em 15/03/2030: jan e fev terminaram (data), abril está fechado (job).
    const updated = await updateGoal(
      A,
      goal.id,
      { version: 1, annualTarget: 12_900_001 },
      ctx(MARCO),
    );
    const byMonth = new Map(updated.months.map((m) => [m.month, m]));
    for (const month of [1, 2, 4]) {
      expect(byMonth.get(month)?.target).toBe(1_000_000);
      expect(byMonth.get(month)?.locked).toBe(true);
    }
    expect(byMonth.get(4)?.realizedAtClose).toBe(7);
    // 12.900.001 − 3.000.000 travados = 9.900.001 em 9 abertos.
    const abertos = updated.months.filter((m) => !m.locked);
    expect(abertos.map((m) => m.month)).toEqual([3, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(sum(abertos.map((m) => m.target))).toBe(9_900_001);
    expect(sum(updated.months.map((m) => m.target))).toBe(12_900_001);

    const [, revisao] = await revisoes(goal.id);
    expect(revisao.changes).toMatchObject({ lockedMonths: [1, 2, 4] });
  });

  it("nova anual abaixo da soma travada: 409 com mensagem clara, nada muda", async () => {
    const goal = await criar(A, {}, ANTES);
    // Em 15/03: jan + fev travados = R$ 20.000,00.
    await expect(
      updateGoal(
        A,
        goal.id,
        { version: 1, annualTarget: 1_999_999 },
        ctx(MARCO),
      ),
    ).rejects.toThrow(/abaixo de R\$\s20\.000,00/);
    const atual = await getGoalWithMonths(A, goal.id, ctx(MARCO));
    expect(atual?.version).toBe(1);
    expect(atual?.months.every((m) => m.target === 1_000_000)).toBe(true);
    expect(await revisoes(goal.id)).toHaveLength(1);
  });

  it("mesma meta anual: nada muda — nem versão, nem revisão", async () => {
    const goal = await criar();
    const same = await updateGoal(
      A,
      goal.id,
      { version: 1, annualTarget: 12_000_000 },
      ctx(),
    );
    expect(same.version).toBe(1);
    expect(await revisoes(goal.id)).toHaveLength(1);
  });

  it("(2) rollback atômico: se a revisão falha, anual, versão e meses ficam como estavam", async () => {
    const goal = await criar();
    revisaoFalha();
    await expect(
      updateGoal(A, goal.id, { version: 1, annualTarget: 99 }, ctx()),
    ).rejects.toThrow("revisão falhou");
    vi.restoreAllMocks();
    const atual = await getGoalWithMonths(A, goal.id, ctx());
    expect(atual).toMatchObject({ version: 1, annualTarget: 12_000_000 });
    expect(atual?.months.every((m) => m.target === 1_000_000)).toBe(true);
  });

  it("(13) dois admins com a mesma versão ao mesmo tempo: um vence, o outro 409", async () => {
    const goal = await criar();
    const results = await Promise.allSettled([
      updateGoal(A, goal.id, { version: 1, annualTarget: 100 }, ctx()),
      updateGoal(A, goal.id, { version: 1, annualTarget: 200 }, ctx()),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.status === "rejected" && rejected.reason).toBeInstanceOf(
      ConflictError,
    );
    const atual = await getGoalWithMonths(A, goal.id, ctx());
    expect(atual?.version).toBe(2);
    expect(sum(atual?.months.map((m) => m.target) ?? [])).toBe(
      atual?.annualTarget,
    );
    expect(
      (await revisoes(goal.id)).filter((r) => r.kind === "TARGET_CHANGED"),
    ).toHaveLength(1);
  });
});

describe("archiveGoal", () => {
  it("(9)(10) arquiva sem apagar: meses e revisões ficam; sai da lista ativa", async () => {
    const goal = await criar();
    const archived = await archiveGoal(
      A,
      goal.id,
      { version: 1, reason: "meta errada" },
      ctx(),
    );
    expect(archived.archivedAt).toBe(ANTES.toISOString());
    expect(archived.version).toBe(2);
    expect(archived.months).toHaveLength(12);
    expect((await revisoes(goal.id)).map((r) => r.kind)).toEqual([
      "CREATED",
      "ARCHIVED",
    ]);
    expect(await listGoals(A)).toEqual([]);
    expect(
      (await listGoals(A, { includeArchived: true })).map((g) => g.id),
    ).toEqual([goal.id]);
    await expect(
      updateGoal(A, goal.id, { version: 2, annualTarget: 1 }, ctx()),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      archiveGoal(A, goal.id, { version: 2 }, ctx()),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("arquivar × editar ao mesmo tempo com a mesma versão: só um vence", async () => {
    const goal = await criar();
    const results = await Promise.allSettled([
      archiveGoal(A, goal.id, { version: 1 }, ctx()),
      updateGoal(A, goal.id, { version: 1, annualTarget: 5 }, ctx()),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const atual = await getGoal(A, goal.id);
    expect(atual?.version).toBe(2);
    expect(await revisoes(goal.id)).toHaveLength(2);
  });

  it("(2) rollback atômico: revisão falha, a meta não fica arquivada", async () => {
    const goal = await criar();
    revisaoFalha();
    await expect(
      archiveGoal(A, goal.id, { version: 1 }, ctx()),
    ).rejects.toThrow("revisão falhou");
    vi.restoreAllMocks();
    expect(await getGoal(A, goal.id)).toMatchObject({
      archivedAt: null,
      version: 1,
    });
  });
});

describe("IDOR — id válido fora do escopo é 'não encontrada'", () => {
  it("(11) outro tenant: leitura, edição, arquivamento e histórico", async () => {
    const goal = await criar(A);
    expect(await getGoal(B, goal.id)).toBeNull();
    expect(await getGoalWithMonths(B, goal.id, ctx())).toBeNull();
    expect(await listGoalRevisions(B, goal.id)).toBeNull();
    expect(await listGoals(B)).toEqual([]);
    await expect(
      updateGoal(B, goal.id, { version: 1, annualTarget: 1 }, ctx()),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      archiveGoal(B, goal.id, { version: 1 }, ctx()),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await getGoal(A, goal.id)).toMatchObject({
      version: 1,
      archivedAt: null,
    });
  });

  it("(12) mesmo tenant, outro espaço: idem", async () => {
    const goal = await criar(A);
    expect(await getGoal(A_MYFAMILY, goal.id)).toBeNull();
    expect(await listGoalRevisions(A_MYFAMILY, goal.id)).toBeNull();
    await expect(
      updateGoal(A_MYFAMILY, goal.id, { version: 1, annualTarget: 1 }, ctx()),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      archiveGoal(A_MYFAMILY, goal.id, { version: 1 }, ctx()),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("(14) toda mudança de estado grava revisão; leitura não grava", () => {
  it("criar, editar, editar sem mudança, arquivar, ler", async () => {
    const goal = await criar();
    await updateGoal(A, goal.id, { version: 1, annualTarget: 10 }, ctx());
    await updateGoal(A, goal.id, { version: 2, annualTarget: 10 }, ctx());
    await archiveGoal(A, goal.id, { version: 2 }, ctx());
    await getGoalWithMonths(A, goal.id, ctx());
    await listGoals(A, { includeArchived: true });
    const historico = await listGoalRevisions(A, goal.id);
    expect(historico?.map((r) => r.kind)).toEqual([
      "CREATED",
      "TARGET_CHANGED",
      "ARCHIVED",
    ]);
  });
});
