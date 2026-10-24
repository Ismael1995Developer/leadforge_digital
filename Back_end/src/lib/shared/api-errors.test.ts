import { describe, expect, it } from "vitest";
import { describeApiError } from "./api-errors";

describe("describeApiError", () => {
  it("nomeia o campo recusado em vez de só 'Dados inválidos.'", () => {
    const msg = describeApiError({
      error: "Dados inválidos.",
      issues: [{ path: ["planningMaxMinutes"], message: "Required" }],
    });
    expect(msg).toContain("Planejamento máximo");
  });

  it("reproduz o caso real que deixou a aba Operação sem salvar", () => {
    // Payload da aba Operação contra o schema antigo: os seis campos de
    // preço, que ela não gerencia, vinham como "Required".
    const msg = describeApiError({
      error: "Dados inválidos.",
      issues: [
        { path: ["productiveHoursMonth"] },
        { path: ["defaultMargin"] },
        { path: ["minimumMargin"] },
        { path: ["operationalReserve"] },
        { path: ["defaultTaxRate"] },
        { path: ["defaultCommission"] },
      ],
    });
    // Nomeia os primeiros e conta o resto — seis nomes crus não ajudariam.
    expect(msg).toContain("Horas produtivas/mês");
    expect(msg).toContain("e mais 2");
  });

  it("não repete o mesmo campo quando ele tem vários problemas", () => {
    const msg = describeApiError({
      error: "Dados inválidos.",
      issues: [
        { path: ["warrantyPresetDays", 0] },
        { path: ["warrantyPresetDays", 1] },
      ],
    });
    expect(msg).toBe("Dados inválidos. Revise: Opções de garantia.");
  });

  it("sem issues, devolve a mensagem da resposta", () => {
    expect(describeApiError({ error: "Sem permissão." })).toBe(
      "Sem permissão.",
    );
  });

  it("sem corpo utilizável, devolve o fallback — nunca string vazia", () => {
    expect(describeApiError(null)).toBe("Erro ao salvar.");
    expect(describeApiError({ error: "   " }, "Falhou.")).toBe("Falhou.");
  });

  it("campo desconhecido aparece pelo próprio nome, nunca é engolido", () => {
    const msg = describeApiError({
      error: "Dados inválidos.",
      issues: [{ path: ["campoQueNinguemMapeou"] }],
    });
    expect(msg).toContain("campoQueNinguemMapeou");
  });
});
