/**
 * Trava de implantação das ações Bolten (PR 4B.1).
 *
 * Default de código: **false** — desligada, o ciclo de vida se comporta
 * exatamente como antes (só o evento `lifecycle.bolten_action_required` na
 * trilha, sem nenhuma linha em `BoltenProjectAction`).
 *
 * Existe porque o estado inicial dos projetos é uma PREMISSA (ligados — ver
 * `BASELINE_EXTERNAL_STATE`), não um fato lido da Bolten: na primeira rodada
 * com a trava ligada, todo cliente vinculado que já estiver suspenso ou
 * cancelado ganha um pedido de desativação. O operador confere antes quantos
 * e quais são (`rollout.ts`, somente leitura) e só então liga.
 *
 * Parser estrito, como `EMAIL_TEMPLATE_OVERRIDES_ENABLED`: só `"true"`
 * (sem diferenciar maiúsculas, com trim) habilita.
 */

const ENV_KEY = "BOLTEN_PROJECT_ACTIONS_ENABLED";

/** Override só para testes (undefined = respeitar o ambiente). */
let testOverride: boolean | undefined;

export function parseBoltenProjectActionsFlag(
  raw: string | undefined | null,
): boolean {
  if (raw == null) return false;
  return String(raw).trim().toLowerCase() === "true";
}

export function boltenProjectActionsEnabled(): boolean {
  if (testOverride !== undefined) return testOverride;
  return parseBoltenProjectActionsFlag(process.env[ENV_KEY]);
}

/** Só para testes: `undefined` devolve o controle ao ambiente. */
export function setBoltenProjectActionsEnabledForTest(
  value: boolean | undefined,
): void {
  testOverride = value;
}
