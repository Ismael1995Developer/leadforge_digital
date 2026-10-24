import { describe, it, expect } from "vitest";
import { recommend, type RecommendableItem } from "./recomendacao";

const service = (
  id: string,
  areas: string[],
  idealPrice: number,
  minPrice = idealPrice * 0.7,
): RecommendableItem => ({
  id,
  name: id,
  kind: "service",
  technicalAreaIds: areas,
  idealPrice,
  minPrice,
});

describe("recommend — recomendação por regras (§12)", () => {
  it("calcula compatibilidade proporcional às necessidades cobertas", () => {
    const items = [
      service("a", ["web"], 1000),
      service("b", ["web", "trafego"], 1500),
    ];
    const r = recommend(items, ["web", "trafego"], null);
    expect(r.entries[0].item.id).toBe("b"); // 2/2 = 100%
    expect(r.entries[0].compatibilityPct).toBe(100);
    expect(r.entries[1].item.id).toBe("a"); // 1/2 = 50%
    expect(r.entries[1].compatibilityPct).toBe(50);
  });

  it("filtra itens sem nenhuma área compatível", () => {
    const items = [service("a", ["design"], 500)];
    const r = recommend(items, ["web"], null);
    expect(r.entries).toHaveLength(0);
  });

  it("empate de compatibilidade desempata por preço menor primeiro", () => {
    const items = [
      service("caro", ["web"], 2000),
      service("barato", ["web"], 800),
    ];
    const r = recommend(items, ["web"], null);
    expect(r.entries.map((e) => e.item.id)).toEqual(["barato", "caro"]);
  });

  it("marca overBudget quando o preço ideal ultrapassa o orçamento", () => {
    const items = [service("a", ["web"], 2000)];
    const r = recommend(items, ["web"], 1000);
    expect(r.entries[0].overBudget).toBe(true);
  });

  it("sem orçamento informado, nunca marca overBudget", () => {
    const items = [service("a", ["web"], 999999)];
    const r = recommend(items, ["web"], null);
    expect(r.entries[0].overBudget).toBe(false);
  });

  it("reducedAlternative é a melhor opção que cabe no orçamento", () => {
    const items = [
      service("ideal-caro", ["web", "trafego"], 3000),
      service("ok-barato", ["web"], 900),
    ];
    const r = recommend(items, ["web", "trafego"], 1000);
    expect(r.entries[0].item.id).toBe("ideal-caro"); // mais compatível, mas caro
    expect(r.reducedAlternative?.item.id).toBe("ok-barato"); // cabe no orçamento
  });

  it("sem nenhuma opção dentro do orçamento, reducedAlternative é null", () => {
    const items = [service("a", ["web"], 5000)];
    const r = recommend(items, ["web"], 1000);
    expect(r.reducedAlternative).toBeNull();
  });

  it("sem orçamento informado, reducedAlternative é null (nada para reduzir)", () => {
    const items = [service("a", ["web"], 500)];
    const r = recommend(items, ["web"], null);
    expect(r.reducedAlternative).toBeNull();
  });

  it("sem necessidades informadas, nenhum item é recomendado", () => {
    const items = [service("a", ["web"], 500)];
    const r = recommend(items, [], null);
    expect(r.entries).toHaveLength(0);
  });

  it("combo com áreas de múltiplos serviços cobre mais necessidades que um serviço isolado", () => {
    const combo: RecommendableItem = {
      id: "combo-1",
      name: "Presença Digital",
      kind: "combo",
      technicalAreaIds: ["web", "design", "trafego"],
      idealPrice: 2500,
      minPrice: 1800,
    };
    const r = recommend(
      [combo, service("a", ["web"], 1000)],
      ["web", "design", "trafego"],
      null,
    );
    expect(r.entries[0].item.id).toBe("combo-1");
    expect(r.entries[0].compatibilityPct).toBe(100);
  });
});
