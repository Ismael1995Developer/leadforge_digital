/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em tarefas/repository.crud.integration.test.ts.
 *
 * Cobre "Cancelar reunião": preserva o tempo já registrado (fecha o
 * cronômetro da Task-âncora se houver um ativo, gera TaskTimeEntry pelo
 * mecanismo existente), marca a Task-âncora CANCELLED (nunca deletada),
 * nunca gera tarefas/ProjectPlan, idempotência sob concorrência real
 * (advisory lock compartilhado com `endMeeting` — mesma chave
 * `meeting-end:<id>`), e isolamento por tenant/space.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- reunioes/repository.cancelMeeting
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
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { cancelMeeting, endMeeting } from "./repository";
import type { EndMeetingPayload, MeetingItem } from "./types";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";
const OTHER_SPACE: SpaceId = "marketing";

const activeSpaceIdSpy = vi
  .spyOn(spacesServer, "getActiveSpaceId")
  .mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const createdUserIds: string[] = [];
const createdTaskIds: string[] = [];
const createdMeetingIds: string[] = [];

async function createTestUser(spaces: SpaceId[] = [SPACE]) {
  const user = await prisma.user.create({
    data: {
      email: `cancelar-reuniao-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador de teste (Cancelar reunião)",
      role: "colaborador",
      spaces,
      active: true,
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function createAnchorTask(
  space: SpaceId = SPACE,
  trackedSeconds = 120,
  tenantId: string = TENANT_ID,
) {
  const task = await prisma.task.create({
    data: {
      tenantId,
      space,
      title: "Reunião: teste",
      trackedSeconds,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

/** Cria o Meeting direto no banco (sem passar por startMeeting, que depende
 *  de cookie/sessão) já IN_PROGRESS com os itens informados. `tenantId`
 *  opcional (hotfix pós-#290) — usado pelo teste de isolamento cross-tenant. */
async function createMeeting(
  items: MeetingItem[],
  space: SpaceId = SPACE,
  trackedSeconds = 120,
  tenantId: string = TENANT_ID,
) {
  const anchor = await createAnchorTask(space, trackedSeconds, tenantId);
  const meeting = await prisma.meeting.create({
    data: {
      tenantId,
      space,
      taskId: anchor.id,
      title: `Reunião de teste ${randomUUID()}`,
      status: "IN_PROGRESS",
      items: items as unknown as object,
    },
  });
  createdMeetingIds.push(meeting.id);
  return { meeting, anchor };
}

const createdTenantIds: string[] = [];

async function createTestTenant() {
  const tenant = await prisma.tenant.create({
    data: {
      slug: `tenant-test-${randomUUID()}`,
      name: "Tenant de teste (PR10 hotfix)",
    },
  });
  createdTenantIds.push(tenant.id);
  return tenant;
}

async function startActiveSession(
  taskId: string,
  userId: string,
  space: SpaceId,
  startedSecondsAgo: number,
) {
  await prisma.taskActiveSession.create({
    data: {
      tenantId: TENANT_ID,
      space,
      taskId,
      userId,
      executor: "HUMAN",
      startedAt: new Date(Date.now() - startedSecondsAgo * 1000),
    },
  });
}

afterEach(async () => {
  // Hotfix pós-#290: nenhum override de `getCurrentTenantId` de um teste
  // cross-tenant pode vazar pro próximo teste do arquivo.
  vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);

  const meetingIds = createdMeetingIds.splice(0);
  const taskIds = createdTaskIds.splice(0);
  const userIds = createdUserIds.splice(0);
  const tenantIds = createdTenantIds.splice(0);
  if (tenantIds.length) {
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  }
  if (meetingIds.length) {
    await prisma.projectPlan.deleteMany({
      where: { meetingId: { in: meetingIds } },
    });
    await prisma.task.deleteMany({ where: { meetingId: { in: meetingIds } } });
    await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
  }
  if (taskIds.length) {
    // Cascade apaga TaskActiveSession/TaskTimeEntry da própria Task-âncora.
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  if (userIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});

describe("cancelMeeting", () => {
  it("1. sem timer ativo: marca CANCELLED, preserva o tempo já registrado, não gera tarefa nem plano", async () => {
    const { meeting, anchor } = await createMeeting(
      [{ id: "it_1", text: "Item único", done: false }],
      SPACE,
      300,
    );

    const result = await cancelMeeting(meeting.id);

    expect(result.meeting.status).toBe("CANCELLED");
    expect(result.meeting.durationSeconds).toBe(300);
    expect(result.meeting.endedAt).not.toBeNull();

    const anchorRow = await prisma.task.findUniqueOrThrow({
      where: { id: anchor.id },
    });
    expect(anchorRow.status).toBe("CANCELLED");
    expect(anchorRow.trackedSeconds).toBe(300); // preservado, não zerado

    const generatedTasks = await prisma.task.findMany({
      where: { meetingId: meeting.id },
    });
    expect(generatedTasks).toHaveLength(0);
    const plans = await prisma.projectPlan.count({
      where: { meetingId: meeting.id },
    });
    expect(plans).toBe(0);
  });

  it("2. com timer ativo: fecha a sessão, cria TaskTimeEntry, soma o tempo rodado ao trackedSeconds e ao durationSeconds da reunião", async () => {
    const user = await createTestUser();
    const { meeting, anchor } = await createMeeting(
      [{ id: "it_1", text: "Item", done: false }],
      SPACE,
      120,
    );
    await startActiveSession(anchor.id, user.id, SPACE, 60); // ~60s rodando

    const result = await cancelMeeting(meeting.id, user.id);

    // 120 (já acumulado) + ~60 (sessão fechada agora) — tolerância de
    // execução do teste em si (poucos segundos).
    expect(result.meeting.durationSeconds).toBeGreaterThanOrEqual(178);
    expect(result.meeting.durationSeconds).toBeLessThanOrEqual(185);

    const session = await prisma.taskActiveSession.findUnique({
      where: { taskId: anchor.id },
    });
    expect(session).toBeNull(); // TaskActiveSession encerrada

    const entries = await prisma.taskTimeEntry.findMany({
      where: { taskId: anchor.id },
    });
    expect(entries).toHaveLength(1); // não duplicada
    expect(entries[0].seconds).toBeGreaterThanOrEqual(58);
    expect(entries[0].origin).toBe("TIMER");

    const anchorRow = await prisma.task.findUniqueOrThrow({
      where: { id: anchor.id },
    });
    expect(anchorRow.status).toBe("CANCELLED");
    expect(anchorRow.trackedSeconds).toBe(result.meeting.durationSeconds);
  });

  it("3. Task-âncora cancelada não permanece com status ativo do Kanban (nunca fica 'aberta')", async () => {
    const { meeting, anchor } = await createMeeting([], SPACE);
    await cancelMeeting(meeting.id);

    const anchorRow = await prisma.task.findUniqueOrThrow({
      where: { id: anchor.id },
    });
    const space = getSpace(SPACE);
    expect(space.board.columns.some((c) => c.status === anchorRow.status)).toBe(
      false,
    ); // "CANCELLED" não é coluna do board — não aparece no Kanban
  });

  it("4. duplo cancelamento: 2ª chamada é idempotente, não duplica TaskTimeEntry nem erro", async () => {
    const user = await createTestUser();
    const { meeting, anchor } = await createMeeting([], SPACE, 60);
    await startActiveSession(anchor.id, user.id, SPACE, 30);

    const first = await cancelMeeting(meeting.id);
    expect(first.meeting.status).toBe("CANCELLED");

    const second = await cancelMeeting(meeting.id);
    expect(second.meeting.status).toBe("CANCELLED");
    expect(second.meeting.durationSeconds).toBe(first.meeting.durationSeconds);

    const entries = await prisma.taskTimeEntry.findMany({
      where: { taskId: anchor.id },
    });
    expect(entries).toHaveLength(1); // não duplicou no 2º cancelamento
  });

  it("5. reunião já ENDED: cancelMeeting rejeita claramente, sem mexer no estado", async () => {
    const { meeting } = await createMeeting(
      [{ id: "it_1", text: "Item", done: false }],
      SPACE,
    );
    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
    };
    await endMeeting(meeting.id, payload);

    await expect(cancelMeeting(meeting.id)).rejects.toThrow(
      /já encerrada não pode ser cancelada/,
    );

    const meetingRow = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });
    expect(meetingRow.status).toBe("ENDED"); // não virou CANCELLED
  });

  it("6. concorrência real — cancelMeeting × endMeeting simultâneos: só uma vence, nunca CANCELLED com tarefas geradas nem ENDED sobrescrevendo CANCELLED", async () => {
    const { meeting } = await createMeeting(
      [{ id: "it_1", text: "Item A", done: false }],
      SPACE,
    );
    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
    };

    const [cancelResult, endResult] = await Promise.allSettled([
      cancelMeeting(meeting.id),
      endMeeting(meeting.id, payload),
    ]);

    const meetingRow = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });
    expect(["CANCELLED", "ENDED"]).toContain(meetingRow.status);

    const generatedTasks = await prisma.task.findMany({
      where: { meetingId: meeting.id },
    });

    if (meetingRow.status === "CANCELLED") {
      // cancelMeeting venceu: endMeeting deve ter sido rejeitado, e nenhuma
      // tarefa da pauta pode ter sido gerada.
      expect(endResult.status).toBe("rejected");
      expect(cancelResult.status).toBe("fulfilled");
      expect(generatedTasks).toHaveLength(0);
    } else {
      // endMeeting venceu: cancelMeeting deve ter sido rejeitado (reunião já
      // ENDED não pode ser cancelada), e a tarefa da pauta foi gerada
      // normalmente (comportamento inalterado do endMeeting).
      expect(cancelResult.status).toBe("rejected");
      expect(endResult.status).toBe("fulfilled");
      expect(generatedTasks).toHaveLength(1);
    }

    // Nunca as duas operações "venceram" ao mesmo tempo.
    const bothFulfilled =
      cancelResult.status === "fulfilled" && endResult.status === "fulfilled";
    expect(bothFulfilled).toBe(false);
  });

  it("7. tenant/space: reunião de outro Space não é encontrada (não pode ser cancelada)", async () => {
    const { meeting } = await createMeeting([], OTHER_SPACE);
    // Contexto ativo continua SPACE (myfamily) neste teste — a reunião foi
    // criada em OTHER_SPACE (marketing), então não deve ser visível aqui.
    await expect(cancelMeeting(meeting.id)).rejects.toThrow(/não encontrada/);

    const meetingRow = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });
    expect(meetingRow.status).toBe("IN_PROGRESS"); // intocada
  });

  it("7b. cross-tenant (hotfix pós-#290, P1): reunião de OUTRO tenant não é encontrada, mesmo no mesmo Space — nunca cancela nem toca a Task-âncora", async () => {
    const { meeting, anchor } = await createMeeting([], SPACE);
    const tenantB = await createTestTenant();
    vi.mocked(getCurrentTenantId).mockResolvedValue(tenantB.id);

    await expect(cancelMeeting(meeting.id)).rejects.toThrow(/não encontrada/);

    vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
    const meetingRow = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });
    const anchorRow = await prisma.task.findUniqueOrThrow({
      where: { id: anchor.id },
    });
    expect(meetingRow.status).toBe("IN_PROGRESS"); // intocada
    expect(anchorRow.status).not.toBe("CANCELLED"); // Task-âncora intocada
  });

  it("8. funciona em outro Space com Reuniões (marketing, não só MyFamily) — feature genérica", async () => {
    const { meeting, anchor } = await createMeeting(
      [{ id: "it_1", text: "Item", done: false }],
      OTHER_SPACE,
      45,
    );
    activeSpaceIdSpy.mockResolvedValueOnce(OTHER_SPACE);

    const result = await cancelMeeting(meeting.id);

    expect(result.meeting.status).toBe("CANCELLED");
    expect(result.meeting.durationSeconds).toBe(45);
    const anchorRow = await prisma.task.findUniqueOrThrow({
      where: { id: anchor.id },
    });
    expect(anchorRow.status).toBe("CANCELLED");
  });

  it("9. já CANCELLED: 2ª chamada retorna o estado final sem lançar erro (idempotente)", async () => {
    const { meeting } = await createMeeting([], SPACE);
    await cancelMeeting(meeting.id);
    await expect(cancelMeeting(meeting.id)).resolves.toMatchObject({
      meeting: { status: "CANCELLED" },
    });
  });

  it("10. regressão — endMeeting continua funcionando normalmente quando a reunião nunca foi cancelada", async () => {
    const { meeting } = await createMeeting([
      { id: "it_1", text: "Item comum", done: false },
    ]);
    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
    };
    const result = await endMeeting(meeting.id, payload);
    expect(result.createdTasks).toBe(1);
    expect(result.meeting.status).toBe("ENDED");
  });
});
