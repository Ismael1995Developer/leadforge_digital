import { describe, expect, it } from "vitest";
import {
  buildSeasonalDateKey,
  groupSeasonalDates,
  scoreSeasonalRelevance,
  slugify,
} from "./seasonal-relevance";
import type { DataComemorativa } from "@backend/lib/calendario-editorial/datas-comemorativas";

describe("slugify / buildSeasonalDateKey", () => {
  it("gera uma chave sintética estável a partir de data + nome", () => {
    expect(slugify("Dia das Mães")).toBe("dia-das-maes");
    expect(buildSeasonalDateKey("2026-05-10", "Dia das Mães")).toBe(
      "2026-05-10:dia-das-maes",
    );
  });
});

describe("scoreSeasonalRelevance", () => {
  it("pontua alto datas universais (Black Friday, Natal) mesmo sem segmento", () => {
    const data: DataComemorativa = { date: "2026-11-27", nome: "Black Friday" };
    expect(scoreSeasonalRelevance(data, {})).toBeGreaterThanOrEqual(2);
  });

  it("pontua alto quando o nome combina com o segmento do cliente", () => {
    const data: DataComemorativa = {
      date: "2026-03-08",
      nome: "Dia Internacional da Mulher",
    };
    expect(
      scoreSeasonalRelevance(data, { segment: "Beleza" }),
    ).toBeGreaterThanOrEqual(2);
  });

  it("pontua baixo/zero quando não há correspondência nenhuma", () => {
    const data: DataComemorativa = {
      date: "2026-10-15",
      nome: "Dia do Professor",
    };
    expect(
      scoreSeasonalRelevance(data, {
        segment: "petshop",
        targetAudience: "tutores de cães",
      }),
    ).toBeLessThanOrEqual(1);
  });
});

describe("groupSeasonalDates", () => {
  const dates: DataComemorativa[] = [
    { date: "2026-11-27", nome: "Black Friday" }, // universal — sempre relevante
    { date: "2026-03-08", nome: "Dia Internacional da Mulher" }, // relevante pro segmento beleza
    { date: "2026-10-15", nome: "Dia do Professor" }, // sem relação com beleza
  ];

  it("agrupa datas relevantes ao segmento como recomendadas (cenário 5)", () => {
    const groups = groupSeasonalDates(dates, { segment: "beleza" });
    const recomendadaNames = groups.recomendada.map((d) => d.nome);
    expect(recomendadaNames).toContain("Black Friday");
    expect(recomendadaNames).toContain("Dia Internacional da Mulher");
  });

  it("datas irrelevantes ficam em ignorada, nunca em recomendada (cenário 6)", () => {
    const groups = groupSeasonalDates(dates, { segment: "beleza" });
    const ignoredNames = groups.ignorada.map((d) => d.nome);
    expect(ignoredNames).toContain("Dia do Professor");
    expect(groups.recomendada.map((d) => d.nome)).not.toContain(
      "Dia do Professor",
    );
  });

  it("nunca marca uma data como 'usar' sozinho — grupo é só sugestão de destaque", () => {
    const groups = groupSeasonalDates(dates, { segment: "beleza" });
    const all = [...groups.recomendada, ...groups.opcional, ...groups.ignorada];
    // A estrutura de retorno não tem nenhum campo de "action"/"selected" — a
    // decisão de uso é sempre uma escolha separada do usuário (SeasonalDateAction).
    for (const item of all) {
      expect(item).not.toHaveProperty("action");
      expect(item).not.toHaveProperty("selected");
    }
  });

  it("nunca perde nenhuma data — todas caem em algum dos três grupos", () => {
    const groups = groupSeasonalDates(dates, {});
    const total =
      groups.recomendada.length +
      groups.opcional.length +
      groups.ignorada.length;
    expect(total).toBe(dates.length);
  });
});
