import { describe, expect, it } from "vitest";
import {
  BACKLOG_DEFINITION_REQUIRED_MESSAGE,
  backlogDefinitionGaps,
  assertBacklogDefinitionReady,
} from "./backlog-gate";
import { summarizePlanningFinance } from "./planning-finance";
import {
  approvalSnapshotClientMatches,
  clientEmailIsValid,
  planningApprovalAllowsDevelopment,
  planningApprovalGateApplies,
  planningAwaitsClientApproval,
} from "./planning-approval-rules";

describe("backlog-gate", () => {
  it("exige os 7 campos mínimos", () => {
    expect(
      backlogDefinitionGaps({
        problemStatement: null,
        objective: "x",
        description: "x",
        scopeIn: "x",
        scopeOut: "x",
        complexity: "MEDIUM",
        executionStrategy: "x",
      }),
    ).toEqual(["problemStatement"]);
  });

  it("passa quando completo", () => {
    const full = {
      problemStatement: "p",
      objective: "o",
      description: "d",
      scopeIn: "in",
      scopeOut: "out",
      complexity: "SIMPLE",
      executionStrategy: "e",
    };
    expect(backlogDefinitionGaps(full)).toEqual([]);
    expect(() => assertBacklogDefinitionReady(full)).not.toThrow();
  });

  it("mensagem estável", () => {
    expect(() =>
      assertBacklogDefinitionReady({
        problemStatement: null,
        objective: null,
        description: null,
        scopeIn: null,
        scopeOut: null,
        complexity: null,
        executionStrategy: null,
      }),
    ).toThrow(BACKLOG_DEFINITION_REQUIRED_MESSAGE);
  });
});

describe("planning-finance", () => {
  it("betaDays/warrantyDays não viram horas; fees somam", () => {
    const s = summarizePlanningFinance({
      executionValueCents: 10_000_00,
      betaActive: true,
      betaMonitoringFeeCents: 100_00,
      warrantyDays: 60,
      extendedWarrantyFeeCents: 500_00,
    });
    expect(s.estimatedBillableCents).toBe(10_000_00 + 100_00 + 500_00);
    expect(s.betaDaysDoNotAffectHours).toBe(true);
    expect(s.warrantyDaysDoNotAffectHours).toBe(true);
  });

  it("garantia 30 dias não cobra extended fee", () => {
    const s = summarizePlanningFinance({
      executionValueCents: 1000,
      betaActive: false,
      betaMonitoringFeeCents: 50,
      warrantyDays: 30,
      extendedWarrantyFeeCents: 500_00,
    });
    expect(s.betaMonitoringFeeCents).toBe(0);
    expect(s.extendedWarrantyFeeCents).toBe(0);
    expect(s.estimatedBillableCents).toBe(1000);
  });
});

describe("planning-approval-rules", () => {
  it("só aplica ao concluir PLANNING e se DEV ainda não começou", () => {
    expect(
      planningApprovalGateApplies({
        hasClient: true,
        completingCode: "PLANNING",
        developmentAlreadyStarted: false,
      }),
    ).toBe(true);
    expect(
      planningApprovalGateApplies({
        hasClient: true,
        completingCode: "BACKLOG",
        developmentAlreadyStarted: false,
      }),
    ).toBe(false);
    expect(
      planningApprovalGateApplies({
        hasClient: true,
        completingCode: "PLANNING",
        developmentAlreadyStarted: true,
      }),
    ).toBe(false);
  });

  it("exige APPROVED na mesma revision", () => {
    expect(
      planningApprovalAllowsDevelopment({
        hasClient: true,
        planningRevision: 2,
        approvalStatus: "APPROVED",
        approvedRevision: 2,
        approvedByClient: true,
      }),
    ).toBe(true);
    expect(
      planningApprovalAllowsDevelopment({
        hasClient: true,
        planningRevision: 3,
        approvalStatus: "APPROVED",
        approvedRevision: 2,
        approvedByClient: true,
      }),
    ).toBe(false);
  });

  it("com Client, liberação interna não inicia o DEVELOPMENT", () => {
    const base = {
      planningRevision: 1,
      approvalStatus: "APPROVED" as const,
      approvedRevision: 1,
      approvedByClient: false,
    };
    expect(
      planningApprovalAllowsDevelopment({ ...base, hasClient: true }),
    ).toBe(false);
    expect(
      planningApprovalAllowsDevelopment({ ...base, hasClient: false }),
    ).toBe(true);
  });

  it("cliente do snapshot precisa ser o atual (snapshot antigo aceita)", () => {
    expect(approvalSnapshotClientMatches({ clientId: "c1" }, "c1")).toBe(true);
    expect(approvalSnapshotClientMatches({ clientId: "c1" }, "c2")).toBe(false);
    expect(approvalSnapshotClientMatches({ clientId: null }, "c1")).toBe(false);
    expect(approvalSnapshotClientMatches({}, "c1")).toBe(true);
    expect(approvalSnapshotClientMatches(null, "c1")).toBe(true);
  });

  it("aguardando cliente: só PLANNING, com Client, ciclo novo, sem aprovação", () => {
    const base = {
      hasClient: true,
      lifecycleGated: true,
      currentStageCode: "PLANNING",
      approvalStatus: "PENDING" as const,
      approvedByClient: false,
    };
    expect(planningAwaitsClientApproval(base)).toBe(true);
    expect(
      planningAwaitsClientApproval({ ...base, approvalStatus: "DRAFT" }),
    ).toBe(true);
    expect(
      planningAwaitsClientApproval({
        ...base,
        approvalStatus: "CHANGES_REQUESTED",
      }),
    ).toBe(true);
    expect(
      planningAwaitsClientApproval({
        ...base,
        approvalStatus: "APPROVED",
        approvedByClient: true,
      }),
    ).toBe(false);
    // Liberação interna antiga (projeto era interno) + Client vinculado depois.
    expect(
      planningAwaitsClientApproval({ ...base, approvalStatus: "APPROVED" }),
    ).toBe(true);
    expect(planningAwaitsClientApproval({ ...base, hasClient: false })).toBe(
      false,
    );
    expect(
      planningAwaitsClientApproval({ ...base, lifecycleGated: false }),
    ).toBe(false);
    expect(
      planningAwaitsClientApproval({
        ...base,
        currentStageCode: "DEVELOPMENT",
      }),
    ).toBe(false);
  });

  it("e-mail do Client: ausente, vazio ou malformado não serve", () => {
    expect(clientEmailIsValid("cliente@empresa.com.br")).toBe(true);
    expect(clientEmailIsValid("  cliente@empresa.com  ")).toBe(true);
    expect(clientEmailIsValid(null)).toBe(false);
    expect(clientEmailIsValid(undefined)).toBe(false);
    expect(clientEmailIsValid("")).toBe(false);
    expect(clientEmailIsValid("   ")).toBe(false);
    expect(clientEmailIsValid("cliente")).toBe(false);
    expect(clientEmailIsValid("cliente@")).toBe(false);
  });
});
