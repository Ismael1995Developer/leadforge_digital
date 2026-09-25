import { describe, it, expect } from "vitest";
import { normalizeText, taskMatchesQuery } from "./search";
import type { TaskDTO } from "./types";

function makeTask(overrides: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id: "task_1",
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

describe("normalizeText", () => {
  it("remove acentos e ignora maiúsculas/minúsculas", () => {
    expect(normalizeText("Ação Não-Sei")).toBe("acao nao-sei");
    expect(normalizeText("MANUTENÇÃO")).toBe("manutencao");
  });
});

describe("taskMatchesQuery", () => {
  it("string vazia sempre casa (sem filtro)", () => {
    expect(taskMatchesQuery(makeTask(), "")).toBe(true);
    expect(taskMatchesQuery(makeTask(), "   ")).toBe(true);
  });

  it("casa pelo título, ignorando acento e caixa", () => {
    const t = makeTask({ title: "Revisão de Contrato" });
    expect(taskMatchesQuery(t, "revisao")).toBe(true);
    expect(taskMatchesQuery(t, "REVISÃO")).toBe(true);
    expect(taskMatchesQuery(t, "xpto")).toBe(false);
  });

  it("casa pela descrição", () => {
    const t = makeTask({ description: "Verificar integração com ERP" });
    expect(taskMatchesQuery(t, "integracao")).toBe(true);
  });

  it("casa pelo responsável (assigneeName)", () => {
    const t = makeTask({ assigneeName: "José Ismael" });
    expect(taskMatchesQuery(t, "ismael")).toBe(true);
  });

  it("casa por etiquetas", () => {
    const t = makeTask({ tags: ["urgente-cliente", "financeiro"] });
    expect(taskMatchesQuery(t, "financeiro")).toBe(true);
  });

  it("casa pelo conteúdo dos itens do checklist", () => {
    const t = makeTask({
      checklist: [
        { text: "Validar homologação", done: false },
        { text: "Publicar em produção", done: false },
      ],
    });
    expect(taskMatchesQuery(t, "homologacao")).toBe(true);
    expect(taskMatchesQuery(t, "producao")).toBe(true);
    expect(taskMatchesQuery(t, "nada-aqui")).toBe(false);
  });

  it("não quebra com campos nulos/ausentes", () => {
    const t = makeTask({
      title: "Só título",
      description: null,
      assigneeName: undefined,
      tags: [],
      checklist: [],
    });
    expect(taskMatchesQuery(t, "titulo")).toBe(true);
    expect(taskMatchesQuery(t, "qualquer")).toBe(false);
  });
});
