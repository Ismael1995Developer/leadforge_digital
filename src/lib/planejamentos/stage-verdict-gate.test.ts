import { describe, expect, it } from "vitest";
import {
  stageGateBlockers,
  summarizeStageGate,
  stageGateMessage,
  planVerdictGateBlockers,
  type StageGateTask,
} from "./stage-flow";

const task = (
  id: string,
  overrides: Partial<StageGateTask> = {},
): StageGateTask => ({
  id,
  title: id,
  status: "DONE",
  requiredForStageCompletion: true,
  ticketId: null,
  stageOutcome: "REJECTED",
  retestOfTaskId: null,
  ...overrides,
});
const blockers = (tasks: StageGateTask[]) =>
  stageGateBlockers(tasks, ["DONE"], "QA");

describe("QA/Beta — gate de tentativas explícitas", () => {
  it.each([
    ["TODO", "APPROVED", "OPEN"],
    ["DONE", null, "NO_RESULT"],
    ["DONE", "PENDING", "NO_RESULT"],
    ["DONE", "REJECTED", "REJECTED"],
    ["DONE", "APPROVED", undefined],
    ["CANCELLED", "REJECTED", undefined],
  ] as const)("%s / %s => %s", (status, stageOutcome, reason) => {
    expect(
      blockers([task("a", { status, stageOutcome })])[0]?.blockReason,
    ).toBe(reason);
  });

  it("Beta com ajustes bloqueia, aprovado libera", () => {
    expect(
      stageGateBlockers(
        [task("a", { stageOutcome: "CHANGES_REQUESTED" })],
        ["DONE"],
        "BETA",
      )[0].blockReason,
    ).toBe("CHANGES_REQUESTED");
    expect(
      stageGateBlockers(
        [task("a", { stageOutcome: "APPROVED" })],
        ["DONE"],
        "BETA",
      ),
    ).toEqual([]);
  });

  it("A → B → C: só a ponta conta, sem alterar as tentativas históricas", () => {
    const a = task("a");
    const b = task("b", { retestOfTaskId: "a" });
    const c = task("c", {
      retestOfTaskId: "b",
      status: "TODO",
      stageOutcome: "PENDING",
    });
    const history = structuredClone([a, b, c]);
    expect(blockers([a, b, c]).map((t) => t.id)).toEqual(["c"]);
    expect(blockers([a, b, { ...c, status: "DONE" }])[0].blockReason).toBe(
      "NO_RESULT",
    );
    expect(
      blockers([a, b, { ...c, status: "DONE", stageOutcome: "APPROVED" }]),
    ).toEqual([]);
    expect([a, b, c]).toEqual(history);
  });

  it("cancelar ou excluir a ponta reativa a anterior", () => {
    const a = task("a");
    const b = task("b", { retestOfTaskId: "a" });
    const c = task("c", { retestOfTaskId: "b", status: "CANCELLED" });
    expect(blockers([a, b, c]).map((t) => t.id)).toEqual(["b"]);
    expect(blockers([a, b]).map((t) => t.id)).toEqual(["b"]);
  });

  it("aprovação independente não mascara rejeição; opcional/chamado não substituem", () => {
    const a = task("a");
    expect(
      blockers([a, task("b", { stageOutcome: "APPROVED" })]).map((t) => t.id),
    ).toEqual(["a"]);
    for (const extra of [
      { requiredForStageCompletion: false },
      { ticketId: "ticket" },
    ]) {
      expect(
        blockers([
          a,
          task("b", {
            retestOfTaskId: "a",
            stageOutcome: "APPROVED",
            ...extra,
          }),
        ]).map((t) => t.id),
      ).toEqual(["a"]);
    }
  });

  it("não cruza etapas e preserva DEVELOPMENT", () => {
    expect(
      planVerdictGateBlockers(
        [
          { id: "qa", code: "QA" },
          { id: "beta", code: "BETA" },
        ],
        [
          { ...task("a"), projectPlanStageId: "qa" },
          {
            ...task("b", { retestOfTaskId: "a", stageOutcome: "APPROVED" }),
            projectPlanStageId: "beta",
          },
        ],
        ["DONE"],
      ).map((t) => t.id),
    ).toEqual(["a"]);
    expect(stageGateBlockers([task("dev")], ["DONE"], "DEVELOPMENT")).toEqual(
      [],
    );
  });

  it("mensagens, motivos e no máximo dez títulos", () => {
    const result = summarizeStageGate(
      blockers(Array.from({ length: 12 }, (_, i) => task(String(i)))),
      "QA",
    );
    expect(result.count).toBe(12);
    expect(result.titles).toHaveLength(10);
    expect(result.breakdown?.rejected).toBe(12);
    expect(stageGateMessage(12, "QA")).toBe(
      "Há testes obrigatórios pendentes ou reprovados.",
    );
    expect(stageGateMessage(12, "BETA")).toBe(
      "Há validações obrigatórias pendentes ou com ajustes solicitados.",
    );
  });
});
