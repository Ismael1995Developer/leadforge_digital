import { describe, expect, it } from "vitest";
import type { JornadaDTO } from "@backend/lib/jornada/types";
import {
  foldTaskActivity,
  foldTicketGroups,
  projectAliveInPeriod,
  projectCompletedAt,
  projectHoursBudget,
  sumHoursBudgets,
  summarizeJornada,
  ticketSlaState,
  type TicketGroupInput,
} from "./indicators";

const NOW = new Date("2026-09-15T12:00:00.000Z");
const h = (iso: string) => new Date(iso);

describe("ticketSlaState", () => {
  it("triado até o prazo = dentro; depois = fora", () => {
    const due = h("2026-09-10T12:00:00.000Z");
    expect(
      ticketSlaState(
        { status: "IN_PROGRESS", triageDueAt: due, triagedAt: due },
        NOW,
      ),
    ).toBe("WITHIN");
    expect(
      ticketSlaState(
        {
          status: "IN_PROGRESS",
          triageDueAt: due,
          triagedAt: h("2026-09-10T12:00:01.000Z"),
        },
        NOW,
      ),
    ).toBe("OUTSIDE");
  });

  it("sem triagem: vencido só se o chamado ainda está ativo", () => {
    const venceu = h("2026-09-14T00:00:00.000Z");
    expect(
      ticketSlaState(
        { status: "OPEN", triageDueAt: venceu, triagedAt: null },
        NOW,
      ),
    ).toBe("OVERDUE");
    expect(
      ticketSlaState(
        { status: "CANCELLED", triageDueAt: venceu, triagedAt: null },
        NOW,
      ),
    ).toBe("NO_SLA");
    expect(
      ticketSlaState(
        {
          status: "OPEN",
          triageDueAt: h("2026-09-16T00:00:00.000Z"),
          triagedAt: null,
        },
        NOW,
      ),
    ).toBe("PENDING");
  });

  it("chamado antigo sem prazo registrado nunca vira 'fora do SLA'", () => {
    expect(
      ticketSlaState(
        {
          status: "OPEN",
          triageDueAt: null,
          triagedAt: h("2026-09-01T00:00:00Z"),
        },
        NOW,
      ),
    ).toBe("NO_SLA");
  });
});

function g(over: Partial<TicketGroupInput> & { n: number }): TicketGroupInput {
  return {
    status: "OPEN",
    priority: "MEDIUM",
    category: null,
    workKind: null,
    billingKind: "PENDING",
    projectPlanId: null,
    ...over,
    _count: { _all: over.n },
  };
}

describe("foldTicketGroups", () => {
  const labels = {
    projectName: (id: string) => ({ p1: "Portal B2B" })[id],
    categoryLabel: (v: string) => ({ "site-b2b": "Site B2B" })[v] ?? v,
  };

  it("totais: concluído = resolvido + fechado; cancelado à parte; aberto é o resto", () => {
    const r = foldTicketGroups(
      [
        g({ status: "OPEN", n: 2 }),
        g({ status: "WAITING", n: 1 }),
        g({ status: "RESOLVED", n: 3 }),
        g({ status: "CLOSED", n: 1 }),
        g({ status: "CANCELLED", n: 2 }),
      ],
      labels,
    );
    expect(r.totals).toEqual({
      created: 9,
      concluded: 4,
      cancelled: 2,
      open: 3,
    });
    expect(r.byStatus.map((s) => [s.key, s.count])).toEqual([
      ["OPEN", 2],
      ["WAITING", 1],
      ["RESOLVED", 3],
      ["CLOSED", 1],
      ["CANCELLED", 2],
    ]);
  });

  it("classificação: faturável, bug Beta, bug garantia e melhoria nunca se confundem", () => {
    const r = foldTicketGroups(
      [
        g({
          workKind: "BUG",
          billingKind: "NON_BILLABLE_PROJECT",
          projectPlanId: "p1",
          n: 3,
        }),
        g({
          workKind: "BUG",
          billingKind: "NON_BILLABLE_WARRANTY",
          projectPlanId: "p1",
          n: 2,
        }),
        g({
          workKind: "IMPROVEMENT",
          billingKind: "BILLABLE",
          projectPlanId: "p1",
          n: 4,
        }),
        g({ workKind: null, billingKind: "BILLABLE", n: 1 }),
        g({ workKind: null, billingKind: "NON_BILLABLE_OTHER", n: 1 }),
        g({ workKind: null, billingKind: "PENDING", n: 5 }),
      ],
      labels,
    );
    expect(r.classification).toEqual({
      billable: 5,
      betaBugs: 3,
      warrantyBugs: 2,
      improvements: 4,
      nonBillableOther: 1,
      pendingBilling: 5,
    });
    expect(r.byWorkKind).toEqual([
      { key: "BUG", label: "Bug", count: 5 },
      { key: "IMPROVEMENT", label: "Melhoria", count: 4 },
      { key: null, label: "Não classificado", count: 7 },
    ]);
    expect(r.byProject[0]).toEqual({
      key: "p1",
      label: "Portal B2B",
      count: 9,
    });
    expect(r.byProject[1]).toEqual({
      key: null,
      label: "Sem projeto",
      count: 7,
    });
    expect(r.byBillingKind[0]).toMatchObject({ key: "BILLABLE", count: 5 });
  });

  it("categoria usa o rótulo do formulário; prioridade do urgente para o baixo", () => {
    const r = foldTicketGroups(
      [
        g({ category: "site-b2b", priority: "LOW", n: 1 }),
        g({ category: "site-b2b", priority: "URGENT", n: 2 }),
        g({ category: "", priority: "URGENT", n: 1 }),
      ],
      labels,
    );
    expect(r.byCategory).toEqual([
      { key: "site-b2b", label: "Site B2B", count: 3 },
      { key: null, label: "Sem categoria", count: 1 },
    ]);
    expect(r.byPriority.map((p) => p.key)).toEqual(["URGENT", "LOW"]);
  });

  it("sem chamados: tudo zero, sem cortes", () => {
    const r = foldTicketGroups([], labels);
    expect(r.totals).toEqual({
      created: 0,
      concluded: 0,
      cancelled: 0,
      open: 0,
    });
    expect(r.byStatus).toEqual([]);
  });
});

describe("foldTaskActivity", () => {
  const labels = {
    userName: (id: string) => ({ u1: "Ana" })[id as "u1"],
    projectName: (id: string) => ({ p1: "Portal" })[id as "p1"],
  };

  it("soma na mesma linha os indicadores que vêm de consultas diferentes", () => {
    const r = foldTaskActivity(
      [
        // criadas no período
        { assigneeId: "u1", projectPlanId: "p1", created: 1 },
        // concluídas no período (uma criada antes) + estimativa delas
        {
          assigneeId: "u1",
          projectPlanId: "p1",
          done: 2,
          estimatedSeconds: 2 * 3600,
        },
        // em aberto hoje
        { assigneeId: "u1", projectPlanId: null, pending: 3 },
        // apontado no período
        { assigneeId: "u1", projectPlanId: "p1", trackedSeconds: 1800 },
        { assigneeId: null, projectPlanId: "p1", trackedSeconds: 600 },
      ],
      [],
      labels,
    );
    expect(r.byAssignee).toEqual([
      {
        key: "u1",
        label: "Ana",
        total: 1,
        done: 2,
        pending: 3,
        estimatedSeconds: 2 * 3600,
        trackedSeconds: 1800,
      },
      {
        key: null,
        label: "Sem responsável",
        total: 0,
        done: 0,
        pending: 0,
        estimatedSeconds: 0,
        trackedSeconds: 600,
      },
    ]);
    // "Sem projeto" só tem pendentes: fica fora do gráfico criadas × concluídas.
    expect(
      r.byProject.map((p) => [p.label, p.total, p.done, p.pending]),
    ).toEqual([["Portal", 1, 2, 0]]);
  });

  it("linha sem nenhum movimento não aparece; nome removido vira rótulo fixo", () => {
    const r = foldTaskActivity(
      [
        { assigneeId: "sumiu", projectPlanId: "p2", created: 1 },
        { assigneeId: "u1", projectPlanId: "p1", trackedSeconds: 0 },
      ],
      [],
      labels,
    );
    expect(r.byAssignee.map((a) => a.label)).toEqual(["Usuário removido"]);
    expect(r.byProject.map((p) => p.label)).toEqual(["Projeto removido"]);
  });

  it("por status vem do conjunto com movimento no período", () => {
    const r = foldTaskActivity(
      [],
      [
        { status: "DONE", _count: { _all: 2 } },
        { status: "TODO", _count: { _all: 5 } },
      ],
      labels,
    );
    expect(r.byStatus.map((s) => [s.key, s.count])).toEqual([
      ["TODO", 5],
      ["DONE", 2],
    ]);
  });
});

describe("horas do projeto (pronto para a Fase D)", () => {
  it("autorizado = baseline + adicional aprovado; hoje o adicional é 0", () => {
    expect(
      projectHoursBudget({ baselineMinutes: 600, executedSeconds: 660 * 60 }),
    ).toEqual({
      baselineMinutes: 600,
      approvedAdditionalMinutes: 0,
      authorizedMinutes: 600,
      executedMinutes: 660,
      deviationMinutes: 60,
      deviationPercent: 10,
    });
  });

  it("Fase D poderá informar adicional sem mudar o formato", () => {
    const b = projectHoursBudget({
      baselineMinutes: 600,
      executedSeconds: 660 * 60,
      approvedAdditionalMinutes: 120,
    });
    expect(b.authorizedMinutes).toBe(720);
    expect(b.deviationMinutes).toBe(-60);
  });

  it("sem baseline não divide por zero; soma dos projetos recalcula o desvio", () => {
    expect(
      projectHoursBudget({ baselineMinutes: 0, executedSeconds: 60 })
        .deviationPercent,
    ).toBeNull();
    const total = sumHoursBudgets([
      projectHoursBudget({ baselineMinutes: 100, executedSeconds: 50 * 60 }),
      projectHoursBudget({ baselineMinutes: 100, executedSeconds: 250 * 60 }),
    ]);
    expect(total).toMatchObject({
      authorizedMinutes: 200,
      executedMinutes: 300,
      deviationMinutes: 100,
      deviationPercent: 50,
    });
  });

  it("conclusão só quando todas as etapas fecharam; vale a última data", () => {
    expect(
      projectCompletedAt([
        { status: "DONE", completedAt: "2026-08-01T10:00:00.000Z" },
        { status: "SKIPPED", completedAt: null },
        { status: "DONE", completedAt: "2026-09-02T10:00:00.000Z" },
      ]),
    ).toBe("2026-09-02T10:00:00.000Z");
    expect(
      projectCompletedAt([
        { status: "DONE", completedAt: "2026-08-01T10:00:00.000Z" },
        { status: "IN_PROGRESS", completedAt: null },
      ]),
    ).toBeNull();
  });

  it("existiu no período: criado antes do fim e não concluído antes do início", () => {
    const bounds = {
      gte: h("2026-09-01T03:00:00.000Z"),
      lt: h("2026-10-01T03:00:00.000Z"),
    };
    expect(
      projectAliveInPeriod(
        { createdAt: h("2026-01-01T00:00:00Z"), completedAt: null },
        bounds,
      ),
    ).toBe(true);
    expect(
      projectAliveInPeriod(
        { createdAt: h("2026-10-02T00:00:00Z"), completedAt: null },
        bounds,
      ),
    ).toBe(false);
    expect(
      projectAliveInPeriod(
        {
          createdAt: h("2026-01-01T00:00:00Z"),
          completedAt: "2026-08-31T12:00:00Z",
        },
        bounds,
      ),
    ).toBe(false);
    expect(
      projectAliveInPeriod(
        {
          createdAt: h("2026-01-01T00:00:00Z"),
          completedAt: "2026-09-10T12:00:00Z",
        },
        bounds,
      ),
    ).toBe(true);
  });
});

function jornada(over: Partial<JornadaDTO> = {}): JornadaDTO {
  return {
    from: "2026-09-01",
    to: "2026-09-30",
    totalSeconds: 0,
    humanSeconds: 0,
    humanRegularSeconds: 0,
    humanOvertimeSeconds: 0,
    humanUnclassifiedSeconds: 0,
    assistedSeconds: 0,
    estimatedSeconds: 0,
    byExecutor: [],
    byUser: [],
    byDay: [],
    byTask: [],
    sessions: [],
    taskCount: 0,
    sessionCount: 0,
    daysWithWork: 0,
    weeklyTargetMinutes: null,
    workedWeekMinutes: 0,
    remainingMinutes: null,
    completionPercent: null,
    overtimeAgainstWeeklyTargetMinutes: null,
    targetStatus: "NO_TARGET",
    ...over,
  } as JornadaDTO;
}

describe("summarizeJornada", () => {
  it("separa humano/extras/IA/sistema/monitoramento sem somar nada duas vezes", () => {
    const ind = summarizeJornada(
      jornada({
        totalSeconds: 10 * 3600,
        humanSeconds: 6 * 3600,
        humanRegularSeconds: 5 * 3600,
        humanOvertimeSeconds: 3600,
        assistedSeconds: 4 * 3600,
        byExecutor: [
          { executor: "HUMAN", seconds: 6 * 3600, sessions: 3 },
          { executor: "AI", seconds: 2 * 3600, sessions: 1 },
          { executor: "SYSTEM", seconds: 3600, sessions: 1 },
          { executor: "MONITORING", seconds: 3600, sessions: 1 },
        ],
        byUser: [
          {
            userId: "u1",
            name: "Ana",
            totalSeconds: 4 * 3600,
            regularSeconds: 4 * 3600,
            overtimeSeconds: 0,
            unclassifiedSeconds: 0,
            taskCount: 2,
            sessionCount: 2,
          },
          {
            userId: "u2",
            name: "Bia",
            totalSeconds: 2 * 3600,
            regularSeconds: 3600,
            overtimeSeconds: 3600,
            unclassifiedSeconds: 0,
            taskCount: 1,
            sessionCount: 1,
          },
        ] as JornadaDTO["byUser"],
        daysWithWork: 3,
      }),
    );
    expect(ind).toMatchObject({
      humanSeconds: 6 * 3600,
      regularSeconds: 5 * 3600,
      overtimeSeconds: 3600,
      aiSeconds: 2 * 3600,
      systemSeconds: 3600,
      monitoringSeconds: 3600,
      totalSeconds: 10 * 3600,
      avgHumanPerWorkedDaySeconds: 2 * 3600,
      avgHumanPerCollaboratorSeconds: 3 * 3600,
    });
    expect(ind.byExecutor[0].label).toBe("Humano");
    expect(ind.byUser.map((u) => u.name)).toEqual(["Ana", "Bia"]);
  });

  it("período trimestral agrupa os dias em semanas; ano em meses", () => {
    const tri = summarizeJornada(
      jornada({
        from: "2026-07-01",
        to: "2026-09-30",
        byDay: [
          {
            date: "2026-09-14",
            day: 14,
            humanSeconds: 100,
            assistedSeconds: 10,
            totalSeconds: 110,
          },
          {
            date: "2026-09-18",
            day: 18,
            humanSeconds: 50,
            assistedSeconds: 0,
            totalSeconds: 50,
          },
        ],
      }),
    );
    expect(tri.granularity).toBe("week");
    expect(tri.byBucket.find((b) => b.key === "2026-09-14")).toMatchObject({
      humanSeconds: 150,
      assistedSeconds: 10,
      totalSeconds: 160,
    });

    const ano = summarizeJornada(
      jornada({
        from: "2026-01-01",
        to: "2026-12-31",
        byDay: [
          {
            date: "2026-03-02",
            day: 2,
            humanSeconds: 60,
            assistedSeconds: 0,
            totalSeconds: 60,
          },
          {
            date: "2026-03-31",
            day: 31,
            humanSeconds: 40,
            assistedSeconds: 0,
            totalSeconds: 40,
          },
        ],
      }),
    );
    expect(ano.byBucket).toHaveLength(12);
    expect(ano.byBucket[2]).toMatchObject({ label: "Mar", humanSeconds: 100 });
  });

  it("sem apontamento: médias nulas (nunca dividem por zero)", () => {
    const ind = summarizeJornada(jornada());
    expect(ind.avgHumanPerWorkedDaySeconds).toBeNull();
    expect(ind.avgHumanPerCollaboratorSeconds).toBeNull();
  });
});
