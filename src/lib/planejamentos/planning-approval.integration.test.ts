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
vi.mock("@/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("c-planning-approval"),
}));
vi.mock("@/lib/email/sender", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi.fn().mockResolvedValue({ success: true, messageId: "m" }),
  };
});

import { prisma } from "@/lib/prisma";
import { getSpace } from "@/lib/spaces/config";
import * as spacesServer from "@/lib/spaces/server";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { sendEmail } from "@/lib/email/sender";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/api";
import {
  createTask,
  softDeleteTask,
  updateTask,
} from "@/lib/tarefas/repository";
import { completeProjectPlanStage, createProjectPlan } from "./repository";
import {
  getPlanningApprovalPreview,
  requestPlanningApproval,
  respondPlanningApproval,
} from "./planning-approval";
import { updatePlanningDefinition } from "./planning-lifecycle-repository";
import {
  planningEstimateRows,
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

/** Solicita a aprovação e devolve o token cru capturado do e-mail. */
async function solicitar(planId: string): Promise<string> {
  vi.mocked(sendEmail).mockClear();
  await requestPlanningApproval(planId, ACTOR);
  const html = String(vi.mocked(sendEmail).mock.calls.at(-1)?.[0].html ?? "");
  const m = html.match(/aprovar-planejamento\/([a-f0-9]{64})/);
  if (!m) throw new Error("token não encontrado no e-mail");
  return m[1];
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

beforeEach(() => {
  vi.mocked(sendEmail).mockClear();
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
  return norm(String(vi.mocked(sendEmail).mock.calls.at(-1)?.[0].html ?? ""));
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
    for (const row of planningEstimateRows(e)) {
      expect(html).toContain(norm(row.value));
    }
    expect(html).toContain("R$ 820,00");
    expect(html).toContain("não gera fatura automaticamente");

    const preview = await getPlanningApprovalPreview(token);
    expect(preview.state).toBe("OPEN");
    if (preview.state !== "OPEN") return;
    expect(preview.estimate).toEqual(e);
    // Ler a página não consome o link.
    await respondPlanningApproval({ token, decision: "APPROVE" });
  });

  it("a Hora de Chamado nunca entra na estimativa do Projeto", async () => {
    await taxas({ projectHourlyRateCents: null, ticketHourlyRateCents: 9900 });
    const plan = await projetoEmPlanejamento();
    await taskPlanejada(plan.id, 24 * 60);

    await solicitar(plan.id);

    const e = await estimativaDoSnapshot(plan.id);
    expect(e.projectHourlyRateCents).toBeNull();
    expect(e.estimatedExecutionValueCents).toBeNull();
    expect(e.estimatedTotalCents).toBeNull();
  });

  it("sem Hora de Projeto, usa o valor/hora legado do espaço (interno)", async () => {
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
  it("rev 3 APROVADA, Task 2h → 8h: vira rev 4 e a aprovação da rev 3 não libera o DEVELOPMENT", async () => {
    const plan = await projetoEmPlanejamento();
    await prisma.projectPlan.update({
      where: { id: plan.id },
      data: { planningRevision: 3 },
    });
    const task = await taskPlanejada(plan.id, 120);
    await aprovar(plan.id);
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
    await aprovar(plan.id);
    const r0 = (await revisao(plan.id)).planningRevision;

    await taskPlanejada(plan.id);
    expect((await revisao(plan.id)).planningRevision).toBe(r0 + 1);

    await aprovar(plan.id);
    await updateTask(task.id, { isCritical: true });
    expect((await revisao(plan.id)).planningRevision).toBe(r0 + 2);

    await aprovar(plan.id);
    await softDeleteTask(task.id);
    expect((await revisao(plan.id)).planningRevision).toBe(r0 + 3);
  });

  it("várias mudanças materiais na mesma operação sobem só uma revisão", async () => {
    const plan = await projetoEmPlanejamento();
    const task = await taskPlanejada(plan.id);
    await aprovar(plan.id);
    const r0 = (await revisao(plan.id)).planningRevision;

    await updateTask(task.id, {
      estimatedMinutes: 240,
      isCritical: true,
      title: "Outro título",
    });

    expect((await revisao(plan.id)).planningRevision).toBe(r0 + 1);
  });

  it("mudança não material (prioridade) não cria revisão nem derruba a aprovação", async () => {
    const plan = await projetoEmPlanejamento();
    const task = await taskPlanejada(plan.id);
    await aprovar(plan.id);
    const antes = await revisao(plan.id);

    await updateTask(task.id, { priority: "HIGH" });

    expect(await revisao(plan.id)).toEqual(antes);
    expect(antes.planningApprovalStatus).toBe("APPROVED");
  });

  it("depois do DEVELOPMENT, mudar a estimativa não mexe na aprovação", async () => {
    const plan = await projetoEmPlanejamento();
    const task = await taskPlanejada(plan.id);
    await aprovar(plan.id);
    await completeProjectPlanStage(plan.id, "PLANNING", ACTOR);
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

  it("token válido aprova, mas NÃO inicia o DEVELOPMENT sozinho", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);

    const r = await respondPlanningApproval({ token, decision: "APPROVE" });

    expect(r.status).toBe("APPROVED");
    const dev = await prisma.projectPlanStage.findFirstOrThrow({
      where: { projectPlanId: plan.id, code: "DEVELOPMENT" },
    });
    expect(dev.status).toBe("PENDING");
    // Gate satisfeito: APPROVED na revisão corrente.
    await completeProjectPlanStage(plan.id, "PLANNING", ACTOR);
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
  });

  it("duas aprovações concorrentes: exatamente uma vale", async () => {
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
  });

  it("link antigo depois de mudança de revisão → Conflict (revision mismatch)", async () => {
    const plan = await projetoEmPlanejamento();
    const token = await solicitar(plan.id);
    await taskPlanejada(plan.id);

    await expect(
      respondPlanningApproval({ token, decision: "APPROVE" }),
    ).rejects.toThrow(/alterado depois do envio/);
  });

  it("link substituído por nova solicitação → Conflict", async () => {
    const plan = await projetoEmPlanejamento();
    const antigo = await solicitar(plan.id);
    const novo = await solicitar(plan.id);

    await expect(
      respondPlanningApproval({ token: antigo, decision: "APPROVE" }),
    ).rejects.toThrow(/substituído/);
    await respondPlanningApproval({ token: novo, decision: "APPROVE" });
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

  it("mudança material concorrente com a aprovação: o DEVELOPMENT continua travado", async () => {
    const plan = await projetoEmPlanejamento();
    const task = await taskPlanejada(plan.id);
    const token = await solicitar(plan.id);

    await Promise.allSettled([
      respondPlanningApproval({ token, decision: "APPROVE" }),
      updateTask(task.id, { estimatedMinutes: 480 }),
    ]);

    // Qualquer ordem: ou a aprovação caiu no mismatch, ou foi dada na
    // revisão anterior e a mudança a invalidou em seguida.
    await expect(
      completeProjectPlanStage(plan.id, "PLANNING", ACTOR),
    ).rejects.toBeInstanceOf(ConflictError);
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
    await expect(
      completeProjectPlanStage(plan.id, "PLANNING", ACTOR),
    ).rejects.toBeInstanceOf(ConflictError);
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
