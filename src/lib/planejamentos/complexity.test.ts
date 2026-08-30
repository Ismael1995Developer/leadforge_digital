import { describe, it, expect } from "vitest";
import { PROJECT_DURATION_PRESETS } from "@/components/ui/DateShortcuts";
import {
  PROJECT_COMPLEXITIES,
  PROJECT_COMPLEXITY_LABELS,
  PROJECT_COMPLEXITY_SUGGESTIONS,
} from "./complexity";

describe("PROJECT_COMPLEXITY_SUGGESTIONS — mapeamento fixo, sem IA", () => {
  it("SIMPLE → Simples, 8h (480min), preset '7 dias'", () => {
    const s = PROJECT_COMPLEXITY_SUGGESTIONS.SIMPLE;
    expect(s.label).toBe("Simples");
    expect(s.plannedEstimatedMinutes).toBe(480);
    expect(s.durationPreset.label).toBe("7 dias");
  });

  it("MEDIUM → Média, 24h (1440min), preset '15 dias'", () => {
    const s = PROJECT_COMPLEXITY_SUGGESTIONS.MEDIUM;
    expect(s.label).toBe("Média");
    expect(s.plannedEstimatedMinutes).toBe(1440);
    expect(s.durationPreset.label).toBe("15 dias");
  });

  it("HIGH → Alta, 60h (3600min), preset '1 mês'", () => {
    const s = PROJECT_COMPLEXITY_SUGGESTIONS.HIGH;
    expect(s.label).toBe("Alta");
    expect(s.plannedEstimatedMinutes).toBe(3600);
    expect(s.durationPreset.label).toBe("1 mês");
  });

  it("VERY_HIGH → Muito alta, 120h (7200min), preset '2 meses'", () => {
    const s = PROJECT_COMPLEXITY_SUGGESTIONS.VERY_HIGH;
    expect(s.label).toBe("Muito alta");
    expect(s.plannedEstimatedMinutes).toBe(7200);
    expect(s.durationPreset.label).toBe("2 meses");
  });

  it("durationPreset é a MESMA referência de PROJECT_DURATION_PRESETS — nunca uma cópia duplicada", () => {
    for (const complexity of PROJECT_COMPLEXITIES) {
      const preset = PROJECT_COMPLEXITY_SUGGESTIONS[complexity].durationPreset;
      expect(PROJECT_DURATION_PRESETS).toContain(preset); // identidade (toContain usa ===), não deep-equal
    }
  });

  it("PROJECT_COMPLEXITIES cobre exatamente os 4 valores, sem duplicar nem inventar", () => {
    expect([...PROJECT_COMPLEXITIES].sort()).toEqual(
      ["HIGH", "MEDIUM", "SIMPLE", "VERY_HIGH"].sort(),
    );
  });

  it("PROJECT_COMPLEXITY_LABELS cobre todas as complexidades com rótulo em PT-BR", () => {
    for (const complexity of PROJECT_COMPLEXITIES) {
      expect(typeof PROJECT_COMPLEXITY_LABELS[complexity]).toBe("string");
      expect(PROJECT_COMPLEXITY_LABELS[complexity].length).toBeGreaterThan(0);
    }
  });
});
