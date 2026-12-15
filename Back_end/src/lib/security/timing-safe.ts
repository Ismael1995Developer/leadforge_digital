/**
 * Comparação de segredos em tempo constante (Feature-069.1, SEC-007).
 *
 * Todo segredo recebido de fora (header de webhook, rota de máquina, intake
 * servidor-a-servidor) é comparado por aqui, nunca com `!==`: a comparação
 * comum para no primeiro caractere diferente, e o tempo de resposta permite
 * adivinhar o segredo aos poucos.
 */

import crypto from "node:crypto";

/**
 * `crypto.timingSafeEqual` LANÇA quando os buffers têm tamanhos diferentes, e
 * sair cedo com `a.length !== b.length` vazaria o tamanho da chave real. Por
 * isso comparamos os digests SHA-256 — sempre 32 bytes, então nunca lança, e
 * o caminho percorrido não depende do tamanho da entrada.
 */
export function timingSafeEqualUtf8(a: string, b: string): boolean {
  const digestA = crypto.createHash("sha256").update(a, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * O segredo recebido confere com o esperado? Ausente ou vazio nunca confere.
 * Quem chama trata antes o caso "segredo não configurado" (503).
 */
export function secretMatches(
  provided: string | null | undefined,
  expected: string,
): boolean {
  if (!provided || !expected) return false;
  return timingSafeEqualUtf8(provided, expected);
}
