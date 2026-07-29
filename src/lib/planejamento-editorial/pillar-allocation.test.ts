import { describe, expect, it } from "vitest";
import { allocateCounts, sequenceByCounts } from "./pillar-allocation";

describe("allocateCounts (cenário 7 — conversão de percentuais em quantidades)", () => {
  it("distribui exatamente conforme o exemplo do pedido original", () => {
    const result = allocateCounts(
      [
        { key: "Educativo", percentage: 30 },
        { key: "Comercial", percentage: 25 },
        { key: "Relacionamento", percentage: 20 },
        { key: "Institucional", percentage: 15 },
        { key: "Datas sazonais", percentage: 10 },
      ],
      20,
    );

    expect(result).toEqual({
      Educativo: 6,
      Comercial: 5,
      Relacionamento: 4,
      Institucional: 3,
      "Datas sazonais": 2,
    });
    expect(Object.values(result).reduce((s, n) => s + n, 0)).toBe(20);
  });

  it("mantém a soma exata mesmo quando os percentuais não dividem exato (método dos maiores restos)", () => {
    const result = allocateCounts(
      [
        { key: "A", percentage: 33.33 },
        { key: "B", percentage: 33.33 },
        { key: "C", percentage: 33.34 },
      ],
      10,
    );
    // floors: A=3 B=3 C=3 (soma 9); sobra 1 vai pro maior resto (C, 0.334).
    expect(result).toEqual({ A: 3, B: 3, C: 4 });
    expect(Object.values(result).reduce((s, n) => s + n, 0)).toBe(10);
  });

  it("empate no resto é resolvido pela ordem de entrada, nunca aleatório", () => {
    const input = [
      { key: "A", percentage: 50 },
      { key: "B", percentage: 50 },
    ];
    const first = allocateCounts(input, 1);
    const second = allocateCounts(input, 1);
    expect(first).toEqual(second);
    expect(first).toEqual({ A: 1, B: 0 });
  });

  it("é determinístico — mesma entrada sempre produz a mesma saída", () => {
    const dist = [
      { key: "Educativo", percentage: 41 },
      { key: "Comercial", percentage: 37 },
      { key: "Dicas", percentage: 22 },
    ];
    const runs = Array.from({ length: 5 }, () => allocateCounts(dist, 17));
    for (const run of runs) expect(run).toEqual(runs[0]);
  });

  it("total zero ou negativo devolve objeto vazio, sem lançar", () => {
    expect(allocateCounts([{ key: "A", percentage: 100 }], 0)).toEqual({});
  });
});

describe("sequenceByCounts", () => {
  it("intercala as chaves em vez de agrupar todas as ocorrências seguidas", () => {
    const sequence = sequenceByCounts({ A: 3, B: 1 }, ["A", "B"]);
    expect(sequence).toEqual(["A", "B", "A", "A"]);
  });

  it("comprimento da sequência é a soma das quantidades", () => {
    const sequence = sequenceByCounts({ A: 4, B: 3, C: 2 }, ["A", "B", "C"]);
    expect(sequence).toHaveLength(9);
  });

  it("respeita a ordem de prioridade informada", () => {
    const sequence = sequenceByCounts({ A: 2, B: 2 }, ["B", "A"]);
    expect(sequence[0]).toBe("B");
  });

  it("chave com quantidade zero não aparece na sequência", () => {
    const sequence = sequenceByCounts({ A: 3, B: 0 }, ["A", "B"]);
    expect(sequence).toEqual(["A", "A", "A"]);
  });
});
