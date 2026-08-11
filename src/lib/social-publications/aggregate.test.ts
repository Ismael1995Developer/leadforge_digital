import { describe, it, expect } from "vitest";
import { computeAggregateStatus } from "./aggregate";

describe("computeAggregateStatus", () => {
  it("sem jobs → SEM_CANAIS", () => {
    expect(computeAggregateStatus([])).toBe("SEM_CANAIS");
  });

  it("todos PUBLICADO → PUBLICADO", () => {
    expect(
      computeAggregateStatus([
        { status: "PUBLICADO" },
        { status: "PUBLICADO" },
      ]),
    ).toBe("PUBLICADO");
  });

  it("Facebook sucesso + Instagram falha → PARCIAL (cenário 5)", () => {
    expect(
      computeAggregateStatus([{ status: "PUBLICADO" }, { status: "FALHA" }]),
    ).toBe("PARCIAL");
  });

  it("um publicado, outro ainda agendado → PARCIAL", () => {
    expect(
      computeAggregateStatus([{ status: "PUBLICADO" }, { status: "AGENDADO" }]),
    ).toBe("PARCIAL");
  });

  it("todos FALHA (nenhum publicado) → FALHA", () => {
    expect(
      computeAggregateStatus([{ status: "FALHA" }, { status: "FALHA" }]),
    ).toBe("FALHA");
  });

  it("algum PROCESSANDO (sem publicado) → PROCESSANDO", () => {
    expect(
      computeAggregateStatus([
        { status: "PROCESSANDO" },
        { status: "AGENDADO" },
      ]),
    ).toBe("PROCESSANDO");
  });

  it("só AGENDADO → AGENDADO", () => {
    expect(
      computeAggregateStatus([{ status: "AGENDADO" }, { status: "AGENDADO" }]),
    ).toBe("AGENDADO");
  });

  it("um único canal FACEBOOK publicado → PUBLICADO", () => {
    expect(computeAggregateStatus([{ status: "PUBLICADO" }])).toBe("PUBLICADO");
  });
});
