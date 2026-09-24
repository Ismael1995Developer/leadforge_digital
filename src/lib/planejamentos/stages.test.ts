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
  PROJECT_PLAN_STAGE_FIELD_META,
  PROJECT_PLAN_STAGE_VISUAL,
  STAGE_OUTCOME_ALLOWED,
  validateStageOutcome,
  buildDefaultStages,
  validatePlanningMinutes,
} from "./stages";
import type { ProjectPlanStageCode, TaskStageOutcome } from "@prisma/client";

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

// Rodada 2 — Tasks orientadas às etapas do Projeto (§10, itens 1-8).
describe("PROJECT_PLAN_STAGE_FIELD_META", () => {
  const EXPECTED: Record<
    ProjectPlanStageCode,
    { descriptionLabel: string; outcomeLabel: string }
  > = {
    BACKLOG: {
      descriptionLabel: "Levantamento / ideia",
      outcomeLabel: "Conclusões do levantamento",
    },
    PLANNING: {
      descriptionLabel: "Objetivo técnico",
      outcomeLabel: "Plano / decisão técnica",
    },
    DEVELOPMENT: {
      descriptionLabel: "Tarefa de desenvolvimento",
      outcomeLabel: "Notas de implementação",
    },
    QA: {
      descriptionLabel: "Cenário / objetivo do teste",
      outcomeLabel: "Resultado / evidências do teste",
    },
    BETA: {
      descriptionLabel: "Objetivo da homologação",
      outcomeLabel: "Feedback / resultado do beta",
    },
    WARRANTY: {
      descriptionLabel: "Ocorrência / acompanhamento",
      outcomeLabel: "Solução / resultado",
    },
    CLOSING: {
      descriptionLabel: "Atividade de encerramento",
      outcomeLabel: "Registro de encerramento",
    },
  };

  for (const code of Object.keys(EXPECTED) as ProjectPlanStageCode[]) {
    it(`${code} usa os labels definidos no briefing`, () => {
      expect(PROJECT_PLAN_STAGE_FIELD_META[code].descriptionLabel).toBe(
        EXPECTED[code].descriptionLabel,
      );
      expect(PROJECT_PLAN_STAGE_FIELD_META[code].outcomeLabel).toBe(
        EXPECTED[code].outcomeLabel,
      );
    });
  }

  it("helper de cada campo nunca é string vazia — sempre há texto de apoio", () => {
    for (const code of PROJECT_PLAN_STAGE_TEMPLATE.map((s) => s.code)) {
      const meta = PROJECT_PLAN_STAGE_FIELD_META[code];
      expect(meta.descriptionHelper.length).toBeGreaterThan(0);
      expect(meta.outcomeHelper.length).toBeGreaterThan(0);
    }
  });

  it("chaveado só pelo code — as 7 chaves são exatamente os codes do template, não labels", () => {
    const templateCodes = new Set(
      PROJECT_PLAN_STAGE_TEMPLATE.map((s) => s.code),
    );
    const metaCodes = Object.keys(PROJECT_PLAN_STAGE_FIELD_META);
    expect(new Set(metaCodes)).toEqual(templateCodes);
    // Nenhuma chave é um LABEL (ex.: "Beta / Homologação") — só o code puro.
    for (const key of metaCodes) {
      expect(key).toMatch(/^[A-Z_]+$/);
    }
  });
});

describe("PROJECT_PLAN_STAGE_VISUAL", () => {
  it("as 7 etapas têm faixa e badge definidos, todos distintos entre si", () => {
    const codes = PROJECT_PLAN_STAGE_TEMPLATE.map((s) => s.code);
    const rails = codes.map((c) => PROJECT_PLAN_STAGE_VISUAL[c].railClassName);
    const badges = codes.map(
      (c) => PROJECT_PLAN_STAGE_VISUAL[c].badgeClassName,
    );
    expect(new Set(rails).size).toBe(codes.length);
    expect(new Set(badges).size).toBe(codes.length);
  });

  it("nenhuma etapa usa violeta — é a cor reservada pro indicador 'Task de projeto' no card", () => {
    for (const code of PROJECT_PLAN_STAGE_TEMPLATE.map((s) => s.code)) {
      const visual = PROJECT_PLAN_STAGE_VISUAL[code];
      expect(visual.railClassName).not.toMatch(/violet/);
      expect(visual.badgeClassName).not.toMatch(/violet/);
    }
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

// Rodada 3 — Cliente no Projeto + resultado QA/Beta (§10, itens 9-20 na
// parte que é lógica pura, sem precisar de Postgres).
describe("STAGE_OUTCOME_ALLOWED / validateStageOutcome", () => {
  it("QA aceita PENDING, APPROVED e REJECTED", () => {
    expect(validateStageOutcome("QA", "PENDING")).toBeNull();
    expect(validateStageOutcome("QA", "APPROVED")).toBeNull();
    expect(validateStageOutcome("QA", "REJECTED")).toBeNull();
  });

  it("QA recusa CHANGES_REQUESTED — linguagem de homologação, não de teste interno", () => {
    expect(validateStageOutcome("QA", "CHANGES_REQUESTED")).toBeTruthy();
  });

  it("BETA aceita PENDING, APPROVED e CHANGES_REQUESTED", () => {
    expect(validateStageOutcome("BETA", "PENDING")).toBeNull();
    expect(validateStageOutcome("BETA", "APPROVED")).toBeNull();
    expect(validateStageOutcome("BETA", "CHANGES_REQUESTED")).toBeNull();
  });

  it("BETA recusa REJECTED — Beta não 'reprova', pede ajuste ou aceita", () => {
    expect(validateStageOutcome("BETA", "REJECTED")).toBeTruthy();
  });

  it("as demais etapas (Backlog/Planejamento/Dev/Garantia/Encerramento) não aceitam NENHUM valor", () => {
    const outrasEtapas: ProjectPlanStageCode[] = [
      "BACKLOG",
      "PLANNING",
      "DEVELOPMENT",
      "WARRANTY",
      "CLOSING",
    ];
    const valores: TaskStageOutcome[] = [
      "PENDING",
      "APPROVED",
      "REJECTED",
      "CHANGES_REQUESTED",
    ];
    for (const etapa of outrasEtapas) {
      expect(STAGE_OUTCOME_ALLOWED[etapa]).toBeUndefined();
      for (const valor of valores) {
        expect(validateStageOutcome(etapa, valor)).toBeTruthy();
      }
    }
  });

  it("null/undefined sempre passa, em qualquer etapa (inclusive Task avulsa, etapa null)", () => {
    expect(validateStageOutcome("QA", null)).toBeNull();
    expect(validateStageOutcome("QA", undefined)).toBeNull();
    expect(validateStageOutcome(null, null)).toBeNull();
    expect(validateStageOutcome(null, undefined)).toBeNull();
  });

  it("etapa null (Task avulsa ou sem etapa classificada) recusa qualquer valor não-nulo", () => {
    expect(validateStageOutcome(null, "PENDING")).toBeTruthy();
    expect(validateStageOutcome(null, "APPROVED")).toBeTruthy();
  });
});
