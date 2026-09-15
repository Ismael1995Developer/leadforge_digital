/**
 * Template de etapas do projeto.
 *
 * Dois contratos são travados aqui porque quebrá-los quebra cobrança, não
 * layout: os CODES (toda regra de Beta/garantia pergunta por eles) e o
 * SNAPSHOT (as horas vêm da configuração no momento da criação e nunca são
 * relidas depois).
 */

import { describe, expect, it } from "vitest";
import {
  PROJECT_PLAN_STAGE_TEMPLATE,
  buildDefaultStages,
  validatePlanningMinutes,
} from "./stages";

const SETTINGS = {
  planningDefaultMinutes: 120,
  betaReserveDefaultMinutes: 120,
};

describe("PROJECT_PLAN_STAGE_TEMPLATE", () => {
  it("tem as 7 etapas na ordem definida para software", () => {
    expect(PROJECT_PLAN_STAGE_TEMPLATE.map((s) => s.code)).toEqual([
      "BACKLOG",
      "PLANNING",
      "DEVELOPMENT",
      "QA",
      "BETA",
      "WARRANTY",
      "CLOSING",
    ]);
  });

  it("BETA e WARRANTY existem — são as etapas de que as regras de cobrança dependem", () => {
    const codes = PROJECT_PLAN_STAGE_TEMPLATE.map((s) => s.code);
    expect(codes).toContain("BETA");
    expect(codes).toContain("WARRANTY");
  });

  it("nenhum code se repete — as regras perguntam 'a etapa X', no singular", () => {
    const codes = PROJECT_PLAN_STAGE_TEMPLATE.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe("buildDefaultStages", () => {
  it("numera as posições em sequência, a partir de zero", () => {
    expect(buildDefaultStages(SETTINGS).map((s) => s.position)).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
  });

  it("planejamento e reserva de Beta vêm da CONFIGURAÇÃO, não de constante", () => {
    const stages = buildDefaultStages({
      planningDefaultMinutes: 180,
      betaReserveDefaultMinutes: 240,
    });

    expect(stages.find((s) => s.code === "PLANNING")?.estimatedMinutes).toBe(
      180,
    );
    expect(stages.find((s) => s.code === "BETA")?.estimatedMinutes).toBe(240);
  });

  it("as demais etapas nascem sem estimativa — quem planeja preenche", () => {
    const stages = buildDefaultStages(SETTINGS);
    for (const code of [
      "BACKLOG",
      "DEVELOPMENT",
      "QA",
      "WARRANTY",
      "CLOSING",
    ]) {
      expect(stages.find((s) => s.code === code)?.estimatedMinutes).toBeNull();
    }
  });

  it("override do responsável na criação vence a configuração", () => {
    const stages = buildDefaultStages(SETTINGS, {
      planningMinutes: 300,
      betaReserveMinutes: 60,
    });

    expect(stages.find((s) => s.code === "PLANNING")?.estimatedMinutes).toBe(
      300,
    );
    expect(stages.find((s) => s.code === "BETA")?.estimatedMinutes).toBe(60);
  });

  it("override parcial só afeta o campo informado", () => {
    const stages = buildDefaultStages(SETTINGS, { planningMinutes: 300 });

    expect(stages.find((s) => s.code === "PLANNING")?.estimatedMinutes).toBe(
      300,
    );
    expect(stages.find((s) => s.code === "BETA")?.estimatedMinutes).toBe(120);
  });

  it("mudar a configuração depois NÃO altera o que já foi montado (snapshot)", () => {
    const settings = { ...SETTINGS };
    const antes = buildDefaultStages(settings);

    settings.planningDefaultMinutes = 300; // admin mexeu na configuração

    expect(antes.find((s) => s.code === "PLANNING")?.estimatedMinutes).toBe(
      120,
    );
    expect(
      buildDefaultStages(settings).find((s) => s.code === "PLANNING")
        ?.estimatedMinutes,
    ).toBe(300); // projeto NOVO já usa o valor novo
  });
});

describe("validatePlanningMinutes", () => {
  it("aceita dentro do teto", () => {
    expect(validatePlanningMinutes(120, 300)).toBeNull();
    expect(validatePlanningMinutes(300, 300)).toBeNull();
  });

  it("recusa acima do teto e diz onde mudar o limite", () => {
    const erro = validatePlanningMinutes(301, 300);
    expect(erro).toContain("5h");
    expect(erro).toContain("Configurações");
  });

  it("recusa zero — todo projeto precisa TER horas de planejamento", () => {
    expect(validatePlanningMinutes(0, 300)).toBeTruthy();
  });

  it("recusa negativo e fracionado", () => {
    expect(validatePlanningMinutes(-30, 300)).toBeTruthy();
    expect(validatePlanningMinutes(90.5, 300)).toBeTruthy();
  });

  it("o teto também vem da configuração — não é 5h fixo no código", () => {
    expect(validatePlanningMinutes(480, 300)).toBeTruthy();
    expect(validatePlanningMinutes(480, 600)).toBeNull();
  });
});
