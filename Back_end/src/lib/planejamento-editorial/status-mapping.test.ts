import { describe, expect, it } from "vitest";
import {
  computeNextPlanVersion,
  mapPlanItemStatusToContentPostStatus,
} from "./status-mapping";
import type { EditorialPlanItemStatus } from "./types";

describe("mapPlanItemStatusToContentPostStatus", () => {
  const cases: [EditorialPlanItemStatus, string][] = [
    ["PENDENTE_CONTEUDO", "RASCUNHO"],
    ["RASCUNHO", "RASCUNHO"],
    ["EM_PRODUCAO", "RASCUNHO"],
    ["AGUARDANDO_APROVACAO", "RASCUNHO"],
    ["APROVADO", "APROVADO"],
    ["AGENDADO", "APROVADO"],
    ["PUBLICADO", "PUBLICADO"],
  ];

  it.each(cases)("mapeia %s -> %s", (from, to) => {
    expect(mapPlanItemStatusToContentPostStatus(from)).toBe(to);
  });
});

describe("computeNextPlanVersion (cenário 10 — nova versão)", () => {
  it("1 quando não havia versão anterior", () => {
    expect(computeNextPlanVersion(undefined)).toBe(1);
    expect(computeNextPlanVersion(null)).toBe(1);
    expect(computeNextPlanVersion(0)).toBe(1);
  });

  it("incrementa a versão atual", () => {
    expect(computeNextPlanVersion(1)).toBe(2);
    expect(computeNextPlanVersion(5)).toBe(6);
  });
});
