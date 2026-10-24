/**
 * Aprovação do planejamento técnico: segurança do link público e invalidação
 * por mudança material nas Tasks planejadas — contra Postgres real.
 *
 * Como rodar localmente:
 *   npm run test -- planejamentos/planning-approval.integration
 */

import crypto, { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("c-planning-approval"),
}));
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi.fn().mockResolvedValue({ success: true, messageId: "m" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { sendEmail } from "@backend/lib/email/sender";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import {
  createTask,
  softDeleteTask,
  updateTask,
} from "@backend/lib/tarefas/repository";
import {
  completeProjectPlanStage,
  createProjectPlan,
  revertProjectPlanStage,
} from "./repository";
import {
  PLANNING_APPROVAL_TRANSITION_FAILED_MESSAGE,
  PLANNING_CLIENT_APPROVAL_PENDING_MESSAGE,
  PLANNING_CLIENT_EMAIL_REQUIRED_MESSAGE,
  PLANNING_CLIENT_REQUIRED_MESSAGE,
  PLANNING_INTERNAL_RELEASE_HAS_CLIENT_MESSAGE,
  planningAwaitsClientApproval,
} from "./planning-approval-rules";
import {
  getPlanningApprovalPreview,
  recordPlanningApprovalView,
  requestPlanningApproval,
  respondPlanningApproval,
} from "./planning-approval";
import {
  loadProjectLifecycle,
  updatePlanningDefinition,
} from "./planning-lifecycle-repository";
import {
  planningInvestmentRows,
  PROJECT_RATE_REQUIRED_MESSAGE,
  type PlanningEstimate,
} from "./planning-finance";

const TENANT_ID = "c-planning-approval";
const SPACE = "myfamily";
const ACTOR = "planning-approval-actor";

vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);

const planIds: string[] = [];
const clientIds: string[] = [];

async function novoCliente() {
  const c = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Cliente ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.test`,
    },
  });
  clientIds.push(c.id);
  return c;
}

/** Projeto do ciclo novo, com Client, já na etapa PLANNING. */
async function projetoEmPlanejamento() {
  const client = await novoCliente();
  const plan = await createProjectPlan(
    {
      name: `Aprovação ${randomUUID()}`,
      clientId: client.id,
      problemStatement: "Leads se perdem no WhatsApp",
      objective: "Centralizar os leads",
      description: "Landing + CRM",
      scopeIn: "Landing, formulário",
      scopeOut: "App mobile",
      complexity: "MEDIUM",
      executionStrategy: "Entregas semanais",
      betaActive: true,
      betaDays: 10,
      betaMonitoringFeeCents: 10000,
      warrantyDays: 30,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
    },
    "MANUAL",
    ACTOR,
    SPACE,
  );
  planIds.push(plan.id);
  await completeProjectPlanStage(plan.id, "BACKLOG", ACTOR);
  return plan;
}

async function etapaId(planId: string, code: "DEVELOPMENT") {
  return (
    await prisma.projectPlanStage.findFirstOrThrow({
      where: { projectPlanId: planId, code },
    })
  ).id;
}

/** Task planejada do DEVELOPMENT (não trava o gate de conclusão do PLANNING). */
async function taskPlanejada(planId: string, estimatedMinutes = 120) {
  return createTask({
    title: `Task ${randomUUID()}`,
    projectPlanId: planId,
    projectPlanStageId: await etapaId(planId, "DEVELOPMENT"),
    requiredForStageCompletion: true,
    estimatedMinutes,
  });
}

/**
 * HTML do último e-mail de aprovação. O `project.created` sai em segundo
 * plano na criação do projeto e pode chegar DEPOIS do envio da aprovação —
 * "o último e-mail enviado" não é necessariamente o de aprovação.
 */
function htmlDoEmailDeAprovacao(): string {
  const calls = vi.mocked(sendEmail).mock.calls;
  for (let i = calls.length - 1; i >= 0; i--) {
    const html = String(calls[i][0].html ?? "");
    if (html.includes("aprovar-planejamento/")) return html;
  }
  return "";
}

/** Solicita a aprovação e devolve o token cru capturado do e-mail. */
async function solicitar(planId: string): Promise<string> {
  vi.mocked(sendEmail).mockClear();
  await requestPlanningApproval(planId, ACTOR);
  const html = htmlDoEmailDeAprovacao();
  const m = html.match(/aprovar-planejamento\/([a-f0-9]{64})/);
  if (!m) throw new Error("token não encontrado no e-mail");
  return m[1];
}

/** A última solicitação passa a ter 25 h: o reenvio da mesma revisão libera. */
async function passar24h(planId: string) {
  const ultima = await prisma.projectPlanningApproval.findFirstOrThrow({
    where: { projectPlanId: planId },
    orderBy: { requestedAt: "desc" },
  });
  await prisma.projectPlanningApproval.update({
    where: { id: ultima.id },
    data: { requestedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
  });
}

/** Solicitações (= e-mails de aprovação gerados) do projeto. */
async function solicitacoes(planId: string) {
  return prisma.projectPlanningApproval.count({
    where: { projectPlanId: planId },
  });
}

async function aprovar(planId: string) {
  const token = await solicitar(planId);
  await respondPlanningApproval({ token, decision: "APPROVE" });
}

async function revisao(planId: string) {
  return prisma.projectPlan.findUniqueOrThrow({
    where: { id: planId },
    select: { planningRevision: true, planningApprovalStatus: true },
  });
}

/**
 * Estado gravado antes da regra atual: o Client aprovou pelo link e o projeto
 * ficou em PLANNING, esperando o avanço manual.
 */
async function aprovacaoLegada(planId: string) {
  const plan = await prisma.projectPlan.findUniqueOrThrow({
    where: { id: planId },
  });
  await prisma.projectPlanningApproval.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      projectPlanId: planId,
      revision: plan.planningRevision,
      status: "APPROVED",
      respondedAt: new Date(),
      internalRelease: false,
      snapshot: { clientId: plan.clientId },
    },
  });
  await prisma.projectPlan.update({
    where: { id: planId },
    data: { planningApprovalStatus: "APPROVED" },
  });
}

async function etapaAtual(planId: string) {
  const s = await prisma.projectPlanStage.findFirst({
    where: { projectPlanId: planId, deletedAt: null, status: "IN_PROGRESS" },
    orderBy: { position: "asc" },
    select: { code: true },
  });
  return s?.code ?? null;
}

async function transicoesParaDev(planId: string) {
  return prisma.projectPlanStageTransition.count({
    where: {
      projectPlanId: planId,
      kind: "FORWARD",
      fromCode: "PLANNING",
      toCode: "DEVELOPMENT",
    },
  });
}

beforeEach(async () => {
  vi.mocked(sendEmail).mockClear();
  // Tasks com horas exigem Hora de Projeto para enviar; cada teste que
  // precisa da ausência dela zera explicitamente.
  await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: { tenantId: TENANT_ID, space: SPACE, projectHourlyRateCents: 3000 },
    update: { projectHourlyRateCents: 3000, ticketHourlyRateCents: null },
  });
});

afterEach(async () => {
  const p = planIds.splice(0);
  if (p.length) {
    await prisma.task.deleteMany({ where: { projectPlanId: { in: p } } });
    await prisma.projectPlanStageTransition.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: p } } });
  }
  const c = clientIds.splice(0);
  if (c.length) await prisma.client.deleteMany({ where: { id: { in: c } } });
  await prisma.commercialFlowEvent.deleteMany({
    where: { tenantId: TENANT_ID },
  });
  await prisma.billableRate.deleteMany({ where: { tenantId: TENANT_ID } });
  await prisma.pricingSettings.deleteMany({ where: { tenantId: TENANT_ID } });
});

async function taxas(rates: {
  projectHourlyRateCents?: number | null;
  ticketHourlyRateCents?: number | null;
}) {
  await prisma.pricingSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space: SPACE } },
    create: { tenantId: TENANT_ID, space: SPACE, ...rates },
    update: rates,
  });
}

async function estimativaDoSnapshot(planId: string, revision?: number) {
  const approval = await prisma.projectPlanningApproval.findFirstOrThrow({
    where: { projectPlanId: planId, ...(revision ? { revision } : {}) },
    orderBy: { requestedAt: "desc" },
  });
  return (approval.snapshot as unknown as { estimate: PlanningEstimate })
    .estimate;
}

const norm = (s: string) => s.replace(/\s+/g, " ");

function htmlDoUltimoEmail(): string {
  return norm(htmlDoEmailDeAprovacao());
}

describe("estimativa do planejamento — horas × Hora de Projeto + fees", () => {
  it("R$ 30/h × 24 h + Beta R$ 100 = R$ 820, igual no snapshot, e-mail e página", async () => {
    await taxas({ projectHourlyRateCents: 3000, ticketHourlyRateCents: 9900 });
    const plan = await projetoEmPlanejamento();
    await taskPlanejada(plan.id, 24 * 60);

    const token = await solicitar(plan.id);

    const e = await estimativaDoSnapshot(plan.id);
    expect(e).toMatchObject({
      plannedMinutes: 1440,
      projectHourlyRateCents: 3000,
      rateSource: "PROJECT_DEFAULT",
      estimatedExecutionValueCents: 72000,
      betaDays: 10,
      betaMonitoringFeeCents: 10000,
      warrantyDays: 30,
      extendedWarrantyFeeCents: 0,
      estimatedTotalCents: 82000,
    });

    const html = htmlDoUltimoEmail();
    for (const row of planningInvestmentRows(e)) {
      expect(html).toContain(norm(row.value));
    }
    expect(html).toContain("R$ 820,00");
    expect(html).toContain("não gera fatura automaticamente");

    const preview = await getPlanningApprovalPreview(token);
    expect(preview.state).toBe("OPEN");
    if (preview.state !== "OPEN") return;
    expect(preview.document.estimate).toEqual(e);
    // O painel lê a mesma estimativa, recalculada ao vivo com os mesmos dados.
    const painel = await loadProjectLifecycle(
      plan.id,
      TENANT_ID,
      SPACE,
      24 * 60,
    );
    expect(painel?.finance.estimatedTotalCents).toBe(e.estimatedTotalCents);
    // Ler a página não consome o link.
    await respondPlanningApproval({ token, decision: "APPROVE" });
  });

  it("sem Hora de Projeto e com horas: bloqueia o envio (a Hora de Chamado não serve de taxa)", async () => {
    await taxas({ projectHourlyRateCents: null, ticketHourlyRateCents: 9900 });
    const plan = await projetoEmPlanejamento();
    await taskPlanejada(plan.id, 24 * 60);

    await expect(requestPlanningApproval(plan.id, ACTOR)).rejects.toThrow(
      PROJECT_RATE_REQUIRED_MESSAGE,
    );
    await expect(
      requestPlanningApproval(plan.id, ACTOR),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(
      await prisma.projectPlanningApproval.count({
        where: { projectPlanId: plan.id },
      }),
    ).toBe(0);
    expect(await revisao(plan.id)).toMatchObject({
      planningApprovalStatus: "DRAFT",
    });
    const assuntos = vi
      .mocked(sendEmail)
      .mock.calls.map(([m]) => String(m.subject));
    expect(
      assuntos.some((s) => s.startsWith("Aprovação do planejamento")),
    ).toBe(false);
  });

  it("sem horas estimadas e sem Hora de Projeto: projeto só de fees não é bloqueado", async () => {
    await taxas({ projectHourlyRateCents: null });
    const plan = await projetoEmPlanejamento();

    await solicitar(plan.id);

    const e = await estimativaDoSnapshot(plan.id);
    expect(e.plannedMinutes).toBe(0);
    expect(e.estimatedExecutionValueCents).toBe(0);
    expect(e.estimatedTotalCents).toBe(10000);
  });

  it("snapshot completo: definição, cronograma, atividades, riscos e dependências no e-mail e na página", async () => {
    const plan = await projetoEmPlanejamento();
    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { qaPlan: "Testes de ponta a ponta antes do Beta." },
    });
    await taskPlanejada(plan.id, 240);
    await prisma.projectPlanRisk.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        projectPlanId: plan.id,
        title: "Limite da API do WhatsApp",
        probability: "MEDIUM",
        impact: "HIGH",
        mitigation: "Fila com reenvio",
        contingencyPlan: "Aviso por e-mail",
      },
    });
    await prisma.projectPlanDependency.createMany({
      data: [
        {
          tenantId: TENANT_ID,
          space: SPACE,
          projectPlanId: plan.id,
          type: "ACCESS",
          name: "Acesso ao CRM",
          description: "senha-que-nao-pode-vazar",
          critical: true,
        },
        {
          tenantId: TENANT_ID,
          space: SPACE,
          projectPlanId: plan.id,
          type: "PEOPLE",
          name: "Designer interno",
          critical: false,
        },
      ],
    });

    const token = await solicitar(plan.id);

    const html = htmlDoUltimoEmail();
    expect(html).toContain("Limite da API do WhatsApp");
    expect(html).toContain("Plano B:");
    expect(html).toContain("Acesso ao CRM");
    expect(html).not.toContain("Designer interno");
    expect(html).not.toContain("senha-que-nao-pode-vazar");
    expect(html).toContain("10 dias de monitoramento");
    expect(html).toContain("30 dias");
    expect(html).toContain("Revisar e aprovar planejamento");
    expect(html).toContain("Testes de ponta a ponta antes do Beta.");

    const preview = await getPlanningApprovalPreview(token);
    if (preview.state !== "OPEN") throw new Error("preview indisponível");
    expect(preview.document.risks).toEqual([
      {
        title: "Limite da API do WhatsApp",
        probability: "Média",
        impact: "Alta",
        mitigation: "Fila com reenvio",
        contingencyPlan: "Aviso por e-mail",
      },
    ]);
    expect(preview.document.dependencies).toEqual([
      { name: "Acesso ao CRM", type: "Acesso", critical: true },
    ]);
    expect(preview.document.tasks).toHaveLength(1);
    expect(preview.document.tasks[0].estimate).toBe("4 h");
    expect(JSON.stringify(preview.document)).not.toContain(token);
  });

  it("a página mostra o snapshot congelado, não o estado atual do projeto", async () => {
    const plan = await projetoEmPlanejamento();
    await taskPlanejada(plan.id, 24 * 60);
    const token = await solicitar(plan.id);

    await taxas({ projectHourlyRateCents: 9000 });
    await prisma.projectPlanRisk.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        projectPlanId: plan.id,
        title: "Risco criado depois do envio",
        probability: "LOW",
        impact: "LOW",
      },
    });

    const preview = await getPlanningApprovalPreview(token);
    if (preview.state !== "OPEN") throw new Error("preview indisponível");
    expect(preview.document.estimate?.projectHourlyRateCents).toBe(3000);
    expect(preview.document.estimate?.estimatedTotalCents).toBe(82000);
    expect(preview.document.risks).toEqual([]);
  });

  it("sem Hora de Projeto, usa o valor/hora legado do espaço (interno)", async () => {
    await taxas({ projectHourlyRateCents: null });
    await prisma.billableRate.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        scope: "SPACE",
        billableCentsPerHour: 5000,
        effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    const plan = await projetoEmPlanejamento();
    await taskPlanejada(plan.id, 24 * 60);

    await solicitar(plan.id);

    const e = await estimativaDoSnapshot(plan.id);
    expect(e.rateSource).toBe("SPACE");
    expect(e.estimatedExecutionValueCents).toBe(24 * 5000);
    expect(e.estimatedTotalCents).toBe(24 * 5000 + 10000);
  });

  it("Hora de Projeto alterada depois da aprovação não muda o snapshot antigo", async () => {
    await taxas({ projectHourlyRateCents: 3000 });
    const plan = await projetoEmPlanejamento();
    await taskPlanejada(plan.id, 24 * 60);
    await aprovar(plan.id);
    const { planningRevision } = await revisao(plan.id);

    await taxas({ projectHourlyRateCents: 9000 });

    const e = await estimativaDoSnapshot(plan.id, planningRevision);
    expect(e.projectHourlyRateCents).toBe(3000);
    expect(e.estimatedTotalCents).toBe(82000);
    expect((await revisao(plan.id)).planningApprovalStatus).toBe("APPROVED");
  });

  it("mudança material de preço (fee Beta) exige nova revisão e nova aprovação", async () => {
    await taxas({ projectHourlyRateCents: 3000 });
    const plan = await projetoEmPlanejamento();
    await taskPlanejada(plan.id, 24 * 60);
    const antigo = await solicitar(plan.id);
    const r0 = (await revisao(plan.id)).planningRevision;

    await updatePlanningDefinition(plan.id, { betaMonitoringFeeCents: 20000 });

    expect(await revisao(plan.id)).toEqual({
      planningRevision: r0 + 1,
      planningApprovalStatus: "DRAFT",
    });
    await expect(
      respondPlanningApproval({ token: antigo, decision: "APPROVE" }),
    ).rejects.toThrow(/alterado depois do envio/);

    await solicitar(plan.id);
    const e = await estimativaDoSnapshot(plan.id, r0 + 1);
    expect(e.betaMonitoringFeeCents).toBe(20000);
    expect(e.estimatedTotalCents).toBe(72000 + 20000);
  });
});

describe("mudança material em Task invalida a aprovação", () => {
  it("rev 3 APROVADA (legado, ainda em PLANNING), Task 2h → 8h: vira rev 4 e a aprovação da rev 3 não libera o DEVELOPMENT", async () => {
    const plan = await projetoEmPlanejamento();
    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { planningRevision: 3 },
    });
    const task = await taskPlanejada(plan.id, 120);
    await aprovacaoLegada(plan.id);
    expect(await revisao(plan.id)).toEqual({
      planningRevision: 3,
      planningApprovalStatus: "APPROVED",
    });

    await updateTask(task.id, { estimatedMinutes: 480 });

    expect(await revisao(plan.id)).toEqual({
      planningRevision: 4,
      planningApprovalStatus: "DRAFT",
    });
    await expect(
      completeProjectPlanStage(plan.id, "PLANNING", ACTOR),
    ).rejects.toBeInstanceOf(ConflictError);
    const dev = await prisma.projectPlanStage.findFirstOrThrow({
      where: { projectPlanId: plan.id, code: "DEVELOPMENT" },
    });
    expect(dev.status).toBe("PENDING");
  });

  it("criar, excluir e marcar caminho crítico sobem a revisão (uma vez cada)", async () => {
    const plan = await projetoEmPlanejamento();
    const task = await taskPlanejada(plan.id);
    await solicitar(plan.id);
    const r0 = (await revisao(plan.id)).planningRevision;

    await taskPlanejada(plan.id);
    expect((await revisao(plan.id)).planningRevision).toBe(r0 + 1);

    await solicitar(plan.id);
    await updateTask(task.id, { isCritical: true });
    expect((await revisao(plan.id)).planningRevision).toBe(r0 + 2);

    await solicitar(plan.id);
    await softDeleteTask(task.id);
    expect((await revisao(plan.id)).planningRevision).toBe(r0 + 3);
  });

  it("várias mudanças materiais na mesma operação sobem só uma revisão", async () => {
    const plan = await projetoEmPlanejamento();
    const task = await taskPlanejada(plan.id);
    await solicitar(plan.id);
    const r0 = (await revisao(plan.id)).planningRevision;

    await updateTask(task.id, {
      estimatedMinutes: 240,
      isCritical: true,
      title: "Outro título",
    });

    expect((await revisao(plan.id)).planningRevision).toBe(r0 + 1);
  });

  it("mudança não material (prioridade) não cria revisão nem derruba a solicitação", async () => {
    const plan = await projetoEmPlanejamento();
    const task = await taskPlanejada(plan.id);
    await solicitar(plan.id);
    const antes = await revisao(plan.id);

    await updateTask(task.id, { priority: "HIGH" });

    expect(await revisao(plan.id)).toEqual(antes);
    expect(antes.planningApprovalStatus).toBe("PENDING");
  });

  it("depois do DEVELOPMENT, mudar a estimativa não mexe na aprovação", async () => {
    const plan = await projetoEmPlanejamento();
    const task = await taskPlanejada(plan.id);
    await aprovar(plan.id);
    expect(await etapaAtual(plan.id)).toBe("DEVELOPMENT");
    const antes = await revisao(plan.id);

    await updateTask(task.id, { estimatedMinutes: 600 });

    expect(await revisao(plan.id)).toEqual(antes);
  });
});

describe("link público de aprovação", () => {
  it("guarda só o hash do token (nunca o valor cru)", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);

    const rows = await prisma.projectPlanningApprovalToken.findMany({
      where: { approval: { projectPlanId: plan.id } },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).not.toBe(token);
    expect(rows[0].tokenHash).toBe(
      crypto.createHash("sha256").update(token).digest("hex"),
    );
    const approval = await prisma.projectPlanningApproval.findFirstOrThrow({
      where: { projectPlanId: plan.id },
    });
    expect(JSON.stringify(approval.snapshot)).not.toContain(token);
  });

  it("aprovação do Client conclui o PLANNING e inicia o DEVELOPMENT na mesma operação", async () => {
    const plan = await projetoEmPlanejamento();
    await taskPlanejada(plan.id);
    const token = await solicitar(plan.id);
    const antes = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
      select: { status: true, planningRevision: true },
    });

    const r = await respondPlanningApproval({ token, decision: "APPROVE" });

    expect(r).toMatchObject({
      status: "APPROVED",
      currentStage: "DEVELOPMENT",
    });
    const approval = await prisma.projectPlanningApproval.findFirstOrThrow({
      where: { projectPlanId: plan.id },
    });
    expect(approval).toMatchObject({
      status: "APPROVED",
      revision: antes.planningRevision,
    });
    const depois = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
      select: { status: true, planningApprovalStatus: true },
    });
    expect(depois.planningApprovalStatus).toBe("APPROVED");
    // A aprovação FINAL do projeto (ProjectPlanStatus) não é tocada.
    expect(depois.status).toBe(antes.status);
    expect(depois.status).not.toBe("APPROVED");

    const etapas = await prisma.projectPlanStage.findMany({
      where: {
        projectPlanId: plan.id,
        code: { in: ["PLANNING", "DEVELOPMENT"] },
      },
    });
    const planning = etapas.find((s) => s.code === "PLANNING")!;
    const dev = etapas.find((s) => s.code === "DEVELOPMENT")!;
    expect(planning.status).toBe("DONE");
    expect(planning.completedAt).not.toBeNull();
    expect(dev.status).toBe("IN_PROGRESS");
    expect(dev.startedAt).not.toBeNull();

    const transicoes = await prisma.projectPlanStageTransition.findMany({
      where: { projectPlanId: plan.id, fromCode: "PLANNING" },
    });
    expect(transicoes).toHaveLength(1);
    expect(transicoes[0]).toMatchObject({
      kind: "FORWARD",
      toCode: "DEVELOPMENT",
      actorId: null,
      reason: `Planejamento aprovado pelo cliente (revisão ${antes.planningRevision}).`,
    });
    expect(JSON.stringify(transicoes[0])).not.toContain(token);

    // Nenhum segundo clique interno: o avanço manual do PLANNING já não cabe.
    await expect(
      completeProjectPlanStage(plan.id, "PLANNING", ACTOR),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await transicoesParaDev(plan.id)).toBe(1);
  });

  it("falha ao iniciar o DEVELOPMENT desfaz a aprovação inteira (token continua válido)", async () => {
    const plan = await projetoEmPlanejamento();
    const planningStage = await prisma.projectPlanStage.findFirstOrThrow({
      where: { projectPlanId: plan.id, code: "PLANNING" },
    });
    // Obrigatória aberta no PLANNING: o gate oficial recusa a conclusão.
    const pendente = await createTask({
      title: "Tarefa interna sigilosa",
      projectPlanId: plan.id,
      projectPlanStageId: planningStage.id,
      requiredForStageCompletion: true,
      estimatedMinutes: 60,
    });
    const token = await solicitar(plan.id);

    const err = await respondPlanningApproval({
      token,
      decision: "APPROVE",
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect(String((err as Error).message)).toBe(
      PLANNING_APPROVAL_TRANSITION_FAILED_MESSAGE,
    );
    expect(String((err as Error).message)).not.toContain("sigilosa");

    expect(await revisao(plan.id)).toMatchObject({
      planningApprovalStatus: "PENDING",
    });
    const approval = await prisma.projectPlanningApproval.findFirstOrThrow({
      where: { projectPlanId: plan.id },
      include: { tokens: true },
    });
    expect(approval.status).toBe("PENDING");
    expect(approval.respondedAt).toBeNull();
    expect(approval.tokens.every((t) => t.usedAt === null)).toBe(true);
    expect(await etapaAtual(plan.id)).toBe("PLANNING");
    expect(await transicoesParaDev(plan.id)).toBe(0);

    // Resolvida a pendência (sem mudança material), o MESMO link aprova.
    await prisma.task.update({
      where: { id: pendente.id },
      data: { status: getSpace(SPACE).board.doneStatuses[0] },
    });
    await respondPlanningApproval({ token, decision: "APPROVE" });
    expect(await etapaAtual(plan.id)).toBe("DEVELOPMENT");
    expect(await transicoesParaDev(plan.id)).toBe(1);
  });

  it("token inválido → NotFound", async () => {
    await expect(
      respondPlanningApproval({ token: "f".repeat(64), decision: "APPROVE" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("token expirado → Conflict, sem mudar o status", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);
    await prisma.projectPlanningApprovalToken.updateMany({
      where: { approval: { projectPlanId: plan.id } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    await expect(
      respondPlanningApproval({ token, decision: "APPROVE" }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await revisao(plan.id)).planningApprovalStatus).toBe("PENDING");
  });

  it("replay do mesmo link → recusado", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);
    await respondPlanningApproval({ token, decision: "APPROVE" });

    await expect(
      respondPlanningApproval({ token, decision: "APPROVE" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await transicoesParaDev(plan.id)).toBe(1);
  });

  it("duas aprovações concorrentes: exatamente uma vale e só uma transição é criada", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);

    const results = await Promise.allSettled([
      respondPlanningApproval({ token, decision: "APPROVE" }),
      respondPlanningApproval({ token, decision: "APPROVE" }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const usados = await prisma.projectPlanningApprovalToken.count({
      where: { approval: { projectPlanId: plan.id }, usedAt: { not: null } },
    });
    expect(usados).toBe(1);
    expect(await transicoesParaDev(plan.id)).toBe(1);
    expect(await etapaAtual(plan.id)).toBe("DEVELOPMENT");
  });

  it("link antigo depois de mudança de revisão → Conflict, sem avançar", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);
    await taskPlanejada(plan.id);

    await expect(
      respondPlanningApproval({ token, decision: "APPROVE" }),
    ).rejects.toThrow(/alterado depois do envio/);
    expect(await etapaAtual(plan.id)).toBe("PLANNING");
    expect(await transicoesParaDev(plan.id)).toBe(0);
  });

  it("link substituído por nova solicitação → Conflict; só o novo inicia o DEVELOPMENT", async () => {
    const plan = await projetoEmPlanejamento();
    const antigo = await solicitar(plan.id);
    await passar24h(plan.id);
    const novo = await solicitar(plan.id);

    await expect(
      respondPlanningApproval({ token: antigo, decision: "APPROVE" }),
    ).rejects.toThrow(/substituído/);
    expect(await etapaAtual(plan.id)).toBe("PLANNING");
    await respondPlanningApproval({ token: novo, decision: "APPROVE" });
    expect(await etapaAtual(plan.id)).toBe("DEVELOPMENT");
    expect(await transicoesParaDev(plan.id)).toBe(1);
  });

  it("projeto que saiu do PLANNING (voltou ao Backlog) → o link não aprova nem avança", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);
    await revertProjectPlanStage(plan.id, "PLANNING", "Rever escopo", ACTOR);

    await expect(
      respondPlanningApproval({ token, decision: "APPROVE" }),
    ).rejects.toThrow(/não está mais na etapa de Planejamento/);
    expect((await revisao(plan.id)).planningApprovalStatus).toBe("PENDING");
    expect(await etapaAtual(plan.id)).toBe("BACKLOG");
    expect(await transicoesParaDev(plan.id)).toBe(0);
  });

  it("aprovação concorrente com mudança de etapa: nunca APPROVED parado fora do DEVELOPMENT", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);

    await Promise.allSettled([
      respondPlanningApproval({ token, decision: "APPROVE" }),
      revertProjectPlanStage(plan.id, "PLANNING", "Rever escopo", ACTOR),
    ]);

    const { planningApprovalStatus } = await revisao(plan.id);
    const atual = await etapaAtual(plan.id);
    if (planningApprovalStatus === "APPROVED") {
      expect(atual).toBe("DEVELOPMENT");
      expect(await transicoesParaDev(plan.id)).toBe(1);
    } else {
      expect(planningApprovalStatus).toBe("PENDING");
      expect(atual).toBe("BACKLOG");
      expect(await transicoesParaDev(plan.id)).toBe(0);
    }
  });

  it("Client trocado depois do envio → o link antigo não vale", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);
    const outro = await novoCliente();
    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { clientId: outro.id },
    });

    await expect(
      respondPlanningApproval({ token, decision: "APPROVE" }),
    ).rejects.toThrow(/cliente deste projeto mudou/);
  });

  it("mudança material concorrente com a aprovação: ou aprova e avança, ou nada muda de etapa", async () => {
    const plan = await projetoEmPlanejamento();
    const task = await taskPlanejada(plan.id);
    const token = await solicitar(plan.id);
    const r0 = (await revisao(plan.id)).planningRevision;

    await Promise.allSettled([
      respondPlanningApproval({ token, decision: "APPROVE" }),
      updateTask(task.id, { estimatedMinutes: 480 }),
    ]);

    // Serializado pelo lock do plano. Aprovação primeiro: DEVELOPMENT já
    // iniciado e a mudança operacional não mexe mais na revisão. Mudança
    // primeiro: o link cai no mismatch e o projeto segue em PLANNING.
    const r = await revisao(plan.id);
    if (r.planningApprovalStatus === "APPROVED") {
      expect(r.planningRevision).toBe(r0);
      expect(await etapaAtual(plan.id)).toBe("DEVELOPMENT");
      expect(await transicoesParaDev(plan.id)).toBe(1);
    } else {
      expect(r).toEqual({
        planningRevision: r0 + 1,
        planningApprovalStatus: "DRAFT",
      });
      expect(await etapaAtual(plan.id)).toBe("PLANNING");
      expect(await transicoesParaDev(plan.id)).toBe(0);
    }
  });

  it("pedir ajustes exige comentário; com comentário grava CHANGES_REQUESTED", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);

    await expect(
      respondPlanningApproval({ token, decision: "REQUEST_CHANGES" }),
    ).rejects.toBeInstanceOf(BadRequestError);
    await expect(
      respondPlanningApproval({
        token,
        decision: "REQUEST_CHANGES",
        comment: "   ",
      }),
    ).rejects.toBeInstanceOf(BadRequestError);

    await respondPlanningApproval({
      token,
      decision: "REQUEST_CHANGES",
      comment: "Faltou o módulo de relatórios.",
    });
    const approval = await prisma.projectPlanningApproval.findFirstOrThrow({
      where: { projectPlanId: plan.id },
    });
    expect(approval.status).toBe("CHANGES_REQUESTED");
    expect(approval.clientComment).toBe("Faltou o módulo de relatórios.");
    expect(await etapaAtual(plan.id)).toBe("PLANNING");
    expect(await transicoesParaDev(plan.id)).toBe(0);
    await expect(
      completeProjectPlanStage(plan.id, "PLANNING", ACTOR),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("ajustes pedidos → equipe altera → nova revisão: só o link da revisão atual inicia o DEVELOPMENT", async () => {
    const plan = await projetoEmPlanejamento();
    const primeiro = await solicitar(plan.id);
    const r0 = (await revisao(plan.id)).planningRevision;
    await respondPlanningApproval({
      token: primeiro,
      decision: "REQUEST_CHANGES",
      comment: "Incluir relatórios.",
    });

    await updatePlanningDefinition(plan.id, {
      scopeIn: "Landing, formulário, relatórios",
    });
    expect((await revisao(plan.id)).planningRevision).toBe(r0 + 1);
    const segundo = await solicitar(plan.id);

    await expect(
      respondPlanningApproval({ token: primeiro, decision: "APPROVE" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await etapaAtual(plan.id)).toBe("PLANNING");

    const r = await respondPlanningApproval({
      token: segundo,
      decision: "APPROVE",
    });
    expect(r.currentStage).toBe("DEVELOPMENT");
    const aprovada = await prisma.projectPlanningApproval.findFirstOrThrow({
      where: { projectPlanId: plan.id, status: "APPROVED" },
    });
    expect(aprovada.revision).toBe(r0 + 1);
    expect(await transicoesParaDev(plan.id)).toBe(1);
  });
});

describe("avanço manual PLANNING → DEVELOPMENT", () => {
  it("com Client e sem aprovação: bloqueado com 'Aguardando aprovação do cliente'", async () => {
    const plan = await projetoEmPlanejamento();
    await solicitar(plan.id);

    await expect(
      completeProjectPlanStage(plan.id, "PLANNING", ACTOR),
    ).rejects.toThrow(PLANNING_CLIENT_APPROVAL_PENDING_MESSAGE);
    expect(await etapaAtual(plan.id)).toBe("PLANNING");
    expect(await transicoesParaDev(plan.id)).toBe(0);
  });

  it("liberação interna dada quando o projeto era interno não vale depois de vincular um Client", async () => {
    const plan = await projetoEmPlanejamento();
    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { clientId: null },
    });
    await requestPlanningApproval(plan.id, ACTOR, { internalRelease: true });
    expect((await revisao(plan.id)).planningApprovalStatus).toBe("APPROVED");

    const cliente = await novoCliente();
    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { clientId: cliente.id },
    });

    await expect(
      completeProjectPlanStage(plan.id, "PLANNING", ACTOR),
    ).rejects.toThrow(PLANNING_CLIENT_APPROVAL_PENDING_MESSAGE);
    expect(await transicoesParaDev(plan.id)).toBe(0);

    // O painel recebe o mesmo critério: botão manual bloqueado.
    const lc = await loadProjectLifecycle(plan.id, TENANT_ID, SPACE, 0);
    expect(lc?.planningApprovalStatus).toBe("APPROVED");
    expect(lc?.planningApprovedByClient).toBe(false);
    expect(
      planningAwaitsClientApproval({
        hasClient: true,
        lifecycleGated: true,
        currentStageCode: await etapaAtual(plan.id),
        approvalStatus: lc!.planningApprovalStatus,
        approvedByClient: lc!.planningApprovedByClient,
      }),
    ).toBe(true);
    // O histórico da liberação interna continua gravado.
    expect(
      await prisma.projectPlanningApproval.count({
        where: { projectPlanId: plan.id, internalRelease: true },
      }),
    ).toBe(1);
  });

  it("legado: aprovação do Client gravada com o projeto ainda em PLANNING → o avanço manual conclui", async () => {
    const plan = await projetoEmPlanejamento();
    await aprovacaoLegada(plan.id);

    const lc = await loadProjectLifecycle(plan.id, TENANT_ID, SPACE, 0);
    expect(lc?.planningApprovedByClient).toBe(true);

    await completeProjectPlanStage(plan.id, "PLANNING", ACTOR);
    expect(await etapaAtual(plan.id)).toBe("DEVELOPMENT");
    expect(await transicoesParaDev(plan.id)).toBe(1);
  });

  it("projeto sem Client: liberação interna (pedida de forma explícita) sem token e avanço manual preservados", async () => {
    const plan = await projetoEmPlanejamento();
    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { clientId: null },
    });

    await requestPlanningApproval(plan.id, ACTOR, { internalRelease: true });

    const approval = await prisma.projectPlanningApproval.findFirstOrThrow({
      where: { projectPlanId: plan.id },
      include: { tokens: true },
    });
    expect(approval).toMatchObject({
      status: "APPROVED",
      internalRelease: true,
    });
    expect(approval.tokens).toHaveLength(0);
    // A liberação interna não move a etapa: quem avança é a equipe.
    expect(await etapaAtual(plan.id)).toBe("PLANNING");
    const lc = await loadProjectLifecycle(plan.id, TENANT_ID, SPACE, 0);
    expect(lc?.clientEmailValid).toBeNull();

    await completeProjectPlanStage(plan.id, "PLANNING", ACTOR);
    expect(await etapaAtual(plan.id)).toBe("DEVELOPMENT");
    expect(await transicoesParaDev(plan.id)).toBe(1);
  });
});

describe("o envio nunca aprova sozinho (decisão do dono, 2026-10-09)", () => {
  it("projeto sem Client: o envio comum recusa e não grava nada — nem libera o Desenvolvimento", async () => {
    const plan = await projetoEmPlanejamento();
    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { clientId: null },
    });
    const antes = await revisao(plan.id);

    await expect(requestPlanningApproval(plan.id, ACTOR)).rejects.toThrow(
      PLANNING_CLIENT_REQUIRED_MESSAGE,
    );

    expect(await solicitacoes(plan.id)).toBe(0);
    expect(await revisao(plan.id)).toEqual(antes);
    expect(await etapaAtual(plan.id)).toBe("PLANNING");
    await expect(
      completeProjectPlanStage(plan.id, "PLANNING", ACTOR),
    ).rejects.toThrow();
    expect(await transicoesParaDev(plan.id)).toBe(0);
  });

  it("projeto com Client: a liberação interna é recusada e não grava nada", async () => {
    const plan = await projetoEmPlanejamento();
    const antes = await revisao(plan.id);

    await expect(
      requestPlanningApproval(plan.id, ACTOR, { internalRelease: true }),
    ).rejects.toThrow(PLANNING_INTERNAL_RELEASE_HAS_CLIENT_MESSAGE);

    expect(await solicitacoes(plan.id)).toBe(0);
    expect(await revisao(plan.id)).toEqual(antes);
  });
});

describe("cliente visualizou o link", () => {
  it("grava só a primeira abertura; a tela recebe enviado → visualizado → aprovado", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);

    let lc = await loadProjectLifecycle(plan.id, TENANT_ID, SPACE, 0);
    expect(lc?.planningApprovalLatest).toMatchObject({
      status: "PENDING",
      internalRelease: false,
      viewedAt: null,
      respondedAt: null,
    });

    const primeira = new Date("2026-10-09T13:00:00.000Z");
    await recordPlanningApprovalView(token, primeira);
    await recordPlanningApprovalView(
      token,
      new Date("2026-10-09T15:30:00.000Z"),
    );
    lc = await loadProjectLifecycle(plan.id, TENANT_ID, SPACE, 0);
    expect(lc?.planningApprovalLatest?.viewedAt).toBe(primeira.toISOString());

    await respondPlanningApproval({ token, decision: "APPROVE" });
    lc = await loadProjectLifecycle(plan.id, TENANT_ID, SPACE, 0);
    expect(lc?.planningApprovalLatest).toMatchObject({
      status: "APPROVED",
      viewedAt: primeira.toISOString(),
    });
    expect(lc?.planningApprovalLatest?.respondedAt).not.toBeNull();
  });

  it("token inválido, já usado ou de outro formato não grava nada nem lança", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);

    await expect(recordPlanningApprovalView("nao-e-token")).resolves.toBe(
      undefined,
    );
    await expect(
      recordPlanningApprovalView("a".repeat(64)),
    ).resolves.toBeUndefined();
    await respondPlanningApproval({ token, decision: "APPROVE" });
    await recordPlanningApprovalView(token);

    const approval = await prisma.projectPlanningApproval.findFirstOrThrow({
      where: { projectPlanId: plan.id },
    });
    expect(approval.viewedAt).toBeNull();
  });
});

describe("Client sem e-mail válido", () => {
  it.each([
    ["ausente", null],
    ["vazio", "   "],
    ["malformado", "cliente-sem-arroba"],
  ])(
    "e-mail %s: recusa sem gravar aprovação, token, revisão nem e-mail",
    async (_caso, email) => {
      const plan = await projetoEmPlanejamento();
      await prisma.client.update({
        where: { id: plan.clientId! },
        data: { email },
      });
      const antes = await revisao(plan.id);
      vi.mocked(sendEmail).mockClear();

      const erro = await requestPlanningApproval(plan.id, ACTOR).catch(
        (e: unknown) => e,
      );
      expect(erro).toBeInstanceOf(BadRequestError);
      expect((erro as Error).message).toBe(
        PLANNING_CLIENT_EMAIL_REQUIRED_MESSAGE,
      );

      expect(
        await prisma.projectPlanningApproval.count({
          where: { projectPlanId: plan.id },
        }),
      ).toBe(0);
      expect(
        await prisma.projectPlanningApprovalToken.count({
          where: { approval: { projectPlanId: plan.id } },
        }),
      ).toBe(0);
      expect(htmlDoEmailDeAprovacao()).toBe("");
      expect(await revisao(plan.id)).toEqual(antes);
      expect(await etapaAtual(plan.id)).toBe("PLANNING");

      const lc = await loadProjectLifecycle(plan.id, TENANT_ID, SPACE, 0);
      expect(lc?.clientEmailValid).toBe(false);
    },
  );

  it("depois de cadastrar o e-mail, a solicitação segue normalmente", async () => {
    const plan = await projetoEmPlanejamento();
    await prisma.client.update({
      where: { id: plan.clientId! },
      data: { email: null },
    });
    await expect(requestPlanningApproval(plan.id, ACTOR)).rejects.toThrow(
      PLANNING_CLIENT_EMAIL_REQUIRED_MESSAGE,
    );

    await prisma.client.update({
      where: { id: plan.clientId! },
      data: { email: `cliente-${randomUUID()}@example.test` },
    });
    const lc = await loadProjectLifecycle(plan.id, TENANT_ID, SPACE, 0);
    expect(lc?.clientEmailValid).toBe(true);

    const token = await solicitar(plan.id);
    expect((await revisao(plan.id)).planningApprovalStatus).toBe("PENDING");
    await respondPlanningApproval({ token, decision: "APPROVE" });
    expect(await etapaAtual(plan.id)).toBe("DEVELOPMENT");
  });
});

describe("falha SMTP no envio do link", () => {
  it("solicitação e token ficam para reenvio; projeto segue em PLANNING sem avanço manual", async () => {
    const plan = await projetoEmPlanejamento();
    vi.mocked(sendEmail).mockClear();
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error: "smtp indisponível",
    } as never);
    let falhou: Awaited<ReturnType<typeof requestPlanningApproval>>;
    try {
      falhou = await requestPlanningApproval(plan.id, ACTOR);
    } finally {
      vi.mocked(sendEmail).mockResolvedValue({
        success: true,
        messageId: "m",
      } as never);
    }
    // O painel avisa que o e-mail não saiu.
    expect(falhou.emailSent).toBe(false);

    const approval = await prisma.projectPlanningApproval.findFirstOrThrow({
      where: { projectPlanId: plan.id },
      include: { tokens: true },
    });
    expect(approval.status).toBe("PENDING");
    expect(approval.tokens).toHaveLength(1);
    // O desfecho fica na trilha: é ele que libera o reenvio sem esperar 24 h.
    const eventos = await prisma.commercialFlowEvent.findMany({
      where: {
        tenantId: TENANT_ID,
        metadata: { path: ["approvalId"], equals: approval.id },
      },
      select: { type: true },
    });
    expect(eventos.map((e) => e.type)).toEqual(["project.email_failed"]);
    expect(await etapaAtual(plan.id)).toBe("PLANNING");
    await expect(
      completeProjectPlanStage(plan.id, "PLANNING", ACTOR),
    ).rejects.toThrow(PLANNING_CLIENT_APPROVAL_PENDING_MESSAGE);

    // Reenvio: nova solicitação com link novo, que inicia o DEVELOPMENT.
    const token = await solicitar(plan.id);
    await respondPlanningApproval({ token, decision: "APPROVE" });
    expect(await etapaAtual(plan.id)).toBe("DEVELOPMENT");
    expect(await transicoesParaDev(plan.id)).toBe(1);
  });
});

describe("reenvio pelo botão — no máximo um por revisão a cada 24 h", () => {
  it("mesma revisão sem resposta, menos de 24 h: recusa sem gravar nem enviar nada", async () => {
    const plan = await projetoEmPlanejamento();
    await taskPlanejada(plan.id);
    const token = await solicitar(plan.id);
    vi.mocked(sendEmail).mockClear();

    const erro = await requestPlanningApproval(plan.id, ACTOR).catch(
      (e: unknown) => e,
    );

    expect(erro).toBeInstanceOf(ConflictError);
    expect((erro as Error).message).toMatch(
      /já foi enviado ao cliente nas últimas 24 horas\. Um novo envio fica liberado em 2[34] horas\./,
    );
    expect(await solicitacoes(plan.id)).toBe(1);
    expect(htmlDoEmailDeAprovacao()).toBe("");
    expect((await revisao(plan.id)).planningApprovalStatus).toBe("PENDING");
    // O link já enviado continua valendo.
    await respondPlanningApproval({ token, decision: "APPROVE" });
    expect(await etapaAtual(plan.id)).toBe("DEVELOPMENT");
  });

  it("24 h depois: reenvia com link novo e o anterior deixa de valer", async () => {
    const plan = await projetoEmPlanejamento();
    const antigo = await solicitar(plan.id);
    await passar24h(plan.id);

    const novo = await solicitar(plan.id);

    expect(novo).not.toBe(antigo);
    expect(await solicitacoes(plan.id)).toBe(2);
    await expect(
      respondPlanningApproval({ token: antigo, decision: "APPROVE" }),
    ).rejects.toThrow(/substituído/);
  });

  it("planejamento alterado (revisão nova): envia na hora, sem esperar 24 h", async () => {
    const plan = await projetoEmPlanejamento();
    await solicitar(plan.id);

    await updatePlanningDefinition(plan.id, { scopeIn: "Landing, CRM" });

    await solicitar(plan.id);
    expect(await solicitacoes(plan.id)).toBe(2);
  });

  it("Client pediu ajustes: a equipe pode reenviar na hora", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);
    await respondPlanningApproval({
      token,
      decision: "REQUEST_CHANGES",
      comment: "Rever o prazo.",
    });

    await solicitar(plan.id);
    expect(await solicitacoes(plan.id)).toBe(2);
  });

  it("duplo clique: só um pedido grava e envia", async () => {
    const plan = await projetoEmPlanejamento();
    vi.mocked(sendEmail).mockClear();

    const results = await Promise.allSettled([
      requestPlanningApproval(plan.id, ACTOR),
      requestPlanningApproval(plan.id, ACTOR),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const recusado = results.find((r) => r.status === "rejected");
    expect((recusado as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictError,
    );
    expect(await solicitacoes(plan.id)).toBe(1);
    const enviados = vi
      .mocked(sendEmail)
      .mock.calls.filter((c) =>
        String(c[0].html ?? "").includes("aprovar-planejamento/"),
      );
    expect(enviados).toHaveLength(1);
  });

  it("envio sem desfecho registrado: trava só alguns minutos, depois libera", async () => {
    const plan = await projetoEmPlanejamento();
    await solicitar(plan.id);
    // Processo caiu entre o SMTP e a trilha: nenhum desfecho gravado.
    await prisma.commercialFlowEvent.deleteMany({
      where: {
        tenantId: TENANT_ID,
        type: "project.planning_approval_requested",
      },
    });

    await expect(requestPlanningApproval(plan.id, ACTOR)).rejects.toThrow(
      /ainda está em andamento/,
    );

    const ultima = await prisma.projectPlanningApproval.findFirstOrThrow({
      where: { projectPlanId: plan.id },
    });
    await prisma.projectPlanningApproval.update({
      where: { id: ultima.id },
      data: { requestedAt: new Date(Date.now() - 6 * 60 * 1000) },
    });
    await solicitar(plan.id);
    expect(await solicitacoes(plan.id)).toBe(2);
  });

  it("desfecho de outro tenant com o mesmo approvalId não conta", async () => {
    const plan = await projetoEmPlanejamento();
    await solicitar(plan.id);
    const ultima = await prisma.projectPlanningApproval.findFirstOrThrow({
      where: { projectPlanId: plan.id },
    });
    // O envio daqui falhou; um "sucesso" gravado em outro tenant não trava.
    await prisma.commercialFlowEvent.updateMany({
      where: {
        tenantId: TENANT_ID,
        type: "project.planning_approval_requested",
      },
      data: { type: "project.email_failed" },
    });
    const outroTenant = await prisma.commercialFlowEvent.create({
      data: {
        tenantId: "c-planning-approval-outro",
        space: SPACE,
        type: "project.planning_approval_requested",
        message: "outro tenant",
        metadata: { approvalId: ultima.id },
      },
    });
    try {
      await solicitar(plan.id);
      expect(await solicitacoes(plan.id)).toBe(2);
    } finally {
      await prisma.commercialFlowEvent.delete({
        where: { id: outroTenant.id },
      });
    }
  });
});

describe("escopo tenant/espaço", () => {
  it("outro espaço não solicita aprovação do projeto", async () => {
    const plan = await projetoEmPlanejamento();
    vi.mocked(spacesServer.getActiveSpace).mockResolvedValueOnce(
      getSpace("marketing"),
    );

    await expect(
      requestPlanningApproval(plan.id, ACTOR),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("outro tenant não solicita aprovação do projeto", async () => {
    const plan = await projetoEmPlanejamento();
    vi.mocked(getCurrentTenantId).mockResolvedValueOnce("outro-tenant");

    await expect(
      requestPlanningApproval(plan.id, ACTOR),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("aprovação gravada em outro espaço/tenant não libera o gate", async () => {
    const plan = await projetoEmPlanejamento();
    const { planningRevision } = await revisao(plan.id);
    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { planningApprovalStatus: "APPROVED" },
    });
    await prisma.projectPlanningApproval.createMany({
      data: [
        {
          tenantId: TENANT_ID,
          space: "marketing",
          projectPlanId: plan.id,
          revision: planningRevision,
          status: "APPROVED",
          respondedAt: new Date(),
        },
        {
          tenantId: "outro-tenant",
          space: SPACE,
          projectPlanId: plan.id,
          revision: planningRevision,
          status: "APPROVED",
          respondedAt: new Date(),
        },
      ],
    });

    await expect(
      completeProjectPlanStage(plan.id, "PLANNING", ACTOR),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
