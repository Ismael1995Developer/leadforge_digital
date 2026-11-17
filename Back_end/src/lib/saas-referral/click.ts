/**
 * Entrada pública do link de indicação (Feature-038.1): valida o formato do
 * código, confere que existe e está ativo, conta o acesso e devolve o código
 * que pode ir para o cookie `lf_ref`. Nunca lança: sem banco ou com código
 * ruim, devolve `null` e o redirecionamento segue sem cookie.
 */

import { prisma } from "@backend/lib/prisma";
import { normalizeReferralCode } from "./code";
import { registerReferralClick } from "./repository";

export async function trackReferralClick(raw: unknown): Promise<string | null> {
  const code = normalizeReferralCode(raw);
  if (!code) return null;
  return (await registerReferralClick(prisma, code)) ? code : null;
}
