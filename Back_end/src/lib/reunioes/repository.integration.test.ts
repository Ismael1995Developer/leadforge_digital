/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em tarefas/repository.crud.integration.test.ts.
 *
 * Cobre a Evolução Reuniões MyFamily: "Gerar ações da reunião" (tarefas /
 * planejamento de projeto / ambos), idempotência sob concorrência real
 * (advisory lock + claim, mesma técnica de ensureTicketTask), vínculo
 * Task.meetingId/projectPlanId, e isolamento por Space (showMeetingProjectPlanning
 * só existe no MyFamily hoje).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- reunioes/repository.integration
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
import { getPricingSettings } from "@backend/lib/precifica/repository";
import { endMeeting } from "./repository";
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
      email: `reuniao-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador de teste (Evolução Reuniões)",
      role: "colaborador",
      spaces,
      active: true,
      // 017.3d: responsável precisa ser do tenant (vínculo ativo), como todo
      // usuário real desde a I.2.
      tenantMemberships: {
        create: { tenantId: TENANT_ID, role: "member", active: true },
      },
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function createAnchorTask(
  space: SpaceId = SPACE,
  tenantId: string = TENANT_ID,
) {
  const task = await prisma.task.create({
    data: {
      tenantId,
      space,
      title: "Reunião: teste",
      trackedSeconds: 120,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

/** Cria o Meeting direto no banco (sem passar por startMeeting, que depende
 *  de cookie/sessão) já IN_PROGRESS com os itens informados. `clientId`/
 *  `dealId` (PR10) simulam o contexto já RESOLVIDO/persistido no start —
 *  este arquivo testa só a propagação em `endMeeting`, não a resolução em
 *  si (coberta em repository.startMeeting.integration.test.ts). `tenantId`
 *  (hotfix pós-#290) usado só pelo teste de isolamento cross-tenant. */
async function createMeeting(
  items: MeetingItem[],
  space: SpaceId = SPACE,
  context?: { clientId?: string; dealId?: string },
  tenantId: string = TENANT_ID,
) {
  const anchor = await createAnchorTask(space, tenantId);
  const meeting = await prisma.meeting.create({
    data: {
      tenantId,
      space,
      taskId: anchor.id,
      title: `Reunião de teste ${randomUUID()}`,
      status: "IN_PROGRESS",
      items: items as unknown as object,
      clientId: context?.clientId,
      dealId: context?.dealId,
    },
  });
  createdMeetingIds.push(meeting.id);
  return meeting;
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

const createdClientIds: string[] = [];
const createdDealIds: string[] = [];

/** `clientId` é FK real em Meeting (PR10) — precisa de um Client de verdade
 *  no banco, senão o `prisma.meeting.create` acima viola a FK. */
async function createTestClient(space: SpaceId = SPACE) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space,
      companyName: `Cliente de teste (endMeeting) ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestDeal(clientId: string | null, space: SpaceId = SPACE) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Negócio de teste (endMeeting) ${randomUUID()}`,
      clientId,
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

afterEach(async () => {
  // Hotfix pós-#290: nenhum override de `getCurrentTenantId` de um teste
  // cross-tenant pode vazar pro próximo teste do arquivo.
  vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);

  const meetingIds = createdMeetingIds.splice(0);
  const taskIds = createdTaskIds.splice(0);
  const userIds = createdUserIds.splice(0);
  const dealIds = createdDealIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  const tenantIds = createdTenantIds.splice(0);
  if (tenantIds.length) {
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  }
  if (meetingIds.length) {
    // Vínculo VIVO (Fase C): o plano é alcançado pela reunião, não mais por
    // `ProjectPlan.meetingId`. Coleta os ids antes de apagar as reuniões.
    const linkedPlans = await prisma.meeting.findMany({
      where: { id: { in: meetingIds }, projectPlanId: { not: null } },
      select: { projectPlanId: true },
    });
    const linkedPlanIds = linkedPlans
      .map((m) => m.projectPlanId)
      .filter((v): v is string => Boolean(v));
    if (linkedPlanIds.length) {
      await prisma.projectPlanStage.deleteMany({
        where: { projectPlanId: { in: linkedPlanIds } },
      });
      await prisma.projectPlan.deleteMany({
        where: { id: { in: linkedPlanIds } },
      });
    }
    await prisma.task.deleteMany({ where: { meetingId: { in: meetingIds } } });
    await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
  }
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  if (userIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  if (dealIds.length) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
});

describe("endMeeting — 'Gerar ações da reunião' (Evolução MyFamily)", () => {
  it("1. modo 'own' sem projeto: cria a tarefa com meetingId, carimbo de origem, sem projectPlanId", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Revisar orçamento", done: false },
    ]);

    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own", priority: "HIGH" }],
    };
    const result = await endMeeting(meeting.id, payload);

    expect(result.createdTasks).toBe(1);
    expect(result.projectPlan).toBeNull();

    const task = await prisma.task.findFirst({
      where: { meetingId: meeting.id },
    });
    expect(task).not.toBeNull();
    expect(task!.title).toBe("Revisar orçamento");
    expect(task!.priority).toBe("HIGH");
    expect(task!.projectPlanId).toBeNull();
    expect(task!.description).toContain("Gerado a partir da reunião");
  });

  it("2. modo 'own' com título/responsável/observação/prazo sobrescritos (Evolução MyFamily)", async () => {
    const user = await createTestUser();
    const meeting = await createMeeting([
      { id: "it_1", text: "Texto original", note: "nota do item", done: false },
    ]);

    const payload: EndMeetingPayload = {
      specs: [
        {
          itemId: "it_1",
          mode: "own",
          title: "Título customizado",
          assigneeId: user.id,
          note: "observação extra",
          dueDate: "2026-09-01",
          priority: "URGENT",
        },
      ],
    };
    const result = await endMeeting(meeting.id, payload, user.id);

    expect(result.createdTasks).toBe(1);
    const task = await prisma.task.findFirst({
      where: { meetingId: meeting.id },
    });
    expect(task!.title).toBe("Título customizado");
    expect(task!.assigneeId).toBe(user.id);
    expect(task!.description).toContain("observação extra");
    expect(task!.dueDate?.toISOString().slice(0, 10)).toBe("2026-09-01");
  });

  it("3. reunião já ENDED: 2ª chamada não cria nova tarefa nem novo plano", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Item único", done: false },
    ]);
    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
    };

    const first = await endMeeting(meeting.id, payload);
    expect(first.createdTasks).toBe(1);

    const second = await endMeeting(meeting.id, payload);
    expect(second.createdTasks).toBe(0);

    const tasks = await prisma.task.findMany({
      where: { meetingId: meeting.id },
    });
    expect(tasks).toHaveLength(1);
  });

  it("4. concorrência real — Promise.all com 3 chamadas simultâneas gera as tarefas 1x só", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Item A", done: false },
      { id: "it_2", text: "Item B", done: false },
    ]);
    const payload: EndMeetingPayload = {
      specs: [
        { itemId: "it_1", mode: "own" },
        { itemId: "it_2", mode: "own" },
      ],
    };

    const results = await Promise.all([
      endMeeting(meeting.id, payload),
      endMeeting(meeting.id, payload),
      endMeeting(meeting.id, payload),
    ]);

    const totalCreated = results.reduce((sum, r) => sum + r.createdTasks, 0);
    expect(totalCreated).toBe(2); // só UMA das 3 chamadas de fato processou

    const tasks = await prisma.task.findMany({
      where: { meetingId: meeting.id },
    });
    expect(tasks).toHaveLength(2); // nunca duplicado

    const meetingRow = await prisma.meeting.findUnique({
      where: { id: meeting.id },
    });
    expect(meetingRow!.status).toBe("ENDED");
  });

  it("5. actionMode 'project': cria o ProjectPlan e vincula as tarefas (projectPlanId + projectName)", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Etapa 1", done: false },
      { id: "it_2", text: "Etapa 2", done: false },
    ]);

    const payload: EndMeetingPayload = {
      specs: [
        { itemId: "it_1", mode: "own" },
        { itemId: "it_2", mode: "own" },
      ],
      actionMode: "project",
      projectPlan: {
        name: "Projeto Mudança de Casa",
        startDate: "2026-09-01",
        endDate: "2026-09-15",
      },
    };
    const result = await endMeeting(meeting.id, payload);

    expect(result.projectPlan).not.toBeNull();
    expect(result.projectPlan!.name).toBe("Projeto Mudança de Casa");
    expect(result.projectPlan!.startDate).toBe("2026-09-01");
    expect(result.projectPlan!.endDate).toBe("2026-09-15");

    // O vínculo agora vive em `Meeting.projectPlanId` (N reuniões → 1 plano).
    const linked = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
      select: { projectPlanId: true },
    });
    expect(linked.projectPlanId).toBe(result.projectPlan!.id);
    const plans = await prisma.projectPlan.findMany({
      where: { id: result.projectPlan!.id },
    });
    expect(plans).toHaveLength(1);

    const tasks = await prisma.task.findMany({
      where: { meetingId: meeting.id },
    });
    expect(tasks).toHaveLength(2);
    for (const t of tasks) {
      expect(t.projectPlanId).toBe(plans[0].id);
      expect(t.projectName).toBe("Projeto Mudança de Casa");
    }
  });

  it("5b. o ProjectPlan nasce com as 7 etapas do template, ordenadas e com o snapshot das horas", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Etapa 1", done: false },
    ]);

    const result = await endMeeting(meeting.id, {
      specs: [{ itemId: "it_1", mode: "own" }],
      actionMode: "project",
      projectPlan: {
        name: "Projeto com etapas",
        startDate: "2026-09-01",
        endDate: "2026-09-15",
      },
    } as EndMeetingPayload);

    const stages = await prisma.projectPlanStage.findMany({
      where: { projectPlanId: result.projectPlan!.id },
      orderBy: { position: "asc" },
    });

    expect(stages.map((s) => s.code)).toEqual([
      "BACKLOG",
      "PLANNING",
      "DEVELOPMENT",
      "QA",
      "BETA",
      "WARRANTY",
      "CLOSING",
    ]);
    expect(stages.map((s) => s.position)).toEqual([0, 1, 2, 3, 4, 5, 6]);

    // Herdam tenant/space do plano — etapa nenhuma escapa do escopo.
    for (const stage of stages) {
      expect(stage.tenantId).toBe(TENANT_ID);
      expect(stage.space).toBe(SPACE);
      expect(stage.status).toBe("PENDING");
    }

    // Horas de planejamento e reserva do Beta congeladas a partir da
    // configuração vigente (defaults: 2h e 2h).
    const settings = await getPricingSettings(SPACE);
    expect(stages.find((s) => s.code === "PLANNING")!.estimatedMinutes).toBe(
      settings.planningDefaultMinutes,
    );
    expect(stages.find((s) => s.code === "BETA")!.estimatedMinutes).toBe(
      settings.betaReserveDefaultMinutes,
    );
    // As demais não inventam estimativa.
    expect(
      stages.find((s) => s.code === "DEVELOPMENT")!.estimatedMinutes,
    ).toBeNull();
  });

  it("5c. apagar o plano leva as etapas junto — nunca sobra etapa órfã", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Etapa 1", done: false },
    ]);
    const result = await endMeeting(meeting.id, {
      specs: [{ itemId: "it_1", mode: "own" }],
      actionMode: "project",
      projectPlan: {
        name: "Projeto descartável",
        startDate: "2026-09-01",
        endDate: "2026-09-15",
      },
    } as EndMeetingPayload);
    const planId = result.projectPlan!.id;

    await prisma.projectPlan.delete({ where: { id: planId } });

    await expect(
      prisma.projectPlanStage.count({ where: { projectPlanId: planId } }),
    ).resolves.toBe(0);
  });

  it("6. actionMode 'both' com includeInProjectPlan=false num item: essa tarefa fica de fora do plano", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Dentro do plano", done: false },
      { id: "it_2", text: "Fora do plano", done: false },
    ]);

    const payload: EndMeetingPayload = {
      specs: [
        { itemId: "it_1", mode: "own", includeInProjectPlan: true },
        { itemId: "it_2", mode: "own", includeInProjectPlan: false },
      ],
      actionMode: "both",
      projectPlan: {
        name: "Plano parcial",
        startDate: "2026-09-01",
        endDate: "2026-09-08",
      },
    };
    const result = await endMeeting(meeting.id, payload);
    expect(result.projectPlan).not.toBeNull();

    const inPlan = await prisma.task.findFirst({
      where: { meetingId: meeting.id, title: "Dentro do plano" },
    });
    const outPlan = await prisma.task.findFirst({
      where: { meetingId: meeting.id, title: "Fora do plano" },
    });
    expect(inPlan!.projectPlanId).toBe(result.projectPlan!.id);
    expect(outPlan!.projectPlanId).toBeNull();
  });

  it("7. modo 'group' com plano: a tarefa agrupada também é vinculada", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Sub-item 1", done: false },
      { id: "it_2", text: "Sub-item 2", done: false },
    ]);

    const payload: EndMeetingPayload = {
      specs: [
        { itemId: "it_1", mode: "group" },
        { itemId: "it_2", mode: "group" },
      ],
      groupTitle: "Checklist agrupado",
      actionMode: "project",
      projectPlan: {
        name: "Plano com grupo",
        startDate: "2026-09-01",
        endDate: "2026-09-08",
      },
    };
    const result = await endMeeting(meeting.id, payload);

    const grouped = await prisma.task.findFirst({
      where: { meetingId: meeting.id, title: "Checklist agrupado" },
    });
    expect(grouped).not.toBeNull();
    expect(grouped!.projectPlanId).toBe(result.projectPlan!.id);
    expect(Array.isArray(grouped!.checklist)).toBe(true);
    expect((grouped!.checklist as unknown[]).length).toBe(2);
  });

  it("8. Space sem showMeetingProjectPlanning (ex.: marketing) rejeita actionMode 'project'", async () => {
    const meeting = await createMeeting(
      [{ id: "it_1", text: "Item", done: false }],
      OTHER_SPACE,
    );
    // Esta chamada específica de endMeeting deve "ver" marketing como
    // espaço ativo (getMeeting() filtra por ele) — as demais chamadas do
    // arquivo continuam em SPACE (myfamily), fixado no spy do topo.
    activeSpaceIdSpy.mockResolvedValueOnce(OTHER_SPACE);

    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
      actionMode: "project",
      projectPlan: {
        name: "Não deveria existir",
        startDate: "2026-09-01",
        endDate: "2026-09-08",
      },
    };

    await expect(endMeeting(meeting.id, payload)).rejects.toThrow(
      /não está disponível neste espaço/,
    );

    const plans = await prisma.projectPlan.count({
      where: { meetingId: meeting.id },
    });
    expect(plans).toBe(0);
    const meetingRow = await prisma.meeting.findUnique({
      where: { id: meeting.id },
    });
    expect(meetingRow!.status).toBe("IN_PROGRESS"); // rejeitado antes do claim
  });

  it("9. actionMode 'project' sem payload.projectPlan é rejeitado", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Item", done: false },
    ]);
    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
      actionMode: "project",
    };
    await expect(endMeeting(meeting.id, payload)).rejects.toThrow(
      /Informe nome e período/,
    );
  });

  it("10. actionMode 'project' com complexity/plannedEstimatedMinutes: persiste os dois campos no ProjectPlan", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Item", done: false },
    ]);
    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
      actionMode: "project",
      projectPlan: {
        name: "Projeto com complexidade",
        startDate: "2026-09-01",
        endDate: "2026-09-15",
        complexity: "MEDIUM",
        plannedEstimatedMinutes: 1440, // 24h
      },
    };
    const result = await endMeeting(meeting.id, payload);

    expect(result.projectPlan!.complexity).toBe("MEDIUM");
    expect(result.projectPlan!.plannedEstimatedMinutes).toBe(1440);

    // Pelo vínculo VIVO: `ProjectPlan.meetingId @unique` caiu na Fase C.
    const persisted = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: result.projectPlan!.id },
    });
    expect(persisted.complexity).toBe("MEDIUM");
    expect(persisted.plannedEstimatedMinutes).toBe(1440);
  });

  it("11. actionMode 'project' SEM complexity/plannedEstimatedMinutes: plano continua sendo criado normalmente, os dois campos ficam null (compatibilidade com o formulário antigo)", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Item", done: false },
    ]);
    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
      actionMode: "project",
      projectPlan: {
        name: "Projeto sem complexidade",
        startDate: "2026-09-01",
        endDate: "2026-09-15",
      },
    };
    const result = await endMeeting(meeting.id, payload);

    expect(result.projectPlan).not.toBeNull();
    expect(result.projectPlan!.complexity).toBeNull();
    expect(result.projectPlan!.plannedEstimatedMinutes).toBeNull();
  });

  it("12. mesmo enviando complexity/plannedEstimatedMinutes, Space sem showMeetingProjectPlanning (ex.: marketing) continua rejeitando actionMode 'project' — os novos campos não abrem nenhuma via alternativa", async () => {
    const meeting = await createMeeting(
      [{ id: "it_1", text: "Item", done: false }],
      OTHER_SPACE,
    );
    activeSpaceIdSpy.mockResolvedValueOnce(OTHER_SPACE);

    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
      actionMode: "project",
      projectPlan: {
        name: "Não deveria existir",
        startDate: "2026-09-01",
        endDate: "2026-09-08",
        complexity: "VERY_HIGH",
        plannedEstimatedMinutes: 7200,
      },
    };

    await expect(endMeeting(meeting.id, payload)).rejects.toThrow(
      /não está disponível neste espaço/,
    );

    const plans = await prisma.projectPlan.count({
      where: { meetingId: meeting.id },
    });
    expect(plans).toBe(0);
  });
});

describe("endMeeting — propagação de contexto Client/Deal pras tarefas geradas (PR10)", () => {
  it("13. modo 'own' herda clientId/dealId da Meeting (nunca do payload, que não tem esses campos)", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const meeting = await createMeeting(
      [{ id: "it_1", text: "Item com contexto", done: false }],
      SPACE,
      { clientId: client.id, dealId: deal.id },
    );

    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
    };
    const result = await endMeeting(meeting.id, payload);
    expect(result.createdTasks).toBe(1);

    const task = await prisma.task.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    expect(task.clientId).toBe(client.id);
    expect(task.dealId).toBe(deal.id);
  });

  it("14. modo 'group' também herda clientId/dealId da Meeting", async () => {
    const client = await createTestClient();
    const deal = await createTestDeal(client.id);
    const meeting = await createMeeting(
      [
        { id: "it_1", text: "Sub-item 1", done: false },
        { id: "it_2", text: "Sub-item 2", done: false },
      ],
      SPACE,
      { clientId: client.id, dealId: deal.id },
    );

    const payload: EndMeetingPayload = {
      specs: [
        { itemId: "it_1", mode: "group" },
        { itemId: "it_2", mode: "group" },
      ],
      groupTitle: "Ações agrupadas",
    };
    const result = await endMeeting(meeting.id, payload);
    expect(result.createdTasks).toBe(1);

    const task = await prisma.task.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    expect(task.clientId).toBe(client.id);
    expect(task.dealId).toBe(deal.id);
  });

  it("15. Meeting sem contexto (clientId/dealId null — reunião legada ou interna): tarefas geradas continuam sem client/deal, nenhuma regressão", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Item sem contexto", done: false },
    ]);

    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
    };
    await endMeeting(meeting.id, payload);

    const task = await prisma.task.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    expect(task.clientId).toBeNull();
    expect(task.dealId).toBeNull();
  });

  it("16. EndMeetingPayload não tem campo clientId/dealId por item — mesmo enviando um payload com campos extras (cast), o contexto da Meeting nunca é substituído", async () => {
    const client = await createTestClient();
    const otherClient = await createTestClient();
    const meeting = await createMeeting(
      [{ id: "it_1", text: "Item", done: false }],
      SPACE,
      { clientId: client.id },
    );

    // `EndMeetingPayload`/`GeneratedTaskSpec` não declaram `clientId`/`dealId`
    // — o cast simula um chamador que tentasse forçar campos extras (bypass
    // de tipo), provando que `endMeeting` ignora qualquer coisa além do que
    // já está persistido na própria Meeting.
    const payload = {
      specs: [
        { itemId: "it_1", mode: "own", clientId: otherClient.id } as Record<
          string,
          unknown
        >,
      ],
    } as unknown as EndMeetingPayload;
    await endMeeting(meeting.id, payload);

    const task = await prisma.task.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    expect(task.clientId).toBe(client.id);
  });
});

describe("endMeeting — isolamento cross-tenant (hotfix pós-#290, P1)", () => {
  it("17. reunião de OUTRO tenant não é encontrada, mesmo no mesmo Space — nunca encerra nem gera tarefas", async () => {
    const meeting = await createMeeting([
      { id: "it_1", text: "Item", done: false },
    ]);
    const tenantB = await createTestTenant();
    vi.mocked(getCurrentTenantId).mockResolvedValue(tenantB.id);

    const payload: EndMeetingPayload = {
      specs: [{ itemId: "it_1", mode: "own" }],
    };
    await expect(endMeeting(meeting.id, payload)).rejects.toThrow(
      /não encontrada/,
    );

    vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
    const meetingRow = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
    });
    expect(meetingRow.status).toBe("IN_PROGRESS");
    const tasks = await prisma.task.count({
      where: { meetingId: meeting.id },
    });
    expect(tasks).toBe(0); // só a Task-âncora, nenhuma gerada
  });
});
