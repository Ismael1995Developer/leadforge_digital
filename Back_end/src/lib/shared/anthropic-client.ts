/**
 * Cliente da Anthropic com tempo-limite explícito (Feature-045.9).
 *
 * O padrão do SDK espera até 10 minutos por tentativa e repete 2 vezes (o
 * tempo esgotado também é repetido): uma chamada travada podia prender a tela
 * por meia hora. Aqui cada uso declara quanto pode esperar, e a repetição
 * automática cai para 1 (o SDK só repete 408/409/429/5xx e falha de conexão,
 * em que nada foi gerado nem cobrado).
 *
 * `timeoutMs` é em MILISSEGUNDOS (o SDK de TypeScript usa ms).
 */
import Anthropic from "@anthropic-ai/sdk";

/** Resposta curta (até ~2 mil tokens): bio, legenda, sugestão. */
export const AI_SHORT_TIMEOUT_MS = 60_000;
/** Resposta longa sem streaming (até ~16 mil tokens): planejamento. */
export const AI_LONG_TIMEOUT_MS = 300_000;

export function createAnthropicClient(timeoutMs: number): Anthropic {
  return new Anthropic({
    apiKey: process.env.ANTHROPIC_API_KEY,
    timeout: timeoutMs,
    maxRetries: 1,
  });
}
