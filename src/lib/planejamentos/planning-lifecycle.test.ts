import { describe, expect, it } from "vitest";
import {
  isMaterialPlanningChange,
  isMaterialTaskPlanningChange,
  planningRevisionBumpApplies,
  type PlanningDefinitionSnapshot,
  type TaskPlanningSnapshot,
} from "./planning-lifecycle";

const base: PlanningDefinitionSnapshot = {
  problemStatement: "p",
  objective: "o",
  description: "d",
  scopeIn: "in",
  scopeOut: "out",
  executionStrategy: "e",
  complexity: "MEDIUM",
  qaPlan: "qa",
  criticalPathSummary: "cp",
  betaActive: true,
  betaDays: 10,
  betaMonitoringFeeCents: 10000,
  warrantyDays: 30,
  extendedWarrantyFeeCents: null,
  initialEstimateMinutes: 120,
};

describe("isMaterialPlanningChange", () => {
  it("ignora patch vazio", () => {
    expect(isMaterialPlanningChange(base, {})).toBe(false);
  });

  it("detecta mudança de escopo", () => {
    expect(isMaterialPlanningChange(base, { scopeIn: "outro escopo" })).toBe(
      true,
    );
  });

  it("ignora whitespace-only em texto", () => {
    expect(isMaterialPlanningChange(base, { problemStatement: "  p  " })).toBe(
      false,
    );
  });

  it("detecta mudança de fee / dias", () => {
    expect(isMaterialPlanningChange(base, { betaDays: 15 })).toBe(true);
    expect(
      isMaterialPlanningChange(base, { betaMonitoringFeeCents: 20000 }),
    ).toBe(true);
  });
});

describe("planningRevisionBumpApplies", () => {
  it("vale em BACKLOG/PLANNING quando já há algo a invalidar", () => {
    for (const code of ["BACKLOG", "PLANNING"]) {
      for (const status of ["PENDING", "APPROVED", "CHANGES_REQUESTED"]) {
        expect(
          planningRevisionBumpApplies({
            currentStageCode: code,
            approvalStatus: status as "PENDING",
          }),
        ).toBe(true);
      }
    }
  });

  it("não sobe em DRAFT (revisão ainda não apresentada)", () => {
    expect(
      planningRevisionBumpApplies({
        currentStageCode: "PLANNING",
        approvalStatus: "DRAFT",
      }),
    ).toBe(false);
  });

  it("não sobe a partir de DEVELOPMENT nem sem etapa corrente", () => {
    for (const code of ["DEVELOPMENT", "QA", "BETA", "WARRANTY", null]) {
      expect(
        planningRevisionBumpApplies({
          currentStageCode: code,
          approvalStatus: "APPROVED",
        }),
      ).toBe(false);
    }
  });
});

describe("isMaterialTaskPlanningChange", () => {
  const task: TaskPlanningSnapshot = {
    title: "Landing",
    description: "Hero + formulário",
    estimatedMinutes: 120,
    isCritical: false,
    projectPlanStageId: "stage-dev",
    requiredForStageCompletion: true,
  };

  it("estimativa, caminho crítico, etapa, obrigatoriedade e texto são materiais", () => {
    expect(
      isMaterialTaskPlanningChange(task, { ...task, estimatedMinutes: 480 }),
    ).toBe(true);
    expect(
      isMaterialTaskPlanningChange(task, { ...task, isCritical: true }),
    ).toBe(true);
    expect(
      isMaterialTaskPlanningChange(task, {
        ...task,
        projectPlanStageId: "stage-qa",
      }),
    ).toBe(true);
    expect(
      isMaterialTaskPlanningChange(task, {
        ...task,
        requiredForStageCompletion: false,
      }),
    ).toBe(true);
    expect(isMaterialTaskPlanningChange(task, { ...task, title: "LP" })).toBe(
      true,
    );
    expect(
      isMaterialTaskPlanningChange(task, { ...task, description: null }),
    ).toBe(true);
  });

  it("mesma Task (ou só espaços) não é material", () => {
    expect(isMaterialTaskPlanningChange(task, { ...task })).toBe(false);
    expect(
      isMaterialTaskPlanningChange(task, { ...task, title: "  Landing  " }),
    ).toBe(false);
  });

  it("estimativa null e 0 são equivalentes", () => {
    expect(
      isMaterialTaskPlanningChange(
        { ...task, estimatedMinutes: null },
        { ...task, estimatedMinutes: 0 },
      ),
    ).toBe(false);
  });
});
