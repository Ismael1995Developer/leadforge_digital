/**
 * Sugestão de baseline (horas) e prazo por complexidade do ProjectPlan —
 * SEM IA: mapeamento fixo e determinístico, só para pré-preencher o
 * formulário de criação (EndMeetingModal). Nunca é a fonte de verdade depois
 * de salvo — `ProjectPlan.complexity`/`plannedEstimatedMinutes` persistem o
 * que foi aplicado (ou editado manualmente em seguida) no momento da
 * criação; este módulo nunca é consultado em tempo de leitura/relatório.
 *
 * Reaproveita `PROJECT_DURATION_PRESETS` (mesmos presets de prazo já usados
 * em Reunião/Tarefa/Planejamento, ver DateShortcuts.tsx) por referência —
 * nunca duplica a lista de dias/meses. `presetByLabel` falha alto (erro no
 * carregamento do módulo) se algum label mudar lá sem atualizar aqui, em vez
 * de silenciosamente sugerir o preset errado.
 *
 * Puro (sem React, sem fetch/DB) — importável tanto de componentes client
 * quanto de qualquer lógica de servidor que venha a precisar da mesma
 * sugestão, sem depender de nenhum contexto de execução.
 */

import type { ProjectComplexity } from "@prisma/client";
import {
  PROJECT_DURATION_PRESETS,
  type DateShortcutPreset,
} from "@/components/ui/DateShortcuts";

export type { ProjectComplexity };

/** Todos os níveis que existem no banco — inclui o legado `VERY_HIGH`. */
export const PROJECT_COMPLEXITIES: ProjectComplexity[] = [
  "SIMPLE",
  "MEDIUM",
  "HIGH",
  "VERY_HIGH",
];

/**
 * Níveis OFERECIDOS nos formulários: Simples, Média e Complexa. `VERY_HIGH`
 * fica de fora — continua válido no banco (projeto antigo não perde o que
 * escolheu, e a tela sabe exibir o rótulo dele), só não é mais uma opção
 * nova. Toda tela de escolha usa esta lista; nunca a de cima.
 */
export const PROJECT_COMPLEXITY_OPTIONS: ProjectComplexity[] = [
  "SIMPLE",
  "MEDIUM",
  "HIGH",
];

/** Complexidade pré-selecionada quando nada foi escolhido ainda. */
export const DEFAULT_PROJECT_COMPLEXITY: ProjectComplexity = "MEDIUM";

export const PROJECT_COMPLEXITY_LABELS: Record<ProjectComplexity, string> = {
  SIMPLE: "Simples",
  MEDIUM: "Média",
  HIGH: "Complexa",
  VERY_HIGH: "Muito alta",
};

function presetByLabel(label: string): DateShortcutPreset {
  const preset = PROJECT_DURATION_PRESETS.find((p) => p.label === label);
  if (!preset) {
    throw new Error(
      `lib/planejamentos/complexity.ts: preset de duração "${label}" não existe mais em PROJECT_DURATION_PRESETS`,
    );
  }
  return preset;
}

export interface ProjectComplexitySuggestion {
  complexity: ProjectComplexity;
  label: string;
  /** Baseline inicial sugerida, em minutos. */
  plannedEstimatedMinutes: number;
  /** Mesmo preset de PROJECT_DURATION_PRESETS (referência direta, nunca uma
   *  cópia) — usar `durationPreset.label` para exibir e `.days`/`.months`
   *  para calcular a data (mesma aritmética de DateShortcuts). */
  durationPreset: DateShortcutPreset;
}

export const PROJECT_COMPLEXITY_SUGGESTIONS: Record<
  ProjectComplexity,
  ProjectComplexitySuggestion
> = {
  SIMPLE: {
    complexity: "SIMPLE",
    label: PROJECT_COMPLEXITY_LABELS.SIMPLE,
    plannedEstimatedMinutes: 8 * 60,
    durationPreset: presetByLabel("7 dias"),
  },
  MEDIUM: {
    complexity: "MEDIUM",
    label: PROJECT_COMPLEXITY_LABELS.MEDIUM,
    plannedEstimatedMinutes: 24 * 60,
    durationPreset: presetByLabel("15 dias"),
  },
  HIGH: {
    complexity: "HIGH",
    label: PROJECT_COMPLEXITY_LABELS.HIGH,
    plannedEstimatedMinutes: 60 * 60,
    durationPreset: presetByLabel("1 mês"),
  },
  VERY_HIGH: {
    complexity: "VERY_HIGH",
    label: PROJECT_COMPLEXITY_LABELS.VERY_HIGH,
    plannedEstimatedMinutes: 120 * 60,
    durationPreset: presetByLabel("2 meses"),
  },
};
