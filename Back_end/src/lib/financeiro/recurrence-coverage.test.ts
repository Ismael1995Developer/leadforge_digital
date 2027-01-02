import { describe, expect, it } from "vitest";
import {
  isEquivalentStandalone,
  planNextOccurrence,
  type CoverageRow,
} from "./recurrence-coverage";

const seed = {
  recurringGroupId: "g1",
  clientId: null,
  description: "Assinatura Exemplo",
  category: "Lazer",
  dueDate: new Date("2027-01-31"),
  recurrenceEndDate: null,
};

function row(over: Partial<CoverageRow> & { due?: string } = {}): CoverageRow {
  const { due, ...rest } = over;
  return {
    id: "r1",
    dueDate: new Date(due ?? "2027-02-10"),
    status: "PENDING",
    recurring: false,
    recurringSpawned: false,
    recurringGroupId: null,
    recurrenceManagedBy: null,
    clientId: null,
    description: "assinatura  EXEMPLO ",
    category: null,
    proposalId: null,
    contractId: null,
    billingRunId: null,
    toolId: null,
    userSpaceRoleId: null,
    ...rest,
  };
}

const plan = (rows: CoverageRow[], until = 2027) =>
  planNextOccurrence({
    seed,
    months: 1,
    anchorDay: 31,
    rows,
    allows: (due) => due.getUTCFullYear() <= until,
  });

describe("isEquivalentStandalone", () => {
  it("ignora acento, caixa e espaços; categoria só pesa quando os dois têm", () => {
    expect(isEquivalentStandalone(seed, row())).toBe(true);
    expect(isEquivalentStandalone(seed, row({ category: "lazer" }))).toBe(true);
    expect(isEquivalentStandalone(seed, row({ category: "Casa" }))).toBe(false);
    expect(
      isEquivalentStandalone(
        { ...seed, description: "Pró-labore" },
        row({ description: "pro-labore" }),
      ),
    ).toBe(true);
  });

  it.each([
    ["cancelado", { status: "CANCELLED" }],
    ["outro cliente", { clientId: "c2" }],
    ["outra descrição", { description: "Assinatura Exemplo 2" }],
    ["outra série", { recurring: true, recurringGroupId: "g2" }],
    ["cobrança de proposta", { proposalId: "p1" }],
    ["cobrança de contrato", { contractId: "k1" }],
    ["fechamento por horas", { billingRunId: "b1" }],
    ["ferramenta", { toolId: "t1" }],
    ["vínculo", { userSpaceRoleId: "v1" }],
  ])("%s não é equivalente", (_nome, over) => {
    expect(isEquivalentStandalone(seed, row(over))).toBe(false);
  });
});

describe("planNextOccurrence", () => {
  it("mês livre: cria no mês seguinte", () => {
    expect(plan([])).toMatchObject({
      kind: "create",
      dueDate: new Date("2027-02-28"),
      skipped: [],
    });
  });

  it("pula o mês coberto e mantém o dia da série", () => {
    expect(plan([row()])).toMatchObject({
      kind: "create",
      dueDate: new Date("2027-03-31"),
      skipped: ["r1"],
    });
  });

  it("cancelado da própria série cobre o mês", () => {
    expect(
      plan([
        row({ recurring: true, recurringGroupId: "g1", status: "CANCELLED" }),
      ]),
    ).toMatchObject({ kind: "create", dueDate: new Date("2027-03-31") });
  });

  it("ocorrência viva da série: segue dela", () => {
    expect(
      plan([row({ recurring: true, recurringGroupId: "g1" })]),
    ).toMatchObject({ kind: "existing", row: { id: "r1" } });
  });

  it("horizonte todo coberto: espera", () => {
    const rows = Array.from({ length: 11 }, (_, i) =>
      row({ id: `m${i}`, due: `2027-${String(i + 2).padStart(2, "0")}-05` }),
    );
    expect(plan(rows)).toMatchObject({ kind: "waiting" });
  });
});
