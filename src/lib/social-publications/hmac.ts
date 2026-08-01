/**
 * Assinatura HMAC do disparo manual pro n8n (N8nDispatchService) — mesmo
 * idioma já usado em lib/pagamentos/mercadopago.ts (createHmac + hex).
 * O n8n deve recalcular esta mesma assinatura sobre `timestamp + "." + body`
 * pra verificar `X-LeadForge-Signature` (ver docs/n8n/README.md).
 */

import crypto from "node:crypto";

export function signDispatchRequest(
  rawBody: string,
  timestampSec: string,
  secret: string,
): string {
  const manifest = `${timestampSec}.${rawBody}`;
  return crypto.createHmac("sha256", secret).update(manifest).digest("hex");
}

const HEX_RE = /^[0-9a-f]+$/i;

/**
 * Comparação em tempo constante — usar sempre que verificar uma assinatura
 * recebida (nunca `===`). Valida o formato hex ANTES de converter pra Buffer:
 * `Buffer.from(str, "hex")` não lança em hex inválido, só trunca no primeiro
 * caractere ruim — sem essa checagem, duas strings inválidas de comprimentos
 * diferentes poderiam truncar pro mesmo buffer (ex.: ambas vazias) e
 * `timingSafeEqual` diria "iguais".
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  if (!HEX_RE.test(a) || !HEX_RE.test(b)) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}
