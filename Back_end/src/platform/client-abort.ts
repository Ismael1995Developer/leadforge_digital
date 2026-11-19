/**
 * Sinal de "o cliente desistiu" para chamadas longas do backend NestJS
 * (Feature-045.11). Quando a conexão fecha antes de a resposta terminar
 * (botão Cancelar, aba fechada, navegação), o sinal aborta — e a chamada à IA
 * (Ollama, Anthropic) é interrompida em vez de continuar gastando à toa.
 */

import type { Response } from "express";

export function clientAbortSignal(res: Response): AbortSignal {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller.signal;
}
