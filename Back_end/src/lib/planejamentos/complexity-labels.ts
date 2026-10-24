/**
 * Os níveis de complexidade e seus rótulos — puro, sem NENHUMA dependência.
 *
 * Está separado de `complexity.ts` de propósito. Aquele módulo importava
 * `PROJECT_DURATION_PRESETS` de um componente React para derivar as sugestões
 * de prazo. Quem só precisa escrever "Média" numa tela — ou, pior, num
 * TEMPLATE DE E-MAIL servido por rota pública — acabava arrastando a árvore
 * de UI inteira junto, e o `next build` quebrava ao coletar `/api/chamados`
 * com `PROJECT_DURATION_PRESETS.find is not a function`: o ciclo deixava a
 * constante indefinida no momento em que o módulo inicializava. Os presets
 * agora vêm de `@backend/lib/shared/date-presets` (dado puro), então esse
 * ciclo não pode mais acontecer; a separação fica por ser a forma de não
 * reintroduzi-lo.
 *
 * `complexity.ts` reexporta tudo daqui, então nada que já importava de lá
 * precisa mudar. Mesmo padrão de `lib/tenant/default.ts`.
 */

import type { ProjectComplexity } from "@prisma/client";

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
