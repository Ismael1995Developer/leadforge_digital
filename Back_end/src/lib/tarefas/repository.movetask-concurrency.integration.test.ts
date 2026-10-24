/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `./repository.timer.integration.test.ts`.
 *
 * Regressão da condição de corrida em `moveTask` (ver auditoria MyFamily):
 * antes desta correção, a leitura da ordem atual da coluna acontecia FORA da
 * transação e a escrita das novas posições DENTRO dela — sob concorrência
 * real (2+ chamadas de `moveTask` mirando a MESMA coluna ao mesmo tempo, ex.:
 * drag-and-drop duplo), uma chamada podia gravar a posição de uma tarefa que
 * a outra já tinha reordenado/apagado, estourando
 * `PrismaClientKnownRequestError: Record to update not found` (P2025).
 *
 * A correção move a leitura pra dentro da transação, atrás de um advisory
 * lock por coluna (`acquireTaskColumnLock`, mesmo padrão de
 * `acquireTaskStatusLock` já usado no arquivo) — chamadas concorrentes na
 * MESMA coluna agora serializam em vez de correr em paralelo.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.movetask-concurrency.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { createTask, moveTask } from "./repository";
import type { TaskCreateInput } from "./validation";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue("marketing");
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(
  getSpace("marketing"),
);

const SPACE: SpaceId = "marketing";

const createdTaskIds: string[] = [];

function minimalInput(
  overrides: Partial<TaskCreateInput> = {},
): TaskCreateInput {
  return { title: `Tarefa concorrência ${randomUUID()}`, ...overrides };
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
});

describe("moveTask — concorrência real na mesma coluna (regressão P2025)", () => {
  it("N chamadas concorrentes movendo tarefas diferentes pra MESMA coluna: nenhuma lança, posições finais ficam consistentes (únicas, sem buraco)", async () => {
    const COUNT = 6;
    const tasks = await Promise.all(
      Array.from({ length: COUNT }, () =>
        createTask(minimalInput({ status: "BACKLOG" }), undefined, SPACE),
      ),
    );
    for (const t of tasks) createdTaskIds.push(t.id);

    // Concorrência real: todas miram "IN_PROGRESS" ao mesmo tempo, com
    // índices de destino sobrepostos de propósito (é essa sobreposição que
    // fazia uma chamada ler a ordem que a outra estava no meio de reescrever).
    const moves = tasks.map((t, i) => moveTask(t.id, "IN_PROGRESS", i % 3));

    await expect(Promise.all(moves)).resolves.not.toThrow();

    const moved = await prisma.task.findMany({
      where: { id: { in: tasks.map((t) => t.id) } },
      select: { id: true, status: true, position: true },
    });

    expect(moved).toHaveLength(COUNT);
    expect(moved.every((t) => t.status === "IN_PROGRESS")).toBe(true);

    // Posições únicas e contíguas (0..COUNT-1) — nenhuma duplicata, nenhum
    // buraco deixado por uma escrita perdida sob concorrência.
    const positions = moved.map((t) => t.position).sort((a, b) => a - b);
    expect(positions).toEqual(Array.from({ length: COUNT }, (_, i) => i));
  });

  it("mover concorrentemente NÃO derruba tarefas já existentes na coluna de destino (posições permanecem únicas no total)", async () => {
    // 3 tarefas já morando em "REVIEW" antes da concorrência começar.
    const resident = await Promise.all(
      Array.from({ length: 3 }, () =>
        createTask(minimalInput({ status: "REVIEW" }), undefined, SPACE),
      ),
    );
    for (const t of resident) createdTaskIds.push(t.id);

    // 4 tarefas novas, todas movidas pra "REVIEW" ao mesmo tempo.
    const incoming = await Promise.all(
      Array.from({ length: 4 }, () =>
        createTask(minimalInput({ status: "BACKLOG" }), undefined, SPACE),
      ),
    );
    for (const t of incoming) createdTaskIds.push(t.id);

    await expect(
      Promise.all(incoming.map((t, i) => moveTask(t.id, "REVIEW", i))),
    ).resolves.not.toThrow();

    const all = [...resident, ...incoming];
    const rows = await prisma.task.findMany({
      where: { id: { in: all.map((t) => t.id) } },
      select: { id: true, status: true, position: true },
    });

    expect(rows.every((t) => t.status === "REVIEW")).toBe(true);
    const positions = rows.map((t) => t.position).sort((a, b) => a - b);
    // 7 tarefas na coluna → 7 posições únicas, sem duplicata.
    expect(new Set(positions).size).toBe(all.length);
  });
});
