import type {
  ManualDistribuicaoAnswers,
  ManualObjetivosPilaresAnswers,
  ManualPeriodoAnswers,
  ManualTemasAnswers,
} from "./manual-types";
import {
  manualDatasSazonaisSchema,
  manualDistribuicaoSchema,
  manualObjetivosPilaresSchema,
  manualPeriodoSchema,
  manualQuotasSchema,
  manualTemasSchema,
} from "./manual-validation";
import type { ContentQuotas, DatasSazonaisAnswers } from "./types";

export const MANUAL_WIZARD_STEP_COUNT = 6;

export type ManualWizardStep = 1 | 2 | 3 | 4 | 5 | 6;

export interface ManualWizardDraft {
  periodo: Partial<ManualPeriodoAnswers>;
  quotas: Partial<ContentQuotas & { manuallyAdjusted: boolean }>;
  objetivosPilares: Partial<ManualObjetivosPilaresAnswers>;
  temas: Partial<ManualTemasAnswers>;
  datasSazonais: Partial<DatasSazonaisAnswers>;
  distribuicao: Partial<ManualDistribuicaoAnswers>;
}

export interface ManualStepValidation {
  isValid: boolean;
  message: string | null;
}

const STEP_FALLBACK_MESSAGES: Record<ManualWizardStep, string> = {
  1: "Preencha o período, selecione ao menos um canal e confirme o fuso horário.",
  2: "Preencha todas as quantidades de conteúdo para continuar.",
  3: "Selecione os objetivos e distribua 100% entre os pilares.",
  4: "Revise os temas preenchidos antes de continuar.",
  5: "Revise as datas sazonais selecionadas antes de continuar.",
  6: "Revise as regras de distribuição antes de montar o planejamento.",
};

const FIELD_MESSAGES: Partial<
  Record<ManualWizardStep, Record<string, string>>
> = {
  1: {
    year: "Informe um ano válido.",
    month: "Informe um mês válido.",
    periodStart: "Informe uma data inicial válida.",
    periodEnd: "Informe uma data final válida e posterior à inicial.",
    channels: "Selecione ao menos um canal.",
    timezone: "Informe o fuso horário.",
    weeklyFrequency:
      "A frequência semanal, quando preenchida, deve ser um número válido.",
  },
  2: {
    posts: "Informe a quantidade de posts estáticos.",
    carousels: "Informe a quantidade de carrosséis.",
    reels: "Informe a quantidade de reels.",
    stories: "Informe a quantidade de stories.",
    storiesMode: "Selecione como os stories serão contabilizados.",
    storiesPerSequence: "Informe a quantidade de telas por sequência.",
    source: "Confirme as quantidades para continuar.",
  },
  3: {
    objectives: "Selecione ao menos um objetivo.",
    primaryObjective: "Defina o objetivo principal.",
    pillars: "Distribua 100% entre os pilares selecionados.",
  },
};

function parseStep(step: ManualWizardStep, draft: ManualWizardDraft) {
  switch (step) {
    case 1:
      return manualPeriodoSchema.safeParse(draft.periodo);
    case 2:
      return manualQuotasSchema.safeParse(draft.quotas);
    case 3:
      return manualObjetivosPilaresSchema.safeParse(draft.objetivosPilares);
    case 4:
      return manualTemasSchema.safeParse(draft.temas);
    case 5:
      return manualDatasSazonaisSchema.safeParse(draft.datasSazonais);
    case 6:
      return manualDistribuicaoSchema.safeParse(draft.distribuicao);
  }
}

export function validateManualWizardStep(
  step: ManualWizardStep,
  draft: ManualWizardDraft,
): ManualStepValidation {
  const result = parseStep(step, draft);
  if (result.success) return { isValid: true, message: null };

  const issue = result.error.issues[0];
  const field = String(issue?.path[0] ?? "");
  const message =
    FIELD_MESSAGES[step]?.[field] ??
    (issue?.message && issue.message !== "Required"
      ? issue.message
      : STEP_FALLBACK_MESSAGES[step]);

  return { isValid: false, message };
}

export function clampManualWizardStep(step: number): ManualWizardStep {
  return Math.min(
    MANUAL_WIZARD_STEP_COUNT,
    Math.max(1, Math.trunc(step)),
  ) as ManualWizardStep;
}

export function getNextManualWizardStep(
  step: ManualWizardStep,
): ManualWizardStep {
  return clampManualWizardStep(step + 1);
}

export function getPreviousManualWizardStep(
  step: ManualWizardStep,
): ManualWizardStep {
  return clampManualWizardStep(step - 1);
}

export interface InteractionGate {
  tryEnter: () => boolean;
  release: () => void;
}

export function createInteractionGate(): InteractionGate {
  let locked = false;

  return {
    tryEnter() {
      if (locked) return false;
      locked = true;
      return true;
    },
    release() {
      locked = false;
    },
  };
}
