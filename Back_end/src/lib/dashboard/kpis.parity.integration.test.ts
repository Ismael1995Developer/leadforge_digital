/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * Auditoria de divergência de KPIs (Dashboard/Relatórios MyFamily): prova
 * que `getDashboardKpis` (Dashboard) e `getTarefasReport` (Relatórios)
 * devolvem o MESMO número pras métricas que as duas telas mostram
 * (concluídas/em andamento/atrasadas) quando aplicadas ao mesmo conjunto de
 * tarefas — nunca "cálculo A no Dashboard, cálculo B em Relatórios" pra a
 * mesma métrica (mesma régua de status ativos — `inactiveStatuses` do
 * espaço — e `todayDateOnlyUtc`, ver lib/relatorios/tarefas-report.ts e
 * lib/usuarios/classify-hours.ts).
 *
 * Usa comparação por DELTA (antes/depois de criar as tarefas do teste) —
 * `getDashboardKpis` é uma fotografia ALL-TIME (sem filtro de período), então
 * comparar valor absoluto quebraria se outro teste tivesse deixado dado pra
 * trás; o delta isola exatamente o que este teste criou.
 *
 * Roda no espaço `particular` (mesmo board de status que `myfamily` —
 * doneStatuses/inactiveStatuses idênticos, é a mesma função genérica pra
 * qualquer espaço), não em `myfamily`: os outros testes novos desta auditoria
 * (`tarefas-report.integration`, `planejamentos-report.integration`,
 * `jornada/repository.dayseries.integration`) já criam/apagam Task em
 * `myfamily` em paralelo, e o delta ALL-TIME deste teste é o único aqui
 * vulnerável a essa corrida entre arquivos.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- dashboard/kpis.parity.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  const { getSpace } = await import("@backend/lib/spaces/config");
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("particular"),
    getActiveSpace: vi.fn().mockResolvedValue(getSpace("particular")),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId, getActiveSpace } from "@backend/lib/spaces/server";
import { getSpace } from "@backend/lib/spaces/config";
import { todayDateOnlyUtc } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import { getDashboardKpis } from "./kpis";
import { getTarefasReport } from "@backend/lib/relatorios/tarefas-report";

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue("particular");
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace("particular"));
});

const TENANT_ID = "leadforge";
const SPACE = "particular";
const TODAY = todayDateOnlyUtc(DEFAULT_TIMEZONE);
const YESTERDAY = new Date(TODAY.getTime() - 24 * 60 * 60 * 1000);

const createdTaskIds: string[] = [];

interface TaskOverrides {
  status?: "TODO" | "IN_PROGRESS" | "REVIEW" | "DONE" | "CANCELLED";
  dueDate?: Date | null;
}

async function createTask(overrides: TaskOverrides = {}) {
  const status = overrides.status ?? "TODO";
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa paridade dashboard/relatório ${randomUUID()}`,
      status,
      dueDate: overrides.dueDate,
      // Mesmo carimbo de `createTask` do repositório de Tarefas.
      ...(status === "DONE" ? { completedAt: new Date() } : {}),
      ...(status === "CANCELLED" ? { cancelledAt: new Date() } : {}),
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  vi.restoreAllMocks();
});

/** Período amplo o bastante pra cobrir as tasks criadas "agora" pelo teste. */
function wideRange() {
  const from = new Date(Date.now() - 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const to = new Date(Date.now() + 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  return { from, to };
}

describe("Dashboard × Relatórios — mesma fórmula, mesmo número (board padrão MyFamily/Particular)", () => {
  it("done/inProgress(active)/overdue batem exatamente entre getDashboardKpis e getTarefasReport", async () => {
    const query = { ...wideRange(), page: 1, pageSize: 20 };
    const before = await getDashboardKpis();
    const reportBefore = await getTarefasReport(query);

    await createTask({ status: "DONE" });
    await createTask({ status: "DONE" });
    await createTask({ status: "CANCELLED" });
    await createTask({ status: "TODO" }); // ativa, sem prazo
    await createTask({ status: "TODO", dueDate: YESTERDAY }); // ativa, atrasada
    await createTask({ status: "IN_PROGRESS", dueDate: TODAY }); // ativa, prazo hoje (NÃO atrasada)

    const after = await getDashboardKpis();
    const report = await getTarefasReport(query);

    const doneDelta = after.tasks.done - before.tasks.done;
    const activeDelta = after.tasks.active - before.tasks.active;
    const overdueDelta = after.tasks.overdue - before.tasks.overdue;

    expect(doneDelta).toBe(2);
    expect(activeDelta).toBe(3); // TODO sem prazo + TODO atrasada + IN_PROGRESS hoje
    expect(overdueDelta).toBe(1); // só a de ontem

    // A mesma pergunta, respondida pelas duas telas, com o mesmo número.
    // Pendentes/atrasadas do relatório = em aberto HOJE (ver
    // tarefas-report.ts), o mesmo que o Dashboard: bate no valor absoluto.
    expect(report.inProgress).toBe(after.tasks.active);
    expect(report.overdue).toBe(after.tasks.overdue);
    // Concluídas do relatório = concluídas no período (o Dashboard conta
    // desde sempre): bate no que este teste acabou de concluir.
    expect(report.done - reportBefore.done).toBe(doneDelta);
  });
});
