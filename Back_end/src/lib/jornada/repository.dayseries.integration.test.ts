/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * Auditoria "Evolução diária" (Dashboard/Relatórios MyFamily): cobre
 * especificamente a sequência diária (`JornadaDTO.byDay`) — dias sem
 * registro (zero-fill), virada de mês e sessão perto da meia-noite BRT.
 * `getJornada` já usava `dayKeyInZone`/`zonedTimeToUtc` (Fase 9.1) pra isso;
 * estes testes prova(ra)m que continua correto, não uma correção de bug
 * nesta função — a causa das divergências reportadas estava em
 * dashboard/kpis.ts e lib/relatorios (ver classify-hours.test.ts).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- jornada/repository.dayseries
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("myfamily"),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getJornada } from "./repository";

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue("myfamily");
});

const TENANT_ID = "leadforge";
const SPACE = "myfamily";

const createdTaskIds: string[] = [];

async function createTestTask() {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa evolução diária ${randomUUID()}`,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

async function createEntry(
  taskId: string,
  startedAt: Date,
  endedAt: Date,
  performedById?: string,
) {
  const seconds = Math.floor((endedAt.getTime() - startedAt.getTime()) / 1000);
  return prisma.taskTimeEntry.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      taskId,
      executor: "HUMAN",
      seconds,
      startedAt,
      endedAt,
      performedById,
    },
  });
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  vi.restoreAllMocks();
});

describe("getJornada.byDay — sequência diária completa (auditoria Evolução diária)", () => {
  it("1. dias sem registro aparecem com totalSeconds=0 — nunca omitidos da série", async () => {
    const task = await createTestTask();
    // Período de 5 dias; só o 1º e o último têm entry — o meio fica zerado.
    await createEntry(
      task.id,
      new Date("2026-03-10T13:00:00.000Z"),
      new Date("2026-03-10T14:00:00.000Z"), // 1h
    );
    await createEntry(
      task.id,
      new Date("2026-03-14T13:00:00.000Z"),
      new Date("2026-03-14T14:30:00.000Z"), // 1h30
    );

    const result = await getJornada("2026-03-10", "2026-03-14");

    expect(result.byDay.map((d) => d.date)).toEqual([
      "2026-03-10",
      "2026-03-11",
      "2026-03-12",
      "2026-03-13",
      "2026-03-14",
    ]);
    expect(
      result.byDay.find((d) => d.date === "2026-03-10")?.totalSeconds,
    ).toBe(3600);
    // Dias sem nenhum registro: zero explícito, não omitidos.
    expect(
      result.byDay.find((d) => d.date === "2026-03-11")?.totalSeconds,
    ).toBe(0);
    expect(
      result.byDay.find((d) => d.date === "2026-03-12")?.totalSeconds,
    ).toBe(0);
    expect(
      result.byDay.find((d) => d.date === "2026-03-13")?.totalSeconds,
    ).toBe(0);
    expect(
      result.byDay.find((d) => d.date === "2026-03-14")?.totalSeconds,
    ).toBe(5400);
  });

  it("2. período sem NENHUM registro devolve a série inteira zerada (nunca vazia)", async () => {
    const result = await getJornada("2026-04-01", "2026-04-03");

    expect(result.byDay).toHaveLength(3);
    expect(result.byDay.every((d) => d.totalSeconds === 0)).toBe(true);
    expect(result.byDay.map((d) => d.date)).toEqual([
      "2026-04-01",
      "2026-04-02",
      "2026-04-03",
    ]);
  });

  it("3. virada de mês: sequência atravessa fev→mar corretamente, com as datas certas", async () => {
    const task = await createTestTask();
    // 2026 não é bissexto — fevereiro tem 28 dias.
    await createEntry(
      task.id,
      new Date("2026-02-27T13:00:00.000Z"),
      new Date("2026-02-27T14:00:00.000Z"),
    );
    await createEntry(
      task.id,
      new Date("2026-03-01T13:00:00.000Z"),
      new Date("2026-03-01T14:00:00.000Z"),
    );

    const result = await getJornada("2026-02-27", "2026-03-02");

    expect(result.byDay.map((d) => d.date)).toEqual([
      "2026-02-27",
      "2026-02-28",
      "2026-03-01",
      "2026-03-02",
    ]);
    expect(
      result.byDay.find((d) => d.date === "2026-02-27")?.totalSeconds,
    ).toBe(3600);
    expect(
      result.byDay.find((d) => d.date === "2026-02-28")?.totalSeconds,
    ).toBe(0);
    expect(
      result.byDay.find((d) => d.date === "2026-03-01")?.totalSeconds,
    ).toBe(3600);
    expect(
      result.byDay.find((d) => d.date === "2026-03-02")?.totalSeconds,
    ).toBe(0);
  });

  it("4. sessão às 23:50 BRT conta no dia LOCAL correto, mesmo sendo 02:50 UTC do dia seguinte", async () => {
    const task = await createTestTask();
    // 2026-03-10 23:50 BRT = 2026-03-11T02:50:00Z (BRT = UTC-3, sem DST desde 2019).
    await createEntry(
      task.id,
      new Date("2026-03-11T02:50:00.000Z"),
      new Date("2026-03-11T02:55:00.000Z"), // 5min, termina 02:55Z = 23:55 BRT (ainda dia 10)
    );

    const result = await getJornada("2026-03-10", "2026-03-10");

    // Uma implementação que cortasse por data UTC (`.slice(0,10)` do ISO)
    // jogaria esta sessão pro dia 11 e o período pedido (só dia 10) ficaria
    // zerado — bug que motivou dayKeyInZone (Fase 9.1).
    expect(result.byDay).toHaveLength(1);
    expect(result.byDay[0].date).toBe("2026-03-10");
    expect(result.byDay[0].totalSeconds).toBe(300);
    expect(result.humanSeconds).toBe(300);
  });

  it("5. sessão às 00:05 BRT do dia seguinte NÃO conta no dia anterior", async () => {
    const task = await createTestTask();
    // 2026-03-11 00:05 BRT = 2026-03-11T03:05:00Z
    await createEntry(
      task.id,
      new Date("2026-03-11T03:05:00.000Z"),
      new Date("2026-03-11T03:10:00.000Z"),
    );

    const resultDay10 = await getJornada("2026-03-10", "2026-03-10");
    const resultDay11 = await getJornada("2026-03-11", "2026-03-11");

    expect(resultDay10.humanSeconds).toBe(0);
    expect(resultDay11.humanSeconds).toBe(300);
    expect(resultDay11.byDay[0].date).toBe("2026-03-11");
  });
});
