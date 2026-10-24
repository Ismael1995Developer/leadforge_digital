/**
 * Formato e hash da chave de API dos agentes de IA — módulo-folha (sem
 * Prisma, sem NextAuth), compartilhado pela gestão das chaves
 * (`lib/usuarios/api-keys.ts`) e pela autenticação
 * (`lib/auth/request-principal.ts`). Ficar aqui evita o ciclo
 * usuários → tenant → auth-guard → usuários.
 */

import { randomBytes } from "node:crypto";
import { sha256Hex } from "@backend/lib/shared/crypto";

/** Toda chave começa assim — facilita reconhecer (e varrer) vazamentos. */
export const API_KEY_PREFIX = "lfk_";

/** `lfk_<8 hex>_<43 base64url>` — o que `generateApiKey` produz. */
export const API_KEY_PATTERN = /^lfk_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/;

/**
 * 32 bytes aleatórios de segredo. O trecho `lfk_<8 hex>` é o `prefix`
 * visível; o resto nunca sai do momento da geração.
 */
export function generateApiKey(): { key: string; prefix: string } {
  const prefix = `${API_KEY_PREFIX}${randomBytes(4).toString("hex")}`;
  const secret = randomBytes(32).toString("base64url");
  return { key: `${prefix}_${secret}`, prefix };
}

export function hashApiKey(key: string): string {
  return sha256Hex(key);
}
