/**
 * Guard das rotas internas chamadas pelo worker de scraping (Prospecção >
 * Google Maps): header `X-Prospect-Worker-Key` == `LEADFORGE_PROSPECT_WORKER_KEY`.
 * Fronteira de confiança PRÓPRIA — não reusa `LEADFORGE_N8N_API_KEY` nem
 * `N8N_MACHINE_SECRET`: o worker Python não é o n8n, e um processo que
 * navega em sites arbitrários de terceiro (extração de e-mail) merece um
 * segredo isolado, que comprometido não abre nenhuma outra integração.
 * Mesma técnica de `n8n-auth.ts` (comparação por digest SHA-256 via
 * `crypto.timingSafeEqual`, nunca por `!==` direto — evita timing attack e
 * vazamento de tamanho da chave). Sem a env var configurada → 503
 * (desligado, não quebrado).
 *
 * Este módulo nunca registra nem devolve a chave — recebida ou esperada.
 */

import { timingSafeEqualUtf8 } from "@backend/lib/security/timing-safe";
import { UnauthorizedError, ServiceUnavailableError } from "@backend/lib/api";

/** Nome do header, em minúsculas. `Headers.get` já é case-insensitive. */
export const PROSPECT_WORKER_KEY_HEADER = "x-prospect-worker-key";

export type ProspectWorkerAuthResult =
  | { authorized: true }
  | {
      authorized: false;
      reason: "MISSING_HEADER" | "INVALID_KEY" | "SERVER_NOT_CONFIGURED";
    };

/** Verifica a credencial sem lançar. O motivo é interno — não exponha na resposta. */
export function verifyProspectWorkerKey(
  req: Request,
): ProspectWorkerAuthResult {
  const expected = process.env.LEADFORGE_PROSPECT_WORKER_KEY;
  if (!expected) return { authorized: false, reason: "SERVER_NOT_CONFIGURED" };

  const provided = req.headers.get(PROSPECT_WORKER_KEY_HEADER);
  if (!provided) return { authorized: false, reason: "MISSING_HEADER" };

  if (!timingSafeEqualUtf8(provided, expected)) {
    return { authorized: false, reason: "INVALID_KEY" };
  }
  return { authorized: true };
}

/** Mesma verificação, no idioma de erros de @backend/lib/api (401 / 503). */
export function requireProspectWorkerAuth(req: Request): void {
  const result = verifyProspectWorkerKey(req);
  if (result.authorized) return;

  if (result.reason === "SERVER_NOT_CONFIGURED") {
    throw new ServiceUnavailableError(
      "Worker de prospecção desativado: LEADFORGE_PROSPECT_WORKER_KEY não configurado.",
    );
  }
  // 401 genérico: nunca diferencie header ausente de chave errada.
  throw new UnauthorizedError();
}
