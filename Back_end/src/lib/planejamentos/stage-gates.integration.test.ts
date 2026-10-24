/**
 * Gate de etapa, retorno com justificativa, trilha de transições e projeto
 * legado sem etapas (MyFamily Fase C2.2) — contra Postgres real.
 *
 * Como rodar localmente:
 *   npm run test -- planejamentos/stage-gates.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// Tenant PRÓPRIO desta suíte: projetos avançando etapas aqui não podem
// mexer nas contagens por espaço que outras suítes fazem em paralelo.
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("c22-stage-gates"),
}));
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

import type { ProjectPlanStageCode, TaskStatus } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import { createTask, updateTask } from "@backend/lib/tarefas/repository";
import { getProjectOperationalSummary } from "./operational-summary";
import {
  classifyProjectTask,
  completeProjectPlanStage,
  createProjectPlan,
  initializeProjectPlanStages,
  listProjectStageTransitions,
  revertProjectPlanStage,
} from "./repository";
import { StageGateBlockedError, warrantyWindow } from "./stage-flow";

const TENANT_ID = "c22-stage-gates";
const SPACE = "myfamily";
const ACTOR = "stage-gates-actor";

vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);

const planIds: string[] = [];
const taskIds: string[] = [];

const ORDEM: ProjectPlanStageCode[] = [
  "BACKLOG",
  "PLANNING",
  "DEVELOPMENT",
  "QA",
  "BETA",
  "WARRANTY",
  "CLOSING",
];

async function novoProjeto(space: "myfamily" | "marketing" = SPACE) {
  const plan = await createProjectPlan(
    {
      name: `Gate ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
    },
    "MANUAL",
    ACTOR,
    space,
  );
  planIds.push(plan.id);
  return plan;
}

async function etapa(planId: string, code: ProjectPlanStageCode) {
  return prisma.projectPlanStage.findFirstOrThrow({
    where: { projectPlanId: planId, code },
  });
}

async function tarefa(
  planId: string,
  opts: {
    stage?: ProjectPlanStageCode | null;
    required?: boolean;
    status?: TaskStatus;
    title?: string;
    ticket?: boolean;
  } = {},
) {
  const stageId =
    opts.stage === null || opts.stage === undefined
      ? null
      : (await etapa(planId, opts.stage)).id;
  // `Task.ticketId` é soft-FK: basta um id para a tarefa ser "de chamado".
  // Não cria Ticket (número sequencial compartilhado com outras suítes).
  const ticketId = opts.ticket ? `c22-ticket-${randomUUID()}` : null;
  const t = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: opts.title ?? `Tarefa ${randomUUID()}`,
      projectPlanId: planId,
      projectPlanStageId: stageId,
      requiredForStageCompletion: opts.required ?? true,
      status: opts.status ?? "TODO",
      ticketId,
    },
  });
  taskIds.push(t.id);
  return t;
}

async function avancarAte(planId: string, code: ProjectPlanStageCode) {
  for (const c of ORDEM) {
    await completeProjectPlanStage(planId, c, ACTOR);
    if (c === code) return;
  }
}

afterEach(async () => {
  const t = taskIds.splice(0);
  if (t.length) await prisma.task.deleteMany({ where: { id: { in: t } } });
  const p = planIds.splice(0);
  if (p.length) {
    await prisma.projectPlanStageTransition.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: p } } });
  }
});

describe("gate de avanço", () => {
  it.each(["QA", "BETA"] as const)(
    "%s: resumo e avanço usam a mesma ponta do reteste",
    async (code) => {
      const plan = await novoProjeto();
      await avancarAte(plan.id, code === "QA" ? "DEVELOPMENT" : "QA");
      const stage = await etapa(plan.id, code);
      const original = await createTask({
        title: "Critério original",
        projectPlanId: plan.id,
        projectPlanStageId: stage.id,
        requiredForStageCompletion: true,
      });
      taskIds.push(original.id);
      await updateTask(original.id, {
        status: "DONE",
        stageOutcome: code === "QA" ? "REJECTED" : "CHANGES_REQUESTED",
      });
      const checkGate = async (
        title: string,
        reason: "rejected" | "changesRequested" | "open",
      ) => {
        const error = await completeProjectPlanStage(
          plan.id,
          code,
          ACTOR,
        ).catch((e) => e);
        expect(error).toBeInstanceOf(StageGateBlockedError);
        expect(error.remainingRequiredTasks).toMatchObject({
          count: 1,
          titles: [title],
          stageCode: code,
          breakdown: { [reason]: 1 },
        });
        const summary = await getProjectOperationalSummary({
          projectPlanId: plan.id,
          tenantId: TENANT_ID,
          space: SPACE,
        });
        expect(summary!.card.stageGate?.remaining).toEqual(
          error.remainingRequiredTasks,
        );
      };
      await checkGate(
        original.title,
        code === "QA" ? "rejected" : "changesRequested",
      );
      const retest = await createTask({
        title: "Reteste do critério",
        projectPlanId: plan.id,
        projectPlanStageId: stage.id,
        retestOfTaskId: original.id,
      });
      taskIds.push(retest.id);
      await checkGate(retest.title, "open");
      await updateTask(retest.id, { status: "DONE", stageOutcome: "APPROVED" });
      const summary = await getProjectOperationalSummary({
        projectPlanId: plan.id,
        tenantId: TENANT_ID,
        space: SPACE,
      });
      expect(summary!.card.stageGate?.requiredOpen).toBe(0);
      await completeProjectPlanStage(plan.id, code, ACTOR);
      expect((await etapa(plan.id, code)).status).toBe("DONE");
    },
  );

  it("bloqueia com obrigatória pendente e devolve contagem e títulos", async () => {
    const plan = await novoProjeto();
    await tarefa(plan.id, { stage: "BACKLOG", title: "Validar API" });
    await tarefa(plan.id, {
      stage: "BACKLOG",
      title: "Executar testes",
      status: "IN_PROGRESS",
    });
    await tarefa(plan.id, { stage: "BACKLOG", status: "DONE" });

    const err = await completeProjectPlanStage(plan.id, "BACKLOG", ACTOR).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(StageGateBlockedError);
    expect(err).toBeInstanceOf(ConflictError);
    expect(err.remainingRequiredTasks.count).toBe(2);
    expect([...err.remainingRequiredTasks.titles].sort()).toEqual([
      "Executar testes",
      "Validar API",
    ]);
    // Nada mudou e nada foi registrado.
    expect((await etapa(plan.id, "BACKLOG")).status).toBe("PENDING");
    expect(
      await prisma.projectPlanStageTransition.count({
        where: { projectPlanId: plan.id },
      }),
    ).toBe(0);
  });

  it("avança com todas as obrigatórias concluídas e registra a transição", async () => {
    const plan = await novoProjeto();
    await tarefa(plan.id, { stage: "BACKLOG", status: "DONE" });
    const result = await completeProjectPlanStage(plan.id, "BACKLOG", ACTOR);
    expect(result).toMatchObject({
      completedCode: "BACKLOG",
      startedCode: "PLANNING",
    });
    const [t] = await listProjectStageTransitions({
      projectPlanId: plan.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });
    expect(t).toMatchObject({
      kind: "FORWARD",
      fromCode: "BACKLOG",
      toCode: "PLANNING",
      reason: null,
    });
  });

  it("não bloqueia: auxiliar, cancelada, de chamado ou de outra etapa", async () => {
    const plan = await novoProjeto();
    await tarefa(plan.id, { stage: "BACKLOG", required: false });
    await tarefa(plan.id, { stage: "BACKLOG", status: "CANCELLED" });
    await tarefa(plan.id, { stage: "BACKLOG", ticket: true });
    await tarefa(plan.id, { stage: "PLANNING" });
    await tarefa(plan.id, { stage: null, required: true });
    await expect(
      completeProjectPlanStage(plan.id, "BACKLOG", ACTOR),
    ).resolves.toMatchObject({ startedCode: "PLANNING" });
    // A obrigatória de PLANNING passa a travar agora que PLANNING é a atual.
    await expect(
      completeProjectPlanStage(plan.id, "PLANNING", ACTOR),
    ).rejects.toBeInstanceOf(StageGateBlockedError);
  });

  it("não pula etapa", async () => {
    const plan = await novoProjeto();
    await expect(
      completeProjectPlanStage(plan.id, "DEVELOPMENT", ACTOR),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("read-model mostra o gate da etapa atual e 'Etapa X de 7'", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "BACKLOG");
    await tarefa(plan.id, { stage: "PLANNING", status: "DONE" });
    await tarefa(plan.id, { stage: "PLANNING" });
    await tarefa(plan.id, { stage: "PLANNING", status: "CANCELLED" });
    await tarefa(plan.id, { stage: "PLANNING", required: false });
    const summary = await getProjectOperationalSummary({
      projectPlanId: plan.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });
    expect(summary!.card.currentStage).toMatchObject({
      code: "PLANNING",
      number: 2,
    });
    expect(summary!.card.stageCount).toBe(7);
    expect(summary!.card.stageGate).toEqual({
      requiredTotal: 3,
      requiredDone: 1,
      requiredOpen: 1,
      // Rodada 4: o que trava, pela MESMA função do backend (sem detalhe
      // por motivo fora de QA/Beta).
      remaining: { count: 1, titles: [expect.any(String)] },
    });
  });
});

describe("retorno de etapa", () => {
  it("exige justificativa — vazia ou só espaços é recusada", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "PLANNING");
    for (const reason of ["", "   "]) {
      await expect(
        revertProjectPlanStage(plan.id, "DEVELOPMENT", reason, ACTOR),
      ).rejects.toBeInstanceOf(BadRequestError);
    }
    expect((await etapa(plan.id, "DEVELOPMENT")).status).toBe("IN_PROGRESS");
  });

  it("volta uma etapa, reabre a anterior e audita motivo, autor e data perdida", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "PLANNING");
    const planningDoneAt = (await etapa(plan.id, "PLANNING")).completedAt;
    const devStartedAt = (await etapa(plan.id, "DEVELOPMENT")).startedAt;

    await expect(
      revertProjectPlanStage(
        plan.id,
        "DEVELOPMENT",
        "revisão do escopo",
        ACTOR,
      ),
    ).resolves.toEqual({ reopenedCode: "PLANNING", resetCode: "DEVELOPMENT" });

    const planning = await etapa(plan.id, "PLANNING");
    const dev = await etapa(plan.id, "DEVELOPMENT");
    expect(planning).toMatchObject({
      status: "IN_PROGRESS",
      completedAt: null,
    });
    expect(dev.status).toBe("PENDING");
    expect(dev.startedAt?.toISOString()).toBe(devStartedAt?.toISOString());

    const row = await prisma.projectPlanStageTransition.findFirstOrThrow({
      where: { projectPlanId: plan.id, kind: "BACKWARD" },
    });
    expect(row).toMatchObject({
      fromCode: "DEVELOPMENT",
      toCode: "PLANNING",
      reason: "revisão do escopo",
      actorId: ACTOR,
      tenantId: TENANT_ID,
      space: SPACE,
    });
    expect(row.reopenedCompletedAt?.toISOString()).toBe(
      planningDoneAt?.toISOString(),
    );
  });

  it("recusa voltar a partir de etapa que não é a atual", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "PLANNING");
    await expect(
      revertProjectPlanStage(plan.id, "QA", "tentativa de pular", ACTOR),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("Garantia → Beta desfaz a janela de garantia, preserva os dias congelados", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "BETA");
    // Configuração de garantia é compartilhada com outras suítes: compara
    // com o snapshot congelado AQUI, não com um número fixo.
    const congelado = (
      await prisma.projectPlan.findUniqueOrThrow({ where: { id: plan.id } })
    ).warrantyDaysSnapshot;
    expect(congelado).not.toBeNull();
    await revertProjectPlanStage(
      plan.id,
      "WARRANTY",
      "bug crítico no beta",
      ACTOR,
    );
    const beta = await etapa(plan.id, "BETA");
    const row = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(beta.status).toBe("IN_PROGRESS");
    expect(
      warrantyWindow({
        betaCompletedAt: beta.completedAt,
        warrantyDaysSnapshot: row.warrantyDaysSnapshot,
        now: new Date(),
      }),
    ).toBeNull();
    expect(row.warrantyDaysSnapshot).toBe(congelado);
  });

  it("projeto concluído: voltar reabre o Encerramento", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "CLOSING");
    await revertProjectPlanStage(
      plan.id,
      "CLOSING",
      "encerrado por engano",
      ACTOR,
    );
    expect((await etapa(plan.id, "CLOSING")).status).toBe("IN_PROGRESS");
    const row = await prisma.projectPlanStageTransition.findFirstOrThrow({
      where: { projectPlanId: plan.id, kind: "BACKWARD" },
    });
    expect(row).toMatchObject({ fromCode: null, toCode: "CLOSING" });
  });

  it("projeto de outro espaço: 404", async () => {
    const outro = await novoProjeto("marketing");
    await expect(
      revertProjectPlanStage(outro.id, "BACKLOG", "qualquer motivo", ACTOR),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("histórico sai do mais recente para o mais antigo", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "PLANNING");
    await revertProjectPlanStage(
      plan.id,
      "DEVELOPMENT",
      "revisão do escopo",
      ACTOR,
    );
    await completeProjectPlanStage(plan.id, "PLANNING", ACTOR);
    const h = await listProjectStageTransitions({
      projectPlanId: plan.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });
    expect(h.map((t) => [t.kind, t.fromCode, t.toCode])).toEqual([
      ["FORWARD", "PLANNING", "DEVELOPMENT"],
      ["BACKWARD", "DEVELOPMENT", "PLANNING"],
      ["FORWARD", "PLANNING", "DEVELOPMENT"],
      ["FORWARD", "BACKLOG", "PLANNING"],
    ]);
  });
});

describe("projeto legado sem etapas", () => {
  async function legado() {
    const plan = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        origin: "MEETING",
        name: `Legado ${randomUUID()}`,
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2026-10-01T00:00:00.000Z"),
      },
    });
    planIds.push(plan.id);
    return plan;
  }

  it("read-model não quebra: sem etapa atual, stageCount 0, tarefas em 'sem etapa'", async () => {
    const plan = await legado();
    await tarefa(plan.id, { stage: null, required: false });
    await tarefa(plan.id, { stage: null, required: false, status: "DONE" });
    const s = await getProjectOperationalSummary({
      projectPlanId: plan.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });
    expect(s!.card).toMatchObject({
      currentStage: null,
      stageCount: 0,
      stageGate: null,
    });
    expect(s!.unstaged.plannedTaskCount).toBe(2);
    expect(s!.progress.progressPercent).toBe(50);
  });

  it("inicializa as 7 etapas pendentes, registra e não inventa etapa para as tarefas", async () => {
    const plan = await legado();
    const antiga = await tarefa(plan.id, { stage: null, required: false });

    await expect(initializeProjectPlanStages(plan.id, ACTOR)).resolves.toEqual({
      stageCount: 7,
    });
    const stages = await prisma.projectPlanStage.findMany({
      where: { projectPlanId: plan.id },
      orderBy: { position: "asc" },
    });
    expect(stages.map((s) => [s.code, s.status])).toEqual(
      ORDEM.map((c) => [c, "PENDING"]),
    );
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: antiga.id } }))
        .projectPlanStageId,
    ).toBeNull();
    const [t] = await listProjectStageTransitions({
      projectPlanId: plan.id,
      tenantId: TENANT_ID,
      space: SPACE,
    });
    expect(t).toMatchObject({
      kind: "INITIALIZE",
      fromCode: null,
      toCode: "BACKLOG",
    });

    // Segundo clique não duplica.
    await expect(
      initializeProjectPlanStages(plan.id, ACTOR),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("projeto novo (com etapas) não é 'inicializável'", async () => {
    const plan = await novoProjeto();
    await expect(
      initializeProjectPlanStages(plan.id, ACTOR),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("classificação manual de tarefa", () => {
  it("coloca na etapa e marca obrigatória — passa a travar o avanço", async () => {
    const plan = await novoProjeto();
    const t = await tarefa(plan.id, { stage: null, required: false });
    const backlog = await etapa(plan.id, "BACKLOG");
    await expect(
      classifyProjectTask(
        {
          projectPlanId: plan.id,
          taskId: t.id,
          projectPlanStageId: backlog.id,
          requiredForStageCompletion: true,
        },
        ACTOR,
      ),
    ).resolves.toEqual({
      projectPlanStageId: backlog.id,
      requiredForStageCompletion: true,
      // Rodada 3: reset ao mudar de "sem etapa" pra "Backlog" — não havia
      // veredito antes (Task nasceu sem etapa), então continua null.
      stageOutcome: null,
    });
    await expect(
      completeProjectPlanStage(plan.id, "BACKLOG", ACTOR),
    ).rejects.toBeInstanceOf(StageGateBlockedError);
  });

  it("sem etapa nunca fica obrigatória", async () => {
    const plan = await novoProjeto();
    const t = await tarefa(plan.id, { stage: "BACKLOG", required: true });
    await expect(
      classifyProjectTask({
        projectPlanId: plan.id,
        taskId: t.id,
        projectPlanStageId: null,
        requiredForStageCompletion: true,
      }),
    ).resolves.toEqual({
      projectPlanStageId: null,
      requiredForStageCompletion: false,
      // Rodada 3: tarefa nasceu em BACKLOG sem veredito (BACKLOG não aceita
      // stageOutcome) — sair da etapa não tinha o que resetar.
      stageOutcome: null,
    });
  });

  it("recusa etapa de outro projeto, tarefa de chamado e tarefa de outro projeto", async () => {
    const plan = await novoProjeto();
    const outro = await novoProjeto();
    const t = await tarefa(plan.id, { stage: null, required: false });
    const etapaAlheia = await etapa(outro.id, "BACKLOG");
    await expect(
      classifyProjectTask({
        projectPlanId: plan.id,
        taskId: t.id,
        projectPlanStageId: etapaAlheia.id,
      }),
    ).rejects.toBeInstanceOf(BadRequestError);

    const deChamado = await tarefa(plan.id, { stage: null, ticket: true });
    await expect(
      classifyProjectTask({
        projectPlanId: plan.id,
        taskId: deChamado.id,
        requiredForStageCompletion: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestError);

    await expect(
      classifyProjectTask({
        projectPlanId: outro.id,
        taskId: t.id,
        requiredForStageCompletion: true,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("createTask: obrigatória só vale dentro de uma etapa", async () => {
    const plan = await novoProjeto();
    const backlog = await etapa(plan.id, "BACKLOG");
    const naEtapa = await createTask(
      {
        title: "Obrigatória na etapa",
        projectPlanId: plan.id,
        projectPlanStageId: backlog.id,
        requiredForStageCompletion: true,
      } as Parameters<typeof createTask>[0],
      undefined,
      SPACE,
    );
    const semEtapa = await createTask(
      {
        title: "Sem etapa",
        projectPlanId: plan.id,
        requiredForStageCompletion: true,
      } as Parameters<typeof createTask>[0],
      undefined,
      SPACE,
    );
    taskIds.push(naEtapa.id, semEtapa.id);
    const rows = await prisma.task.findMany({
      where: { id: { in: [naEtapa.id, semEtapa.id] } },
      select: { id: true, requiredForStageCompletion: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r.requiredForStageCompletion]));
    expect(byId.get(naEtapa.id)).toBe(true);
    expect(byId.get(semEtapa.id)).toBe(false);
  });
});
