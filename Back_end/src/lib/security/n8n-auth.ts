/**
 * Guard das rotas internas chamadas pelo n8n sem cookie de sessão: header
 * `X-N8N-Key` == `LEADFORGE_N8N_API_KEY`. Fronteira de confiança PRÓPRIA,
 * distinta de N8N_INGEST_SECRET (n8n empurra resultado genérico),
 * N8N_MACHINE_SECRET (n8n aciona o núcleo comercial) e
 * LEADFORGE_N8N_DISPATCH_SECRET (sentido oposto — o OS assina o disparo que
 * manda pro n8n). Sem a env var configurada → 503 (desligado, não quebrado).
 *
 * Vive fora de social-publications/ porque deixou de ser específico daquele
 * pipeline: /api/internal/n8n/health usa a mesma credencial. Duas formas de
 * consumo sobre UMA única comparação:
 *   - `verifyN8nApiKey` devolve resultado tipado (quem monta a própria
 *     resposta, como o health que tem envelope próprio);
 *   - `requireN8nApiKey` lança os erros de @backend/lib/api (as rotas que já usam
 *     `handleApiError`).
 *
 * Este módulo nunca registra nem devolve a chave — recebida ou esperada.
 */

import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { UnauthorizedError, ServiceUnavailableError } from "@backend/lib/api";

/** Nome do header, em minúsculas. `Headers.get` já é case-insensitive. */
export const N8N_API_KEY_HEADER = "x-n8n-key";

export type N8nAuthResult =
  | { authorized: true }
  | {
      authorized: false;
      reason: "MISSING_HEADER" | "INVALID_KEY" | "SERVER_NOT_CONFIGURED";
    };

/**
 * Comparação em tempo constante para segredos de comprimento arbitrário.
 *
 * `crypto.timingSafeEqual` LANÇA quando os buffers têm tamanhos diferentes, e
 * sair cedo com `a.length !== b.length` vazaria o tamanho da chave real. Por
 * isso comparamos os digests SHA-256 — sempre 32 bytes, então nunca lança, e
 * o caminho percorrido não depende do tamanho da entrada.
 */
function timingSafeEqualUtf8(a: string, b: string): boolean {
  const digestA = crypto.createHash("sha256").update(a, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/** Verifica a credencial sem lançar. O motivo é interno — não exponha na resposta. */
export function verifyN8nApiKey(req: NextRequest): N8nAuthResult {
  const expected = process.env.LEADFORGE_N8N_API_KEY;
  if (!expected) return { authorized: false, reason: "SERVER_NOT_CONFIGURED" };

  const provided = req.headers.get(N8N_API_KEY_HEADER);
  if (!provided) return { authorized: false, reason: "MISSING_HEADER" };

  if (!timingSafeEqualUtf8(provided, expected)) {
    return { authorized: false, reason: "INVALID_KEY" };
  }
  return { authorized: true };
}

/** Mesma verificação, no idioma de erros de @backend/lib/api (401 / 503). */
export function requireN8nApiKey(req: NextRequest): void {
  const result = verifyN8nApiKey(req);
  if (result.authorized) return;

  if (result.reason === "SERVER_NOT_CONFIGURED") {
    throw new ServiceUnavailableError(
      "Rotas internas do n8n desativadas: LEADFORGE_N8N_API_KEY não configurado.",
    );
  }
  // 401 genérico: nunca diferencie header ausente de chave errada.
  throw new UnauthorizedError();
}
