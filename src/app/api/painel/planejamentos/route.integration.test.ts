/**
 * Área Projetos (MyFamily Fase C2) — rotas contra Postgres real.
 *
 * Só a SESSÃO é simulada (`@/auth`); guards, validação, services e banco são
 * os de verdade. Cobre listagem/filtros, criação (manual e a partir de
 * chamado), detalhe, avanço de etapa, tarefas por etapa e isolamento de
 * tenant/espaço.
 *
 * Como rodar localmente:
 *   npm run test -- planejamentos/route.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  completeProjectPlanStage,
  createProjectPlan,
} from "@backend/lib/planejamentos/repository";
import {
  decideTicketProjectLink,
  listEligibleProjectsForCorrection,
} from "@backend/lib/tickets/project-link-repository";
import { ConflictError } from "@backend/lib/api";
import { GET as ticketDetailGET } from "@/app/api/painel/tickets/[id]/route";
import { createTask } from "@backend/lib/tarefas/repository";
import type {
  ProjectCardDTO,
  ProjectWorkspaceDetailDTO,
} from "@backend/lib/planejamentos/workspace";
import { GET as listGET, POST as createPOST } from "./route";
import { GET as opcoesGET } from "./opcoes/route";
import { GET as detailGET } from "./[id]/route";
import { POST as advancePOST } from "./[id]/avancar-etapa/route";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";
const ADMIN = { id: "projetos-route-admin", role: "admin" };
const COLABORADOR = {
  id: "projetos-route-colab",
  role: "colaborador",
  spaces: [SPACE],
};

const planIds: string[] = [];
const ticketIds: string[] = [];
const taskIds: string[] = [];
let seq = 90_000;

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

function espacoAtivo(space: SpaceId) {
  vi.mocked(getActiveSpaceId).mockResolvedValue(space);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(space));
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function json(url: string, method = "GET", body?: unknown) {
  return new NextRequest(`http://localhost${url}`, {
    method,
    ...(body !== undefined
      ? {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
}

async function listar(filtro = "ALL") {
  const res = await listGET(json(`/api/painel/planejamentos?filtro=${filtro}`));
  return { res, body: res.ok ? await res.json() : null };
}

async function detalhe(id: string) {
  const res = await detailGET(
    json(`/api/painel/planejamentos/${id}`),
    params(id),
  );
  return {
    res,
    detail: res.ok
      ? ((await res.json()).detail as ProjectWorkspaceDetailDTO)
      : null,
  };
}

async function novoProjeto(
  opts: { betaReserveMinutes?: number; planningMinutes?: number } = {},
) {
  const plan = await createProjectPlan(
    {
      name: `Projeto C2 ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-12-01T00:00:00.000Z"),
      planningMinutes: opts.planningMinutes ?? 120,
      betaReserveMinutes: opts.betaReserveMinutes ?? 180,
    },
    "MANUAL",
  );
  planIds.push(plan.id);
  return plan;
}

const ORDEM = [
  "BACKLOG",
  "PLANNING",
  "DEVELOPMENT",
  "QA",
  "BETA",
  "WARRANTY",
  "CLOSING",
] as const;

async function avancarAte(planId: string, code: (typeof ORDEM)[number]) {
  for (const c of ORDEM) {
    await completeProjectPlanStage(planId, c);
    if (c === code) return;
  }
}

async function etapaId(planId: string, code: (typeof ORDEM)[number]) {
  const s = await prisma.projectPlanStage.findFirstOrThrow({
    where: { projectPlanId: planId, code },
    select: { id: true },
  });
  return s.id;
}

async function tarefa(
  projectPlanId: string,
  opts: {
    status?: "TODO" | "DONE";
    stageId?: string | null;
    trackedSeconds?: number;
  } = {},
) {
  const t = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa ${randomUUID()}`,
      projectPlanId,
      projectPlanStageId: opts.stageId ?? null,
      status: opts.status ?? "TODO",
      estimatedMinutes: 60,
      trackedSeconds: opts.trackedSeconds ?? 0,
    },
    select: { id: true },
  });
  taskIds.push(t.id);
  return t;
}

/** Chamado já triado com a Task dele, como a abertura real produz. */
async function chamado(
  opts: {
    space?: SpaceId;
    trackedSeconds?: number;
    estimatedMinutes?: number;
  } = {},
) {
  const space = opts.space ?? SPACE;
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Task de chamado ${randomUUID()}`,
      status: "TODO",
      trackedSeconds: opts.trackedSeconds ?? 0,
    },
    select: { id: true },
  });
  taskIds.push(task.id);
  seq += 1;
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT_ID,
      space,
      number: seq,
      code: `PJ-${seq}`,
      type: "suporte",
      subject: "Falha sincronismo",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId: task.id,
      triageState: "READY",
      triagedAt: new Date(),
      billable: true,
      billingKind: "BILLABLE",
      estimatedMinutes: opts.estimatedMinutes ?? null,
    },
  });
  ticketIds.push(ticket.id);
  await prisma.task.update({
    where: { id: task.id },
    data: { ticketId: ticket.id },
  });
  return ticket;
}

beforeEach(async () => {
  espacoAtivo(SPACE);
  sessao(ADMIN);
  await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: { tenantId: TENANT_ID, space: SPACE, warrantyDefaultDays: 30 },
    update: { warrantyDefaultDays: 30 },
  });
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  if (t.length) {
    await prisma.ticketApprovalToken.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (k.length) await prisma.task.deleteMany({ where: { id: { in: k } } });
  // Projetos criados pela ROTA não passam pelos helpers: limpa pelo nome.
  const criadosPelaRota = await prisma.projectPlan.findMany({
    where: { name: { startsWith: "Rota C2 " } },
    select: { id: true },
  });
  const p = [...planIds.splice(0), ...criadosPelaRota.map((x) => x.id)];
  if (p.length) {
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: p } } });
  }
});

describe("GET /planejamentos — listagem", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    expect((await listar()).res.status).toBe(401);
  });

  it("espaço sem a área Projetos: 404", async () => {
    // Marketing ganhou a área de Projetos com a regra "todo Space operacional
    // dispõe dos módulos existentes". O caso negativo passa a ser o Space
    // Pessoal, a exceção deliberada da regra.
    espacoAtivo("particular");
    expect((await listar()).res.status).toBe(404);
  });

  it("colaborador do espaço visualiza a área", async () => {
    sessao(COLABORADOR);
    expect((await listar()).res.status).toBe(200);
  });

  it("filtro inválido: 400", async () => {
    expect((await listar("Beta")).res.status).toBe(400);
  });

  it("card: progresso só com tarefas planejadas — 10 tarefas, 8 concluídas, 5 chamados = 80%", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA"); // BETA atual
    for (let i = 0; i < 10; i++) {
      await tarefa(plan.id, { status: i < 8 ? "DONE" : "TODO" });
    }
    for (let i = 0; i < 5; i++) {
      const t = await chamado();
      await decideTicketProjectLink({
        ticketId: t.id,
        decision: "APPROVE",
        projectPlanId: plan.id,
        workKind: "BUG",
      });
    }

    const { body } = await listar();
    const card = (body.projects as ProjectCardDTO[]).find(
      (p) => p.id === plan.id,
    );
    expect(card?.progress).toMatchObject({
      plannedTaskCount: 10,
      doneTaskCount: 8,
      progressPercent: 80,
    });
    expect(card?.tickets.total).toBe(5);
    expect(card?.currentStage?.code).toBe("BETA");
    expect(card?.overallStatus).toBe("IN_PROGRESS");
  });

  it("filtros usam a etapa atual (code) e as contagens batem", async () => {
    const backlog = await novoProjeto();
    const dev = await novoProjeto();
    await avancarAte(dev.id, "PLANNING"); // DEVELOPMENT atual
    const beta = await novoProjeto();
    await avancarAte(beta.id, "QA");
    const concluido = await novoProjeto();
    await avancarAte(concluido.id, "CLOSING");

    const ids = async (filtro: string) =>
      ((await listar(filtro)).body.projects as ProjectCardDTO[]).map(
        (p) => p.id,
      );

    expect(await ids("BETA")).toContain(beta.id);
    expect(await ids("BETA")).not.toContain(dev.id);
    expect(await ids("DEVELOPMENT")).toEqual(expect.arrayContaining([dev.id]));
    expect(await ids("PLANNING")).toContain(backlog.id);
    expect(await ids("COMPLETED")).toContain(concluido.id);
    expect(await ids("WARRANTY")).not.toContain(concluido.id);

    const { body } = await listar("BETA");
    expect(body.filter).toBe("BETA");
    expect(body.counts.ALL).toBeGreaterThanOrEqual(4);
    expect(body.counts.BETA).toBe((await ids("BETA")).length);
  });

  it("isolamento: projeto de outro espaço ou de outro tenant não aparece", async () => {
    const meu = await novoProjeto();
    const outroEspaco = await createProjectPlan(
      {
        name: `Projeto C2 ${randomUUID()}`,
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2026-10-01T00:00:00.000Z"),
        planningMinutes: 120,
      },
      "MANUAL",
      undefined,
      "marketing",
    );
    planIds.push(outroEspaco.id);
    const outroTenant = await prisma.projectPlan.create({
      data: {
        tenantId: "tenant-isolado-c2",
        space: SPACE,
        origin: "MANUAL",
        name: `Projeto C2 ${randomUUID()}`,
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2026-10-01T00:00:00.000Z"),
      },
      select: { id: true },
    });
    planIds.push(outroTenant.id);

    const ids = ((await listar()).body.projects as ProjectCardDTO[]).map(
      (p) => p.id,
    );
    expect(ids).toContain(meu.id);
    expect(ids).not.toContain(outroEspaco.id);
    expect(ids).not.toContain(outroTenant.id);
    expect((await detalhe(outroEspaco.id)).res.status).toBe(404);
    expect((await detalhe(outroTenant.id)).res.status).toBe(404);
  });
});

describe("POST /planejamentos — criação", () => {
  const base = {
    objective: "Integrar estoque B2B e B2C",
    complexity: "MEDIUM",
    startDate: "2026-09-15",
    endDate: "2026-10-30",
    planningMinutes: 180,
    betaReserveMinutes: 120,
  };

  it("manual: aplica o template de 7 etapas com planejamento e reserva nas etapas", async () => {
    const res = await createPOST(
      json("/api/painel/planejamentos", "POST", {
        ...base,
        name: `Rota C2 ${randomUUID()}`,
      }),
    );
    expect(res.status).toBe(201);
    const { plan } = await res.json();
    expect(plan.origin).toBe("MANUAL");
    expect(plan.createdById).toBe(ADMIN.id);

    const stages = await prisma.projectPlanStage.findMany({
      where: { projectPlanId: plan.id },
      orderBy: { position: "asc" },
    });
    expect(stages.map((s) => s.code)).toEqual([...ORDEM]);
    expect(stages.find((s) => s.code === "PLANNING")?.estimatedMinutes).toBe(
      180,
    );
    expect(stages.find((s) => s.code === "BETA")?.estimatedMinutes).toBe(120);
  });

  it("planejamento acima do limite configurado: 400", async () => {
    const res = await createPOST(
      json("/api/painel/planejamentos", "POST", {
        ...base,
        name: `Rota C2 ${randomUUID()}`,
        planningMinutes: 99_000,
      }),
    );
    expect(res.status).toBe(400);
  });

  it("recusa etapas, origem ou status vindos do navegador (400)", async () => {
    for (const extra of [
      { origin: "MEETING" },
      { stages: [] },
      { status: "APPROVED" },
    ]) {
      const res = await createPOST(
        json("/api/painel/planejamentos", "POST", {
          ...base,
          name: `Rota C2 ${randomUUID()}`,
          ...extra,
        }),
      );
      expect(res.status).toBe(400);
    }
  });

  it("prazo antes do início: 400", async () => {
    const res = await createPOST(
      json("/api/painel/planejamentos", "POST", {
        ...base,
        name: `Rota C2 ${randomUUID()}`,
        startDate: "2026-10-30",
        endDate: "2026-09-01",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("colaborador não cria projeto: 403", async () => {
    sessao(COLABORADOR);
    const res = await createPOST(
      json("/api/painel/planejamentos", "POST", {
        ...base,
        name: `Rota C2 ${randomUUID()}`,
      }),
    );
    expect(res.status).toBe(403);
  });

  it("a partir de chamado: guarda a ORIGEM, em BACKLOG, sem virar correção", async () => {
    const ticket = await chamado();
    const antes = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    const res = await createPOST(
      json("/api/painel/planejamentos", "POST", {
        ...base,
        name: `Rota C2 ${randomUUID()}`,
        ticketId: ticket.id,
      }),
    );
    expect(res.status).toBe(201);
    const { plan } = await res.json();
    expect(plan.origin).toBe("TICKET");
    expect(plan.originTicketId).toBe(ticket.id);

    // Projeto → chamado de origem, com o projeto em BACKLOG.
    const { detail } = await detalhe(plan.id);
    expect(detail?.project.currentStage?.code).toBe("BACKLOG");
    expect(detail?.originTicket).toEqual({
      id: ticket.id,
      code: ticket.code,
      subject: ticket.subject,
    });
    // Origem não é correção: não aparece como chamado do projeto.
    expect(detail?.tickets).toHaveLength(0);
    expect(detail?.project.tickets.total).toBe(0);

    // Chamado intocado: sem vínculo de correção, sem bug/melhoria, mesma
    // faturabilidade.
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.projectPlanId).toBeNull();
    expect(row.projectLinkState).toBe(antes.projectLinkState);
    expect(row.workKind).toBeNull();
    expect(row.billingKind).toBe(antes.billingKind);
    expect(row.billable).toBe(antes.billable);

    // Chamado → projeto originado.
    const ticketRes = await ticketDetailGET(
      json(`/api/painel/tickets/${ticket.id}`),
      params(ticket.id),
    );
    expect((await ticketRes.json()).ticket.originatedProject).toEqual({
      id: plan.id,
      name: plan.name,
    });
  });

  it("o mesmo chamado não origina dois projetos (409, nada criado)", async () => {
    const ticket = await chamado();
    const primeiro = await createPOST(
      json("/api/painel/planejamentos", "POST", {
        ...base,
        name: `Rota C2 ${randomUUID()}`,
        ticketId: ticket.id,
      }),
    );
    expect(primeiro.status).toBe(201);
    const nome = `Rota C2 ${randomUUID()}`;
    const segundo = await createPOST(
      json("/api/painel/planejamentos", "POST", {
        ...base,
        name: nome,
        ticketId: ticket.id,
      }),
    );
    expect(segundo.status).toBe(409);
    expect(await prisma.projectPlan.count({ where: { name: nome } })).toBe(0);
  });

  it("origem não abre exceção na correção: projeto de origem em BACKLOG segue inelegível", async () => {
    const ticket = await chamado();
    const res = await createPOST(
      json("/api/painel/planejamentos", "POST", {
        ...base,
        name: `Rota C2 ${randomUUID()}`,
        ticketId: ticket.id,
      }),
    );
    const { plan } = await res.json();

    expect(
      (await listEligibleProjectsForCorrection(SPACE)).map((p) => p.id),
    ).not.toContain(plan.id);
    await expect(
      decideTicketProjectLink({
        ticketId: ticket.id,
        decision: "APPROVE",
        projectPlanId: plan.id,
        workKind: "BUG",
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.billingKind).toBe("BILLABLE");
  });

  it("chamado de outro espaço: 404 e nada criado", async () => {
    const ticket = await chamado({ space: "marketing" });
    const nome = `Rota C2 ${randomUUID()}`;
    const res = await createPOST(
      json("/api/painel/planejamentos", "POST", {
        ...base,
        name: nome,
        ticketId: ticket.id,
      }),
    );
    expect(res.status).toBe(404);
    expect(await prisma.projectPlan.count({ where: { name: nome } })).toBe(0);
  });
});

describe("GET /planejamentos/opcoes — presets da configuração", () => {
  it("devolve presets e limites do espaço", async () => {
    const settings = await prisma.pricingSettings.findUniqueOrThrow({
      where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    });
    const res = await opcoesGET();
    expect(res.status).toBe(200);
    const { options } = await res.json();
    expect(options.planning.presetMinutes).toEqual(
      settings.planningPresetMinutes,
    );
    expect(options.planning.maxMinutes).toBe(settings.planningMaxMinutes);
    expect(options.betaReserve.presetMinutes).toEqual(
      settings.betaReservePresetMinutes,
    );
  });

  it("colaborador: 403", async () => {
    sessao(COLABORADOR);
    expect((await opcoesGET()).status).toBe(403);
  });
});

describe("GET /planejamentos/:id — detalhe", () => {
  it("tarefas planejadas agrupáveis por etapa; chamados em lista separada", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA"); // BETA atual
    const dev = await etapaId(plan.id, "DEVELOPMENT");
    await tarefa(plan.id, {
      stageId: dev,
      status: "DONE",
      trackedSeconds: 3600,
    });
    await tarefa(plan.id, { stageId: dev });
    await tarefa(plan.id); // sem etapa
    const ticket = await chamado({ trackedSeconds: 1800 });
    await decideTicketProjectLink({
      ticketId: ticket.id,
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });

    const { detail } = await detalhe(plan.id);
    expect(detail?.tasks).toHaveLength(3);
    expect(detail?.tasks.every((t) => t.id !== ticket.taskId)).toBe(true);
    expect(
      detail?.tasks.filter((t) => t.projectPlanStageId === dev),
    ).toHaveLength(2);
    const devStage = detail?.stages.find((s) => s.code === "DEVELOPMENT");
    expect(devStage).toMatchObject({
      plannedTaskCount: 2,
      doneTaskCount: 1,
      plannedTaskTrackedSeconds: 3600,
    });
    expect(detail?.unstaged.plannedTaskCount).toBe(1);

    expect(detail?.tickets).toHaveLength(1);
    expect(detail?.tickets[0]).toMatchObject({
      code: ticket.code,
      projectStageCodeAtLink: "BETA",
      workKind: "BUG",
      billingKind: "NON_BILLABLE_PROJECT",
      trackedSeconds: 1800,
    });
    // Progresso continua só das planejadas.
    expect(detail?.project.progress.plannedTaskCount).toBe(3);
  });

  it("projeto inexistente: 404", async () => {
    expect((await detalhe(`nao-existe-${randomUUID()}`)).res.status).toBe(404);
  });
});

describe("POST /planejamentos/:id/avancar-etapa", () => {
  function avancar(id: string, stageCode: string) {
    return advancePOST(
      json(`/api/painel/planejamentos/${id}/avancar-etapa`, "POST", {
        stageCode,
      }),
      params(id),
    );
  }

  it("conclui a etapa atual e inicia a próxima", async () => {
    const plan = await novoProjeto();
    const res = await avancar(plan.id, "BACKLOG");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      completedCode: "BACKLOG",
      startedCode: "PLANNING",
    });
    expect((await detalhe(plan.id)).detail?.project.currentStage?.code).toBe(
      "PLANNING",
    );
  });

  it("duplo clique não avança duas etapas: segundo pedido com a mesma etapa é 409", async () => {
    const plan = await novoProjeto();
    expect((await avancar(plan.id, "BACKLOG")).status).toBe(200);
    expect((await avancar(plan.id, "BACKLOG")).status).toBe(409);
    expect((await detalhe(plan.id)).detail?.project.currentStage?.code).toBe(
      "PLANNING",
    );
  });

  it("etapa fora de ordem: 409", async () => {
    const plan = await novoProjeto();
    expect((await avancar(plan.id, "QA")).status).toBe(409);
  });

  it("etapa inexistente no corpo: 400", async () => {
    const plan = await novoProjeto();
    expect((await avancar(plan.id, "HOMOLOGACAO")).status).toBe(400);
  });

  it("colaborador não avança etapa: 403", async () => {
    const plan = await novoProjeto();
    sessao(COLABORADOR);
    expect((await avancar(plan.id, "BACKLOG")).status).toBe(403);
  });

  it("projeto de outro espaço: 404", async () => {
    const outro = await createProjectPlan(
      {
        name: `Projeto C2 ${randomUUID()}`,
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2026-10-01T00:00:00.000Z"),
        planningMinutes: 120,
      },
      "MANUAL",
      undefined,
      "marketing",
    );
    planIds.push(outro.id);
    expect((await avancar(outro.id, "BACKLOG")).status).toBe(404);
  });
});

describe("tarefa nova já na etapa do projeto", () => {
  it("grava a etapa quando ela é deste projeto", async () => {
    const plan = await novoProjeto();
    const dev = await etapaId(plan.id, "DEVELOPMENT");
    const task = await createTask(
      {
        title: `Tarefa na etapa ${randomUUID()}`,
        projectPlanId: plan.id,
        projectPlanStageId: dev,
      } as Parameters<typeof createTask>[0],
      ADMIN.id,
    );
    taskIds.push(task.id);
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(row.projectPlanStageId).toBe(dev);
  });

  it("etapa de OUTRO projeto é recusada", async () => {
    const plan = await novoProjeto();
    const outro = await novoProjeto();
    const etapaAlheia = await etapaId(outro.id, "DEVELOPMENT");
    await expect(
      createTask(
        {
          title: `Tarefa ${randomUUID()}`,
          projectPlanId: plan.id,
          projectPlanStageId: etapaAlheia,
        } as Parameters<typeof createTask>[0],
        ADMIN.id,
      ),
    ).rejects.toThrow(/Etapa inválida/);
  });

  it("etapa sem projeto é recusada", async () => {
    const plan = await novoProjeto();
    const dev = await etapaId(plan.id, "DEVELOPMENT");
    await expect(
      createTask(
        {
          title: `Tarefa ${randomUUID()}`,
          projectPlanStageId: dev,
        } as Parameters<typeof createTask>[0],
        ADMIN.id,
      ),
    ).rejects.toThrow(/sem o projeto/);
  });
});

describe("C2 — Beta, reserva, horas complementares e garantia", () => {
  async function vincular(
    projectPlanId: string,
    workKind: "BUG" | "IMPROVEMENT",
    opts: { trackedSeconds?: number; estimatedMinutes?: number } = {},
  ) {
    const t = await chamado(opts);
    await decideTicketProjectLink({
      ticketId: t.id,
      decision: "APPROVE",
      projectPlanId,
      workKind,
    });
    return t;
  }

  it("Beta: reserva, consumido e restante com horas REAIS; melhoria fora da reserva", async () => {
    const plan = await novoProjeto({ betaReserveMinutes: 180 });
    await avancarAte(plan.id, "QA");
    await vincular(plan.id, "BUG", { trackedSeconds: 50 * 60 });
    await vincular(plan.id, "BUG", { trackedSeconds: 30 * 60 });
    await vincular(plan.id, "IMPROVEMENT", { trackedSeconds: 120 * 60 });

    const { detail } = await detalhe(plan.id);
    expect(detail?.project.betaReserve).toMatchObject({
      reserveMinutes: 180,
      usedMinutes: 80,
      remainingMinutes: 100,
      exhausted: false,
    });
    expect(detail?.project.tickets).toMatchObject({
      betaBugs: 2,
      betaImprovements: 1,
    });
    // Ocorrências separadas do baseline.
    expect(detail?.occurrenceHours).toMatchObject({
      betaBugSeconds: 80 * 60,
      improvementSeconds: 120 * 60,
      warrantyBugSeconds: 0,
    });
    // O executado da etapa BETA inclui o consumo da reserva; a melhoria não.
    expect(detail?.project.hours.executedSeconds).toBe(80 * 60);
    expect(detail?.complementaryHours.required).toBe(false);
  });

  it("horas complementares: bug acima da reserva restante gera o aviso com excedente", async () => {
    const plan = await novoProjeto({ betaReserveMinutes: 180 });
    await avancarAte(plan.id, "QA");
    await vincular(plan.id, "BUG", { trackedSeconds: 150 * 60 });
    await vincular(plan.id, "BUG", { estimatedMinutes: 120 });

    const { detail } = await detalhe(plan.id);
    expect(detail?.complementaryHours).toMatchObject({
      required: true,
      flaggedTicketCount: 1,
      reserveRemainingMinutes: 30,
      additionalEstimateMinutes: 120,
      excessMinutes: 90,
    });
    expect(detail?.project.tickets.complementaryHoursRequired).toBe(1);
    // Aviso não é cobrança: o bug segue não faturável.
    const flagged = detail?.tickets.find((t) => t.complementaryHoursRequired);
    expect(flagged?.billingKind).toBe("NON_BILLABLE_PROJECT");
  });

  it("reserva esgotada na execução: restante 0, excedente no aviso, horas preservadas", async () => {
    const plan = await novoProjeto({ betaReserveMinutes: 60 });
    await avancarAte(plan.id, "QA");
    await vincular(plan.id, "BUG", { trackedSeconds: 150 * 60 });

    const { detail } = await detalhe(plan.id);
    expect(detail?.project.betaReserve).toMatchObject({
      remainingMinutes: 0,
      overflowMinutes: 90,
      exhausted: true,
    });
    expect(detail?.complementaryHours).toMatchObject({
      required: true,
      excessMinutes: 90,
    });
    expect(detail?.occurrenceHours.betaBugSeconds).toBe(150 * 60);
  });

  it("avançar o Beta pela rota inicia a garantia", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    const res = await advancePOST(
      json(`/api/painel/planejamentos/${plan.id}/avancar-etapa`, "POST", {
        stageCode: "BETA",
      }),
      params(plan.id),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).warrantyStartedAt).not.toBeNull();

    const { detail } = await detalhe(plan.id);
    expect(detail?.project.currentStage?.code).toBe("WARRANTY");
    expect(detail?.project.overallStatus).toBe("IN_WARRANTY");
    expect(detail?.project.warranty.status).toBe("ACTIVE");
    expect(detail?.project.warranty.daysRemaining).toBeGreaterThan(0);
  });

  it("garantia ativa: tickets e horas de garantia separados", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "BETA");
    await vincular(plan.id, "BUG", { trackedSeconds: 45 * 60 });
    await vincular(plan.id, "IMPROVEMENT", { trackedSeconds: 50 * 60 });

    const { detail } = await detalhe(plan.id);
    expect(detail?.project.tickets).toMatchObject({
      warrantyBugs: 1,
      warrantyImprovements: 1,
    });
    expect(detail?.occurrenceHours).toMatchObject({
      warrantyBugSeconds: 45 * 60,
      warrantyTicketSeconds: 95 * 60,
    });
    expect(detail?.tickets.find((t) => t.workKind === "BUG")?.billingKind).toBe(
      "NON_BILLABLE_WARRANTY",
    );
  });

  it("garantia vencida: EXPIRED, 'garantia encerrada' e filtro Garantia continua achando", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "BETA");
    await prisma.projectPlanStage.updateMany({
      where: { projectPlanId: plan.id, code: "BETA" },
      data: { completedAt: new Date("2026-01-01T00:00:00.000Z") },
    });

    const { detail } = await detalhe(plan.id);
    expect(detail?.project.warranty.status).toBe("EXPIRED");
    expect(detail?.project.warranty.daysRemaining).toBe(0);
    expect(detail?.project.overallStatus).toBe("WARRANTY_ENDED");
    const ids = (
      (await listar("WARRANTY")).body.projects as ProjectCardDTO[]
    ).map((p) => p.id);
    expect(ids).toContain(plan.id);
  });

  it("garantia ainda não iniciada antes do fim do Beta", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "DEVELOPMENT");
    const { detail } = await detalhe(plan.id);
    expect(detail?.project.warranty.status).toBe("NOT_STARTED");
  });
});

describe("C2.1 — total de horas sem dupla contagem", () => {
  it("planejamento 2h + dev 10h + QA 2h + bug Beta 1h + melhoria Beta 2h = 15h; progresso independente", async () => {
    const H = 3600;
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA"); // BETA atual
    await tarefa(plan.id, {
      stageId: await etapaId(plan.id, "PLANNING"),
      status: "DONE",
      trackedSeconds: 2 * H,
    });
    await tarefa(plan.id, {
      stageId: await etapaId(plan.id, "DEVELOPMENT"),
      status: "DONE",
      trackedSeconds: 10 * H,
    });
    await tarefa(plan.id, {
      stageId: await etapaId(plan.id, "QA"),
      status: "DONE",
      trackedSeconds: 2 * H,
    });
    for (const [workKind, trackedSeconds] of [
      ["BUG", 1 * H],
      ["IMPROVEMENT", 2 * H],
    ] as const) {
      const t = await chamado({ trackedSeconds });
      await decideTicketProjectLink({
        ticketId: t.id,
        decision: "APPROVE",
        projectPlanId: plan.id,
        workKind,
      });
    }

    const { detail } = await detalhe(plan.id);
    // Total: cada lançamento uma vez — nunca 16h (bug somado de novo) nem
    // 17h (melhoria dentro do total do projeto).
    expect(detail?.project.hours.executedSeconds).toBe(15 * H);
    expect(detail?.occurrenceHours.betaBugSeconds).toBe(1 * H);
    expect(detail?.occurrenceHours.improvementSeconds).toBe(2 * H);
    expect(detail?.project.betaReserve.usedMinutes).toBe(60);

    // Progresso: 3 de 3 tarefas planejadas, mesmo com horas de chamados.
    expect(detail?.project.progress.progressPercent).toBe(100);
    expect(detail?.project.progress.plannedTaskCount).toBe(3);

    // A listagem usa a mesma soma.
    const card = ((await listar()).body.projects as ProjectCardDTO[]).find(
      (p) => p.id === plan.id,
    );
    expect(card?.hours.executedSeconds).toBe(15 * H);
  });
});
