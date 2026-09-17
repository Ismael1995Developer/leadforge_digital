/**
 * Redação do custo confidencial na borda HTTP.
 *
 * Arquivo-folha de propósito: só o TIPO vem de `simulacao.ts` (`import type`,
 * apagado na compilação), então quem usa isto não arrasta o motor de preço,
 * o Prisma nem o NextAuth. Mesmo princípio de `financeiro/sensitive.ts` — a
 * regra de segurança fica isolada e testável sozinha.
 */

import type { SimulationResult } from "./simulacao";

/** A simulação sem o insumo confidencial. */
export type RedactedSimulation = Omit<SimulationResult, "context"> & {
  context: Omit<SimulationResult["context"], "baseCostPerHour"> & {
    baseCostPerHour: number | null;
  };
};

/**
 * Versão da simulação segura para devolver ao navegador.
 *
 * `context.baseCostPerHour` é o custo operacional da empresa dividido pelas
 * horas produtivas — e o custo operacional soma TODA despesa recorrente,
 * folha inclusive. Entregá-lo a quem não pode ver remuneração permite inferir
 * salário por diferença entre dois períodos: uma contratação move o número.
 *
 * A redação acontece AQUI, na borda, e não dentro de `simulate`: o histórico
 * de preço (`recordPriceVersion`, em versioning.ts) grava esse mesmo campo
 * como snapshot do cálculo, e nulá-lo na origem apagaria o histórico.
 *
 * O PREÇO não é confidencial e continua saindo inteiro — só o insumo sai.
 */
export function redactCostContext(
  result: SimulationResult,
  canSeeSensitive: boolean,
): SimulationResult | RedactedSimulation {
  if (canSeeSensitive) return result;
  return {
    ...result,
    context: { ...result.context, baseCostPerHour: null },
  };
}
