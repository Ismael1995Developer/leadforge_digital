import { describe, expect, it } from "vitest";
import {
  BACKLOG_DEFINITION_REQUIRED_MESSAGE,
  backlogDefinitionGaps,
  assertBacklogDefinitionReady,
} from "./backlog-gate";
import { summarizePlanningFinance } from "./planning-finance";
import {
  planningApprovalAllowsDevelopment,
  planningApprovalGateApplies,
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
      }),
    ).toBe(true);
    expect(
      planningApprovalAllowsDevelopment({
        hasClient: true,
        planningRevision: 3,
        approvalStatus: "APPROVED",
        approvedRevision: 2,
      }),
    ).toBe(false);
  });
});
