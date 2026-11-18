/**
 * Feature-045.5B (decisão do dono): no quadro, as colunas finais trazem só o
 * que foi concluído/cancelado nos últimos 30 dias, do mais recente para o
 * mais antigo, com o total de cada coluna; `closedAll` (ou filtro) traz tudo.
 *
 *   npx vitest run Back_end/src/lib/tarefas/repository.board-closed
 */

import { randomUUID } from "crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { getBoard, getBoardWithTotals } from "./repository";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue("marketing");
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(
  getSpace("marketing"),
);

const sfx = randomUUID().slice(0, 8);
const DIA = 86_400_000;

afterAll(async () => {
  await prisma.task.deleteMany({ where: { title: { contains: sfx } } });
});

async function tarefa(
  status: "TODO" | "DONE",
  completedAt: Date | null = null,
) {
  return prisma.task.create({
    data: {
      tenantId: "leadforge",
      space: "marketing",
      title: `Quadro fechadas ${status} ${sfx} ${randomUUID().slice(0, 4)}`,
      status,
      completedAt,
    },
    select: { id: true },
  });
}

describe("getBoardWithTotals — colunas finais com janela de 30 dias", () => {
  it("traz só as concluídas recentes (mais nova primeiro) e o total da coluna", async () => {
    const aberta = await tarefa("TODO");
    const antiga = await tarefa("DONE", new Date(Date.now() - 40 * DIA));
    const ontem = await tarefa("DONE", new Date(Date.now() - DIA));
    const hoje = await tarefa("DONE", new Date());

    const { board, closedTotals } = await getBoardWithTotals();
    const done = board.DONE.map((t) => t.id);
    expect(done).toContain(hoje.id);
    expect(done).toContain(ontem.id);
    expect(done).not.toContain(antiga.id);
    // Mais recente primeiro.
    expect(done.indexOf(hoje.id)).toBeLessThan(done.indexOf(ontem.id));
    // Coluna aberta continua inteira.
    expect(board.TODO.map((t) => t.id)).toContain(aberta.id);
    // O total conta a coluna inteira, inclusive as antigas não carregadas.
    const totalDone = await prisma.task.count({
      where: {
        tenantId: "leadforge",
        space: "marketing",
        status: "DONE",
        deletedAt: null,
      },
    });
    expect(closedTotals.DONE).toBe(totalDone);

    // "Mostrar mais antigas" e o contrato antigo (`getBoard`) trazem tudo.
    const tudo = await getBoardWithTotals({}, { closedAll: true });
    expect(tudo.board.DONE.map((t) => t.id)).toContain(antiga.id);
    expect((await getBoard()).DONE.map((t) => t.id)).toContain(antiga.id);
  });
});
