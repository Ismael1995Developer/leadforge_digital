/**
 * Vínculo chamado ↔ projeto, Beta, garantia e reserva — contra Postgres real.
 *
 * O teste que mais importa aqui é o primeiro: abrir chamados NÃO pode mexer
 * no progresso do projeto. É a regra que separa "escopo planejado" de
 * "ocorrência paralela", e quebrá-la faria um projeto regredir de 80% para
 * 53% só porque o cliente reportou bugs.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
// completeProjectPlanStage pode disparar project.stage_completed (QA/BETA/WARRANTY).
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

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { ConflictError, NotFoundError } from "@backend/lib/api";
import { setBillableRate } from "@backend/lib/jornada/finance/repository";
import { startTimerSession } from "@backend/lib/tarefas/repository";
import {
  createProjectPlan,
  completeProjectPlanStage,
} from "@backend/lib/planejamentos/repository";
import { getProjectOperationalSummary } from "@backend/lib/planejamentos/operational-summary";
import {
  decideTicketProjectLink,
  listEligibleProjectsForCorrection,
} from "./project-link-repository";
import {
  applyClientDecision,
  openTicketExposureCents,
  triageTicket,
} from "./repository";
import { hashApprovalToken, peekApprovalToken } from "./approval";
import { publicTicketSchema } from "./validation";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";

vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);

const planIds: string[] = [];
const ticketIds: string[] = [];
const taskIds: string[] = [];
let seq = 50_000;

async function definirGarantia(dias: number) {
  await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: { tenantId: TENANT_ID, space: SPACE, warrantyDefaultDays: dias },
    update: { warrantyDefaultDays: dias },
  });
}

async function novoProjeto(betaReserveMinutes = 180) {
  const plan = await createProjectPlan(
    {
      name: `Projeto ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
      betaReserveMinutes,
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

/** Tarefa PLANEJADA do projeto (sem chamado). */
async function tarefaPlanejada(
  projectPlanId: string,
  status: "TODO" | "DONE" = "TODO",
) {
  const t = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa planejada ${randomUUID()}`,
      projectPlanId,
      status,
      estimatedMinutes: 60,
      trackedSeconds: 1800,
    },
    select: { id: true },
  });
  taskIds.push(t.id);
  return t;
}

/** Chamado + sua Task, como a abertura real produz. */
async function novoChamado(
  opts: {
    estimatedMinutes?: number;
    trackedSeconds?: number;
    /** Recém-aberto, ainda sem triagem — como o formulário público entrega. */
    pendenteTriagem?: boolean;
    /** Referência digitada no formulário: nasce como PEDIDO de vínculo. */
    referenciaProjeto?: string;
  } = {},
) {
  const pendente = opts.pendenteTriagem || Boolean(opts.referenciaProjeto);
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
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
      space: SPACE,
      number: seq,
      code: `MF-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId: task.id,
      ...(opts.referenciaProjeto
        ? ({
            projectReference: opts.referenciaProjeto,
            projectLinkState: "REQUESTED",
            projectLinkRequestedAt: new Date(),
          } as const)
        : {}),
      ...(pendente
        ? ({ triageState: "PENDING_TRIAGE", billingKind: "PENDING" } as const)
        : ({
            triageState: "READY",
            triagedAt: new Date(),
            billable: true,
            billingKind: "BILLABLE",
          } as const)),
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

const RATE_CENTS = 15000; // R$ 150,00/h → 60min = R$ 150,00
const USER_ID = "project-link-integration-user";

async function configurarValorHora() {
  await removerValorHora();
  await setBillableRate({
    scope: "SPACE",
    billableCentsPerHour: RATE_CENTS,
    effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
    space: SPACE,
  });
}

async function removerValorHora() {
  await prisma.billableRate.deleteMany({
    where: { tenantId: TENANT_ID, space: SPACE, scope: "SPACE" },
  });
}

async function limiteAtual(): Promise<number> {
  const s = await prisma.pricingSettings.findUniqueOrThrow({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    select: { ticketOpenExposureLimitCents: true },
  });
  return s.ticketOpenExposureLimitCents;
}

async function definirLimite(cents: number) {
  await prisma.pricingSettings.update({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    data: { ticketOpenExposureLimitCents: cents },
  });
}

async function garantirUsuario() {
  return prisma.user.upsert({
    where: { id: USER_ID },
    update: {},
    create: {
      id: USER_ID,
      email: `project-link-user-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Executor de teste",
      role: "colaborador",
      spaces: [SPACE],
    },
    select: { id: true },
  });
}

const TRIAGEM = {
  priority: "HIGH" as const,
  technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
};

beforeEach(async () => {
  await definirGarantia(30);
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  const p = planIds.splice(0);
  if (t.length) {
    await prisma.ticketApprovalToken.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (k.length) {
    await prisma.taskActiveSession.deleteMany({
      where: { taskId: { in: k } },
    });
    await prisma.task.deleteMany({ where: { id: { in: k } } });
  }
  if (p.length) {
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: p } } });
  }
  await definirGarantia(30);
});

async function resumo(planId: string) {
  const s = await getProjectOperationalSummary({
    projectPlanId: planId,
    tenantId: TENANT_ID,
    space: SPACE,
  });
  if (!s) throw new Error("resumo não encontrado");
  return s;
}

// ===========================================================================

describe("1. chamado NÃO altera o progresso do projeto", () => {
  it("10 planejadas / 8 concluídas + 5 chamados = 80%, não 53%", async () => {
    const plan = await novoProjeto();
    for (let i = 0; i < 8; i++) await tarefaPlanejada(plan.id, "DONE");
    for (let i = 0; i < 2; i++) await tarefaPlanejada(plan.id, "TODO");

    const antes = await resumo(plan.id);
    expect(antes.progress.plannedTaskCount).toBe(10);
    expect(antes.progress.doneTaskCount).toBe(8);
    expect(antes.progress.progressPercent).toBe(80);

    await avancarAte(plan.id, "QA");
    await completeProjectPlanStage(plan.id, "BETA");

    for (let i = 0; i < 5; i++) {
      const ticket = await novoChamado();
      await decideTicketProjectLink({
        ticketId: ticket.id,
        decision: "APPROVE",
        projectPlanId: plan.id,
        workKind: "BUG",
      });
    }

    const depois = await resumo(plan.id);
    expect(depois.progress.plannedTaskCount).toBe(10); // NÃO virou 15
    expect(depois.progress.doneTaskCount).toBe(8);
    expect(depois.progress.progressPercent).toBe(80);
    expect(depois.tickets.total).toBe(5); // aparecem como ocorrência paralela
  });

  it("chamado não entra no baseline de horas estimadas do projeto", async () => {
    const plan = await novoProjeto();
    await tarefaPlanejada(plan.id);
    const antes = await resumo(plan.id);

    await avancarAte(plan.id, "BETA");
    const ticket = await novoChamado({ estimatedMinutes: 600 });
    await decideTicketProjectLink({
      ticketId: ticket.id,
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });

    const depois = await resumo(plan.id);
    expect(depois.progress.estimatedMinutes).toBe(
      antes.progress.estimatedMinutes,
    );
    expect(depois.progress.trackedSeconds).toBe(antes.progress.trackedSeconds);
  });

  it("projeto sem tarefa planejada tem progresso null, nunca 0/0", async () => {
    const plan = await novoProjeto();
    const s = await resumo(plan.id);
    expect(s.progress.progressPercent).toBeNull();
  });
});

describe("2-5. elegibilidade do projeto", () => {
  it("garantia VÁLIDA (Beta concluído): elegível, como WARRANTY", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    await completeProjectPlanStage(plan.id, "BETA");

    const lista = await listEligibleProjectsForCorrection(SPACE);
    const achado = lista.find((p) => p.id === plan.id);
    expect(achado?.reason).toBe("WARRANTY");
  });

  it("em BETA (etapa atual, sem concluir): elegível, como BETA", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");

    const lista = await listEligibleProjectsForCorrection(SPACE);
    expect(lista.find((p) => p.id === plan.id)?.reason).toBe("BETA");
  });

  it("em QA: NÃO elegível", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "DEVELOPMENT");

    const lista = await listEligibleProjectsForCorrection(SPACE);
    expect(lista.find((p) => p.id === plan.id)).toBeUndefined();
  });

  it("garantia VENCIDA: não elegível", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    await completeProjectPlanStage(plan.id, "BETA");
    // Empurra a conclusão do Beta pro passado distante.
    await prisma.projectPlanStage.updateMany({
      where: { projectPlanId: plan.id, code: "BETA" },
      data: { completedAt: new Date("2026-01-01T00:00:00.000Z") },
    });

    const lista = await listEligibleProjectsForCorrection(SPACE);
    expect(lista.find((p) => p.id === plan.id)).toBeUndefined();
  });

  it("backend RECUSA vínculo em projeto não elegível, mesmo com o id na mão", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "DEVELOPMENT"); // QA atual
    const ticket = await novoChamado();

    await expect(
      decideTicketProjectLink({
        ticketId: ticket.id,
        decision: "APPROVE",
        projectPlanId: plan.id,
        workKind: "BUG",
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("6-7. decisão do responsável", () => {
  it("aprovar guarda projeto, etapa congelada e auditoria", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    const ticket = await novoChamado();

    const r = await decideTicketProjectLink(
      {
        ticketId: ticket.id,
        decision: "APPROVE",
        projectPlanId: plan.id,
        workKind: "BUG",
        reason: "Falha na integração entregue",
      },
      "user-admin",
    );

    expect(r.ticket.projectLinkState).toBe("APPROVED");
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.projectPlanId).toBe(plan.id);
    expect(row.projectStageCodeAtLink).toBe("BETA");
    expect(row.workKind).toBe("BUG");
    expect(row.projectLinkDecisionById).toBe("user-admin");
    expect(row.projectLinkDecisionAt).not.toBeNull();
    expect(row.projectLinkReason).toBe("Falha na integração entregue");
  });

  it("rejeitar registra a decisão e NÃO deixa vínculo nem classificação", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    const ticket = await novoChamado();

    await decideTicketProjectLink(
      {
        ticketId: ticket.id,
        decision: "REJECT",
        reason: "Não tem relação com o projeto",
      },
      "user-admin",
    );

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.projectLinkState).toBe("REJECTED");
    expect(row.projectPlanId).toBeNull();
    expect(row.projectStageCodeAtLink).toBeNull();
    expect(row.billingKind).toBe("BILLABLE"); // volta a valer a triagem
  });

  it("aprovar sem escolher projeto é recusado", async () => {
    const ticket = await novoChamado();
    await expect(
      decideTicketProjectLink({
        ticketId: ticket.id,
        decision: "APPROVE",
        workKind: "BUG",
      }),
    ).rejects.toThrow(/Selecione o projeto/i);
  });

  it("aprovar sem classificar bug/melhoria é recusado", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    const ticket = await novoChamado();

    await expect(
      decideTicketProjectLink({
        ticketId: ticket.id,
        decision: "APPROVE",
        projectPlanId: plan.id,
      }),
    ).rejects.toThrow(/bug ou melhoria/i);
  });

  it("aprovar duas vezes é recusado", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    const ticket = await novoChamado();
    const args = {
      ticketId: ticket.id,
      decision: "APPROVE" as const,
      projectPlanId: plan.id,
      workKind: "BUG" as const,
    };
    await decideTicketProjectLink(args);
    await expect(decideTicketProjectLink(args)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });
});

describe("8-9, 15-16. faturabilidade por etapa e natureza", () => {
  async function vincular(
    planId: string,
    workKind: "BUG" | "IMPROVEMENT",
    estimatedMinutes?: number,
  ) {
    const ticket = await novoChamado({ estimatedMinutes });
    await decideTicketProjectLink({
      ticketId: ticket.id,
      decision: "APPROVE",
      projectPlanId: planId,
      workKind,
    });
    return prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  }

  it("BUG em Beta: NON_BILLABLE_PROJECT", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    const row = await vincular(plan.id, "BUG");
    expect(row.billingKind).toBe("NON_BILLABLE_PROJECT");
    expect(row.billable).toBe(false);
  });

  it("MELHORIA em Beta: BILLABLE", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    const row = await vincular(plan.id, "IMPROVEMENT");
    expect(row.billingKind).toBe("BILLABLE");
    expect(row.billable).toBe(true);
  });

  it("BUG na garantia: NON_BILLABLE_WARRANTY", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    await completeProjectPlanStage(plan.id, "BETA");
    const row = await vincular(plan.id, "BUG");
    expect(row.projectStageCodeAtLink).toBe("WARRANTY");
    expect(row.billingKind).toBe("NON_BILLABLE_WARRANTY");
  });

  it("MELHORIA na garantia continua FATURÁVEL — garantia cobre defeito, não escopo novo", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    await completeProjectPlanStage(plan.id, "BETA");
    const row = await vincular(plan.id, "IMPROVEMENT");
    expect(row.billingKind).toBe("BILLABLE");
  });

  it("billable e billingKind NUNCA divergem", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    await vincular(plan.id, "BUG");
    await vincular(plan.id, "IMPROVEMENT");

    const rows = await prisma.ticket.findMany({
      where: { projectPlanId: plan.id },
      select: { billable: true, billingKind: true },
    });
    for (const r of rows) {
      expect(r.billable).toBe(r.billingKind === "BILLABLE");
    }
  });
});

describe("10-14. reserva do Beta", () => {
  it("BUG do Beta consome a reserva com horas REAIS", async () => {
    const plan = await novoProjeto(180); // 3h
    await avancarAte(plan.id, "QA");

    const ticket = await novoChamado({ trackedSeconds: 80 * 60 }); // 1h20
    await decideTicketProjectLink({
      ticketId: ticket.id,
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });

    const s = await resumo(plan.id);
    expect(s.betaReserve.reserveMinutes).toBe(180);
    expect(s.betaReserve.usedMinutes).toBe(80);
    expect(s.betaReserve.remainingMinutes).toBe(100);
    expect(s.betaReserve.exhausted).toBe(false);
  });

  it("MELHORIA NÃO consome a reserva", async () => {
    const plan = await novoProjeto(180);
    await avancarAte(plan.id, "QA");

    const ticket = await novoChamado({ trackedSeconds: 120 * 60 });
    await decideTicketProjectLink({
      ticketId: ticket.id,
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "IMPROVEMENT",
    });

    const s = await resumo(plan.id);
    expect(s.betaReserve.usedMinutes).toBe(0);
    expect(s.betaReserve.remainingMinutes).toBe(180);
    expect(s.tickets.betaImprovements).toBe(1);
  });

  it("reserva estourada: restante 0, excedente em campo próprio, horas REAIS preservadas", async () => {
    const plan = await novoProjeto(60); // 1h
    await avancarAte(plan.id, "QA");

    const ticket = await novoChamado({ trackedSeconds: 150 * 60 }); // 2h30
    await decideTicketProjectLink({
      ticketId: ticket.id,
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });

    const s = await resumo(plan.id);
    expect(s.betaReserve.remainingMinutes).toBe(0);
    expect(s.betaReserve.overflowMinutes).toBe(90);
    expect(s.betaReserve.exhausted).toBe(true);
    // Nada de truncar tempo: as horas reais continuam inteiras.
    expect(s.tickets.betaBugTrackedSeconds).toBe(150 * 60);
    const task = await prisma.task.findUniqueOrThrow({
      where: { id: ticket.taskId as string },
    });
    expect(task.trackedSeconds).toBe(150 * 60);
  });

  it("estimativa acima da reserva restante marca horas complementares — sem virar cobrança", async () => {
    const plan = await novoProjeto(180);
    await avancarAte(plan.id, "QA");

    // Primeiro bug queima 2h30 das 3h.
    const bug1 = await novoChamado({ trackedSeconds: 150 * 60 });
    await decideTicketProjectLink({
      ticketId: bug1.id,
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });

    // Segundo bug estimado em 2h: sobram 30min.
    const bug2 = await novoChamado({ estimatedMinutes: 120 });
    const r = await decideTicketProjectLink({
      ticketId: bug2.id,
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });

    expect(r.overflowMinutes).toBe(90);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: bug2.id },
    });
    expect(row.complementaryHoursRequired).toBe(true);
    // NÃO virou faturável sozinho.
    expect(row.billingKind).toBe("NON_BILLABLE_PROJECT");
  });

  it("bug que cabe na reserva não marca horas complementares", async () => {
    const plan = await novoProjeto(180);
    await avancarAte(plan.id, "QA");

    const ticket = await novoChamado({ estimatedMinutes: 60 });
    const r = await decideTicketProjectLink({
      ticketId: ticket.id,
      decision: "APPROVE",
      projectPlanId: plan.id,
      workKind: "BUG",
    });

    expect(r.overflowMinutes).toBe(0);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.complementaryHoursRequired).toBe(false);
  });
});

describe("vínculo aprovado ANTES da triagem", () => {
  // Fluxo obrigatório: pedido de vínculo → decisão → triagem. A triagem
  // define estimativa e prioridade — não pode desfazer a gratuidade que o
  // vínculo já decidiu.
  async function bugVinculadoSemTriagem(planId: string, trackedSeconds = 0) {
    const ticket = await novoChamado({
      referenciaProjeto: "Projeto entregue",
      trackedSeconds,
    });
    await decideTicketProjectLink({
      ticketId: ticket.id,
      decision: "APPROVE",
      projectPlanId: planId,
      workKind: "BUG",
    });
    return ticket;
  }

  it("triagem marcando faturável NÃO desfaz a gratuidade do bug do Beta", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    const ticket = await bugVinculadoSemTriagem(plan.id);

    const r = await triageTicket(ticket.id, {
      ...TRIAGEM,
      estimatedMinutes: 60,
      billable: true,
    });

    expect(r.approvalToken).toBeNull();
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.billingKind).toBe("NON_BILLABLE_PROJECT");
    expect(row.billable).toBe(false);
    // Nada do fluxo faturável: sem taxa congelada, valor nem aval do cliente.
    expect(row.hourlyRateCentsSnapshot).toBeNull();
    expect(row.estimatedAmountCents).toBeNull();
    expect(row.requiresClientApproval).toBe(false);
    expect(row.triageState).toBe("READY");
    expect(row.estimatedMinutes).toBe(60);
  });

  it("o mesmo vale para bug da garantia", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    await completeProjectPlanStage(plan.id, "BETA");
    const ticket = await bugVinculadoSemTriagem(plan.id);

    await triageTicket(ticket.id, {
      ...TRIAGEM,
      estimatedMinutes: 60,
      billable: true,
    });

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.billingKind).toBe("NON_BILLABLE_WARRANTY");
    expect(row.estimatedAmountCents).toBeNull();
  });

  it("estimativa definida na triagem, acima da reserva restante, marca horas complementares", async () => {
    const plan = await novoProjeto(180);
    await avancarAte(plan.id, "QA");

    // Primeiro bug queima 2h30 das 3h.
    await bugVinculadoSemTriagem(plan.id, 150 * 60);
    // Segundo bug vinculado SEM estimativa: não havia o que comparar ainda.
    const bug2 = await bugVinculadoSemTriagem(plan.id);
    const antes = await prisma.ticket.findUniqueOrThrow({
      where: { id: bug2.id },
    });
    expect(antes.complementaryHoursRequired).toBe(false);

    await triageTicket(bug2.id, {
      ...TRIAGEM,
      estimatedMinutes: 120,
      billable: false,
    });

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: bug2.id },
    });
    expect(row.complementaryHoursRequired).toBe(true);
    // Marcador, não cobrança.
    expect(row.billingKind).toBe("NON_BILLABLE_PROJECT");
  });

  it("as horas do próprio chamado não contam duas vezes contra a estimativa dele", async () => {
    const plan = await novoProjeto(180);
    await avancarAte(plan.id, "QA");
    // 1h40 já lançada no PRÓPRIO chamado antes da triagem.
    const bug = await bugVinculadoSemTriagem(plan.id, 100 * 60);

    await triageTicket(bug.id, {
      ...TRIAGEM,
      estimatedMinutes: 120,
      billable: false,
    });

    // 2h cabem nas 3h. Se as horas dele entrassem no consumo, sobrariam 1h20
    // e o chamado seria marcado sem motivo.
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: bug.id },
    });
    expect(row.complementaryHoursRequired).toBe(false);
    expect(row.billingKind).toBe("NON_BILLABLE_PROJECT");
  });
});

describe("C1.2 — vínculo com projeto é decidido ANTES da triagem", () => {
  it("1. referência de projeto pendente BLOQUEIA a conclusão da triagem", async () => {
    const ticket = await novoChamado({ referenciaProjeto: "Portal B2B" });

    const tentativa = triageTicket(ticket.id, {
      ...TRIAGEM,
      estimatedMinutes: 60,
      billable: false,
    });
    await expect(tentativa).rejects.toBeInstanceOf(ConflictError);
    await expect(tentativa).rejects.toThrow(
      "Analise o vínculo com o projeto antes de concluir a triagem.",
    );

    // Nada gravado: nem estimativa, nem cobrança, nem link de aprovação.
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("PENDING_TRIAGE");
    expect(row.billingKind).toBe("PENDING");
    expect(row.estimatedMinutes).toBeNull();
    expect(
      await prisma.ticketApprovalToken.count({
        where: { ticketId: ticket.id },
      }),
    ).toBe(0);
  });

  it("2. vínculo REJEITADO libera a triagem normal", async () => {
    const ticket = await novoChamado({ referenciaProjeto: "Outro assunto" });
    await decideTicketProjectLink({
      ticketId: ticket.id,
      decision: "REJECT",
      reason: "Não tem relação com projeto nosso",
    });

    await triageTicket(ticket.id, {
      ...TRIAGEM,
      estimatedMinutes: 60,
      billable: false,
    });

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.projectLinkState).toBe("REJECTED");
    expect(row.triageState).toBe("READY");
    expect(row.billingKind).toBe("NON_BILLABLE_OTHER");
  });

  describe("com valor/hora configurado", () => {
    let limiteOriginal = 0;
    beforeEach(async () => {
      limiteOriginal = await limiteAtual();
      await configurarValorHora();
    });
    afterEach(async () => {
      await removerValorHora();
      await definirLimite(limiteOriginal);
    });

    it("5. MELHORIA aprovada continua FATURÁVEL e segue exposição/aprovação normal", async () => {
      await definirLimite(10000); // R$ 100 — o chamado de R$ 150 passa
      const plan = await novoProjeto();
      await avancarAte(plan.id, "QA");
      const ticket = await novoChamado({ referenciaProjeto: "Portal B2B" });
      await decideTicketProjectLink({
        ticketId: ticket.id,
        decision: "APPROVE",
        projectPlanId: plan.id,
        workKind: "IMPROVEMENT",
      });

      // Mesmo marcando "não faturável", melhoria não vira cortesia.
      const r = await triageTicket(ticket.id, {
        ...TRIAGEM,
        estimatedMinutes: 60,
        billable: false,
      });

      expect(r.ticket.billingKind).toBe("BILLABLE");
      expect(r.ticket.hourlyRateCentsSnapshot).toBe(RATE_CENTS);
      expect(r.ticket.billableAmountCents).toBe(15000);
      expect(r.ticket.triageState).toBe("AWAITING_CLIENT_APPROVAL");
      expect(r.approvalToken).not.toBeNull();
    });
  });
});

describe("C1.2 — ordem inversa: vínculo gratuito supera pedido de aprovação", () => {
  let limiteOriginal = 0;
  beforeEach(async () => {
    limiteOriginal = await limiteAtual();
    await configurarValorHora();
    await definirLimite(10000); // R$ 100 — 60min a R$ 150/h pede aprovação
  });
  afterEach(async () => {
    await removerValorHora();
    await definirLimite(limiteOriginal);
  });

  /**
   * Chamado triado sem referência de projeto — dado antigo, ou a equipe só
   * percebeu a relação depois. A triagem passa e pede aval do solicitante.
   */
  async function triadoAguardandoAprovacao() {
    const ticket = await novoChamado({ pendenteTriagem: true });
    const r = await triageTicket(ticket.id, {
      ...TRIAGEM,
      estimatedMinutes: 60,
      billable: true,
    });
    expect(r.ticket.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    expect(r.approvalToken).not.toBeNull();
    return { ticket, token: r.approvalToken as string };
  }

  async function projetoEmBeta() {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    return plan;
  }

  function vincular(
    ticketId: string,
    projectPlanId: string,
    workKind: "BUG" | "IMPROVEMENT" = "BUG",
  ) {
    return decideTicketProjectLink({
      ticketId,
      decision: "APPROVE",
      projectPlanId,
      workKind,
    });
  }

  it("6. BUG gratuito posterior supera o pedido, sem apagar o histórico", async () => {
    const plan = await projetoEmBeta();
    const { ticket, token } = await triadoAguardandoAprovacao();

    const r = await vincular(ticket.id, plan.id);

    expect(r.supersededApproval).toMatchObject({
      estimatedAmountCents: 15000,
      supersededTokens: 1,
      executionReleased: true,
    });
    expect(r.supersededApproval?.approvalRequestedAt).not.toBeNull();

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.billingKind).toBe("NON_BILLABLE_PROJECT");
    expect(row.billable).toBe(false);
    expect(row.triageState).toBe("READY");
    expect(row.requiresClientApproval).toBe(false);

    // O pedido emitido continua registrado — só deixou de decidir.
    const tokens = await prisma.ticketApprovalToken.findMany({
      where: { ticketId: ticket.id },
    });
    expect(tokens).toHaveLength(1);
    expect(tokens[0].tokenHash).toBe(hashApprovalToken(token));
    expect(tokens[0].supersededAt).not.toBeNull();
    expect(tokens[0].supersededReason).toBe("PROJECT_LINK_NON_BILLABLE");
    expect(tokens[0].usedAt).toBeNull();
  });

  it("7. o link antigo NÃO aprova cobrança — nem na primeira tentativa, nem em replay", async () => {
    const plan = await projetoEmBeta();
    const { ticket, token } = await triadoAguardandoAprovacao();
    await vincular(ticket.id, plan.id);

    expect((await peekApprovalToken(token)).state).toBe("SUPERSEDED");
    const primeira = await applyClientDecision({ token, decision: "APPROVED" });
    expect(primeira.outcome).toBe("SUPERSEDED");
    const replay = await applyClientDecision({ token, decision: "APPROVED" });
    expect(replay.outcome).toBe("SUPERSEDED");

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.clientDecisionAt).toBeNull();
    expect(row.triageState).toBe("READY");
    expect(row.billingKind).toBe("NON_BILLABLE_PROJECT");
    const tokenRow = await prisma.ticketApprovalToken.findUniqueOrThrow({
      where: { tokenHash: hashApprovalToken(token) },
    });
    expect(tokenRow.usedAt).toBeNull(); // ninguém "respondeu"
  });

  it("8. o chamado sai da exposição aberta", async () => {
    const plan = await projetoEmBeta();
    const { ticket } = await triadoAguardandoAprovacao();
    const semEste = await openTicketExposureCents(prisma, SPACE, ticket.id);
    expect(await openTicketExposureCents(prisma, SPACE)).toBe(semEste + 15000);

    await vincular(ticket.id, plan.id);

    expect(await openTicketExposureCents(prisma, SPACE)).toBe(semEste);
  });

  it("9. estimativa e snapshot permanecem; valor devido deixa de existir", async () => {
    const plan = await projetoEmBeta();
    const { ticket } = await triadoAguardandoAprovacao();

    const r = await vincular(ticket.id, plan.id);

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.estimatedMinutes).toBe(60);
    expect(row.hourlyRateCentsSnapshot).toBe(RATE_CENTS);
    expect(row.estimatedAmountCents).toBe(15000); // snapshot histórico
    expect(row.exposureAtTriageCents).not.toBeNull();
    expect(r.ticket.billableAmountCents).toBeNull(); // nada é devido hoje
  });

  it("10. a Task sai do bloqueio de aprovação", async () => {
    const user = await garantirUsuario();
    const plan = await projetoEmBeta();
    const { ticket } = await triadoAguardandoAprovacao();
    await expect(
      startTimerSession(ticket.taskId as string, user.id, "HUMAN", SPACE),
    ).rejects.toThrow(/aprovação/i);

    await vincular(ticket.id, plan.id);

    const session = await startTimerSession(
      ticket.taskId as string,
      user.id,
      "HUMAN",
      SPACE,
    );
    expect(session.taskId).toBe(ticket.taskId);
  });

  it("BUG na garantia também supera o pedido", async () => {
    const plan = await projetoEmBeta();
    await completeProjectPlanStage(plan.id, "BETA");
    const { ticket, token } = await triadoAguardandoAprovacao();

    const r = await vincular(ticket.id, plan.id);

    expect(r.ticket.billingKind).toBe("NON_BILLABLE_WARRANTY");
    expect(r.ticket.triageState).toBe("READY");
    expect((await peekApprovalToken(token)).state).toBe("SUPERSEDED");
  });

  it("MELHORIA NÃO supera: a cobrança existe e o pedido continua valendo", async () => {
    const plan = await projetoEmBeta();
    const { ticket, token } = await triadoAguardandoAprovacao();

    const r = await vincular(ticket.id, plan.id, "IMPROVEMENT");

    expect(r.supersededApproval).toBeNull();
    expect(r.ticket.billingKind).toBe("BILLABLE");
    expect(r.ticket.triageState).toBe("AWAITING_CLIENT_APPROVAL");
    expect((await peekApprovalToken(token)).state).toBe("VALID");
  });

  describe("C1.3 — o solicitante já tinha respondido", () => {
    const IP = "203.0.113.7";
    const USER_AGENT = "Navegador de teste";

    async function respondido(decision: "APPROVED" | "REJECTED") {
      const { ticket, token } = await triadoAguardandoAprovacao();
      const r = await applyClientDecision({
        token,
        decision,
        // Recusar exige motivo; aprovar aceita nenhum.
        reason: decision === "REJECTED" ? "Valor acima do orçamento." : null,
        ip: IP,
        userAgent: USER_AGENT,
      });
      expect(r.outcome).toBe("APPLIED");
      const antes = await prisma.ticket.findUniqueOrThrow({
        where: { id: ticket.id },
      });
      return { ticket, token, antes };
    }

    /** A história do pedido e da resposta continua exatamente como era. */
    async function esperarHistoriaIntacta(
      ticketId: string,
      token: string,
      antes: { clientDecisionAt: Date | null },
      triageState: "APPROVED" | "REJECTED",
    ) {
      const row = await prisma.ticket.findUniqueOrThrow({
        where: { id: ticketId },
      });
      expect(row.triageState).toBe(triageState);
      expect(row.clientDecisionAt?.getTime()).toBe(
        antes.clientDecisionAt?.getTime(),
      );
      expect(row.clientDecisionIp).toBe(IP);
      expect(row.clientDecisionUserAgent).toBe(USER_AGENT);
      // Valor e taxa apresentados ao solicitante continuam gravados.
      expect(row.estimatedAmountCents).toBe(15000);
      expect(row.hourlyRateCentsSnapshot).toBe(RATE_CENTS);

      const tokens = await prisma.ticketApprovalToken.findMany({
        where: { ticketId },
      });
      // Nenhum token novo para chamado gratuito; o antigo continua lá.
      expect(tokens).toHaveLength(1);
      expect(tokens[0].tokenHash).toBe(hashApprovalToken(token));
      expect(tokens[0].usedAt).not.toBeNull();
      return { row, tokenRow: tokens[0] };
    }

    it("BETA: recusa + BUG aprovado → gratuito, Task liberada, fora da exposição, recusa preservada", async () => {
      const user = await garantirUsuario();
      const plan = await projetoEmBeta();
      const { ticket, token, antes } = await respondido("REJECTED");
      await expect(
        startTimerSession(ticket.taskId as string, user.id, "HUMAN", SPACE),
      ).rejects.toThrow(/recusou/i);

      const r = await vincular(ticket.id, plan.id);

      // Cobrança atual: nenhuma.
      expect(r.ticket.billingKind).toBe("NON_BILLABLE_PROJECT");
      expect(r.ticket.billable).toBe(false);
      expect(r.ticket.billableAmountCents).toBeNull();
      expect(await openTicketExposureCents(prisma, SPACE)).toBe(
        await openTicketExposureCents(prisma, SPACE, ticket.id),
      );
      expect(r.supersededApproval).toMatchObject({
        clientDecision: "REJECTED",
        supersededTokens: 0,
        supersededAnsweredTokens: 1,
        estimatedAmountCents: 15000,
        executionReleased: true,
      });

      // História: a recusa NÃO foi reescrita — nem em READY, nem em APPROVED.
      const { tokenRow } = await esperarHistoriaIntacta(
        ticket.id,
        token,
        antes,
        "REJECTED",
      );
      expect(tokenRow.supersededAt).not.toBeNull();
      expect(tokenRow.supersededReason).toBe("PROJECT_LINK_NON_BILLABLE");

      // Execução: a recusa era sobre a cobrança, que acabou.
      const session = await startTimerSession(
        ticket.taskId as string,
        user.id,
        "HUMAN",
        SPACE,
      );
      expect(session.taskId).toBe(ticket.taskId);
    });

    it("GARANTIA: recusa + BUG aprovado → gratuito, Task liberada, recusa preservada", async () => {
      const user = await garantirUsuario();
      const plan = await projetoEmBeta();
      await completeProjectPlanStage(plan.id, "BETA");
      const { ticket, token, antes } = await respondido("REJECTED");

      const r = await vincular(ticket.id, plan.id);

      expect(r.ticket.billingKind).toBe("NON_BILLABLE_WARRANTY");
      expect(r.ticket.billableAmountCents).toBeNull();
      expect(await openTicketExposureCents(prisma, SPACE)).toBe(
        await openTicketExposureCents(prisma, SPACE, ticket.id),
      );
      expect(r.supersededApproval?.clientDecision).toBe("REJECTED");
      expect(r.supersededApproval?.executionReleased).toBe(true);
      await esperarHistoriaIntacta(ticket.id, token, antes, "REJECTED");
      const session = await startTimerSession(
        ticket.taskId as string,
        user.id,
        "HUMAN",
        SPACE,
      );
      expect(session.taskId).toBe(ticket.taskId);
    });

    it("link antigo continua inutilizável e não altera mais o chamado", async () => {
      const plan = await projetoEmBeta();
      const { ticket, token, antes } = await respondido("REJECTED");
      await vincular(ticket.id, plan.id);

      expect((await peekApprovalToken(token)).state).toBe("ALREADY_USED");
      for (const decision of ["APPROVED", "REJECTED"] as const) {
        const tentativa = await applyClientDecision({
          token,
          decision,
          // Sem motivo a recusa nem chegaria ao token; o que se testa aqui é
          // que um link JÁ respondido não decide de novo.
          reason: "Tentativa posterior de responder.",
          ip: "198.51.100.9",
          userAgent: "Outro navegador",
        });
        expect(tentativa.outcome).toBe("ALREADY_USED");
      }
      // IP/User-Agent da resposta ORIGINAL continuam — ninguém sobrescreveu.
      await esperarHistoriaIntacta(ticket.id, token, antes, "REJECTED");
    });

    it("MELHORIA após recusa continua recusada e travada — não ganha gratuidade", async () => {
      const user = await garantirUsuario();
      const plan = await projetoEmBeta();
      const { ticket, token, antes } = await respondido("REJECTED");

      const r = await vincular(ticket.id, plan.id, "IMPROVEMENT");

      expect(r.supersededApproval).toBeNull();
      expect(r.ticket.billingKind).toBe("BILLABLE");
      expect(r.ticket.billableAmountCents).toBe(15000);
      const { tokenRow } = await esperarHistoriaIntacta(
        ticket.id,
        token,
        antes,
        "REJECTED",
      );
      expect(tokenRow.supersededAt).toBeNull();
      await expect(
        startTimerSession(ticket.taskId as string, user.id, "HUMAN", SPACE),
      ).rejects.toThrow(/recusou/i);
    });

    it("aprovação anterior + BUG gratuito: aprovação preservada, nunca confundida com recusa", async () => {
      const plan = await projetoEmBeta();
      const { ticket, token, antes } = await respondido("APPROVED");

      const r = await vincular(ticket.id, plan.id);

      expect(r.ticket.billingKind).toBe("NON_BILLABLE_PROJECT");
      expect(r.supersededApproval).toMatchObject({
        clientDecision: "APPROVED",
        supersededAnsweredTokens: 1,
        executionReleased: false, // já estava liberada
      });
      await esperarHistoriaIntacta(ticket.id, token, antes, "APPROVED");
    });
  });
});

describe("garantia no read-model", () => {
  it("antes do Beta: NOT_STARTED", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "DEVELOPMENT");
    const s = await resumo(plan.id);
    expect(s.warranty.status).toBe("NOT_STARTED");
  });

  it("depois do Beta: ACTIVE com dias restantes", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    await completeProjectPlanStage(plan.id, "BETA");
    const s = await resumo(plan.id);
    expect(s.warranty.status).toBe("ACTIVE");
    expect(s.warranty.daysRemaining).toBeGreaterThan(0);
  });

  it("passada a janela: EXPIRED", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "QA");
    await completeProjectPlanStage(plan.id, "BETA");
    await prisma.projectPlanStage.updateMany({
      where: { projectPlanId: plan.id, code: "BETA" },
      data: { completedAt: new Date("2026-01-01T00:00:00.000Z") },
    });
    const s = await resumo(plan.id);
    expect(s.warranty.status).toBe("EXPIRED");
    expect(s.warranty.daysRemaining).toBe(0);
  });
});

describe("19-20. segurança", () => {
  it("formulário público NÃO aceita projectPlanId", () => {
    const r = publicTicketSchema.safeParse({
      space: SPACE,
      type: "suporte",
      requesterName: "Alguém",
      requesterEmail: "a@x.test",
      consent: true,
      projectPlanId: "plan-arbitrario",
      workKind: "BUG",
      billingKind: "NON_BILLABLE_WARRANTY",
    });
    expect(r.success).toBe(true);
    if (!r.success) return;
    // O Zod descarta: o público não decide projeto, natureza nem gratuidade.
    expect(r.data).not.toHaveProperty("projectPlanId");
    expect(r.data).not.toHaveProperty("workKind");
    expect(r.data).not.toHaveProperty("billingKind");
  });

  it("projeto de OUTRO espaço não pode ser vinculado", async () => {
    const outro = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT_ID,
        space: "marketing",
        name: `Projeto outro espaço ${randomUUID()}`,
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2026-10-01T00:00:00.000Z"),
        origin: "MANUAL",
      },
      select: { id: true },
    });
    planIds.push(outro.id);
    const ticket = await novoChamado();

    await expect(
      decideTicketProjectLink({
        ticketId: ticket.id,
        decision: "APPROVE",
        projectPlanId: outro.id,
        workKind: "BUG",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("a listagem de elegíveis não vaza projeto de outro espaço", async () => {
    const outro = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT_ID,
        space: "marketing",
        name: `Projeto outro espaço ${randomUUID()}`,
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2026-10-01T00:00:00.000Z"),
        origin: "MANUAL",
      },
      select: { id: true },
    });
    planIds.push(outro.id);

    const lista = await listEligibleProjectsForCorrection(SPACE);
    expect(lista.find((p) => p.id === outro.id)).toBeUndefined();
  });

  it("read-model de projeto de outro espaço devolve null", async () => {
    const plan = await novoProjeto();
    const s = await getProjectOperationalSummary({
      projectPlanId: plan.id,
      tenantId: TENANT_ID,
      space: "marketing",
    });
    expect(s).toBeNull();
  });
});
