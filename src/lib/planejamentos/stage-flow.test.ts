/**
 * Transição de etapas e janela de garantia — regras puras.
 *
 * O caso que mais importa aqui é a garantia NÃO cair no valor atual de
 * configuração: um projeto que já começou a contar garantia não pode ter o
 * prazo remexido depois. É promessa feita ao cliente, não parâmetro.
 */

import { describe, expect, it } from "vitest";
import type { ProjectPlanStageCode } from "@prisma/client";
import {
  STAGE_ORDER,
  currentStage,
  normalizeRevertReason,
  planStageRevert,
  planStageTransition,
  stageGateBlockers,
  stageGateMessage,
  projectAcceptsCorrectionTickets,
  projectCancellationError,
  stagePosition,
  warrantyWindow,
  type StageSnapshot,
} from "./stage-flow";

const NOW = new Date("2026-09-15T12:00:00.000Z");

/** Etapas na ordem do template; `done` diz até onde o projeto avançou. */
function stages(
  done: ProjectPlanStageCode[] = [],
  overrides: Partial<Record<ProjectPlanStageCode, Partial<StageSnapshot>>> = {},
): StageSnapshot[] {
  return STAGE_ORDER.map((code) => ({
    code,
    status: done.includes(code) ? "DONE" : "PENDING",
    completedAt: done.includes(code) ? NOW : null,
    ...overrides[code],
  }));
}

describe("ordem das etapas", () => {
  it("vem do template, não de uma lista paralela", () => {
    expect(STAGE_ORDER).toEqual([
      "BACKLOG",
      "PLANNING",
      "DEVELOPMENT",
      "QA",
      "BETA",
      "WARRANTY",
      "CLOSING",
    ]);
  });

  it("posição é crescente e única", () => {
    const posicoes = STAGE_ORDER.map(stagePosition);
    expect(posicoes).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe("currentStage", () => {
  it("projeto novo está no BACKLOG", () => {
    expect(currentStage(stages())?.code).toBe("BACKLOG");
  });

  it("avança para a primeira etapa não concluída", () => {
    expect(currentStage(stages(["BACKLOG", "PLANNING"]))?.code).toBe(
      "DEVELOPMENT",
    );
  });

  it("etapa DISPENSADA não vira a atual — pula para a seguinte", () => {
    const s = stages(["BACKLOG"], { PLANNING: { status: "SKIPPED" } });
    expect(currentStage(s)?.code).toBe("DEVELOPMENT");
  });

  it("projeto todo concluído devolve a última etapa, não null", () => {
    expect(currentStage(stages([...STAGE_ORDER]))?.code).toBe("CLOSING");
  });

  it("projeto legado sem etapa nenhuma devolve null", () => {
    expect(currentStage([])).toBeNull();
  });
});

describe("planStageTransition", () => {
  it("concluir a etapa atual inicia a seguinte", () => {
    const r = planStageTransition(stages(["BACKLOG"]), "PLANNING");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.completeCode).toBe("PLANNING");
    expect(r.plan.startCode).toBe("DEVELOPMENT");
    expect(r.plan.startsWarranty).toBe(false);
  });

  it("concluir o BETA é o que dispara a garantia", () => {
    const r = planStageTransition(
      stages(["BACKLOG", "PLANNING", "DEVELOPMENT", "QA"]),
      "BETA",
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.startsWarranty).toBe(true);
    expect(r.plan.startCode).toBe("WARRANTY");
  });

  it("pular etapa é recusado — atravessar QA em silêncio esconderia o dado", () => {
    const r = planStageTransition(stages(["BACKLOG"]), "BETA");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toBe("OUT_OF_ORDER");
  });

  it("etapa já concluída não conclui de novo", () => {
    const r = planStageTransition(stages(["BACKLOG"]), "BACKLOG");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toBe("ALREADY_DONE");
  });

  it("etapa inexistente no projeto é recusada", () => {
    const r = planStageTransition([], "BETA");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toBe("STAGE_NOT_FOUND");
  });

  it("concluir a última etapa não tenta iniciar nada depois", () => {
    const r = planStageTransition(
      stages(STAGE_ORDER.slice(0, -1) as ProjectPlanStageCode[]),
      "CLOSING",
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.startCode).toBeNull();
  });

  it("com etapa dispensada no meio, a próxima pula ela", () => {
    const s = stages(["BACKLOG", "PLANNING", "DEVELOPMENT"], {
      QA: { status: "SKIPPED" },
    });
    const r = planStageTransition(s, "BETA");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.startCode).toBe("WARRANTY");
  });
});

describe("warrantyWindow", () => {
  const betaFim = new Date("2026-09-01T00:00:00.000Z");

  it("30 dias a partir da conclusão do Beta", () => {
    const w = warrantyWindow({
      betaCompletedAt: betaFim,
      warrantyDaysSnapshot: 30,
      now: NOW,
    });
    expect(w?.startAt).toEqual(betaFim);
    expect(w?.endAt.toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(w?.active).toBe(true);
  });

  it("dias restantes contam a partir de agora", () => {
    const w = warrantyWindow({
      betaCompletedAt: betaFim,
      warrantyDaysSnapshot: 30,
      now: NOW, // 15/09 → faltam 16 dias até 01/10
    });
    expect(w?.daysRemaining).toBe(16);
  });

  it("vencida: inativa e zero dias, nunca negativo", () => {
    const w = warrantyWindow({
      betaCompletedAt: new Date("2026-01-01T00:00:00.000Z"),
      warrantyDaysSnapshot: 30,
      now: NOW,
    });
    expect(w?.active).toBe(false);
    expect(w?.daysRemaining).toBe(0);
  });

  it("Beta não concluído: não existe garantia", () => {
    expect(
      warrantyWindow({
        betaCompletedAt: null,
        warrantyDaysSnapshot: 30,
        now: NOW,
      }),
    ).toBeNull();
  });

  it("sem snapshot de dias: não existe garantia — nunca 'prazo indefinido'", () => {
    expect(
      warrantyWindow({
        betaCompletedAt: betaFim,
        warrantyDaysSnapshot: null,
        now: NOW,
      }),
    ).toBeNull();
  });

  it("usa o SNAPSHOT, não a configuração atual — 60 dias congelados valem 60", () => {
    const w = warrantyWindow({
      betaCompletedAt: betaFim,
      warrantyDaysSnapshot: 60,
      now: NOW,
    });
    expect(w?.endAt.toISOString()).toBe("2026-10-31T00:00:00.000Z");
  });
});

describe("projeto elegível a chamado de correção", () => {
  it("em BETA: elegível", () => {
    const r = projectAcceptsCorrectionTickets({
      stages: stages(["BACKLOG", "PLANNING", "DEVELOPMENT", "QA"]),
      warrantyDaysSnapshot: null,
      now: NOW,
    });
    expect(r).toEqual({ eligible: true, reason: "BETA" });
  });

  it("garantia ATIVA: elegível", () => {
    const s = stages(["BACKLOG", "PLANNING", "DEVELOPMENT", "QA", "BETA"], {
      BETA: {
        status: "DONE",
        completedAt: new Date("2026-09-10T00:00:00.000Z"),
      },
    });
    const r = projectAcceptsCorrectionTickets({
      stages: s,
      warrantyDaysSnapshot: 30,
      now: NOW,
    });
    expect(r).toEqual({ eligible: true, reason: "WARRANTY" });
  });

  it("garantia VENCIDA: não elegível", () => {
    const s = stages(["BACKLOG", "PLANNING", "DEVELOPMENT", "QA", "BETA"], {
      BETA: {
        status: "DONE",
        completedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    const r = projectAcceptsCorrectionTickets({
      stages: s,
      warrantyDaysSnapshot: 30,
      now: NOW,
    });
    expect(r.eligible).toBe(false);
  });

  it.each(["BACKLOG", "PLANNING", "DEVELOPMENT", "QA"] as const)(
    "em %s: NÃO elegível — o que nem foi entregue não tem correção de garantia",
    (code) => {
      const done = STAGE_ORDER.slice(
        0,
        stagePosition(code),
      ) as ProjectPlanStageCode[];
      const r = projectAcceptsCorrectionTickets({
        stages: stages(done),
        warrantyDaysSnapshot: 30,
        now: NOW,
      });
      expect(r.eligible).toBe(false);
    },
  );

  it("projeto encerrado fora da garantia: não elegível", () => {
    const s = stages([...STAGE_ORDER], {
      BETA: {
        status: "DONE",
        completedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    const r = projectAcceptsCorrectionTickets({
      stages: s,
      warrantyDaysSnapshot: 30,
      now: NOW,
    });
    expect(r.eligible).toBe(false);
  });

  it("projeto legado sem etapas: não elegível, sem explodir", () => {
    const r = projectAcceptsCorrectionTickets({
      stages: [],
      warrantyDaysSnapshot: null,
      now: NOW,
    });
    expect(r.eligible).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Fase C2.2 — retorno de etapa e gate
// ---------------------------------------------------------------------------

describe("planStageRevert", () => {
  it("volta só para a etapa imediatamente anterior", () => {
    const r = planStageRevert(stages(["BACKLOG", "PLANNING"]), "DEVELOPMENT");
    expect(r).toEqual({
      ok: true,
      plan: {
        reopenCode: "PLANNING",
        resetCode: "DEVELOPMENT",
        fromCompleted: false,
      },
    });
  });

  it("recusa etapa que não é a atual (não pula para trás)", () => {
    expect(planStageRevert(stages(["BACKLOG", "PLANNING"]), "QA")).toEqual({
      ok: false,
      error: "OUT_OF_ORDER",
    });
  });

  it("primeira etapa não tem para onde voltar; sem etapas também não", () => {
    expect(planStageRevert(stages([]), "BACKLOG")).toEqual({
      ok: false,
      error: "NO_PREVIOUS",
    });
    expect(planStageRevert([], "BACKLOG")).toEqual({
      ok: false,
      error: "NO_STAGES",
    });
  });

  it("projeto concluído reabre a última etapa concluída", () => {
    const all = stages([...STAGE_ORDER]);
    expect(planStageRevert(all, "CLOSING")).toEqual({
      ok: true,
      plan: { reopenCode: "CLOSING", resetCode: null, fromCompleted: true },
    });
    const semEncerramento = stages(
      ["BACKLOG", "PLANNING", "DEVELOPMENT", "QA", "BETA", "WARRANTY"],
      { CLOSING: { status: "SKIPPED" } },
    );
    expect(planStageRevert(semEncerramento, "CLOSING")).toMatchObject({
      ok: true,
      plan: { reopenCode: "WARRANTY", resetCode: null },
    });
  });
});

describe("justificativa do retorno", () => {
  it("vazia, só espaços ou curta demais é recusada", () => {
    expect(normalizeRevertReason("")).toBeNull();
    expect(normalizeRevertReason("   ")).toBeNull();
    expect(normalizeRevertReason("ok")).toBeNull();
    expect(normalizeRevertReason(undefined)).toBeNull();
    expect(normalizeRevertReason("  revisão do escopo ")).toBe(
      "revisão do escopo",
    );
  });
});

describe("stageGateBlockers", () => {
  const base = { ticketId: null, requiredForStageCompletion: true };
  it("só obrigatória planejada e aberta bloqueia", () => {
    const blockers = stageGateBlockers(
      [
        { ...base, title: "Validar API", status: "TODO" },
        { ...base, title: "Executar testes", status: "IN_PROGRESS" },
        { ...base, title: "Pronta", status: "DONE" },
        { ...base, title: "Cancelada", status: "CANCELLED" },
        {
          ...base,
          title: "Auxiliar",
          status: "TODO",
          requiredForStageCompletion: false,
        },
        { ...base, title: "Do chamado", status: "TODO", ticketId: "tk1" },
      ],
      ["DONE"],
    );
    expect(blockers.map((b) => b.title)).toEqual([
      "Validar API",
      "Executar testes",
    ]);
  });

  it("mensagem no singular e no plural", () => {
    expect(stageGateMessage(1)).toContain("falta 1 tarefa obrigatória");
    expect(stageGateMessage(2)).toContain("faltam 2 tarefas obrigatórias");
  });
});

describe("cancelamento do projeto", () => {
  const emBeta = stages(["BACKLOG", "PLANNING", "DEVELOPMENT", "QA"]);
  const concluido = stages(STAGE_ORDER as ProjectPlanStageCode[]);

  it("cancelar: projeto em andamento sim; concluído ou já cancelado não", () => {
    expect(
      projectCancellationError("CANCEL", { cancelled: false, stages: emBeta }),
    ).toBeNull();
    expect(
      projectCancellationError("CANCEL", {
        cancelled: false,
        stages: concluido,
      }),
    ).toMatch(/concluído/);
    expect(
      projectCancellationError("CANCEL", { cancelled: true, stages: emBeta }),
    ).toMatch(/já está cancelado/);
    // Legado sem etapas também pode ser cancelado.
    expect(
      projectCancellationError("CANCEL", { cancelled: false, stages: [] }),
    ).toBeNull();
  });

  it("reativar e excluir só existem para projeto cancelado", () => {
    for (const action of ["REACTIVATE", "DELETE"] as const) {
      expect(
        projectCancellationError(action, { cancelled: true, stages: emBeta }),
      ).toBeNull();
      expect(
        projectCancellationError(action, { cancelled: false, stages: emBeta }),
      ).not.toBeNull();
    }
  });

  it("projeto cancelado não aceita chamado de correção, mesmo em Beta", () => {
    expect(
      projectAcceptsCorrectionTickets({
        stages: emBeta,
        warrantyDaysSnapshot: null,
        now: NOW,
        cancelled: true,
      }),
    ).toEqual({ eligible: false, reason: null });
  });
});
