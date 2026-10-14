/**
 * Trava de implantação da recorrência do cliente SaaS (PR 4C.1).
 *
 * Default de código: **false**. Desligada, o ciclo de vida se comporta
 * exatamente como antes: nenhuma série é criada, nenhuma fatura recorrente é
 * gerada — a 1ª cobrança paga continua sendo a única fatura do cliente.
 *
 * Existe porque, ao ligar, todo cliente do ciclo que já pagou a 1ª cobrança
 * passa a ser elegível a uma série (e a próxima cobrança nasce na primeira
 * data da âncora a partir de hoje). O operador confere antes quantos e quais
 * são (`recorrencia-preview.ts`, somente leitura) e só então liga.
 *
 * Parser estrito, igual ao de `BOLTEN_PROJECT_ACTIONS_ENABLED`: só `"true"`
 * (sem diferenciar maiúsculas, com trim) habilita.
 */

const ENV_KEY = "CUSTOMER_LIFECYCLE_RECURRENCE_ENABLED";

/** Override só para testes (undefined = respeitar o ambiente). */
let testOverride: boolean | undefined;

export function parseLifecycleRecurrenceFlag(
  raw: string | undefined | null,
): boolean {
  if (raw == null) return false;
  return String(raw).trim().toLowerCase() === "true";
}

export function lifecycleRecurrenceEnabled(): boolean {
  if (testOverride !== undefined) return testOverride;
  return parseLifecycleRecurrenceFlag(process.env[ENV_KEY]);
}

/** Só para testes: `undefined` devolve o controle ao ambiente. */
export function setLifecycleRecurrenceEnabledForTest(
  value: boolean | undefined,
): void {
  testOverride = value;
}
