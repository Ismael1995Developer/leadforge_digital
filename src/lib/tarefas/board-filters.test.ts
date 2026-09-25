import { describe, it, expect } from "vitest";
import {
  applyTaskFilters,
  countActiveFilters,
  decodeBoardStateFromParams,
  encodeBoardStateToParams,
  isCompletedOlderThan,
  isDueThisWeek,
  isDueToday,
  isTaskOverdue,
  checklistProgress,
  sortTasks,
} from "./board-filters";
import { EMPTY_BOARD_FILTERS, type Priority, type TaskDTO } from "./types";

/** Fábrica de TaskDTO mínima, só com o necessário pros testes (evita repetir
 *  o objeto inteiro do Prisma em cada caso). */
function makeTask(overrides: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id: overrides.id ?? "task_1",
    tenantId: "leadforge",
    space: "myfamily",
    title: "Tarefa",
    description: null,
    clientId: null,
    status: "TODO",
    priority: "MEDIUM",
    dueDate: null,
    nextAction: null,
    nextActionAt: null,
    checklist: [],
    tags: [],
    estimatedMinutes: null,
    trackedSeconds: 0,
    isCritical: false,
    position: 0,
    assigneeId: null,
    teamRoleId: null,
    dependsOnId: null,
    slaHours: null,
    approvalType: "NONE",
    contractId: null,
    proposalId: null,
    dealId: null,
    ticketId: null,
    type: "TASK",
    contactId: null,
    outcome: null,
    completionReport: null,
    followUpResult: null,
    recurrence: null,
    recurrenceBaseDate: null,
    remindBeforeMinutes: null,
    createdById: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
    completedAt: null,
    startedAt: null,
    category: null,
    departamento: null,
    projectName: null,
    projectPlanId: null,
    projectPlanStageId: null,
    requiredForStageCompletion: false,
    stageOutcome: null,
    retestOfTaskId: null,
    complexity: null,
    meetingId: null,
    workContext: null,
    ...overrides,
  };
}

const TODAY = new Date(2026, 6, 15); // 15/jul/2026 (mês 0-indexado), meio-dia evitado de propósito

function isoDate(y: number, m: number, d: number): string {
  return new Date(Date.UTC(y, m - 1, d)).toISOString();
}

describe("isTaskOverdue / isDueToday / isDueThisWeek", () => {
  it("tarefa sem prazo nunca está atrasada, vencendo hoje ou na semana", () => {
    const t = makeTask({ dueDate: null });
    expect(isTaskOverdue(t, TODAY)).toBe(false);
    expect(isDueToday(t, TODAY)).toBe(false);
    expect(isDueThisWeek(t, TODAY)).toBe(false);
  });

  it("prazo ontem está atrasado", () => {
    const t = makeTask({ dueDate: isoDate(2026, 7, 14) });
    expect(isTaskOverdue(t, TODAY)).toBe(true);
  });

  it("prazo hoje não está atrasado e conta como 'vence hoje'", () => {
    const t = makeTask({ dueDate: isoDate(2026, 7, 15) });
    expect(isTaskOverdue(t, TODAY)).toBe(false);
    expect(isDueToday(t, TODAY)).toBe(true);
  });

  it("prazo em 3 dias conta como 'vence esta semana' mas não hoje", () => {
    const t = makeTask({ dueDate: isoDate(2026, 7, 18) });
    expect(isDueToday(t, TODAY)).toBe(false);
    expect(isDueThisWeek(t, TODAY)).toBe(true);
  });

  it("prazo em 10 dias não conta como 'vence esta semana'", () => {
    const t = makeTask({ dueDate: isoDate(2026, 7, 25) });
    expect(isDueThisWeek(t, TODAY)).toBe(false);
  });
});

describe("checklistProgress", () => {
  it("checklist vazio não é 'completo'", () => {
    expect(checklistProgress(makeTask({ checklist: [] }))).toEqual({
      done: 0,
      total: 0,
      complete: false,
    });
  });

  it("completo só quando todos os itens estão concluídos", () => {
    const parcial = makeTask({
      checklist: [
        { text: "a", done: true },
        { text: "b", done: false },
      ],
    });
    expect(checklistProgress(parcial)).toEqual({
      done: 1,
      total: 2,
      complete: false,
    });

    const completo = makeTask({
      checklist: [
        { text: "a", done: true },
        { text: "b", done: true },
      ],
    });
    expect(checklistProgress(completo)).toEqual({
      done: 2,
      total: 2,
      complete: true,
    });
  });
});

describe("isCompletedOlderThan", () => {
  it("usa completedAt quando presente", () => {
    const t = makeTask({ completedAt: isoDate(2026, 6, 1) });
    expect(isCompletedOlderThan(t, 30, TODAY)).toBe(true);
    expect(isCompletedOlderThan(t, 60, TODAY)).toBe(false);
  });

  it("cai para updatedAt quando completedAt é null (tarefa concluída antes do campo existir)", () => {
    const t = makeTask({
      completedAt: null,
      updatedAt: isoDate(2026, 5, 1),
    });
    expect(isCompletedOlderThan(t, 30, TODAY)).toBe(true);
  });
});

describe("applyTaskFilters", () => {
  const tasks = [
    makeTask({ id: "t1", priority: "URGENT", assigneeId: "u1", tags: ["bug"] }),
    makeTask({
      id: "t2",
      priority: "LOW",
      assigneeId: "u2",
      tags: ["feature"],
    }),
    makeTask({
      id: "t3",
      priority: "MEDIUM",
      dueDate: isoDate(2026, 7, 14), // ontem = atrasada
      checklist: [{ text: "x", done: false }],
    }),
    makeTask({
      id: "t4",
      dueDate: null,
      checklist: [
        { text: "x", done: true },
        { text: "y", done: true },
      ],
    }),
  ];

  it("sem filtros ativos retorna tudo", () => {
    expect(applyTaskFilters(tasks, EMPTY_BOARD_FILTERS)).toHaveLength(4);
  });

  it("filtra por prioridade (múltiplas selecionadas = OR)", () => {
    const result = applyTaskFilters(tasks, {
      ...EMPTY_BOARD_FILTERS,
      priority: ["URGENT", "LOW"],
    });
    expect(result.map((t) => t.id).sort()).toEqual(["t1", "t2"]);
  });

  it("filtra por responsável", () => {
    const result = applyTaskFilters(tasks, {
      ...EMPTY_BOARD_FILTERS,
      assigneeId: ["u1"],
    });
    expect(result.map((t) => t.id)).toEqual(["t1"]);
  });

  it("filtra por etiqueta", () => {
    const result = applyTaskFilters(tasks, {
      ...EMPTY_BOARD_FILTERS,
      tags: ["bug"],
    });
    expect(result.map((t) => t.id)).toEqual(["t1"]);
  });

  it("filtra tarefas sem prazo", () => {
    const result = applyTaskFilters(tasks, {
      ...EMPTY_BOARD_FILTERS,
      noDueDate: true,
    });
    expect(result.map((t) => t.id).sort()).toEqual(["t1", "t2", "t4"]);
  });

  it("filtra checklist pendente vs. concluído", () => {
    const pending = applyTaskFilters(tasks, {
      ...EMPTY_BOARD_FILTERS,
      checklistPending: true,
    });
    expect(pending.map((t) => t.id)).toEqual(["t3"]);

    const done = applyTaskFilters(tasks, {
      ...EMPTY_BOARD_FILTERS,
      checklistDone: true,
    });
    expect(done.map((t) => t.id)).toEqual(["t4"]);
  });

  it("filtra tarefas com checklist (qualquer estado)", () => {
    const result = applyTaskFilters(tasks, {
      ...EMPTY_BOARD_FILTERS,
      hasChecklist: true,
    });
    expect(result.map((t) => t.id).sort()).toEqual(["t3", "t4"]);
  });

  it("filtra somente tarefas com vínculo real de projeto", () => {
    const withProject = makeTask({ id: "project", projectPlanId: "plan-1" });
    const legacyNameOnly = makeTask({
      id: "legacy",
      projectName: "Texto legado sem vínculo",
    });
    const result = applyTaskFilters([...tasks, withProject, legacyNameOnly], {
      ...EMPTY_BOARD_FILTERS,
      hasProject: true,
    });
    expect(result.map((t) => t.id)).toEqual(["project"]);
  });

  it("combina múltiplos filtros com AND", () => {
    const result = applyTaskFilters(tasks, {
      ...EMPTY_BOARD_FILTERS,
      priority: ["URGENT"],
      tags: ["bug"],
    });
    expect(result.map((t) => t.id)).toEqual(["t1"]);

    const empty = applyTaskFilters(tasks, {
      ...EMPTY_BOARD_FILTERS,
      priority: ["URGENT"],
      tags: ["feature"], // t1 não tem essa tag → nenhum resultado
    });
    expect(empty).toHaveLength(0);
  });

  it("intervalo de data de vencimento exige que a tarefa tenha prazo", () => {
    const result = applyTaskFilters(tasks, {
      ...EMPTY_BOARD_FILTERS,
      dueFrom: "2026-07-01",
      dueTo: "2026-07-31",
    });
    expect(result.map((t) => t.id)).toEqual(["t3"]);
  });
});

describe("countActiveFilters", () => {
  it("zero quando nenhum filtro está ativo", () => {
    expect(countActiveFilters(EMPTY_BOARD_FILTERS)).toBe(0);
  });

  it("conta uma dimensão por vez, não por valor selecionado", () => {
    expect(
      countActiveFilters({
        ...EMPTY_BOARD_FILTERS,
        priority: ["LOW", "HIGH", "URGENT"],
      }),
    ).toBe(1);
  });

  it("soma dimensões diferentes", () => {
    expect(
      countActiveFilters({
        ...EMPTY_BOARD_FILTERS,
        priority: ["LOW"],
        overdue: true,
        hasChecklist: true,
        hasProject: true,
      }),
    ).toBe(4);
  });
});

describe("sortTasks", () => {
  const a = makeTask({
    id: "a",
    title: "Banana",
    priority: "LOW",
    dueDate: isoDate(2026, 8, 1),
    createdAt: isoDate(2026, 1, 1),
    updatedAt: isoDate(2026, 1, 10),
    assigneeName: "Bruno",
  });
  const b = makeTask({
    id: "b",
    title: "Abacaxi",
    priority: "URGENT",
    dueDate: isoDate(2026, 7, 20),
    createdAt: isoDate(2026, 3, 1),
    updatedAt: isoDate(2026, 5, 1),
    assigneeName: "Ana",
  });
  const c = makeTask({
    id: "c",
    title: "Caju",
    priority: "MEDIUM",
    dueDate: null,
    createdAt: isoDate(2026, 2, 1),
    updatedAt: isoDate(2026, 6, 1),
    assigneeName: undefined,
  });
  const list = [a, b, c];

  it("manual preserva a ordem recebida (posição salva)", () => {
    expect(sortTasks(list, "manual").map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("não muta o array original", () => {
    const copy = [...list];
    sortTasks(list, "az");
    expect(list).toEqual(copy);
  });

  it("prioridade: urgente > alta > média > baixa", () => {
    expect(sortTasks(list, "priority").map((t) => t.id)).toEqual([
      "b",
      "c",
      "a",
    ]);
  });

  it("prazo mais próximo primeiro; sem prazo vai pro fim", () => {
    expect(sortTasks(list, "dueSoon").map((t) => t.id)).toEqual([
      "b",
      "a",
      "c",
    ]);
  });

  it("prazo mais distante primeiro; sem prazo continua no fim", () => {
    expect(sortTasks(list, "dueFar").map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("mais recentes primeiro (por createdAt)", () => {
    expect(sortTasks(list, "newest").map((t) => t.id)).toEqual(["b", "c", "a"]);
  });

  it("mais antigas primeiro (por createdAt)", () => {
    expect(sortTasks(list, "oldest").map((t) => t.id)).toEqual(["a", "c", "b"]);
  });

  it("atualizadas recentemente primeiro (por updatedAt)", () => {
    expect(sortTasks(list, "updatedRecent").map((t) => t.id)).toEqual([
      "c",
      "b",
      "a",
    ]);
  });

  it("alfabética A-Z e Z-A pelo título", () => {
    expect(sortTasks(list, "az").map((t) => t.id)).toEqual(["b", "a", "c"]);
    expect(sortTasks(list, "za").map((t) => t.id)).toEqual(["c", "a", "b"]);
  });

  it("por responsável (sem responsável vai pro fim)", () => {
    expect(sortTasks(list, "assignee").map((t) => t.id)).toEqual([
      "b",
      "a",
      "c",
    ]);
  });
});

describe("encode/decodeBoardStateFromParams", () => {
  it("round-trip preserva busca, ordenação e filtros", () => {
    const state = {
      q: "campanha",
      sort: "priority" as const,
      filters: {
        ...EMPTY_BOARD_FILTERS,
        priority: ["URGENT", "HIGH"] as Priority[],
        assigneeId: ["u1"],
        overdue: true,
        hasProject: true,
        noDueDate: false,
      },
    };
    const params = encodeBoardStateToParams(new URLSearchParams(), state);
    const decoded = decodeBoardStateFromParams(params);

    expect(decoded.q).toBe("campanha");
    expect(decoded.sort).toBe("priority");
    expect(decoded.filters.priority).toEqual(["URGENT", "HIGH"]);
    expect(decoded.filters.assigneeId).toEqual(["u1"]);
    expect(decoded.filters.overdue).toBe(true);
    expect(decoded.filters.hasProject).toBe(true);
    expect(decoded.filters.noDueDate).toBe(false);
  });

  it("ordem manual e filtros vazios não poluem a URL", () => {
    const params = encodeBoardStateToParams(new URLSearchParams(), {
      q: "",
      sort: "manual",
      filters: EMPTY_BOARD_FILTERS,
    });
    expect(params.toString()).toBe("");
  });

  it("decodifica params vazios como estado vazio", () => {
    const decoded = decodeBoardStateFromParams(new URLSearchParams());
    expect(decoded.q).toBe("");
    expect(decoded.sort).toBe("manual");
    expect(decoded.filters).toEqual(EMPTY_BOARD_FILTERS);
  });

  it("ignora um valor de sort desconhecido (cai pra manual)", () => {
    const decoded = decodeBoardStateFromParams(new URLSearchParams("sort=xyz"));
    expect(decoded.sort).toBe("manual");
  });
});
