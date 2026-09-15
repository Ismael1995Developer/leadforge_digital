/**
 * Etapas padrão de um projeto de software (MyFamily).
 *
 * Constante de código, no mesmo padrão de `CATEGORY_TECHNICAL_AREAS`
 * (lib/precifica) e de `external-addons/presets.ts`: é regra de negócio
 * estável, não dado que o admin cadastra. O que É configurável — horas de
 * planejamento e reserva do Beta — vem de `PricingSettings`, nunca daqui.
 *
 * O `code` é o contrato. Toda decisão posterior (projeto elegível a chamado,
 * janela de garantia, reserva de correção) pergunta pelo code, jamais pelo
 * label — que é livre pra ser renomeado na UI. Comparar por label é
 * exatamente o erro que `Service.categoryId` já evita no módulo de
 * precificação: "Beta" vira "Homologação" e a regra de cobrança some.
 */

import type { ProjectPlanStageCode } from "@prisma/client";

export interface ProjectPlanStageTemplateItem {
  code: ProjectPlanStageCode;
  label: string;
  /**
   * De onde sai a estimativa inicial desta etapa:
   * - `planning` / `betaReserve`: das configurações do espaço, congeladas na
   *   criação (snapshot — mudar a configuração depois não repreça projeto
   *   existente);
   * - `none`: sem estimativa; quem planeja preenche.
   */
  estimateFrom: "planning" | "betaReserve" | "none";
}

/** Ordem oficial. `position` é derivada do índice — não repita o número. */
export const PROJECT_PLAN_STAGE_TEMPLATE: readonly ProjectPlanStageTemplateItem[] =
  Object.freeze([
    { code: "BACKLOG", label: "Backlog / Levantamento", estimateFrom: "none" },
    {
      code: "PLANNING",
      label: "Planejamento técnico",
      estimateFrom: "planning",
    },
    { code: "DEVELOPMENT", label: "Desenvolvimento", estimateFrom: "none" },
    { code: "QA", label: "Testes internos / QA", estimateFrom: "none" },
    { code: "BETA", label: "Beta / Homologação", estimateFrom: "betaReserve" },
    { code: "WARRANTY", label: "Garantia", estimateFrom: "none" },
    { code: "CLOSING", label: "Encerramento", estimateFrom: "none" },
  ] satisfies ProjectPlanStageTemplateItem[]);

/** Só os tempos de que o template precisa — evita arrastar o DTO inteiro. */
export interface StageEstimateSettings {
  planningDefaultMinutes: number;
  betaReserveDefaultMinutes: number;
}

export interface BuiltStage {
  code: ProjectPlanStageCode;
  label: string;
  position: number;
  estimatedMinutes: number | null;
}

/**
 * Monta as etapas de um projeto novo a partir do template + das configurações
 * vigentes. Função PURA: recebe os minutos já resolvidos, não lê banco — é o
 * que torna o snapshot testável sem Postgres.
 *
 * `overrides` permite o responsável ajustar planejamento/reserva na criação
 * (dentro dos limites, validados por quem chama) sem que o template precise
 * saber de UI.
 */
export function buildDefaultStages(
  settings: StageEstimateSettings,
  overrides?: { planningMinutes?: number; betaReserveMinutes?: number },
): BuiltStage[] {
  const planning =
    overrides?.planningMinutes ?? settings.planningDefaultMinutes;
  const betaReserve =
    overrides?.betaReserveMinutes ?? settings.betaReserveDefaultMinutes;

  return PROJECT_PLAN_STAGE_TEMPLATE.map((item, index) => ({
    code: item.code,
    label: item.label,
    position: index,
    estimatedMinutes:
      item.estimateFrom === "planning"
        ? planning
        : item.estimateFrom === "betaReserve"
          ? betaReserve
          : null,
  }));
}

/**
 * Valida as horas de planejamento contra o teto configurado. Devolve a
 * mensagem do erro ou `null` — quem chama decide se lança `BadRequestError`
 * (rota) ou exibe inline (UI), sem duplicar o texto.
 *
 * O piso é 1 minuto, não zero: §19 exige que todo projeto TENHA horas de
 * planejamento. Zero seria "não planejou", que é o que a regra proíbe.
 */
export function validatePlanningMinutes(
  minutes: number,
  maxMinutes: number,
): string | null {
  if (!Number.isInteger(minutes) || minutes < 1) {
    return "Informe as horas de planejamento do projeto.";
  }
  if (minutes > maxMinutes) {
    const maxHours = (maxMinutes / 60).toLocaleString("pt-BR");
    return `O planejamento não pode passar de ${maxHours}h. Ajuste o limite em Configurações → Precificação para usar mais.`;
  }
  return null;
}
