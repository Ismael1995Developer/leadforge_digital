import { describe, expect, it } from "vitest";
import { contractsFromAssignments, type AssignmentRow } from "./assignments";

const NOW = new Date("2026-11-15T12:00:00.000Z");
const at = (s: string) => new Date(`${s}T00:00:00.000Z`);

function row(over: Partial<AssignmentRow> = {}): AssignmentRow {
  return {
    id: "a1",
    organizationId: "org1",
    organizationName: "Oficina A",
    productId: "p1",
    packageCode: "plus",
    standing: "active",
    periodEndsAt: null,
    createdAt: at("2026-10-01"),
    monthlyCents: 4900,
    ...over,
  };
}

describe("contractsFromAssignments", () => {
  it("uma concessão ativa vira um contrato simulado em aberto", () => {
    const [c] = contractsFromAssignments([row()], NOW);
    expect(c).toMatchObject({
      status: "active",
      simulated: true,
      endedAt: null,
      monthlyCents: 4900,
    });
  });

  it("concessão seguida de encerramento vira um contrato encerrado na data do encerramento", () => {
    const out = contractsFromAssignments(
      [
        row(),
        row({ id: "a2", standing: "ended", createdAt: at("2026-11-05") }),
      ],
      NOW,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      status: "ended",
      endedAt: at("2026-11-05"),
    });
  });

  it("repetir a concessão do mesmo pacote não abre outro contrato", () => {
    const out = contractsFromAssignments(
      [
        row(),
        row({ id: "a2", createdAt: at("2026-10-10"), standing: "past_due" }),
      ],
      NOW,
    );
    expect(out).toHaveLength(1);
    expect(out[0].status).toBe("past_due");
    expect(out[0].startedAt).toEqual(at("2026-10-01"));
  });

  it("trocar de pacote encerra o anterior e abre o novo", () => {
    const out = contractsFromAssignments(
      [
        row(),
        row({
          id: "a2",
          packageCode: "premium",
          monthlyCents: 9900,
          createdAt: at("2026-11-01"),
        }),
      ],
      NOW,
    );
    expect(out).toHaveLength(2);
    const plus = out.find((c) => c.packageCode === "plus")!;
    const premium = out.find((c) => c.packageCode === "premium")!;
    expect(plus).toMatchObject({ status: "ended", endedAt: at("2026-11-01") });
    expect(premium).toMatchObject({ status: "active", endedAt: null });
  });

  it("prazo vencido encerra o contrato na data do prazo", () => {
    const [c] = contractsFromAssignments(
      [row({ periodEndsAt: at("2026-11-10") })],
      NOW,
    );
    expect(c).toMatchObject({ status: "ended", endedAt: at("2026-11-10") });
  });

  it("prazo no futuro mantém o contrato ativo", () => {
    const [c] = contractsFromAssignments(
      [row({ periodEndsAt: at("2026-12-10") })],
      NOW,
    );
    expect(c.status).toBe("active");
  });

  it("encerramento sem contrato aberto não inventa contrato", () => {
    expect(contractsFromAssignments([row({ standing: "ended" })], NOW)).toEqual(
      [],
    );
  });

  it("organizações e produtos diferentes não se misturam", () => {
    const out = contractsFromAssignments(
      [
        row({ id: "1", organizationId: "a" }),
        row({ id: "2", organizationId: "b", organizationName: "B" }),
        row({ id: "3", organizationId: "a", productId: "p2" }),
      ],
      NOW,
    );
    expect(out).toHaveLength(3);
  });
});
