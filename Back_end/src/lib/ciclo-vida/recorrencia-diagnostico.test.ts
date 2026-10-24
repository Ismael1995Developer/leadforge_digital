import { describe, expect, it } from "vitest";
import { diagnoseSeries, type SeriesRowFacts } from "./recorrencia-diagnostico";

const SCOPE = { tenantId: "leadforge", space: "marketing" };

function row(
  id: string,
  due: string,
  overrides: Partial<SeriesRowFacts> = {},
): SeriesRowFacts {
  return {
    id,
    tenantId: SCOPE.tenantId,
    space: SCOPE.space,
    clientId: "c1",
    status: "PAID",
    dueDate: new Date(`${due}T00:00:00.000Z`),
    recurringSpawned: true,
    recurringGroupId: "g1",
    recurrenceCadence: "MONTHLY",
    deleted: false,
    ...overrides,
  };
}

const diagnose = (
  rows: SeriesRowFacts[],
  extra: { clientCancelled?: boolean; todayKey?: string } = {},
) =>
  diagnoseSeries({
    rows,
    scope: SCOPE,
    clientCancelled: extra.clientCancelled ?? false,
    todayKey: extra.todayKey ?? "2026-11-10",
  }).map((issue) => issue.code);

describe("diagnoseSeries", () => {
  it("série saudável: paga que já gerou + pendente que ainda não", () => {
    expect(
      diagnose([
        row("a", "2026-10-23"),
        row("b", "2026-11-23", { status: "PENDING", recurringSpawned: false }),
      ]),
    ).toEqual([]);
  });

  it("anterior 'já gerou a próxima' sem sucessora viva", () => {
    expect(
      diagnose([
        row("a", "2026-10-23"),
        row("b", "2026-11-23", { deleted: true, status: "PENDING" }),
      ]),
    ).toEqual(["TAIL_SPAWNED_WITHOUT_SUCCESSOR"]);
  });

  it("mais de uma PENDING na série", () => {
    expect(
      diagnose([
        row("a", "2026-10-23", { status: "PENDING", recurringSpawned: true }),
        row("b", "2026-11-23", { status: "PENDING", recurringSpawned: false }),
      ]),
    ).toContain("MULTIPLE_PENDING");
  });

  it("duas vivas na mesma competência (a cancelada não conta)", () => {
    const codes = diagnose([
      row("a", "2026-10-23"),
      row("b", "2026-11-23", { status: "PENDING", recurringSpawned: false }),
      row("c", "2026-11-23", { status: "PENDING", recurringSpawned: false }),
    ]);
    expect(codes).toContain("DUPLICATE_DUE_DATE");
    expect(
      diagnose([
        row("a", "2026-10-23"),
        row("b", "2026-11-23", {
          status: "CANCELLED",
          recurringSpawned: false,
        }),
        row("c", "2026-11-23", { status: "PENDING", recurringSpawned: false }),
      ]),
    ).not.toContain("DUPLICATE_DUE_DATE");
  });

  it("gerida sem cadência congelada", () => {
    expect(
      diagnose([
        row("a", "2026-10-23", {
          recurrenceCadence: null,
          recurringSpawned: false,
        }),
      ]),
    ).toEqual(["INCOMPLETE_IDENTITY"]);
  });

  it("cliente cancelado com cobrança futura pendente; a vencida é dívida, não problema", () => {
    expect(
      diagnose(
        [
          row("a", "2026-10-23"),
          row("b", "2026-11-23", {
            status: "PENDING",
            recurringSpawned: false,
          }),
        ],
        { clientCancelled: true },
      ),
    ).toEqual(["CANCELLED_CLIENT_WITH_FUTURE_PENDING"]);
    expect(
      diagnose(
        [
          row("a", "2026-10-23"),
          row("b", "2026-11-05", {
            status: "PENDING",
            recurringSpawned: false,
          }),
        ],
        { clientCancelled: true },
      ),
    ).toEqual([]);
  });

  it("fatura de outro tenant/espaço ou de outro cliente na série", () => {
    expect(
      diagnose([
        row("a", "2026-10-23"),
        row("b", "2026-11-23", {
          tenantId: "outro",
          status: "PENDING",
          recurringSpawned: false,
        }),
      ]),
    ).toContain("SCOPE_MISMATCH");
    expect(
      diagnose([
        row("a", "2026-10-23"),
        row("b", "2026-11-23", {
          clientId: "c2",
          status: "PENDING",
          recurringSpawned: false,
        }),
      ]),
    ).toContain("CLIENT_MISMATCH");
  });
});
